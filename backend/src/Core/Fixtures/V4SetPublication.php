<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageTranslation;

/** Publish each tree before its new paths supersede obsolete live addresses.
 * @phpstan-import-type Content from DemoSet
 * @phpstan-import-type Placement from V4SetPages */
final readonly class V4SetPublication
{
    public function __construct(private V4SetPages $placements, private TrustedPageWriter $writer)
    {
    }

    /** @param list<Content> $rows
     * @param list<Placement> $plan
     * @param array<string, string> $pageIds
     * @param array<string, string> $images */
    public function write(
        DemoSet $set,
        array $rows,
        array $plan,
        array $pageIds,
        array $images,
        ?string $home,
        \DateTimeImmutable $now,
        DemoSetProgress $progress,
        string &$context,
    ): void {
        $homePage = null;

        foreach (['nav:main', 'nav:footer'] as $root) {
            $this->placements->publish($root, function () use (
                $set,
                $rows,
                $plan,
                $pageIds,
                $images,
                $home,
                $now,
                $progress,
                $root,
                &$homePage,
                &$context,
            ): void {
                foreach ($rows as $row) {
                    $key = $row['id'];
                    $record = array_find($plan, static fn (array $record): bool => $record['page']?->id === $pageIds[$key]);

                    if (null === $record || $record['root'] !== $root) {
                        continue;
                    }
                    $context = 'set content ' . $key;
                    $progress->start('page ' . $key);
                    $page = $record['page'] ?? throw new \LogicException('Every set page has one placement.');
                    $page = new Page(
                        $page->id,
                        $page->entryId,
                        $page->translations,
                        $page->contents,
                        type: $page->type,
                        visibleFrom: $page->visibleFrom,
                        visibleUntil: $page->visibleUntil,
                        teaserMediaId: $images[$key] ?? null,
                        publishedAt: $page->publishedAt,
                    );
                    $this->placements->save($page);

                    if ('post' === $page->type) {
                        $categories = array_map(static fn (string $key): string => $set->uuid('term', 'categories:' . $key), $row['categories']);
                        $tags = array_map(static fn (string $key): string => $set->uuid('term', 'tags:' . $key), $row['tags']);
                        $this->writer->terms($page->id, $categories, $tags);
                    }

                    foreach ($page->translations as $translation) {
                        $context = 'set content ' . $key . ', language ' . $translation->locale;
                        $scheduled = $page->publishedAt > $now;
                        $state = 'published' === $row['status'] ? ($scheduled ? 'scheduled' : 'published') : 'draft';
                        $this->writer->language($page->id, $translation->locale, $state, $scheduled ? $page->publishedAt : null);
                    }

                    if ($home === $key) {
                        $homePage = $page;
                    }
                }

                foreach ($plan as $record) {
                    if ($root === $record['root'] && 'listing' === $record['page']?->type) {
                        $progress->start('listing publication ' . $record['page']->id);

                        foreach ($record['page']->translations as $translation) {
                            $this->writer->language($record['page']->id, $translation->locale);
                        }
                    }
                }
            });
        }

        if ($homePage instanceof Page) {
            $progress->start('home page address');
            // Moving after publication preserves the original address through the model's path history.
            $translations = array_map(static fn (PageTranslation $text): PageTranslation => new PageTranslation(
                $text->locale,
                $text->title,
                '',
                false,
                $text->excerpt,
                $text->seoTitle,
                $text->metaDescription,
                $text->noindex,
                $text->nofollow,
                $text->eyebrow,
                $text->teaserCaption,
            ), $homePage->translations);
            $this->placements->save(new Page(
                $homePage->id,
                $homePage->entryId,
                $translations,
                $homePage->contents,
                visibleFrom: $homePage->visibleFrom,
                visibleUntil: $homePage->visibleUntil,
                teaserMediaId: $homePage->teaserMediaId,
                publishedAt: $homePage->publishedAt,
            ));
        }
    }
}
