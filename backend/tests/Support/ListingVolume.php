<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Infrastructure\Persistence\PublicationDrafts;
use Doctrine\DBAL\Connection;
use Symfony\Component\Uid\Uuid;

/** Test-only listing: 1,000 members, seven languages, one reusable body, inside the main menu root. */
final class ListingVolume
{
    public static function load(Connection $db): void
    {
        $listing = Uuid::v7()->toRfc4122();
        $body = Uuid::v7()->toRfc4122();
        $offset = (int) $db->fetchOne('SELECT MAX(rgt) FROM tree_node WHERE tree_key = ?', ['nav:main']);
        $tag = Uuid::v7()->toRfc4122();
        $db->insert('blog_term', ['id' => $tag, 'kind' => 'tag', 'node_id' => null, 'sort_order' => 0, 'trashed' => false], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);

        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            $db->insert('blog_term_translation', ['id' => Uuid::v7()->toRfc4122(), 'term_id' => $tag, 'kind' => 'tag', 'locale' => $locale, 'parent_scope' => '', 'name' => 'Volume topic', 'slug' => 'volume-topic']);
        }
        $db->insert('content', ['id' => $body, 'name' => 'PRIVATE-LISTING-BODY', 'search_name' => 'private-listing-body', 'type' => 'section', 'updated_at' => '2026-01-01 00:00:00']);
        $rows = [];
        $bodySnapshots = [];
        $block = Uuid::v7()->toRfc4122();
        $db->insert('content_block', ['block_id' => $block, 'content_id' => $body, 'position' => 0, 'type' => 'text', 'type_version' => 1, 'shared' => '[]', 'omitted_in' => '[]']);

        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            $snapshot = Uuid::v7()->toRfc4122();
            $bodySnapshots[$locale] = $snapshot;
            $blocks = [['id' => $block, 'type' => 'text', 'version' => 1, 'shared' => [], 'translations' => [$locale => ['body' => 'Public listing body']], 'omittedIn' => []]];
            $db->insert('content_block_text', ['block_id' => $block, 'locale' => $locale, 'fields' => '{"body":"Public listing body"}']);
            $db->insert('content_snapshot', ['id' => $snapshot, 'content_id' => $body, 'locale' => $locale, 'kind' => 'published', 'blocks' => PublicationDrafts::json($blocks), 'title' => '', 'slug' => '', 'excerpt' => '', 'body_markdown' => '', 'noindex' => false, 'nofollow' => false, 'digest' => hash('sha256', $snapshot), 'created_at' => '2026-01-01 00:00:00'], ['noindex' => \Doctrine\DBAL\Types\Types::BOOLEAN, 'nofollow' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
            $db->insert('content_language_state', ['content_id' => $body, 'locale' => $locale, 'state' => 'published', 'published_snapshot_id' => $snapshot, 'draft_snapshot_id' => $snapshot, 'version' => 1]);
        }

        $postIds = [];

        for ($i = 0; $i <= 1000; ++$i) {
            $id = 0 === $i ? $listing : Uuid::v7()->toRfc4122();
            $slug = 0 === $i ? 'performance-listing' : 'post-' . $i;
            $rows['tree_node'][] = ['id' => $id, 'tree_key' => 'nav:main', 'parent_id' => 0 === $i ? null : $listing, 'sort_order' => $i, 'lft' => $offset + (0 === $i ? 1 : $i * 2), 'rgt' => $offset + (0 === $i ? 2002 : $i * 2 + 1), 'depth' => 0 === $i ? 0 : 1];
            $rows['navigation_entry'][] = ['id' => $id, 'labels' => '{"en":"Listing fixture"}', 'target_type' => 'managed', 'target_value' => $id, 'visible' => 0 === $i, 'new_tab' => false];
            $rows['page'][] = ['id' => $id, 'node_id' => $id, 'type' => 0 === $i ? 'listing' : 'post', 'listing_type' => 0 === $i ? 'blog' : null, 'members' => '[]', 'published_at' => 0 === $i ? null : '2026-01-01 00:00:00', 'updated_at' => '2026-01-01 00:00:00'];

            if ($i > 0) {
                $postIds[] = $id;
                $rows['page_tag'][] = ['page_id' => $id, 'term_id' => $tag];
                $rows['page_content'][] = ['page_id' => $id, 'content_id' => $body, 'zone' => 'main', 'position' => 0];
            }

            foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
                $path = (0 === $i ? '' : 'performance-listing/') . $slug;
                $snapshot = Uuid::v7()->toRfc4122();
                $fields = ['title' => 'Listing fixture ' . $i, 'excerpt' => 'Public listing teaser', 'seoTitle' => '', 'metaDescription' => '', 'noindex' => false, 'nofollow' => false, 'teaserMediaId' => null, 'publishedAt' => 0 === $i ? null : '2026-01-01T00:00:00+00:00'];
                $rows['page_translation'][] = ['page_id' => $id, 'locale' => $locale, 'title' => $fields['title'], 'slug' => $slug, 'slug_automatic' => false, 'excerpt' => $fields['excerpt'], 'seo_title' => '', 'meta_description' => '', 'noindex' => false, 'nofollow' => false, 'search_text' => $fields['title']];
                $rows['page_path'][] = ['page_id' => $id, 'locale' => $locale, 'path' => $path, 'path_key' => hash('sha256', $path), 'current' => true];
                $rows['page_snapshot'][] = ['id' => $snapshot, 'page_id' => $id, 'locale' => $locale, 'kind' => 'published', 'fields' => PublicationDrafts::json($fields), 'contents' => 0 === $i ? '[]' : PublicationDrafts::json([['contentId' => $body, 'zone' => 'main', 'position' => 0, 'snapshotId' => $bodySnapshots[$locale]]]), 'digest' => hash('sha256', $id . $locale), 'created_at' => '2026-01-01 00:00:00'];

                if ($i > 0) {
                    $rows['page_public_content'][] = ['page_id' => $id, 'locale' => $locale, 'content_id' => $body];
                }
                $rows['page_language_state'][] = ['page_id' => $id, 'locale' => $locale, 'state' => 'published', 'published_snapshot_id' => $snapshot, 'draft_snapshot_id' => $snapshot, 'version' => 1];
            }

            if (0 === $i % 50 || 1000 === $i) {
                foreach ($rows as $table => $records) {
                    PublicationVolume::insert($db, $table, $records);
                }
                unset($records);
                $rows = [];
            }
        }

        $db->update('page', ['members' => PublicationDrafts::json($postIds)], ['id' => $listing]);
    }
}
