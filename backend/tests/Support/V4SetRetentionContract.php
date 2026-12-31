<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Application\PageReader;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\V4SetRecords;
use Doctrine\DBAL\Connection;
use Doctrine\Persistence\ManagerRegistry;
use PHPUnit\Framework\Attributes\DataProvider;

/** A completed replacement can still own the live predecessor until the new identity is public. */
trait V4SetRetentionContract
{
    /** @return iterable<string, array{string}> */
    public static function unavailableV4Successors(): iterable
    {
        yield 'draft' => ['draft'];

        yield 'scheduled' => ['scheduled'];

        yield 'outside visibility window' => ['hidden'];
    }

    #[DataProvider('unavailableV4Successors')]
    public function testV4UnavailableSuccessorRetainsDurablePredecessorThroughFailureAndCutover(string $state): void
    {
        $this->stagingSet(false);
        self::assertSame('loaded', $this->load(false));
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $set = DemoSet::read($this->directory, 'mini');
        $ownership = new V4SetRecords($db);
        $old = $this->pageIdentity('retired');
        $oldRecords = $ownership->read($set);
        $contentId = (string) $db->fetchOne('SELECT content_id FROM page_content WHERE page_id = ?', [$old['id']]);
        $child = $this->foreignPage($old['entry']);
        $public = $c->get(PageReader::class)->byPath('en', 'retired');
        self::assertNotNull($public);
        $this->stagingSet(true);
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['contents'][1]['status'] = 'draft' === $state ? 'draft' : 'published';
        $manifest['contents'][1]['daysAgo'] = 'scheduled' === $state ? -1 : 1;

        if ('hidden' === $state) {
            $manifest['contents'][1]['visibleFromDays'] = 1;
        }
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $failure = $c->get(SetLoadFailure::class);
        // This failure is after pruning, so a retry must recover ownership from the database, not memory.
        $failure->arm($this->stageMatcher('receipt'));

        try {
            $this->load(true);
            self::fail('The replacement must reach its final receipt write.');
        } catch (\RuntimeException $error) {
            self::assertInstanceOf(\LogicException::class, $error->getPrevious());
        } finally {
            $failure->disarm();
            $c->get(ManagerRegistry::class)->resetManager();
        }

        for ($attempt = 0; $attempt < 3; ++$attempt) {
            self::assertSame($old['id'], $this->publicPageId('retired'));
            self::assertEquals($public?->contents, $c->get(PageReader::class)->byPath('en', 'retired')?->contents);
            self::assertSame($child['id'], $this->publicPageId('retired/foreign'));
            self::assertSame($old['entry'], $db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$child['entry']]));
            $this->assertStoredPageReference($contentId, $this->pageIdentity('about')['id']);
            self::assertContains($old['id'], $ownership->read($set));
            self::assertContains($old['entry'], $ownership->read($set));
            self::assertContains($contentId, $ownership->read($set));
            self::assertSame('replaced', $this->load(true));
        }
        // Both identities have the same slug; the ownership key, not row ordering, identifies the successor.
        $records = $ownership->read($set);
        $successorId = $records[$ownership->key($set, 'p', 'added')];
        self::assertNotSame($old['id'], $successorId);
        self::assertSame($oldRecords[$ownership->key($set, 'p', 'retired')], $old['id']);
        $manifest['contents'][1]['status'] = 'published';
        $manifest['contents'][1]['daysAgo'] = 1;
        unset($manifest['contents'][1]['visibleFromDays']);
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('replaced', $this->load(true));
        self::assertSame($successorId, $this->publicPageId('retired'));
        self::assertFalse($db->fetchOne('SELECT id FROM page WHERE id = ?', [$old['id']]));
        self::assertFalse($db->fetchOne('SELECT id FROM content WHERE id = ?', [$contentId]));
        self::assertNotContains($old['id'], $ownership->read($set));
        self::assertSame($child['id'], $this->publicPageId('foreign'));
        self::assertNull($db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$child['entry']]));
        self::assertSame('replaced', $this->load(true));
        self::assertSame($successorId, $this->publicPageId('retired'));
    }
}
