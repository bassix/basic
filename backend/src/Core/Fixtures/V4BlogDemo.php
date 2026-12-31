<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Content\Application\BaseContentSeed;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** The blog reader, terms and media selection stay in BlogDemo; only its content writer changes. */
final readonly class V4BlogDemo
{
    public function __construct(
        private StructureEntries $structure,
        private NavigationSeeder $navigation,
        private ContentStore $contents,
        private PageStore $pages,
        private TrustedPageWriter $writer,
        private Clock $clock,
        private Connection $db,
        private V4PageRows $pageRows,
        private SiteLanguages $languages,
        private V4PostActivity $activity,
    ) {
    }

    public function seed(): void
    {
        if (false !== $this->db->fetchOne('SELECT id FROM page WHERE id = ?', [BaseContentSeed::BLOG], [Types::STRING])) {
            $this->availableListing();

            return;
        }
        $this->navigation->seed();
        $this->seedMissingListing();
        $this->availableListing();
    }

    /** @param list<array{post: Post, translations: list<PostTranslation>, topic?: string}> $records */
    public function load(array $records): void
    {
        $listing = $this->availableListing();
        usort($records, static fn (array $a, array $b): int => $b['post']->publishedAt <=> $a['post']->publishedAt);
        $this->structure->run('nav:main', function () use ($records, $listing): void {
            $pages = $topics = [];

            foreach ($records as $record) {
                $post = $record['post'];
                $pages[$post->id] = $post->id;
                $topics[$post->id] = $record['topic'] ?? 'references';
                $translations = $labels = $bodies = [];

                foreach ($record['translations'] as $text) {
                    if (!$this->languages->allows($text->locale)) {
                        continue;
                    }
                    $translations[] = new PageTranslation($text->locale, $text->title, $text->slug, false, $text->excerpt, teaserCaption: $text->teaserCaption ?? '');
                    $labels[$text->locale] = $text->title;
                    $bodies[$text->locale] = $text->bodyMarkdown;
                }

                if ([] === $translations) {
                    throw new \LogicException('A blog demo post requires text.');
                }
                $contentId = Uuid::v7()->toRfc4122();
                $blocks = array_map(static fn (array $raw): Block => new Block(Uuid::v7()->toRfc4122(), 'text', 1, [], $raw['translations']), FixtureTextBlocks::fromBodies($bodies));
                $this->contents->save(new Content($contentId, mb_substr(array_first($translations)->title, 0, 120), $blocks), 0);
                $entryId = Uuid::v7()->toRfc4122();
                $this->structure->createPage('nav:main', $entryId, $post->id, $labels, (string) $listing['node_id'], null, false);
                $this->pages->save(new Page($post->id, $entryId, $translations, [new PageContent($contentId)], type: 'post', teaserMediaId: $post->teaserMediaId, publishedAt: $post->publishedAt), 0);
                $this->writer->terms($post->id, $post->categoryIds, $post->tagIds);

                if ('published' === $post->status) {
                    $scheduled = $post->publishedAt > $this->clock->now();

                    foreach ($translations as $text) {
                        $this->writer->language($post->id, $text->locale, $scheduled ? 'scheduled' : 'published', $scheduled ? $post->publishedAt : null);
                    }
                }
            }

            // An operator's curated listing stays byte-for-byte as under v3.
            if ([] === json_decode((string) $listing['members'], true, 8, \JSON_THROW_ON_ERROR)) {
                $page = $this->pageRows->read($listing);
                $this->pages->save(new Page($page->id, $page->entryId, $page->translations, $page->contents, $page->version + 1, type: $page->type, visibleFrom: $page->visibleFrom, visibleUntil: $page->visibleUntil, teaserMediaId: $page->teaserMediaId, publishedAt: $page->publishedAt, access: $page->access, accessGroups: $page->accessGroups, listingType: $page->listingType, members: array_map(static fn (array $record): string => $record['post']->id, $records), includeSubListings: $page->includeSubListings), $page->version);

                foreach ($page->translations as $text) {
                    if ('published' === $this->db->fetchOne('SELECT state FROM page_language_state WHERE page_id = ? AND locale = ?', [$listing['id'], $text->locale], [Types::STRING, Types::STRING])) {
                        $this->writer->language((string) $listing['id'], $text->locale);
                    }
                }
            }
            $this->activity->load(BlogDemo::RECEIPT, $pages, $topics);
            $this->db->insert('fixture_load', ['id' => BlogDemo::RECEIPT], ['id' => Types::STRING]);
        });
    }

    /** @return array<string,mixed> */
    public function availableListing(): array
    {
        $listing = $this->db->fetchAssociative('SELECT * FROM page WHERE id = ? AND type = ? AND trashed = ?', [BaseContentSeed::BLOG, 'listing', false], [Types::STRING, Types::STRING, Types::BOOLEAN]);
        $available = false !== $this->db->fetchOne('SELECT page_id FROM page_path WHERE page_id = ? AND path = ? AND current = TRUE', [BaseContentSeed::BLOG, 'blog'], [Types::STRING, Types::STRING]);

        if (false === $listing || !$available) {
            throw new \RuntimeException('The seeded Blog listing is trashed, absent or no longer at blog (renamed or replaced by a set); the blog demo cannot load.');
        }

        return $listing;
    }

    /** The text-only development fixture has navigation but no base listing. Never replace an existing Page or route. */
    private function seedMissingListing(): void
    {
        if (false !== $this->db->fetchOne('SELECT id FROM page WHERE id = ?', [BaseContentSeed::BLOG], [Types::STRING])) {
            return;
        }
        $this->structure->run('nav:main', function (): void {
            $locales = array_values(array_filter(BlogContent::LOCALES, $this->languages->allows(...)));

            if ([] === $locales) {
                throw new \LogicException('A blog demo listing requires text in a supported site language.');
            }
            $labels = array_fill_keys($locales, 'Blog');
            $entry = Uuid::v7()->toRfc4122();
            $this->structure->createPage('nav:main', $entry, BaseContentSeed::BLOG, $labels, null, null);
            $translations = array_map(static fn (string $locale): PageTranslation => new PageTranslation($locale, 'Blog', 'blog'), $locales);
            $page = new Page(BaseContentSeed::BLOG, $entry, $translations, [], type: 'listing', listingType: 'blog');
            $this->pages->save($page, 0);

            foreach ($locales as $locale) {
                $this->writer->language($page->id, $locale);
            }
        });
    }
}
