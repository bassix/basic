<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\Snapshot;
use App\Core\Shared\Application\PermissionRoles;
use App\Core\Shared\Application\SiteLanguages;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** A read of the same working copies the requested publication will make public. */
final readonly class PublicationCheck
{
    public function __construct(private BlogRepository $blog, private LanguageStateStore $states, private PublicationImages $images, private PermissionRoles $roles, private SiteLanguages $languages)
    {
    }

    /** @return array{references: list<array<string, mixed>>, releasableBy: list<string>, limit: int, truncated: bool} */
    public function forContent(string $id, ?string $locale = null): array
    {
        try {
            BlogContent::uuid($id);
        } catch (\InvalidArgumentException) {
            throw new NotFoundHttpException();
        }
        $post = $this->blog->post($id) ?? throw new NotFoundHttpException();
        $translations = $this->blog->postTranslations($id);

        if (null !== $locale && (!$this->languages->allows($locale) || !in_array($locale, array_column($translations, 'locale'), true))) {
            throw new NotFoundHttpException();
        }
        $stored = $this->states->states($id);
        $uses = [];

        foreach ($translations as $t) {
            if (null !== $locale && $t->locale !== $locale) {
                continue;
            }
            $state = $stored[$t->locale] ?? null;

            if ([] !== $stored && null === $locale && !in_array($state?->status, [LanguageStatus::Draft, LanguageStatus::Scheduled], true)) {
                continue;
            }
            $draft = null === $state?->draftSnapshotId ? null : $this->states->snapshot($state->draftSnapshotId);
            $source = $draft instanceof Snapshot ? new Post($post->id, $post->categoryIds, teaserMediaId: $draft->teaserMediaId, kind: $post->kind) : $post;

            foreach ($this->images->uses($source, [$draft?->translation() ?? $t], $draft?->blockObjects()) as $image => $places) {
                $uses[$image] = [...($uses[$image] ?? []), ...$places];
            }
        }

        return $this->images->describe($uses) + ['releasableBy' => $this->roles->forAction('media.publish'), 'limit' => 200];
    }
}
