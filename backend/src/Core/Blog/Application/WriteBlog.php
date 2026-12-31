<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\LanguageTransitions;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Snapshot;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\PageContentLifecycle;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

/** Validate the entire replacement before persistence; omitted memberships preserve existing choices. */
final readonly class WriteBlog
{
    public function __construct(private BlogRepository $blog, private Transaction $transaction, private MediaWriteLock $lock, private Clock $clock, private AuthorizationCheckerInterface $authorization, private PublicationMediaReadiness $mediaReadiness, private PageContentLifecycle $pages, private CreateTags $newTags, private BlockValidator $blockValidator, private BlockStore $blockStore, private LanguageStateStore $states, private LanguageSnapshots $snapshots, private ChangeLanguageState $transitions, private ReleasePublicationMedia $releaseMedia, private PublicationImages $publicationImages, private ?PublicPostAddresses $addresses = null, private ?\App\Core\Shared\Application\ModuleGate $modules = null, private LocalizedValues $localized = new LocalizedValues(), private ?PostPublication $publication = null)
    {
    }

    /** @param array<array-key, mixed> $body */
    public function save(?string $id, array $body, bool $storedCopy = false, bool $fromStructure = false): string
    {
        $existing = null !== $id;
        $id ??= Uuid::v7()->toRfc4122();

        try {
            BlogContent::uuid($id);
        } catch (\InvalidArgumentException) {
            throw new NotFoundHttpException();
        }

        return $this->pages->run(fn (): string => $this->lock->run(function () use ($id, $body, $existing, $storedCopy, $fromStructure): string {
            try {
                $previous = $existing ? $this->blog->post($id) : null;

                if ($existing && !$previous instanceof Post) {
                    throw new NotFoundHttpException();
                }
                $allowed = ['categoryIds', 'tagIds', 'status', 'publishedAt', 'teaserMediaId', 'translations', 'kind', 'newTags', 'listingId', 'blocks', 'visibleFrom', 'visibleUntil'];

                if ($existing) {
                    $allowed[] = 'version';
                    $allowed[] = 'releaseMedia';
                }
                $this->members($body, $allowed);

                if (array_key_exists('releaseMedia', $body) && 'published' !== ($body['status'] ?? null)) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'releaseMedia', 'code' => 'unexpected']]);
                }
                $kind = \array_key_exists('kind', $body) ? $this->text($body, 'kind') : ($previous->kind ?? 'post');

                if (false === $this->modules?->isActive(ModuleRegistry::BLOG) && ('page' !== $kind
                    || [] !== ($body['newTags'] ?? [])
                    || (\array_key_exists('categoryIds', $body) && $body['categoryIds'] !== ($previous->categoryIds ?? []))
                    || (\array_key_exists('tagIds', $body) && $body['tagIds'] !== ($previous->tagIds ?? [])))) {
                    throw new NotFoundHttpException();
                }

                if ($previous instanceof Post && $kind !== $previous->kind) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'kind', 'code' => 'immutable', 'message' => 'You cannot change the type of saved content']]);
                }
                $expectedVersion = null;

                if ($previous instanceof Post) {
                    $expectedVersion = $body['version'] ?? null;

                    if (!\is_int($expectedVersion) || $expectedVersion < 1) {
                        $this->invalid();
                    }

                    if ($expectedVersion !== $previous->version) {
                        throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $previous->version]);
                    }
                }

                if (true === $previous?->trashed) {
                    throw new Rejected(Rejection::StateConflict);
                }
                // Omitted `blocks` keeps the stored ones; a list replaces them (pages only, R-32-01). A page of blocks has an empty Markdown body (R-32-06).
                $blocks = \array_key_exists('blocks', $body) ? $this->blockValidator->validate($id, $kind, $body['blocks'], writing: !$storedCopy) : null;
                $hasBlocks = null === $blocks ? $existing && [] !== $this->blockStore->find($id) : [] !== $blocks;
                $rows = $body['translations'] ?? null;

                if (!\is_array($rows) || !array_is_list($rows) || [] === $rows || \count($rows) > 7) {
                    $this->invalid();
                }

                $stored = $existing ? $this->blog->postTranslations($id) : [];
                $captions = array_column($stored, 'teaserCaption', 'locale');
                $incoming = $rows;

                if (!$storedCopy) {
                    $rows = array_filter($rows, fn ($row): bool => \is_array($row) && \is_string($row['locale'] ?? null) && $this->localized->editable($row['locale']));
                }

                // A page needs blocks or a Markdown body (R-32-06): the refusal names the block list, not the whole request.
                if ('page' === $kind && !$hasBlocks) {
                    foreach ($rows as $row) {
                        if (\is_array($row) && \is_string($row['bodyMarkdown'] ?? null) && '' === trim($row['bodyMarkdown'])) {
                            throw new Rejected(Rejection::Validation, violations: [['field' => 'blocks', 'code' => 'required']]);
                        }
                    }
                }
                $translations = [];
                $locales = [];

                foreach ($rows as $row) {
                    if (!\is_array($row)) {
                        $this->invalid();
                    }
                    $this->members($row, ['locale', 'title', 'slug', 'excerpt', 'bodyMarkdown', 'seoTitle', 'metaDescription', 'teaserCaption', 'noindex', 'nofollow']);
                    $locale = $this->text($row, 'locale');
                    $slug = $this->text($row, 'slug');
                    BlogContent::translation($locale, $slug);

                    if (\in_array($locale, $locales, true) || $this->blog->slugUsed('posts', $locale, $slug, $id)) {
                        $this->invalid();
                    }
                    $locales[] = $locale;

                    $caption = array_key_exists('teaserCaption', $row) ? $this->optionalText($row, 'teaserCaption') : ($captions[$locale] ?? null);
                    $translations[] = new PostTranslation(Uuid::v7()->toRfc4122(), $id, $locale, $this->text($row, 'title'), $slug, $this->text($row, 'excerpt'), $this->text($row, 'bodyMarkdown'), $this->optionalText($row, 'seoTitle'), $this->optionalText($row, 'metaDescription'), $this->flag($row, 'noindex'), $this->flag($row, 'nofollow'), $hasBlocks, $caption);
                }
                $categories = $this->ids(\array_key_exists('categoryIds', $body) ? $body['categoryIds'] : ($previous->categoryIds ?? []), TaxonomyType::Category, 20, $previous->categoryIds ?? []);
                $tags = $this->ids(\array_key_exists('tagIds', $body) ? $body['tagIds'] : ($previous->tagIds ?? []), TaxonomyType::Tag, 100, $previous->tagIds ?? []);
                $names = $this->newTags->names($body['newTags'] ?? [], max(0, 100 - \count($tags)));
                $planned = $this->newTags->plan($names);
                $tags = array_values(array_unique([...$tags, ...$planned['ids']]));

                if (\count($tags) > 100) {
                    $this->invalid();
                }
                // A content with language states (R-32-30) is published per language; its post-level status is derived and the body's status is ignored.
                $states = $existing ? $this->states->states($id) : [];
                $managed = [] !== $states;

                if ($managed && array_key_exists('releaseMedia', $body)) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'releaseMedia', 'code' => 'unexpected']]);
                }
                $releaseMedia = array_key_exists('releaseMedia', $body) ? $this->releaseMedia->input($body['releaseMedia']) : [];
                // The names the publish dialog showed for these media; a schedule keeps them in its plan (#2596).
                $releaseNames = array_key_exists('releaseMedia', $body) ? $this->releaseMedia->names($body['releaseMedia']) : [];
                $at = $this->optionalText($body, 'publishedAt');

                if (null !== $at && (1 !== preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/D', $at) || false === strtotime($at))) {
                    $this->invalid();
                }
                $publishedAt = null === $at ? null : new \DateTimeImmutable($at);

                if (null !== $at && false !== \DateTimeImmutable::getLastErrors()) {
                    $this->invalid();
                }
                $publishedAt = $publishedAt?->setTimezone(new \DateTimeZone('UTC'));
                [$visibleFrom, $visibleUntil] = VisibilityPeriodInput::read($body, $previous?->visibleFrom, $previous?->visibleUntil);
                $entity = new Post($id, $categories, $managed ? ($previous instanceof Post ? $previous->status : 'draft') : $this->text($body, 'status'), $managed ? $previous?->publishedAt : $publishedAt, $this->optionalText($body, 'teaserMediaId'), ($expectedVersion ?? 0) + 1, $tags, $this->clock->now(), $kind, $visibleFrom, $visibleUntil);

                if (array_key_exists('releaseMedia', $body) && ($managed || 'published' !== $entity->status)) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'releaseMedia', 'code' => 'unexpected']]);
                }

                $publicationChanged = $entity->status !== ($previous->status ?? 'draft') || $entity->publishedAt?->getTimestamp() !== $previous?->publishedAt?->getTimestamp();
                $canPublish = $this->authorization->isGranted('blog.publish');

                if (($entity->visibleFrom?->getTimestamp() !== $previous?->visibleFrom?->getTimestamp() || $entity->visibleUntil?->getTimestamp() !== $previous?->visibleUntil?->getTimestamp() || $publicationChanged) && !$canPublish) {
                    throw new AccessDeniedException();
                }

                // Decide before a media schedule stores the post as a draft. Managed languages publish separately.
                $now = $this->clock->now();
                $publishing = !$managed && $entity->publishesOnSave($previous, $now);
                $scheduledAt = $entity->publishedAt;
                $scheduleMedia = [] !== $releaseMedia && $scheduledAt > $now;

                if ($scheduleMedia && !$managed) {
                    $entity = new Post($entity->id, $entity->categoryIds, 'draft', null, $entity->teaserMediaId, $entity->version, $entity->tagIds, $entity->updatedAt, $entity->kind, $entity->visibleFrom, $entity->visibleUntil);
                }
                $write = fn () => $this->transaction->runWriting(function () use ($previous, $entity, $translations, $expectedVersion, $planned, $blocks, $managed, $incoming, $storedCopy, $locales, $states, $releaseMedia, $releaseNames, $scheduleMedia, $scheduledAt, $stored): void {
                    $kept = [];

                    if (!$storedCopy) {
                        [, $kept] = $this->localized->rows($stored, $incoming, ['title', 'slug', 'excerpt', 'bodyMarkdown', 'seoTitle', 'metaDescription', 'teaserCaption', 'noindex', 'nofollow']);
                        $translations = [...$translations, ...$kept];
                        $locales = [...$locales, ...array_column($kept, 'locale')];
                    }

                    if ([] === $translations) {
                        $this->invalid();
                    }
                    // Only a language that had text and has none now leaves the content; a save never changes the state of any other language.
                    $had = $managed ? array_map(static fn (PostTranslation $row): string => $row->locale, $stored) : [];
                    $vanished = array_values(array_intersect(array_diff($had, $locales), array_keys($states)));

                    foreach ($vanished as $gone) {
                        if (\in_array($states[$gone]->status, [LanguageStatus::Published, LanguageStatus::Scheduled], true)) {
                            throw new Rejected(Rejection::Validation, violations: [['field' => 'translations', 'code' => 'language_in_use']]);
                        }

                        // Removing a language deletes its text and snapshots (R-32-63): the same right as the transition to absent.
                        if (!$this->authorization->isGranted(LanguageTransitions::MANAGE)) {
                            throw new AccessDeniedException();
                        }
                    }
                    $this->pages->fence();
                    $this->pages->remember($entity->id);
                    $this->addresses?->remember($entity->id);

                    if (!$scheduleMedia && !$managed && 'published' === $entity->status) {
                        $references = $this->publicationImages->references($entity, $translations, $blocks)['references'];
                        $this->releaseMedia->apply($releaseMedia, $references, referencedIds: array_keys($this->publicationImages->uses($entity, $translations, $blocks)), names: $releaseNames);

                        $this->mediaReadiness->assertReady($entity, $translations, $blocks, references: $references);
                    }

                    foreach ($planned['created'] as $created) {
                        $this->blog->saveTerm($created['term'], $created['rows']);
                    }
                    // Freeze the old fallback before replacing shared blocks when the status splits.
                    $split = !$managed && $previous instanceof Post && [] !== $kept
                        && ($previous->status !== $entity->status || $previous->publishedAt?->getTimestamp() !== $entity->publishedAt?->getTimestamp() || $scheduleMedia);

                    if ($split) {
                        $this->transitions->initialise($previous, $kept);
                    }
                    $this->blog->savePost($entity, $translations, $expectedVersion);
                    $this->addresses?->claim($entity->id, $translations);

                    if (null !== $blocks) {
                        $this->blockStore->replace($entity->id, $blocks);
                    }

                    if ($split) {
                        $this->transitions->initialise($entity, $this->editableTranslations($translations));
                        $this->states->syncPost($entity->id, $this->clock->now());
                    }

                    if ($managed) {
                        // A language that left the content stays as an `absent` row, so the content never falls back to the legacy model.
                        foreach ($vanished as $gone) {
                            $this->states->deleteLanguage($entity->id, $gone);
                            $this->transitions->removed($entity->id, $gone, $states[$gone]->status);
                            $this->states->save(new LanguageState($entity->id, $gone, LanguageStatus::Absent));
                        }
                        // Saving is "save draft" (R-32-31): the draft snapshots follow the working copy, the public reads do not.
                        $this->snapshots->refresh($entity, $this->editableTranslations($translations));
                    }

                    if ($scheduleMedia) {
                        $references = $this->publicationImages->references($entity, $translations, $blocks)['references'];
                        $this->releaseMedia->apply($releaseMedia, $references, true, referencedIds: array_keys($this->publicationImages->uses($entity, $translations, $blocks)), names: $releaseNames);

                        foreach ($translations as $translation) {
                            if ($this->localized->editable($translation->locale) && (!$managed || in_array($states[$translation->locale]->status ?? null, [LanguageStatus::Draft, LanguageStatus::Scheduled], true))) {
                                $this->transitions->apply($entity, $translation->locale, LanguageStatus::Scheduled, $scheduledAt, null, array_intersect_key($releaseMedia, $this->publicationImages->uses($entity, [$translation], $blocks)), replaceSchedule: true, names: $releaseNames);
                            }
                        }
                    }
                });

                $listing = self::listing($body);
                $publishPlacement = !$fromStructure && $publishing && $canPublish;

                if (null !== $listing && (!$publishPlacement || 'post' !== $kind || !$this->pages->supportsPostPlacement())) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'listingId', 'code' => 'invalid']]);
                }

                $refresh = !$fromStructure && !$managed && !$publishPlacement && 'published' === $entity->status && 'post' === $kind;
                $pageLocales = $refresh ? $this->pages->postPageLocales($id) : [];

                if (($publishPlacement || [] !== $pageLocales) && $this->publication instanceof PostPublication) {
                    $pageTranslations = $canPublish ? $translations : array_values(array_filter($translations, static fn (PostTranslation $row): bool => \in_array($row->locale, $pageLocales, true)));
                    $this->publication->run($entity, $pageTranslations, $listing, $write);
                } else {
                    $write();
                }

                return $id;
            } catch (\InvalidArgumentException $error) {
                throw new Rejected(Rejection::Validation, previous: $error, violations: [['field' => 'blog', 'code' => 'invalid']]);
            }
        }));
    }

    /** Whole-content trash never rewrites language, snapshot, block or placement rows. */
    public function trash(string $id, bool $trashed, int $version, bool $requireUnplaced = false): int
    {
        if (!$this->authorization->isGranted('blog.delete')) {
            throw new AccessDeniedException();
        }

        return $this->pages->run(fn (): int => $this->lock->run(fn (): int => $this->transaction->runWriting(function () use ($id, $trashed, $version, $requireUnplaced): int {
            $post = $this->blog->post($id) ?? throw new NotFoundHttpException();

            if ($post->version !== $version) {
                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $post->version]);
            }

            if ($post->trashed === $trashed) {
                throw new Rejected(Rejection::StateConflict);
            }
            $this->pages->fence();
            $this->checkUnplaced($post, $requireUnplaced ? $version : null);
            $this->pages->remember($id);
            $this->addresses?->remember($id);

            if (!$trashed) {
                $states = $this->states->states($id);
                $translations = $this->blog->postTranslations($id);

                if ([] === $states && 'published' === $post->status) {
                    $this->transitions->initialise($post, array_values(array_filter($translations, fn (PostTranslation $row): bool => !$this->localized->editable($row->locale))));
                }

                foreach ($this->editableTranslations($translations) as $translation) {
                    $state = $states[$translation->locale] ?? new LanguageState($id, $translation->locale, LanguageStatus::Draft);
                    $draft = $this->snapshots->capture($post, $translation, 'draft');
                    $stored = null === $state->draftSnapshotId ? null : $this->states->snapshot($state->draftSnapshotId);

                    if ($stored instanceof Snapshot && $stored->digest === $draft->digest) {
                        $draft = $stored;
                    } else {
                        $this->states->addSnapshot($draft);
                    }
                    $to = LanguageStatus::NotPlanned === $state->status ? LanguageStatus::NotPlanned : LanguageStatus::Draft;
                    $this->states->save($state->with($to, $draft->id, null, null, null));
                    unset($states[$translation->locale]);
                }

                // Preserve missing languages without creating translations or retaining a runnable schedule.
                foreach ($states as $state) {
                    if (!$this->localized->editable($state->locale)) {
                        continue;
                    }
                    $to = LanguageStatus::NotPlanned === $state->status ? LanguageStatus::NotPlanned : LanguageStatus::Absent;
                    $this->states->save($state->with($to, $state->draftSnapshotId, null, null, null));
                }
            }
            $this->blog->trash($post, $trashed, $this->clock->now());

            return $version + 1;
        })));
    }

    public function delete(string $id, ?int $unplacedVersion = null): void
    {
        if (!$this->authorization->isGranted('blog.delete')) {
            throw new AccessDeniedException();
        }
        $this->remove($id, true, $unplacedVersion);
    }

    /** System callers must establish ownership of the record; API operators use delete(). */
    public function removeOwned(string $id): void
    {
        $this->remove($id, false);
    }

    /** @param array<array-key,mixed> $body */
    public static function listing(array $body): ?string
    {
        if (!array_key_exists('listingId', $body)) {
            return null;
        }

        if (!is_string($body['listingId']) || !Uuid::isValid($body['listingId'])) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'listingId', 'code' => 'invalid']]);
        }

        return $body['listingId'];
    }

    /** @return list<string> IDs of images released by this publication. */
    public function publish(string $id, bool $published, mixed $releaseMedia = null, ?string $listingId = null, bool $placementOnly = false): array
    {
        if (!$this->authorization->isGranted('blog.publish')) {
            throw new AccessDeniedException();
        }
        $versions = null === $releaseMedia ? [] : $this->releaseMedia->input($releaseMedia);
        $names = null === $releaseMedia ? [] : $this->releaseMedia->names($releaseMedia);
        $released = [];
        $onRelease = static function (string $imageId) use (&$released): void {
            $released[] = $imageId;
        };
        $this->pages->run(fn () => $this->lock->run(function () use ($id, $published, $versions, $names, $onRelease, $listingId, $placementOnly): void {
            $post = $this->blog->post($id) ?? throw new NotFoundHttpException();

            if ($post->trashed || $this->blog->isTrashed($post->id)) {
                throw new Rejected(Rejection::StateConflict);
            }

            $rows = $this->blog->postTranslations($id);

            if (($placementOnly || null !== $listingId) && ('post' !== $post->kind || !$this->pages->supportsPostPlacement())) {
                throw new Rejected(Rejection::Validation);
            }

            if ($placementOnly && 'published' !== $post->publicationState($this->clock->now())) {
                throw new Rejected(Rejection::StateConflict);
            }
            $write = function () use ($id, $post, $published, $versions, $names, $onRelease, $placementOnly, $rows): void {
                if ($placementOnly) {
                    $this->transaction->runWriting($this->pages->fence(...));

                    return;
                }

                if ([] !== $this->states->states($id)) {
                    // The old all-languages actions on a content with language states: transition only enabled languages.
                    $this->transaction->runWriting(function () use ($post, $published, $versions, $names, $onRelease): void {
                        $this->pages->fence();
                        $states = array_filter($this->states->states($post->id), $this->localized->editable(...), ARRAY_FILTER_USE_KEY);
                        $translations = array_values(array_filter($this->blog->postTranslations($post->id), static fn (PostTranslation $t): bool => in_array($states[$t->locale]->status ?? null, [LanguageStatus::Draft, LanguageStatus::Scheduled], true)));
                        $references = [] === $translations ? [] : $this->publicationImages->references($post, $translations)['references'];
                        $this->releaseMedia->apply($versions, $references, referencedIds: array_keys($this->publicationImages->uses($post, $translations)), names: $names, onRelease: $onRelease);

                        foreach ($states as $locale => $state) {
                            if ($published && \in_array($state->status, [LanguageStatus::Draft, LanguageStatus::Scheduled], true)) {
                                $this->transitions->apply($post, $locale, LanguageStatus::Published, null, null, references: $references, names: $names);
                            } elseif (!$published && \in_array($state->status, [LanguageStatus::Published, LanguageStatus::Scheduled], true)) {
                                $this->transitions->apply($post, $locale, LanguageStatus::Draft, null, null, names: $names);
                            }
                        }
                    });

                    return;
                }
                $translations = $rows;
                $replacement = new Post($id, $post->categoryIds, $published ? 'published' : 'draft', $published ? $this->clock->now() : $post->publishedAt, $post->teaserMediaId, $post->version + 1, $post->tagIds, $this->clock->now(), $post->kind, $post->visibleFrom, $post->visibleUntil);
                $this->transaction->runWriting(function () use ($replacement, $translations, $post, $versions, $names, $onRelease): void {
                    $this->pages->fence();
                    $this->pages->remember($post->id);
                    $this->addresses?->remember($post->id);
                    $enabled = $this->editableTranslations($translations);
                    $disabled = array_values(array_filter($translations, fn (PostTranslation $row): bool => !$this->localized->editable($row->locale)));
                    $references = $this->publicationImages->references($replacement, $enabled)['references'];
                    $this->releaseMedia->apply($versions, $references, referencedIds: array_keys($this->publicationImages->uses($post, $enabled)), names: $names, onRelease: $onRelease);
                    $this->mediaReadiness->assertReady($replacement, $enabled, references: $references);
                    $this->blog->savePost($replacement, $translations, $post->version);

                    if ([] !== $disabled) {
                        $this->transitions->initialise($post, $disabled);
                        $this->transitions->initialise($replacement, $enabled);
                        $this->states->syncPost($post->id, $this->clock->now());
                    }
                });
            };

            if ($published && $this->publication instanceof PostPublication) {
                $this->publication->run($post, $rows, $listingId, $write);
            } else {
                $write();
            }
        }));

        return $released;
    }

    public function assertPlacementVersion(string $id, int $version): void
    {
        $post = $this->blog->post($id) ?? throw new NotFoundHttpException();

        if ($post->trashed || $version !== $post->version || !$this->blog->lockPostVersion($post->id, $version) || [] !== $this->states->states($id)) {
            throw new Rejected(Rejection::VersionConflict);
        }
    }

    /** @param list<PostTranslation> $translations
     * @return list<PostTranslation> */
    private function editableTranslations(array $translations): array
    {
        return array_values(array_filter($translations, fn (PostTranslation $row): bool => $this->localized->editable($row->locale)));
    }

    private function checkUnplaced(Post $post, ?int $version): void
    {
        // Independent language transitions have their own revisions.
        if (null !== $version && ($version !== $post->version || !$this->blog->lockPostVersion($post->id, $version) || [] !== $this->states->states($post->id) || $this->pages->isPlaced($post->id))) {
            throw new Rejected(Rejection::VersionConflict);
        }
    }

    private function remove(string $id, bool $requireTrash, ?int $unplacedVersion = null): void
    {
        $this->pages->run(fn () => $this->lock->run(function () use ($id, $requireTrash, $unplacedVersion): void {
            $post = $this->blog->post($id) ?? throw new NotFoundHttpException();

            if ($requireTrash && !$post->trashed) {
                throw new Rejected(Rejection::StateConflict);
            }
            $write = fn () => $this->transaction->runWriting(function () use ($id, $post, $unplacedVersion): void {
                $this->pages->fence();
                $this->checkUnplaced($post, $unplacedVersion);
                $this->pages->remember($id);
                $this->addresses?->remember($id);
                $this->pages->deleted($id);
                $this->blockStore->replace($id, []);
                $this->states->deleteContent($id);
                $this->blog->deletePost($id);
            });

            // Automatic placement removal runs before the callback. Conditional deletion must see every page.
            if (null === $unplacedVersion && $this->publication instanceof PostPublication && $requireTrash) {
                $this->publication->run($post, [], null, $write, true);
            } else {
                $write();
            }
        }));
    }

    /** @param list<string> $previous
     * @return list<string> */
    private function ids(mixed $raw, TaxonomyType $kind, int $limit, array $previous = []): array
    {
        if (!\is_array($raw) || !array_is_list($raw) || \count($raw) > $limit) {
            $this->invalid();
        }
        $ids = [];

        foreach ($raw as $id) {
            if (!\is_string($id)) {
                $this->invalid();
            }
            BlogContent::uuid($id);
            $term = $this->blog->term($id);

            if (!$term instanceof Term || $term->kind !== $kind || \in_array($id, $ids, true)) {
                $this->invalid();
            }

            if ($term->trashed && !in_array($id, $previous, true)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => $kind->value, 'code' => 'trash']]);
            }
            $ids[] = $id;
        }

        return $ids;
    }

    /** @param array<array-key, mixed> $body
     * @param list<string> $allowed */
    private function members(array $body, array $allowed): void
    {
        if ([] !== array_diff(array_keys($body), $allowed)) {
            $this->invalid();
        }
    }

    /** @param array<array-key, mixed> $body */
    private function text(array $body, string $key): string
    {
        return \is_string($body[$key] ?? null) ? $body[$key] : throw new \InvalidArgumentException('Invalid blog member.');
    }

    /** @param array<array-key, mixed> $body */
    private function optionalText(array $body, string $key): ?string
    {
        return null === ($body[$key] ?? null) ? null : $this->text($body, $key);
    }

    /** @param array<array-key, mixed> $body */
    private function flag(array $body, string $key): bool
    {
        $value = \array_key_exists($key, $body) ? $body[$key] : false;

        return \is_bool($value) ? $value : throw new \InvalidArgumentException('Invalid blog flag.');
    }

    private function invalid(): never
    {
        throw new \InvalidArgumentException('Invalid blog content.');
    }
}
