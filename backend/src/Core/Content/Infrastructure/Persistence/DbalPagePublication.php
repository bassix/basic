<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\PagePublication;
use App\Core\Content\Application\PublicationRules;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\PermissionRoles;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\PlannedTime;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** A tree/route fence, Media lock and writing transaction protect every per-language publication. */
final readonly class DbalPagePublication implements PagePublication
{
    private const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
    public function __construct(private Connection $db, private PublicationDrafts $drafts, private PublicationRules $rules, private PublicationMedia $media, private PageWriteScope $scope, private MediaWriteLock $lock, private Clock $clock, private SiteLanguages $languages, private AuthorizationCheckerInterface $authorization, private PermissionRoles $permissions, private TokenStorageInterface $tokens, private ContentModel $model, private PublishedTypes $types, private LoggerInterface $securityLogger, private Transaction $transaction, private SnapshotRetention $retention)
    {
    }

    public function languages(string $id): array
    {
        $this->permit('page.read');
        $page = $this->drafts->page($id, true);
        $translations = $this->drafts->translations($id);
        $placements = $this->drafts->placements($id);
        $stored = $this->states($id);
        $result = [];
        $groups = $this->drafts->blockGroups(array_column($placements, 'contentId'));
        $published = $this->publishedBlocks(array_column($placements, 'contentId'));

        foreach (self::LOCALES as $locale) {
            if (!$this->languages->allows($locale)) {
                continue;
            }
            $state = $stored[$locale] ?? null;
            $status = (string) ($state['state'] ?? (isset($translations[$locale]) ? 'draft' : 'absent'));
            $contents = $this->contents($placements, $locale, $groups);
            $fields = isset($translations[$locale]) ? $this->drafts->fields($page, $translations[$locale]) : null;
            $changed = false;

            if ('published' === $status) {
                if (is_string($state['published_fields'] ?? null) && is_string($state['published_contents'] ?? null)) {
                    $old = json_decode($state['published_contents'], true, 32, JSON_THROW_ON_ERROR);

                    foreach ($old as &$placement) {
                        unset($placement['snapshotId']);
                    }unset($placement);
                    $changed = PublicationDrafts::json($fields) !== PublicationDrafts::json(json_decode($state['published_fields'], true, 32, JSON_THROW_ON_ERROR)) || PublicationDrafts::json($placements) !== PublicationDrafts::json($old);
                }

                foreach ($contents as $contentId => $blocks) {
                    if ($this->contentChanged($contentId, $locale, $blocks, $published)) {
                        $changed = true;
                    }
                }
            }
            $result[] = ['locale' => $locale, 'state' => $status, 'publishFailure' => $state['publish_failure'] ?? null, 'version' => (int) ($state['version'] ?? 0), 'hasTranslation' => isset($translations[$locale]), 'publishAt' => EditorReads::date($state['publish_at'] ?? null), 'publishedAt' => EditorReads::date($state['published_at'] ?? null), 'overdue' => 'scheduled' === $status && PlannedTime::missed(EditorReads::instant($state['publish_at'] ?? null), $this->clock->now()), 'unpublishedChanges' => $changed, 'transitions' => $this->rules->transitions($status), 'blocked' => $this->blocked($page, $contents, $locale)];
        }

        return $result;
    }

    public function check(string $id, ?string $locale = null): array
    {
        $this->permit('page.read', 'content.read');

        return $this->inspect($id, $locale);
    }

    public function checks(array $body): array
    {
        $this->model->requireV4();
        $this->permit('page.read', 'content.read', 'page.write', 'page.publish');
        EditorInput::members($body, ['ids', 'locale']);
        $ids = $body['ids'] ?? null;
        $locale = $body['locale'] ?? null;

        if (!is_string($locale) || !is_array($ids) || !array_is_list($ids) || [] === $ids || count($ids) > 100) {
            EditorInput::fail('ids', 'invalid');
        }
        $this->locale($locale);
        $selected = [];

        foreach ($ids as $value) {
            $id = EditorInput::id($value, 'ids');

            if (isset($selected[$id])) {
                EditorInput::fail('ids', 'duplicate');
            }
            $selected[$id] = true;
        }

        $items = [];

        $available = $this->db->fetchAllKeyValue('SELECT p.id, p.type FROM page p WHERE p.id IN (?) AND p.trashed = FALSE AND ' . $this->types->sql(), [array_keys($selected)], [ArrayParameterType::STRING]);
        $dates = new PostPublicationDate($this->db);

        foreach (array_keys($selected) as $id) {
            if (!isset($available[$id])) {
                $items[] = ['id' => $id, 'reason' => 'not_found'];

                continue;
            }

            try {
                $states = array_column($this->languages($id), null, 'locale');
                $items[] = ['id' => $id, 'language' => $states[$locale] ?? null, 'retainedDate' => 'post' === $available[$id] ? EditorReads::date($dates->retainedDate($id)) : null, 'check' => $this->inspect($id, $locale)];
            } catch (NotFoundHttpException) {
                $items[] = ['id' => $id, 'reason' => 'not_found'];
            } catch (Rejected) {
                $items[] = ['id' => $id, 'reason' => 'check_failed'];
            }
        }

        return $items;
    }

    public function change(string $id, string $locale, array $body): array
    {
        $this->permit('page.write', 'page.read', 'content.read');
        $this->apply($id, $locale, $body, $this->actor());

        return $this->languages($id);
    }

    /** @param array<string,mixed> $item */
    public function publishDraft(string $id, int $version, array $item, PublicationBatch $batch): void
    {
        $this->permit('page.publish', 'page.read', 'page.write', 'content.read');
        $locale = $item['locale'] ?? null;

        if (!is_string($locale)) {
            EditorInput::fail('locale', 'invalid');
        }
        // The compact wire form fits the same JSON depth as other bulk actions.
        $media = $item['releaseMedia'] ?? [];

        if (is_array($media) && !array_is_list($media)) {
            $media = array_map(static fn ($id, $version): array => ['id' => $id, 'version' => $version], array_keys($media), array_values($media));
        }
        $this->apply($id, $locale, [
            'to'            => 'published',
            'revision'      => $item['revision'] ?? null,
            'checkRevision' => $item['checkRevision'] ?? null,
            'releaseMedia'  => $media,
        ], $this->actor(), draftVersion: $version, batch: $batch);
    }

    /** Trusted set replacement may re-plan an existing release; all validation and snapshot writes still apply. */
    public function loadLanguage(string $id, string $locale, string $state, ?\DateTimeImmutable $at): void
    {
        $current = $this->states($id)[$locale] ?? null;

        if ('draft' === $state && (null === $current || 'draft' === $current['state'])) {
            return;
        }
        $body = ['to' => $state, 'revision' => (int) ($current['version'] ?? 0)];

        if (in_array($state, ['published', 'scheduled'], true)) {
            $check = $this->inspect($id, $locale);
            $body['checkRevision'] = $check['checkRevisions'][$locale];
            // A picture without an alt text is not released (#2598): the page goes public and shows nothing in its place,
            // as it does for an editor who publishes without it. Every other state still stops the load.
            $releasable = array_values(array_filter($check['references'], static fn (array $row): bool => 'alt_missing' !== $row['state']));
            $body['releaseMedia'] = array_map(static fn (array $row): array => ['id' => $row['id'], 'version' => $row['version']], $releasable);
        }

        if ($at instanceof \DateTimeImmutable) {
            $body['publishAt'] = $at->format(DATE_ATOM);
        }
        $this->apply($id, $locale, $body, null, true);
    }

    public function promoteDue(): int
    {
        if ('v4' !== $this->model->value) {
            return 0;
        }
        $count = 0;
        // Keep orphans eligible for cleanup, but never let disabled types fill the batch.
        $due = $this->db->fetchAllAssociative(
            'SELECT l.page_id, l.locale FROM page_language_state l LEFT JOIN page p ON p.id = l.page_id
             WHERE l.state = ? AND l.publish_at <= ? AND l.locale IN (?) AND (p.id IS NULL OR ' . $this->types->sql() . ')
             ORDER BY l.publish_at, l.page_id, l.locale LIMIT 100',
            ['scheduled', $this->clock->now()->setTimezone(new \DateTimeZone('UTC')), $this->languages->enabled()],
            [Types::STRING, Types::DATETIME_IMMUTABLE, ArrayParameterType::STRING],
        );

        foreach ($due as $row) {
            $id = (string) $row['page_id'];
            $locale = (string) $row['locale'];
            $node = $this->db->fetchOne('SELECT node_id FROM page WHERE id = ?', [$id]);

            if (!is_string($node)) {
                // An orphan has no shared date to recalculate and must leave the bounded due queue.
                $this->transaction->runWriting(function () use ($id, $locale): void {
                    $changed = $this->db->executeStatement('UPDATE page_language_state SET state = ?, publish_at = NULL, release_plan = NULL, publish_failure = ?, version = version + 1 WHERE page_id = ? AND locale = ? AND state = ? AND publish_at <= ?', ['draft', 'publication_blocked', $id, $locale, 'scheduled', $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))], [Types::STRING, Types::STRING, Types::STRING, Types::STRING, Types::STRING, Types::DATETIME_IMMUTABLE]);

                    if (1 === $changed) {
                        $this->refused($id, $locale, 'publication_blocked');
                    }
                });

                continue;
            }
            $count += $this->scope->forEntry($node, fn (): int => $this->lock->run(fn (): int => $this->promoteScheduled($id, $locale)));
        }

        return $count;
    }

    public function auditWithdrawal(string $id): void
    {
        $actor = $this->actor();

        foreach ($this->states($id) as $locale => $row) {
            if ($this->languages->allows($locale) && in_array($row['state'], ['published', 'scheduled'], true)) {
                $this->audit($id, $locale, $row['state'], 'draft', $actor);
            }
        }
    }

    /** @return array<string, mixed> */
    private function inspect(string $id, ?string $locale): array
    {
        $page = $this->drafts->page($id);
        $this->drafts->translations($id);
        $states = $this->states($id);
        $placements = $this->drafts->placements($id);
        $groups = $this->drafts->blockGroups(array_column($placements, 'contentId'));
        $published = $this->publishedBlocks(array_column($placements, 'contentId'));

        if (null !== $locale) {
            $this->locale($locale);
            $selected = [$locale];
        } else {
            $selected = array_values(array_filter(self::LOCALES, fn (string $language): bool => $this->languages->allows($language) && 'published' === ($states[$language]['state'] ?? null)));
        }
        $uses = $shared = $blocked = $revisions = [];

        foreach ($selected as $language) {
            $contents = $this->contents($placements, $language, $groups);
            $others = $this->shared($id, $contents, $language, $published);

            foreach ($this->media->uses($page, $contents, $language) as $image => $places) {
                $uses[$image] = [...($uses[$image] ?? []), ...$places];
            }

            foreach ($others as $contentId => $row) {
                $shared[$contentId] ??= ['contentId' => $contentId, 'name' => $row['name'], 'pages' => []];

                foreach ($row['pages'] as $other) {
                    $shared[$contentId]['pages'][$other['pageId']] = $other;
                }
            }

            foreach ($this->blocked($page, $contents, $language) as $reason) {
                $blocked[$reason['code']] = $reason;
            }
            $revisions[$language] = $this->fingerprint($page, $placements, $contents, $language, $states[$language] ?? null, $others);
        }

        foreach ($shared as &$sharedRow) {
            $sharedRow['pages'] = array_values($sharedRow['pages']);
        }unset($sharedRow);

        return $this->media->describe($uses) + ['releasableBy' => $this->permissions->forAction('media.publish'), 'limit' => 200, 'sharedContents' => array_values($shared), 'blocked' => array_values($blocked), 'checkRevisions' => $revisions, 'pageVersion' => (int) $page['version'], 'contentVersions' => [] === $placements ? [] : array_map(static fn (array $row): array => ['contentId' => (string) $row['id'], 'version' => (int) $row['version']], $this->db->fetchAllAssociative('SELECT id,version FROM content WHERE id IN (?) ORDER BY id', [array_column($placements, 'contentId')], [ArrayParameterType::STRING]))];
    }

    /** @param array<array-key, mixed> $body */
    private function apply(string $id, string $locale, array $body, ?string $actor, bool $trusted = false, ?int $draftVersion = null, ?PublicationBatch $batch = null): void
    {
        $this->locale($locale);
        EditorInput::members($body, ['to', 'revision', 'publishAt', 'releaseMedia', 'checkRevision']);
        $to = $body['to'] ?? null;
        $revision = $body['revision'] ?? null;

        if (!is_string($to) || !in_array($to, ['absent', 'not_planned', 'draft', 'scheduled', 'published'], true)) {
            EditorInput::fail('to', 'invalid');
        }

        if (!is_int($revision) || $revision < 0) {
            EditorInput::fail('revision', 'invalid');
        }
        $publishing = in_array($to, ['scheduled', 'published'], true);

        if (!$publishing && (array_key_exists('releaseMedia', $body) || array_key_exists('checkRevision', $body))) {
            EditorInput::fail('releaseMedia', 'unexpected');
        }

        if ($publishing && (!is_string($body['checkRevision'] ?? null) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $body['checkRevision']))) {
            EditorInput::fail('checkRevision', 'invalid');
        }
        $at = EditorInput::date($body['publishAt'] ?? null, 'publishAt');

        if ('scheduled' === $to && (!$at instanceof \DateTimeImmutable || $at <= $this->clock->now())) {
            EditorInput::fail('publishAt', 'not_in_future');
        }

        if ('scheduled' !== $to && $at instanceof \DateTimeImmutable) {
            EditorInput::fail('publishAt', 'unexpected');
        }
        $versions = $this->media->input($body['releaseMedia'] ?? [], $trusted);
        $names = $this->media->names($body['releaseMedia'] ?? []);
        $page = $this->drafts->page($id);
        $this->scope->forEntry((string) $page['node_id'], fn () => $this->lock->run(function () use ($id, $locale, $to, $revision, $at, $versions, $names, $body, $actor, $trusted, $draftVersion, $batch): void {
            $page = $this->drafts->page($id);
            $states = $this->states($id);
            $state = $states[$locale] ?? null;
            $translations = $this->drafts->translations($id);
            $from = (string) ($state['state'] ?? (isset($translations[$locale]) ? 'draft' : 'absent'));
            $current = (int) ($state['version'] ?? 0);

            if (null !== $draftVersion && false === $this->db->fetchOne('SELECT p.id FROM page p WHERE p.id = ? AND ' . $this->types->sql(), [$id], [Types::STRING])) {
                throw new NotFoundHttpException();
            }

            if (null !== $draftVersion && $draftVersion !== (int) $page['version']) {
                throw new Rejected(Rejection::VersionConflict);
            }

            if (null !== $draftVersion && 'draft' !== $from) {
                EditorInput::fail('to', 'transition_not_allowed');
            }

            if ($revision !== $current) {
                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $current]);
            }

            // Overwrite used to recreate the row. Retained loader identities need the same future-date replacement,
            // without exposing scheduled -> scheduled or published -> scheduled to editorial callers.
            $replaceSchedule = $trusted && 'scheduled' === $to && in_array($from, ['scheduled', 'published'], true);

            if (!$replaceSchedule && !in_array($to, $this->rules->transitions($from), true)) {
                EditorInput::fail('to', 'transition_not_allowed');
            }

            if (!$trusted) {
                $this->permit($this->rules->action($from, $to));
            }
            $placements = $this->drafts->placements($id);
            $contents = $this->contents($placements, $locale);

            if (in_array($to, ['draft', 'scheduled', 'published'], true) && !isset($translations[$locale])) {
                EditorInput::fail('to', 'no_translation');
            }

            if (in_array($to, ['scheduled', 'published'], true)) {
                $others = $this->shared($id, $contents, $locale);
                $fingerprint = $this->fingerprint($page, $placements, $contents, $locale, $state, $others, $batch);

                if (!hash_equals($fingerprint, (string) $body['checkRevision'])) {
                    throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $current]);
                }
                $blocked = $this->blocked($page, $contents, $locale);
                $uses = $this->media->uses($page, $contents, $locale);

                if ([] !== $blocked) {
                    $this->blockedProblem($uses, $blocked, $others);
                }
                $this->media->release($versions, $uses, $actor ?? 'console:content-loader', validateOnly: 'scheduled' === $to, names: $names);

                if (!$this->media->ready($trusted ? $this->described($uses) : $uses, $locale, 'scheduled' === $to ? array_keys($versions) : [])) {
                    $this->blockedProblem($uses, [], $others);
                }
            }
            $this->write($page, $locale, $to, $at, $current, $contents, $placements, $translations[$locale] ?? null, $actor, array_keys($versions), releaseNames: $names);
            $this->audit($id, $locale, $from, $to, $actor ?? 'console:content-loader');
            $batch?->advance($this->contentVersions(array_keys($contents), $locale));
        }));

    }

    private function promoteScheduled(string $id, string $locale): int
    {
        $state = $this->states($id)[$locale] ?? null;

        if (null === $state || 'scheduled' !== $state['state'] || new \DateTimeImmutable((string) $state['publish_at'], new \DateTimeZone('UTC')) > $this->clock->now()) {
            return 0;
        }
        $plan = json_decode((string) $state['release_plan'], true, 8, JSON_THROW_ON_ERROR);
        $failure = null;

        try {
            return $this->db->transactional(function () use ($id, $locale, $state, $plan): int {
                // A module switched off since selection pauses the schedule, including its release plan.
                if (false === $this->db->fetchOne('SELECT p.id FROM page p WHERE p.id = ? AND ' . $this->types->sql(), [$id], [Types::STRING])) {
                    return 0;
                }
                $trusted = null === ($plan['actor'] ?? null) && true === ($plan['trusted'] ?? false);

                if (!$trusted && (!is_string($plan['actor'] ?? null) || !$this->permissions->allowsAccount($plan['actor'], 'page.publish'))) {
                    throw new AccessDeniedException();
                }
                $page = $this->drafts->page($id);
                $placements = $this->drafts->placements($id);
                $contents = $this->contents($placements, $locale);
                $translations = $this->drafts->translations($id);

                if (!isset($translations[$locale]) || [] !== $this->blocked($page, $contents, $locale)) {
                    throw new Rejected(Rejection::PublicationBlocked);
                }
                $uses = $this->media->uses($page, $contents, $locale);
                $pending = $this->media->describe(array_intersect_key($uses, array_flip($plan['ids'])))['references'];
                $ids = array_column($pending, 'id');

                if ([] !== $ids && !$trusted && !$this->permissions->allowsAccount($plan['actor'], 'media.publish')) {
                    throw new AccessDeniedException();
                }
                // The names are the ones the plan holds: what the person who scheduled was shown, and nothing newer.
                $this->media->release(array_fill_keys($ids, null), $uses, $plan['actor'] ?? 'console:content-loader', scheduled: true, names: $this->media->planned($plan['names'] ?? null, $ids));

                if (!$this->media->ready($trusted ? $this->described($uses) : $uses, $locale)) {
                    throw new Rejected(Rejection::PublicationBlocked);
                }
                $this->write($page, $locale, 'published', null, (int) $state['version'], $contents, $placements, $translations[$locale], $plan['actor'], publishedAt: new \DateTimeImmutable((string) $state['publish_at'], new \DateTimeZone('UTC')));

                $this->audit($id, $locale, 'scheduled', 'published', null);

                return 1;
            });
        } catch (AccessDeniedException) {
            $failure = 'release_not_permitted';
        } catch (Rejected|NotFoundHttpException) {
            $failure = 'publication_blocked';
        }
        new PostPublicationDate($this->db)->transition($id, [$locale]);
        $this->db->update('page_language_state', ['state' => 'draft', 'publish_at' => null, 'release_plan' => null, 'publish_failure' => $failure, 'version' => (int) $state['version'] + 1], ['page_id' => $id, 'locale' => $locale], ['version' => Types::INTEGER]);

        $this->refused($id, $locale, $failure);

        return 0;
    }

    /** @return array<string,array<string,mixed>> */
    private function states(string $id): array
    {
        return array_column($this->db->fetchAllAssociative('SELECT l.*,s.fields AS published_fields,s.contents AS published_contents FROM page_language_state l LEFT JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = l.page_id AND s.locale = l.locale AND s.kind = ? WHERE l.page_id = ?', ['published', $id]), null, 'locale');
    }

    /** @param list<array{contentId:string,zone:string,position:int}> $placements
     * @param array<string,list<array<string,mixed>>>|null $groups
     *
     * @return array<string,list<array<string,mixed>>> */
    private function contents(array $placements, string $locale, ?array $groups = null): array
    {
        $groups ??= $this->drafts->blockGroups(array_column($placements, 'contentId'));
        $result = [];

        foreach ($placements as $row) {
            $result[$row['contentId']] = array_map(static function (array $block) use ($locale): array {
                $block['translations'] = isset($block['translations'][$locale]) ? [$locale => $block['translations'][$locale]] : [];

                return $block;
            }, $groups[$row['contentId']] ?? []);
        }

        return $result;
    }

    /** @param array<string,mixed> $page
     * @param array<string,list<array<string,mixed>>> $contents
     *
     * @return list<array{code:string}> */
    private function blocked(array $page, array $contents, string $locale): array
    {
        $result = [];

        if ('listing' !== $page['type'] && !array_any($contents, fn (array $blocks): bool => $this->drafts->hasContent($blocks, $locale))) {
            $result[] = ['code' => 'needs_content'];
        }

        return $result;
    }

    /** @param list<string> $ids
     * @return array<string,array<string,string>> */
    private function publishedBlocks(array $ids): array
    {
        if ([] === $ids) {
            return [];
        }$result = [];

        foreach ($this->db->fetchAllAssociative('SELECT l.content_id,l.locale,s.blocks FROM content_language_state l JOIN content_snapshot s ON s.id = l.published_snapshot_id AND s.content_id = l.content_id AND s.locale = l.locale AND s.kind = ? WHERE l.content_id IN (?) AND l.state = ?', ['published', $ids, 'published'], [Types::STRING, ArrayParameterType::STRING, Types::STRING]) as $row) {
            $result[(string) $row['content_id']][(string) $row['locale']] = PublicationDrafts::json(json_decode((string) $row['blocks'], true, 32, JSON_THROW_ON_ERROR));
        }

        return $result;
    }

    /** @param list<array<string,mixed>> $blocks
     * @param array<string,array<string,string>>|null $published */
    private function contentChanged(string $id, string $locale, array $blocks, ?array $published = null): bool
    {
        $published ??= $this->publishedBlocks([$id]);

        return !isset($published[$id][$locale]) || PublicationDrafts::json($blocks) !== $published[$id][$locale];
    }

    /** @param array<string,list<array<string,mixed>>> $contents
     * @param array<string,array<string,string>>|null $published
     *
     * @return array<string,array{contentId:string,name:string,pages:list<array{pageId:string,title:string,path:string,publishedLanguages:list<string>}>}> */
    private function shared(string $id, array $contents, string $locale, ?array $published = null): array
    {
        $published ??= $this->publishedBlocks(array_keys($contents));
        $changed = [];

        foreach ($contents as $contentId => $blocks) {
            if ($this->contentChanged($contentId, $locale, $blocks, $published)) {
                $changed[] = $contentId;
            }
        }

        if ([] === $changed) {
            return [];
        }$now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $rows = $this->db->fetchAllAssociative('SELECT pc.content_id,c.name,p.id,s.fields,r.path FROM page_public_content pc JOIN content c ON c.id = pc.content_id JOIN page p ON p.id = pc.page_id JOIN page_language_state l ON l.page_id = p.id AND l.locale = pc.locale AND l.locale = ? AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state JOIN page_path r ON r.page_id = p.id AND r.locale = l.locale AND r.current = ? WHERE pc.content_id IN (?) AND p.id <> ? AND p.trashed = ? AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?) ORDER BY c.id,p.id', [$locale, 'published', true, $changed, $id, false, $now, $now], [Types::STRING, Types::STRING, Types::BOOLEAN, ArrayParameterType::STRING, Types::STRING, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE]);
        $pages = array_values(array_unique(array_map(static fn (array $row): string => (string) $row['id'], $rows)));
        $languages = [];

        if ([] !== $pages) {
            foreach ($this->db->fetchAllAssociative('SELECT page_id,locale FROM page_language_state WHERE page_id IN (?) AND state = ? ORDER BY locale', [$pages, 'published'], [ArrayParameterType::STRING, Types::STRING]) as $row) {
                if ($this->languages->allows((string) $row['locale'])) {
                    $languages[(string) $row['page_id']][] = (string) $row['locale'];
                }
            }
        }
        $result = [];

        foreach ($rows as $row) {
            $contentId = (string) $row['content_id'];
            $fields = json_decode((string) $row['fields'], true, 16, JSON_THROW_ON_ERROR);
            $result[$contentId] ??= ['contentId' => $contentId, 'name' => (string) $row['name'], 'pages' => []];
            $result[$contentId]['pages'][] = ['pageId' => (string) $row['id'], 'title' => (string) $fields['title'], 'path' => '/' . $locale . ('' === $row['path'] ? '' : '/' . $row['path']), 'publishedLanguages' => $languages[(string) $row['id']] ?? []];
        }

        return $result;
    }

    /** @param array<string,mixed> $page
     * @param list<array{contentId:string,zone:string,position:int}> $placements
     * @param array<string,list<array<string,mixed>>> $contents
     * @param array<string,mixed>|null $state
     * @param array<string,mixed> $others */
    private function fingerprint(array $page, array $placements, array $contents, string $locale, ?array $state, array $others, ?PublicationBatch $batch = null): string
    {
        $versions = $this->contentVersions(array_keys($contents), $locale);
        $batch?->baseline($versions, $others);

        return hash('sha256', PublicationDrafts::json([$page['id'], $page['version'], $locale, $state['version'] ?? 0, $placements, $versions, $contents, $others]));
    }

    /**
     * The media the loader of a content set waits for. A picture without an alt text is not among them (#2598): the set
     * page goes public and shows nothing in its place. An editor's publication still waits for every picture.
     *
     * @param array<string,list<array<string,string>>> $uses
     *
     * @return array<string,list<array<string,string>>>
     */
    private function described(array $uses): array
    {
        $undescribed = array_filter($this->media->describe($uses)['references'], static fn (array $row): bool => 'alt_missing' === $row['state']);

        return array_diff_key($uses, array_flip(array_column($undescribed, 'id')));
    }

    /** @param list<string> $ids
     * @return list<array<string,mixed>> */
    private function contentVersions(array $ids, string $locale): array
    {
        if ([] !== $ids) {
            return $this->db->fetchAllAssociative('SELECT c.id,c.version,l.state,l.version AS language_version,l.published_snapshot_id FROM content c LEFT JOIN content_language_state l ON l.content_id = c.id AND l.locale = ? WHERE c.id IN (?) ORDER BY c.id', [$locale, $ids], [Types::STRING, ArrayParameterType::STRING]);
        }

        return [];
    }

    /** @param array<string,list<array<string,string>>> $uses
     * @param list<array{code:string}> $blocked
     * @param array<string,mixed> $shared */
    private function blockedProblem(array $uses, array $blocked, array $shared): never
    {
        throw new Rejected(Rejection::PublicationBlocked, members: ['references' => $this->media->describe($uses)['references'], 'blocked' => $blocked, 'sharedContents' => array_values($shared)]);
    }
    private function locale(string $locale): void
    {
        if (!in_array($locale, self::LOCALES, true) || !$this->languages->allows($locale)) {
            throw new NotFoundHttpException();
        }
    }
    private function permit(string ...$actions): void
    {
        foreach ($actions as $action) {
            if (!$this->authorization->isGranted($action)) {
                throw new AccessDeniedException();
            }
        }
    }
    private function actor(): string
    {
        $id = $this->tokens->getToken()?->getUserIdentifier();

        return is_string($id) && '' !== $id ? $id : throw new AccessDeniedException();
    }

    /** @param array<string,mixed> $page
     * @param array<string,list<array<string,mixed>>> $contents
     * @param list<array{contentId:string,zone:string,position:int}> $placements
     * @param array<string,mixed>|null $translation
     * @param list<string> $releaseIds
     * @param array<string,string> $releaseNames the names a schedule keeps for its media: the ones its author was shown */
    private function write(array $page, string $locale, string $to, ?\DateTimeImmutable $at, int $revision, array $contents, array $placements, ?array $translation, ?string $actor, array $releaseIds = [], ?\DateTimeImmutable $publishedAt = null, array $releaseNames = []): void
    {
        $id = (string) $page['id'];
        $published = null;
        $draft = null;
        $time = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $states = $this->states($id);
        $previous = $states[$locale] ?? null;
        $publishedAt ??= 'published' === ($previous['state'] ?? null) && null !== ($previous['published_at'] ?? null) ? new \DateTimeImmutable((string) $previous['published_at'], new \DateTimeZone('UTC')) : $time;

        // The shared date must reach both snapshots in the same transaction.
        if ('post' === $page['type']) {
            $page['published_at'] = new PostPublicationDate($this->db)->transition(
                $id,
                [$locale],
                'published' === $to ? $publishedAt : null,
                'scheduled' === $to ? $at : null,
            );
        }

        if (null !== $translation && in_array($to, ['draft', 'scheduled', 'published'], true)) {
            foreach ($placements as &$placement) {
                $contentId = $placement['contentId'];
                $blocks = $contents[$contentId];
                $state = $this->db->fetchAssociative('SELECT * FROM content_language_state WHERE content_id = ? AND locale = ?', [$contentId, $locale]);
                $contentDraft = $this->drafts->contentSnapshot($contentId, $locale, 'draft', $blocks, $actor);
                $contentPublished = $state['published_snapshot_id'] ?? null;

                if ('published' === $to) {
                    $contentPublished = $this->drafts->contentSnapshot($contentId, $locale, 'published', $blocks, $actor);
                }
                $this->db->delete('content_language_state', ['content_id' => $contentId, 'locale' => $locale]);
                $this->db->insert('content_language_state', ['content_id' => $contentId, 'locale' => $locale, 'state' => null !== $contentPublished ? 'published' : 'draft', 'draft_snapshot_id' => $contentDraft, 'published_snapshot_id' => $contentPublished, 'version' => (int) ($state['version'] ?? 0) + 1, 'published_at' => 'published' === $to ? $publishedAt : ($state['published_at'] ?? null)], ['version' => Types::INTEGER, 'published_at' => 'published' === $to ? Types::DATETIME_IMMUTABLE : Types::STRING]);

                if ('published' === $to) {
                    $placement['snapshotId'] = $contentPublished;
                }
            }unset($placement);
            $fields = $this->drafts->fields($page, $translation);
            $draft = $this->drafts->pageSnapshot($id, $locale, 'draft', $fields, $placements, $actor);

            if ('published' === $to) {
                $published = $this->drafts->pageSnapshot($id, $locale, 'published', $fields, $placements, $actor);
            }
        }
        $this->db->delete('page_public_content', ['page_id' => $id, 'locale' => $locale]);

        if ('published' === $to) {
            foreach ($placements as $placement) {
                $this->db->insert('page_public_content', ['page_id' => $id, 'locale' => $locale, 'content_id' => $placement['contentId']]);
            }
        }
        $this->db->delete('page_language_state', ['page_id' => $id, 'locale' => $locale]);
        $this->db->insert('page_language_state', ['page_id' => $id, 'locale' => $locale, 'state' => $to, 'draft_snapshot_id' => $draft, 'published_snapshot_id' => $published, 'publish_at' => $at?->setTimezone(new \DateTimeZone('UTC')), 'published_at' => 'published' === $to ? $publishedAt : null, 'version' => $revision + 1, 'release_plan' => 'scheduled' === $to ? PublicationDrafts::json(['actor' => $actor, 'ids' => $releaseIds, 'trusted' => null === $actor] + ([] === $releaseNames ? [] : ['names' => $releaseNames])) : null, 'publish_failure' => null], ['publish_at' => Types::DATETIME_IMMUTABLE, 'published_at' => Types::DATETIME_IMMUTABLE, 'version' => Types::INTEGER]);

        if ('published' === $to) {
            $this->retention->prune($id, $locale, array_keys($contents));
        } elseif (in_array($to, ['absent', 'not_planned'], true)) {
            SnapshotRetention::release($this->db, array_keys($contents), $locale, $to);
        }
    }

    private function audit(string $contentId, string $locale, string $from, string $to, ?string $actorId): void
    {
        $this->transaction->afterCommit(fn () => $this->securityLogger->info('Content language state changed.', [
            'event'     => 'content_language_state', 'result' => 'success', 'actorId' => $actorId ?? 'scheduler',
            'contentId' => $contentId, 'locale' => $locale, 'from' => $from, 'to' => $to,
        ]));
    }

    private function refused(string $contentId, string $locale, string $code): void
    {
        $this->transaction->afterCommit(fn () => $this->securityLogger->warning('Scheduled publication refused.', [
            'event' => 'content_publication_failed', 'contentId' => $contentId, 'locale' => $locale, 'code' => $code,
        ]));
    }
}
