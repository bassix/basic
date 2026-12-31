<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** The QA ledger owns each item transaction; model IDs are retained in separate fixture receipts. */
final class V4QaVolumePages
{
    /** @var array<string,string> */
    private array $ids = [];

    public function __construct(private readonly Connection $db, private readonly StructureEntries $structure, private readonly ContentStore $contents, private readonly PageStore $pages)
    {
    }

    public function preflight(QaVolumePlan $plan, QaVolumeReadProgress $progress): void
    {
        if (null === $this->structure->revision('nav:main')) {
            throw new \DomainException('QA volume refused: navigation is not initialized.');
        }
        $rows = $plan->inventories();
        $claims = [];

        foreach ($rows['content'] as $index => $row) {
            if ('complete' === $progress->state($row['key'])) {
                continue;
            }

            foreach ($plan->metadata('content', $index + 1) as $locale => $text) {
                $claims[$locale][] = $text['slug'];
            }
        }

        foreach ($claims as $locale => $paths) {
            if (false !== $this->db->fetchOne('SELECT path FROM page_path WHERE locale = ? AND path IN (?)', [$locale, $paths], [Types::STRING, ArrayParameterType::STRING])) {
                throw new \DomainException('QA volume refused: Page route collision.');
            }
        }
    }

    public function load(QaVolumePlan $plan, QaVolumeProgress $progress): void
    {
        $this->preflight($plan, $progress);
        $rows = $plan->inventories();

        foreach ($rows['group'] as $index => $row) {
            if ('complete' === $progress->state($row['key'])) {
                continue;
            }
            $this->structure->run('nav:main', fn () => $progress->database($row['key'], function () use ($row, $index, $plan): void {
                $id = $this->id($row['id']);
                $parent = isset($row['links']['group']) ? $this->id($row['links']['group']) : null;
                $this->structure->createEntry('nav:main', new NavigationEntry($id, $plan->labels('group', $index + 1), 'group', '', false), $parent, null);
                $this->receipt($row['id']);
            }));
        }

        foreach ($rows['content'] as $index => $row) {
            if ('complete' === $progress->state($row['key'])) {
                continue;
            }
            $this->structure->run('nav:main', fn () => $progress->database($row['key'], function () use ($rows, $row, $index, $plan): void {
                $translations = $bodies = [];

                foreach ($plan->metadata('content', $index + 1) as $locale => $text) {
                    $translations[] = new PageTranslation($locale, $text['title'], $text['slug'], false, $text['caption']);
                    $bodies[$locale] = ['body' => $text['body']];
                }

                if ([] === $translations) {
                    throw new \LogicException('QA pages require text.');
                }
                $entry = $rows['navigation'][$index];
                $pageKey = $rows['placement'][$index]['id'];
                $contentId = $this->id($row['id']);
                $pageId = $this->id($pageKey);
                $entryId = $this->id($entry['id']);
                $this->contents->save(new Content($contentId, $translations[0]->title, [new Block($this->id('block:' . $row['id']), 'text', 1, [], $bodies)]), 0);
                $this->structure->createPage('nav:main', $entryId, $pageId, $plan->labels('content', $index + 1), $this->id($entry['links']['group']), null, false);
                $this->pages->save(new Page($pageId, $entryId, $translations, [new PageContent($contentId)]), 0);

                foreach ([$row['id'], $pageKey, $entry['id'], 'block:' . $row['id']] as $key) {
                    $this->receipt($key);
                }
            }));
        }
    }

    private function id(string $key): string
    {
        if (!isset($this->ids[$key])) {
            $stored = $this->db->fetchOne('SELECT id FROM fixture_load WHERE id LIKE ?', [$this->prefix($key) . '%'], [Types::STRING]);
            $this->ids[$key] = is_string($stored) ? substr($stored, -36) : Uuid::v7()->toRfc4122();
        }

        return $this->ids[$key];
    }

    private function prefix(string $key): string
    {
        return 'v4-qa-' . substr(hash('sha256', $key), 0, 16) . '-';
    }

    private function receipt(string $key): void
    {
        $this->db->insert('fixture_load', ['id' => $this->prefix($key) . $this->id($key)], ['id' => Types::STRING]);
    }
}
