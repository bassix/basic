<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\PageAdministration;
use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\PageStructure;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\PermissionRoles;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\StructureEntries;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** Each selected item has its own locked transaction and CAS; a refusal never rolls back another result. */
final readonly class DbalPageAdministration implements PageAdministration
{
    public function __construct(private Connection $db, private ContentModel $model, private PageListRead $read, private PageWriteScope $scope, private PagePaths $paths, private PageStructure $projection, private StructureEntries $structure, private Clock $clock, private AuthorizationCheckerInterface $authorization, private PermissionRoles $permissions, private TokenStorageInterface $tokens, private ManagerRegistry $managers, private SiteLanguages $languages, private DbalPagePublication $publication, private PublishedTypes $types)
    {
    }

    public function listing(array $query): array
    {
        $this->model->requireV4();
        $account = $this->tokens->getToken()?->getUserIdentifier();
        $actions = null === $account ? [] : $this->permissions->forAccount($account);

        if (!in_array('page.read', $actions, true) || ('trash' === ($query['status'] ?? null) && !in_array('page.delete', $actions, true))) {
            throw new AccessDeniedException();
        }

        if ((array_key_exists('category', $query) || array_key_exists('tag', $query)) && !in_array('blog.read', $actions, true)) {
            throw new AccessDeniedException();
        }
        $result = $this->read->read($query, in_array('content.read', $actions, true));

        if (!in_array('page.delete', $actions, true)) {
            $result['trashTotal'] = 0;
        }

        return $result;
    }

    public function change(string $id, string $action, array $body): array
    {
        return $this->apply($id, $action, $body);
    }

    public function bulk(array $body): array
    {
        $this->permit('page.read');
        EditorInput::members($body, ['action', 'items', 'confirmPaths']);
        $action = $body['action'] ?? null;
        $items = $body['items'] ?? null;

        if (!is_string($action) || !in_array($action, ['trash', 'restore', 'delete', 'withdraw', 'publish'], true) || !is_array($items) || !array_is_list($items) || [] === $items || count($items) > 100) {
            EditorInput::fail('items', 'invalid');
        }
        $confirmed = EditorInput::flag($body['confirmPaths'] ?? false, 'confirmPaths');
        $selected = $drafts = $revisions = [];
        $language = null;

        foreach ($items as $item) {
            if (!is_array($item)) {
                EditorInput::fail('items', 'invalid');
            }
            EditorInput::members($item, 'publish' === $action ? ['id', 'version', 'locale', 'revision', 'checkRevision', 'releaseMedia'] : ['id', 'version', 'publicationRevision']);
            $id = EditorInput::id($item['id'] ?? null, 'items.id');

            if (isset($selected[$id])) {
                EditorInput::fail('items', 'duplicate');
            }
            $selected[$id] = EditorInput::version($item['version'] ?? null, 'items.version');

            if ('publish' === $action) {
                if (!is_string($item['locale'] ?? null) || (null !== $language && $language !== $item['locale'])) {
                    EditorInput::fail('items.locale', 'invalid');
                }
                $language = $item['locale'];
                $drafts[$id] = $item;
            } else {
                $revisions[$id] = $this->revision($item['publicationRevision'] ?? null);
            }
        }
        $permitted = $this->authorization->isGranted(in_array($action, ['withdraw', 'publish'], true) ? 'page.publish' : 'page.delete');

        return $this->structure->withRouteScope(function () use ($selected, $drafts, $revisions, $action, $confirmed, $permitted): array {
            if ('delete' === $action && 7 > count($this->languages->enabled()) && $permitted && $this->authorization->isGranted('IS_AUTHENTICATED_FULLY')) {
                foreach ($selected as $id => $version) {
                    try {
                        $page = $this->page($id);
                    } catch (NotFoundHttpException) {
                        continue;
                    }

                    if ($version === (int) $page['version'] && EditorReads::flag($page['trashed']) && (int) $page['rgt'] > (int) $page['lft'] + 1 && $revisions[$id] === $this->publicationRevision($id)) {
                        $this->structure->guardMove((string) $page['tree_key'], (string) $page['node_id'], null, $this->projection->pages((string) $page['tree_key']), true);
                    }
                }
            }
            // No route writer can interleave. Unconfirmed deletes share this baseline; successful items cannot
            // change a public address without confirmation. Confirmed deletes need no before projection.
            $before = 'delete' === $action && !$confirmed && $permitted ? $this->projection->paths(true) : [];
            $memberships = 'delete' === $action && $permitted ? $this->listingMembers() : null;
            $results = [];
            $batch = new PublicationBatch();

            foreach ($selected as $id => $version) {
                try {
                    if ('publish' === $action) {
                        if (!$permitted) {
                            throw new AccessDeniedException();
                        }

                        $next = clone $batch;
                        $this->publication->publishDraft($id, $version, $drafts[$id], $next);
                        $batch = $next;
                        $results[] = ['id' => $id, 'changed' => true, 'reason' => null];

                        continue;
                    }
                    $result = $this->apply($id, $action, ['version' => $version, 'publicationRevision' => $revisions[$id], 'confirmPaths' => $confirmed], $before, $permitted, $memberships);
                    $results[] = $result;

                    // Only committed items advance the request's membership view; refusals keep it unchanged.
                    if (null !== $memberships && $result['changed']) {
                        unset($memberships[$id]);

                        foreach ($memberships as $listingId => $members) {
                            $memberships[$listingId] = $this->withoutMember($members, $id);
                        }
                    }
                } catch (AccessDeniedException) {
                    $results[] = ['id' => $id, 'changed' => false, 'reason' => 'forbidden'];
                } catch (NotFoundHttpException) {
                    $results[] = ['id' => $id, 'changed' => false, 'reason' => 'not_found'];
                } catch (Rejected $error) {
                    if ('publish' === $action) {
                        $reason = $error->members['blocked'][0]['code'] ?? $error->violations[0]['code'] ?? $error->reason->value;
                        $results[] = ['id' => $id, 'changed' => false, 'reason' => $reason];
                    } else {
                        $results[] = ['id' => $id, 'changed' => false, 'reason' => $error->reason->value, ...$error->members];
                    }
                } finally {
                    // ORM rollback closes the manager; the next independent item needs a fresh unit of work.
                    $manager = $this->managers->getManager();

                    if ($manager instanceof EntityManagerInterface && !$manager->isOpen()) {
                        $this->managers->resetManager();
                    }
                }
            }

            return $results;
        });
    }

    /** @param array<string,mixed> $body
     * @param array<string,array<string,string>>|null $before
     * @param array<string,list<string>>|null         $memberships
     *
     * @return array{id:string,changed:bool,reason:string|null} */
    private function apply(string $id, string $action, array $body, ?array $before = null, ?bool $permitted = null, ?array $memberships = null): array
    {
        if (null === $permitted) {
            $this->permit('withdraw' === $action ? 'page.publish' : 'page.delete');
        } elseif (!$permitted) {
            throw new AccessDeniedException();
        }

        if ('delete' === $action && !$this->authorization->isGranted('IS_AUTHENTICATED_FULLY')) {
            throw new Rejected(Rejection::PasswordConfirmationRequired);
        }
        EditorInput::id($id, 'id');
        EditorInput::members($body, ['version', 'publicationRevision', 'confirmPaths']);
        $revision = $this->revision($body['publicationRevision'] ?? null);
        $version = EditorInput::version($body['version'] ?? null, 'version');
        $confirmed = EditorInput::flag($body['confirmPaths'] ?? false, 'confirmPaths');
        $page = $this->page($id);

        // Reject stale edits early. Check both revisions under the tree fence before changing any language.
        if ($version !== (int) $page['version']) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => (int) $page['version']]);
        }

        return $this->scope->run((string) $page['tree_key'], function () use ($id, $action, $version, $revision, $confirmed, $before, $memberships): array {
            $page = $this->page($id);

            if ($version !== (int) $page['version'] || $revision !== $this->publicationRevision($id)) {
                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => (int) $page['version']]);
            }
            $trashed = EditorReads::flag($page['trashed']);

            if (('trash' === $action && $trashed) || ('restore' === $action && !$trashed)) {
                return ['id' => $id, 'changed' => false, 'reason' => 'trash' === $action ? 'already_trashed' : 'not_trashed'];
            }

            if ('delete' === $action) {
                if (!$trashed) {
                    throw new Rejected(Rejection::StateConflict);
                }
                $hasChildren = (int) $page['rgt'] > (int) $page['lft'] + 1;

                if ($hasChildren) {
                    if (null === $memberships && 7 > count($this->languages->enabled())) {
                        $this->structure->guardMove((string) $page['tree_key'], (string) $page['node_id'], null, $this->projection->pages((string) $page['tree_key']), true);
                    }
                    $before ??= $confirmed ? [] : $this->projection->paths(true);
                }
                $root = (string) $page['tree_key'];

                $this->removeMemberships($id, $memberships);
                new PageRemoval($this->db, $this->structure)->remove($id, $root, (string) $page['node_id']);

                // Removing a trashed leaf cannot move a surviving address. Only child promotion needs reprojection.
                if ($hasChildren) {
                    $this->paths->rebuildRoot($root);
                    $this->projection->confirmPaths($before ?? [], $confirmed);
                }
            } elseif ('withdraw' === $action) {
                if ($trashed) {
                    throw new Rejected(Rejection::StateConflict);
                }
                new PostPublicationDate($this->db)->transition($id, $this->languages->enabled());
                $this->publication->auditWithdrawal($id);
                $changed = $this->db->executeStatement('UPDATE page_language_state SET state = ?, published_snapshot_id = NULL, publish_at = NULL, published_at = NULL, release_plan = NULL, publish_failure = NULL, version = version + 1 WHERE page_id = ? AND state IN (?, ?) AND locale IN (?)', ['draft', $id, 'published', 'scheduled', $this->languages->enabled()], [Types::STRING, Types::STRING, Types::STRING, Types::STRING, ArrayParameterType::STRING]);

                if (0 === $changed) {
                    return ['id' => $id, 'changed' => false, 'reason' => 'not_published'];
                }
                $this->db->executeStatement('DELETE FROM page_public_content WHERE page_id = ? AND locale IN (?)', [$id, $this->languages->enabled()], [Types::STRING, ArrayParameterType::STRING]);
                $this->touch($id, false);
            } else {
                $this->touch($id, 'trash' === $action);

                if ('post' === $page['type']) {
                    new PostPublicationDate($this->db)->transition($id, $this->languages->enabled());

                    if ('trash' === $action) {
                        $this->db->executeStatement('UPDATE page_language_state SET state = ?, publish_at = NULL, release_plan = NULL, publish_failure = NULL, version = version + 1 WHERE page_id = ? AND state = ? AND locale IN (?)', ['draft', $id, 'scheduled', $this->languages->enabled()], [Types::STRING, Types::STRING, Types::STRING, ArrayParameterType::STRING]);
                    }
                }

                if ('restore' === $action) {
                    $this->draftLanguages($id);
                    // The global route fence and transaction make a collision an all-or-nothing restore.
                    $this->paths->rebuild($id);
                }
            }

            return ['id' => $id, 'changed' => true, 'reason' => null];
        });
    }

    private function revision(mixed $value): string
    {
        if (!is_string($value) || 64 !== strlen($value) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $value)) {
            EditorInput::fail('publicationRevision', 'invalid');
        }

        return $value;
    }

    private function publicationRevision(string $id): string
    {
        $versions = $this->db->fetchAllKeyValue('SELECT locale, version FROM page_language_state WHERE page_id = ?', [$id], [Types::STRING]);
        $rows = [];

        foreach ($this->languages->enabled() as $locale) {
            $rows[] = ['locale' => $locale, 'version' => $versions[$locale] ?? 0];
        }

        return EditorReads::publicationRevision($rows);
    }

    /** @return array<string,mixed> */
    private function page(string $id): array
    {
        $page = $this->db->fetchAssociative('SELECT p.*,n.tree_key,n.lft,n.rgt FROM page p JOIN tree_node n ON n.id = p.node_id WHERE p.id = ? AND ' . $this->types->sql(), [$id], [Types::STRING]);

        if (false === $page) {
            throw new NotFoundHttpException();
        }

        return $page;
    }
    private function touch(string $id, bool $trashed): void
    {
        $this->db->executeStatement('UPDATE page SET trashed = ?, version = version + 1, updated_at = ? WHERE id = ?', [$trashed, $this->clock->now()->setTimezone(new \DateTimeZone('UTC')), $id], [Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::STRING]);
    }
    private function draftLanguages(string $id): void
    {
        $this->db->executeStatement("UPDATE page_language_state SET state = CASE WHEN locale IN (SELECT locale FROM page_translation WHERE page_id = ?) THEN 'draft' ELSE 'absent' END, published_snapshot_id = NULL, publish_at = NULL, published_at = NULL, release_plan = NULL, publish_failure = NULL, version = version + 1 WHERE page_id = ? AND state IN ('published', 'scheduled', 'draft') AND locale IN (?)", [$id, $id, $this->languages->enabled()], [Types::STRING, Types::STRING, ArrayParameterType::STRING]);
        $this->db->executeStatement('DELETE FROM page_public_content WHERE page_id = ? AND locale IN (?)', [$id, $this->languages->enabled()], [Types::STRING, ArrayParameterType::STRING]);
    }

    /** @param array<string,list<string>>|null $memberships */
    private function removeMemberships(string $id, ?array $memberships): void
    {
        foreach ($memberships ?? $this->listingMembers() as $listingId => $members) {
            $remaining = $this->withoutMember($members, $id);

            if ($members !== $remaining) {
                $this->db->update('page', ['members' => PublicationDrafts::json($remaining)], ['id' => $listingId]);
            }
        }
    }

    /** @return array<string,list<string>> */
    private function listingMembers(): array
    {
        $memberships = [];

        foreach ($this->db->fetchAllAssociative('SELECT id,members FROM page WHERE type = ?', ['listing']) as $listing) {
            $memberships[(string) $listing['id']] = $this->members((string) $listing['members']);
        }

        return $memberships;
    }

    /** @param list<string> $members
     *
     * @return list<string> */
    private function withoutMember(array $members, string $id): array
    {
        return array_values(array_filter($members, static fn (string $member): bool => $member !== $id));
    }

    /** @return list<string> */
    private function members(string $json): array
    {
        $values = json_decode($json, true, 8, JSON_THROW_ON_ERROR);

        if (!is_array($values) || !array_is_list($values)) {
            throw new \LogicException('Listing members must be a list.');
        }
        $members = [];

        foreach ($values as $value) {
            if (!is_string($value)) {
                throw new \LogicException('Listing members must be page identifiers.');
            }
            $members[] = $value;
        }

        return $members;
    }
    private function permit(string $action): void
    {
        $this->model->requireV4();

        if (!$this->authorization->isGranted($action)) {
            throw new AccessDeniedException();
        }
    }
}
