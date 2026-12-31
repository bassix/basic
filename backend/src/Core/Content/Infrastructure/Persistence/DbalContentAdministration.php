<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\ContentAdministration;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

/** Reuse the editor's store, validation and lock order. Bulk owns a separate transaction per item. */
final readonly class DbalContentAdministration implements ContentAdministration
{
    public function __construct(private Connection $db, private ContentModel $model, private ContentStore $store, private BlockStore $blocks, #[Autowire(service: 'app.content.block_validator')] private BlockValidator $validator, private PageWriteScope $scope, private MediaWriteLock $lock, private EditorReads $read, private Clock $clock, private AuthorizationCheckerInterface $authorization, private ManagerRegistry $managers, private SiteLanguages $languages = new SiteLanguages())
    {
    }

    public function save(?string $id, array $body, bool $copy = false): array
    {
        $this->permit('content.write');
        EditorInput::members($body, $copy ? ['name'] : (null === $id ? ['name', 'type', 'blocks'] : ['version', 'name', 'blocks']));

        return $this->scope->run('nav:main', fn (): array => $this->lock->run(function () use ($id, $body, $copy): array {
            $record = null === $id ? null : $this->record(EditorInput::id($id, 'id'));

            if (null !== $record && EditorReads::flag($record['trashed'])) {
                throw new Rejected(Rejection::StateConflict);
            }
            $expected = null === $id || $copy ? 0 : EditorInput::version($body['version'] ?? null, 'version');

            if (!$copy && null !== $record && $expected !== (int) $record['version']) {
                $this->conflict($record);
            }

            if (null === $id && 'section' !== ($body['type'] ?? null)) {
                EditorInput::fail('type', 'invalid');
            }
            $name = EditorInput::text($body['name'] ?? ($copy ? mb_substr((string) ($record['name'] ?? ''), 0, 113) . ' (copy)' : null), 'name', 120, true);
            $input = $body['blocks'] ?? null;

            if ($copy) {
                $input = array_map(static fn (Block $block): array => $block->toArray(), $this->blocks->find((string) $id));
            }
            $target = null === $id || $copy ? Uuid::v7()->toRfc4122() : $id;

            try {
                $blocks = $this->validator->validate($copy ? (string) $id : $target, 'page', $input, writing: true);
            } catch (Rejected $error) {
                throw new Rejected($error->reason, previous: $error, violations: array_map(static fn (array $violation): array => [...$violation, 'propertyPath' => $violation['field'] ?? 'blocks'], $error->violations));
            }

            try {
                $content = new Content($target, $name, $blocks, max(1, $expected + 1), access: (string) ($record['access'] ?? 'everyone'), accessGroups: null === $record ? [] : $this->groups((string) $record['access_groups']));
            } catch (\InvalidArgumentException) {
                EditorInput::fail('blocks', 'invalid');
            }
            $this->store->save($content, $expected, $copy ? $id : null);

            return ['id' => $target, 'version' => $expected + 1];
        }));
    }

    public function check(string $id): array
    {
        $this->permit('content.read');
        $summary = $this->read->summaries([EditorInput::id($id, 'id')])[$id] ?? throw new NotFoundHttpException();

        return ['id' => $id, 'version' => $summary['version'], 'usedOnCount' => $summary['usedOnCount'], 'usedOn' => $this->authorization->isGranted('page.read') ? $summary['usedOn'] : []];
    }

    public function change(string $id, string $action, array $body): array
    {
        $this->permit('content.delete');

        if ('delete' === $action && !$this->authorization->isGranted('IS_AUTHENTICATED_FULLY')) {
            throw new Rejected(Rejection::PasswordConfirmationRequired);
        }
        EditorInput::id($id, 'id');
        EditorInput::members($body, ['version']);
        $version = EditorInput::version($body['version'] ?? null, 'version');

        return $this->scope->run('nav:main', fn (): array => $this->lock->run(function () use ($id, $action, $version): array {
            $record = $this->record($id);

            if ($version !== (int) $record['version']) {
                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => (int) $record['version']]);
            }
            $trashed = EditorReads::flag($record['trashed']);

            if (('trash' === $action && $trashed) || ('restore' === $action && !$trashed)) {
                return ['id' => $id, 'changed' => false, 'reason' => 'trash' === $action ? 'already_trashed' : 'not_trashed'];
            }
            $usage = $this->authorization->isGranted('content.read') ? $this->check($id) : ['usedOnCount' => 0, 'usedOn' => []];
            unset($usage['id'], $usage['version']);

            if ('delete' === $action) {
                $this->store->purge($id, $version);
            } else {
                $this->db->executeStatement('UPDATE content SET trashed = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?', ['trash' === $action, $this->clock->now()->setTimezone(new \DateTimeZone('UTC')), $id, $version], [Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::STRING, Types::INTEGER]);

                if ('restore' === $action) {
                    $this->db->executeStatement("UPDATE content_language_state SET state = 'draft', published_snapshot_id = NULL, publish_at = NULL, published_at = NULL, release_plan = NULL, publish_failure = NULL, version = version + 1 WHERE content_id = ? AND state IN ('published','scheduled','draft') AND locale IN (?)", [$id, $this->languages->enabled()], [Types::STRING, ArrayParameterType::STRING]);
                    // Old public page snapshots must not resurrect this placement when another page publishes it.
                    new ContentSnapshotPlacements($this->db)->remove($id, $this->languages);
                }
                $drafts = new ListDrafts($this->db, $this->clock, $this->languages);

                foreach ($this->db->fetchFirstColumn('SELECT page_id FROM page_content WHERE content_id = ?', [$id], [Types::STRING]) as $pageId) {
                    $drafts->page((string) $pageId);
                }
            }

            return ['id' => $id, 'changed' => true, 'reason' => null, ...$usage];
        }));
    }

    public function bulk(array $body): array
    {
        $this->permit('content.read');
        EditorInput::members($body, ['action', 'items']);
        $action = $body['action'] ?? null;
        $items = $body['items'] ?? null;

        if (!is_string($action) || !in_array($action, ['trash', 'restore', 'delete'], true) || !is_array($items) || !array_is_list($items) || [] === $items || count($items) > 100) {
            EditorInput::fail('items', 'invalid');
        }
        $selected = [];

        foreach ($items as $item) {
            if (!is_array($item)) {
                EditorInput::fail('items', 'invalid');
            }
            EditorInput::members($item, ['id', 'version']);
            $id = EditorInput::id($item['id'] ?? null, 'items.id');

            if (isset($selected[$id])) {
                EditorInput::fail('items', 'duplicate');
            }
            $selected[$id] = EditorInput::version($item['version'] ?? null, 'items.version');
        }
        $results = [];

        foreach ($selected as $id => $version) {
            try {
                $results[] = $this->change($id, $action, ['version' => $version]);
            } catch (AccessDeniedException) {
                $results[] = ['id' => $id, 'changed' => false, 'reason' => 'forbidden'];
            } catch (NotFoundHttpException) {
                $results[] = ['id' => $id, 'changed' => false, 'reason' => 'not_found'];
            } catch (Rejected $error) {
                $results[] = ['id' => $id, 'changed' => false, 'reason' => $error->reason->value, ...$error->members];
            } finally {
                $manager = $this->managers->getManager();

                if ($manager instanceof EntityManagerInterface && !$manager->isOpen()) {
                    $this->managers->resetManager();
                }
            }
        }

        return $results;
    }

    /** @return list<string> */
    private function groups(string $json): array
    {
        $groups = json_decode($json, true, 8, JSON_THROW_ON_ERROR);

        if (!is_array($groups) || !array_is_list($groups) || count(array_filter($groups, is_string(...))) !== count($groups)) {
            throw new \LogicException('Access groups must be strings.');
        }

        return array_values(array_map(strval(...), $groups));
    }

    /** @return array<string,mixed> */
    private function record(string $id): array
    {
        $record = $this->db->fetchAssociative('SELECT * FROM content WHERE id = ?', [$id], [Types::STRING]);

        return false === $record ? throw new NotFoundHttpException() : $record;
    }

    /** @param array<string,mixed> $record */
    private function conflict(array $record): never
    {
        throw new Rejected(Rejection::VersionConflict, members: ['conflicts' => [['scope' => 'content', 'contentId' => (string) $record['id'], 'name' => (string) $record['name'], 'currentVersion' => (int) $record['version']]]]);
    }
    private function permit(string $permission): void
    {
        $this->model->requireV4();

        if (!$this->authorization->isGranted($permission)) {
            throw new AccessDeniedException();
        }
    }
}
