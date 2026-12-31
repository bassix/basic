<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\ContentModel;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Application\PublicLanguages;
use App\Core\Blog\Application\Upgrade\BackupEvidence;
use App\Core\Blog\Application\Upgrade\ContentUpgrade;
use App\Core\Blog\Application\Upgrade\UpgradeRow;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Presentation\Console\UpgradeContentCommand;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Domain\Block;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\BufferedOutput;

/**
 * #936 package 6 (R-32-70 to R-32-83) on a seeded legacy fixture: nothing is written by a dry run, the conversion
 * keeps `blog_post_translation.body_markdown` byte for byte, one content with invalid UTF-8 aborts alone, a re-run is a
 * no-op, the site keeps rendering Markdown until the commit, and a rollback removes exactly what the command created.
 */
#[Group('critical')]
final class ContentUpgradeTest extends KernelTestCase
{
    private const string PAGE = '0197a1b2-c3d4-7e5f-8a6b-000000000001';
    private const string EMPTY_LANGUAGE = '0197a1b2-c3d4-7e5f-8a6b-000000000002';
    private const string BROKEN = '0197a1b2-c3d4-7e5f-8a6b-000000000003';
    private const string POST = '0197a1b2-c3d4-7e5f-8a6b-000000000004';
    private const string PUBLISHED_WITH_DRAFT_STATE = '0197a1b2-c3d4-7e5f-8a6b-000000000006';
    private const string AUTHORED = '0197a1b2-c3d4-7e5f-8a6b-000000000005';
    private const string TABLES = 'content_block content_block_text content_language_state content_snapshot content_upgrade_item';

    public function testADryRunWritesNothingAndReportsBlocksAndLanguageStates(): void
    {
        $this->legacy();
        $before = $this->counts();
        $hash = $this->bodies();
        $rows = $this->rows(self::getContainer()->get(ContentUpgrade::class)->run(false));
        [$code, $text] = $this->command(dryRun: true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertMatchesRegularExpression('/\d+ content\(s\) would be converted, \d+ unchanged, \d+ not converted\./', $text);

        self::assertSame($before, $this->counts());
        self::assertSame($hash, $this->bodies());
        self::assertSame(['action' => 'convert', 'blocks' => 2, 'languages' => ['de' => 'published', 'en' => 'published']], $this->summary($rows[self::PAGE]));
        self::assertSame(['action' => 'convert', 'blocks' => 1, 'languages' => ['de' => 'draft', 'en' => 'draft']], $this->summary($rows[self::EMPTY_LANGUAGE]));
        self::assertSame(['action' => 'convert', 'blocks' => 0, 'languages' => ['en' => 'scheduled']], $this->summary($rows[self::POST]));

        if ($this->hasBroken()) {
            self::assertSame(UpgradeRow::ABORTED, $rows[self::BROKEN]->action);
            self::assertSame('invalid_utf8: en', $rows[self::BROKEN]->reason);
        }
        self::assertFalse(self::getContainer()->get(ContentModel::class)->isBlocks());
    }

    public function testConversionSplitsAtAHeadingKeepsMarkdownAndAbortsOnlyTheBrokenContent(): void
    {
        $this->legacy();
        $hash = $this->bodies();
        $rows = $this->rows(self::getContainer()->get(ContentUpgrade::class)->run(true));

        self::assertSame($hash, $this->bodies(), 'blog_post_translation.body_markdown is never changed.');
        $blocks = self::getContainer()->get(BlockStore::class)->find(self::PAGE);
        self::assertCount(2, $blocks);
        self::assertSame($this->longBody(), $blocks[0]->texts['en']['body'] . $blocks[1]->texts['en']['body'], 'Nothing is truncated.');
        self::assertStringStartsWith('## Second', $blocks[1]->texts['en']['body'], 'The split is at the heading.');
        self::assertLessThanOrEqual(20000, mb_strlen($blocks[0]->texts['en']['body']));
        self::assertSame(['de', 'en'], $this->locales($blocks[0]), 'One shared block id carries both languages.');

        $empty = self::getContainer()->get(BlockStore::class)->find(self::EMPTY_LANGUAGE);
        self::assertCount(1, $empty);
        self::assertSame(['en'], $this->locales($empty[0]), 'A language with an empty body gets no text.');

        self::assertSame([], self::getContainer()->get(BlockStore::class)->find(self::POST), 'Posts get no blocks.');
        self::assertSame(['en' => 'scheduled'], $this->states(self::POST), 'A scheduled post keeps its time as a scheduled state.');
        $store = self::getContainer()->get(LanguageStateStore::class);
        $draft = $store->states(self::POST)['en']->draftSnapshotId;
        self::assertNotNull($draft);
        self::assertSame('Scheduled caption', $store->snapshot($draft)?->translation()->teaserCaption);
        self::assertSame(['de' => 'published', 'en' => 'published'], $this->states(self::PAGE));
        self::assertSame(2, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM content_snapshot WHERE content_id = ? AND kind = 'published'", [self::PAGE]));

        if ($this->hasBroken()) {
            self::assertSame(UpgradeRow::ABORTED, $rows[self::BROKEN]->action);
            self::assertSame([], self::getContainer()->get(BlockStore::class)->find(self::BROKEN));
            self::assertSame([], $this->states(self::BROKEN), 'The aborted content has no rows at all.');
        }
    }

    public function testARerunIsANoOpAndTheSiteRendersMarkdownUntilTheCommit(): void
    {
        $this->legacy();
        $upgrade = self::getContainer()->get(ContentUpgrade::class);
        $upgrade->run(true);
        $after = $this->dump();

        $rows = $this->rows($upgrade->run(true));
        self::assertSame($after, $this->dump(), 'A second run changes nothing, not even an id.');
        self::assertSame(UpgradeRow::UNCHANGED, $rows[self::PAGE]->action);
        self::assertSame(UpgradeRow::UNCHANGED, $rows[self::POST]->action);

        self::assertSame([], self::getContainer()->get(PublicBlocks::class)->forContent(self::PAGE, 'en'), 'Staged blocks are not public before the commit.');
        $page = self::getContainer()->get(BlogRepository::class)->post(self::PAGE);
        self::assertInstanceOf(Post::class, $page);
        self::assertNull(self::getContainer()->get(PublicLanguages::class)->view($page, 'en')?->snapshot, 'The legacy rows are what visitors see.');

        $upgrade->commit();
        self::assertTrue(self::getContainer()->get(ContentModel::class)->isBlocks());
        self::assertCount(2, self::getContainer()->get(PublicBlocks::class)->forContent(self::PAGE, 'en'));
        self::assertNotNull(self::getContainer()->get(PublicLanguages::class)->view($page, 'en')?->snapshot);
        self::assertSame($after, $this->dump(), 'The commit only flips the setting.');
    }

    public function testAnEditAfterStagingIsPickedUpBeforeTheCommit(): void
    {
        $this->legacy();
        $upgrade = self::getContainer()->get(ContentUpgrade::class);
        $upgrade->run(true);
        $this->db()->executeStatement('UPDATE blog_post_translation SET body_markdown = ? WHERE post_id = ? AND locale = ?', ['Edited after staging.', self::PAGE, 'de']);

        $rows = $this->rows($upgrade->run(true));
        self::assertSame(UpgradeRow::REFRESH, $rows[self::PAGE]->action);
        self::assertSame(UpgradeRow::UNCHANGED, $rows[self::POST]->action);
        $blocks = self::getContainer()->get(BlockStore::class)->find(self::PAGE);
        self::assertSame('Edited after staging.', $blocks[0]->texts['de']['body']);
        self::assertSame(1, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM content_language_state WHERE content_id = ? AND locale = ?', [self::PAGE, 'de']));
    }

    public function testRollbackBeforeTheCommitRemovesOnlyWhatTheCommandCreated(): void
    {
        $this->legacy();
        $authored = self::getContainer()->get(BlockStore::class)->find(self::AUTHORED);
        self::assertCount(1, $authored);
        $upgrade = self::getContainer()->get(ContentUpgrade::class);
        self::assertCount(1, self::getContainer()->get(PublicBlocks::class)->forContent(self::AUTHORED, 'en'), 'Blocks that exist without the upgrade are public before any run.');
        $rows = $this->rows($upgrade->run(true));
        self::assertCount(1, self::getContainer()->get(PublicBlocks::class)->forContent(self::AUTHORED, 'en'), 'And while the rest is staged.');
        self::assertSame(0, $rows[self::AUTHORED]->blocks, 'Authored blocks are kept, not converted again.');
        self::assertSame(['en' => 'published'], $this->states(self::AUTHORED));

        self::assertSame(['rolledBack' => 5, 'kept' => []], $upgrade->rollback());
        self::assertSame([], $this->states(self::PAGE));
        self::assertSame([], self::getContainer()->get(BlockStore::class)->find(self::PAGE));
        self::assertSame([], $this->states(self::AUTHORED));
        self::assertEquals($authored, self::getContainer()->get(BlockStore::class)->find(self::AUTHORED), 'Blocks the command did not create stay.');
        self::assertSame(['content_block' => 1, 'content_block_text' => 1, 'content_language_state' => 0, 'content_snapshot' => 0, 'content_upgrade_item' => 0], $this->counts());
        self::assertFalse(self::getContainer()->get(ContentModel::class)->isBlocks());
    }

    public function testAnEditorsRowsAfterStagingSurviveRollbackAndRefresh(): void
    {
        $this->legacy();
        $upgrade = self::getContainer()->get(ContentUpgrade::class);
        $upgrade->run(true);
        $store = self::getContainer()->get(BlockStore::class);
        $staged = $store->find(self::PAGE);
        $mine = new Block('0197a1b2-c3d4-7e5f-8a6b-0000000000b1', 'text', 1, [], ['en' => ['body' => 'Written by an editor']]);
        $store->replace(self::PAGE, [...$staged, $mine]);
        $states = self::getContainer()->get(LanguageStateStore::class);
        $de = $states->states(self::EMPTY_LANGUAGE)['de'];
        $states->save($de->with($de->status, $de->draftSnapshotId, null, null, null));

        // A changed body is not refreshed over the editor's rows either.
        $this->db()->executeStatement('UPDATE blog_post_translation SET body_markdown = ? WHERE post_id = ? AND locale = ?', ['Changed later', self::PAGE, 'de']);
        $rows = $this->rows($upgrade->run(true));
        self::assertSame(UpgradeRow::REFRESH, $rows[self::PAGE]->action, 'The untouched states are refreshed ...');
        self::assertCount(3, $store->find(self::PAGE), '... the editor\'s block set is not.');

        $result = $upgrade->rollback();
        self::assertEqualsCanonicalizing([self::EMPTY_LANGUAGE, self::PAGE], $result['kept']);
        self::assertCount(3, $store->find(self::PAGE), 'The editor\'s blocks survive the rollback.');
        self::assertSame(['de' => 'draft', 'en' => 'draft'], $this->states(self::EMPTY_LANGUAGE), 'The state the editor touched survives.');
        self::assertSame([], $this->states(self::POST), 'Untouched staged rows are removed.');
        self::assertSame([], $store->find(self::EMPTY_LANGUAGE));
    }

    public function testAnEditorSaveOfStagedStatesKeepsThemHiddenAcrossARerun(): void
    {
        $this->legacy();
        $upgrade = self::getContainer()->get(ContentUpgrade::class);
        $upgrade->run(true);
        $states = self::getContainer()->get(LanguageStateStore::class);
        $de = $states->states(self::PAGE)['de'];
        $states->save($de->with($de->status, $de->draftSnapshotId, $de->publishedSnapshotId, null, $de->publishedAt));
        $this->db()->executeStatement('UPDATE blog_post_translation SET body_markdown = ? WHERE post_id = ? AND locale = ?', ['Saved by an editor', self::PAGE, 'en']);

        $upgrade->run(true);
        $upgrade->run(true);
        self::assertSame(1, (int) $this->db()->fetchOne('SELECT states FROM content_upgrade_item WHERE content_id = ?', [self::PAGE]), 'The staged states stay flagged across runs.');
        $page = self::getContainer()->get(BlogRepository::class)->post(self::PAGE);
        self::assertInstanceOf(Post::class, $page);
        self::assertSame('published', $page->status);
        self::assertNull(self::getContainer()->get(PublicLanguages::class)->view($page, 'en')?->snapshot, 'A published page still renders Markdown before the commit.');

        self::assertContains(self::PAGE, $upgrade->rollback()['kept'], 'What the editor changed is kept on rollback.');
        self::assertSame([], $this->states(self::POST), 'Untouched staged states are gone, the listing is restored.');
    }

    public function testAnEditorSaveOfStagedBlocksKeepsThemHiddenAcrossARerun(): void
    {
        $this->legacy();
        $upgrade = self::getContainer()->get(ContentUpgrade::class);
        $upgrade->run(true);
        $store = self::getContainer()->get(BlockStore::class);
        $store->replace(self::PAGE, [...$store->find(self::PAGE), new Block('0197a1b2-c3d4-7e5f-8a6b-0000000000b2', 'text', 1, [], ['en' => ['body' => 'Written by an editor']])]);
        $this->db()->executeStatement('UPDATE blog_post_translation SET body_markdown = ? WHERE post_id = ? AND locale = ?', ['Saved by an editor', self::PAGE, 'en']);

        $upgrade->run(true);
        $upgrade->run(true);
        self::assertSame(1, (int) $this->db()->fetchOne('SELECT blocks FROM content_upgrade_item WHERE content_id = ?', [self::PAGE]), 'The staged blocks stay flagged across runs.');
        self::assertSame([], self::getContainer()->get(PublicBlocks::class)->forContent(self::PAGE, 'en'), 'Staged blocks are not public before the commit, also after an editor changed them.');
        self::assertContains(self::PAGE, $upgrade->rollback()['kept']);
    }

    public function testRowsThatExistWithoutTheUpgradeRenderExactlyAsBefore(): void
    {
        $this->legacy();
        $c = self::getContainer();
        $post = $c->get(BlogRepository::class)->post(self::PUBLISHED_WITH_DRAFT_STATE);
        self::assertInstanceOf(Post::class, $post);
        self::assertSame(['en'], $c->get(PublicLanguages::class)->of($post), 'A page without state rows is public through the legacy rows.');
        $c->get(LanguageStateStore::class)->save(new \App\Core\Blog\Domain\LanguageState(self::PUBLISHED_WITH_DRAFT_STATE, 'en', \App\Core\Blog\Domain\LanguageStatus::Draft));
        self::assertSame([], $c->get(PublicLanguages::class)->of($post), 'A draft state of v2.1.0 stays hidden under the Markdown pin.');
        self::assertCount(1, $c->get(PublicBlocks::class)->forContent(self::AUTHORED, 'en'), 'A block-only page keeps its blocks.');

        $c->get(ContentUpgrade::class)->run(true);
        self::assertSame([], $c->get(PublicLanguages::class)->of($post), 'Staging does not touch it.');
        self::assertSame(['en' => 'draft'], $this->states(self::PUBLISHED_WITH_DRAFT_STATE));
    }

    public function testACommitIsRefusedWhileAContentIsAborted(): void
    {
        $this->legacy();

        // MariaDB and PostgreSQL cannot hold invalid UTF-8, so no content aborts there and there is nothing to refuse.
        if (!$this->hasBroken()) {
            self::assertSame([], array_filter($this->rows($c = self::getContainer()->get(ContentUpgrade::class)->run(false)), static fn (UpgradeRow $row): bool => UpgradeRow::ABORTED === $row->action));

            return;
        }
        [$code, $text] = $this->command(commit: true, skipBackup: true);
        self::assertSame(Command::FAILURE, $code);
        self::assertStringContainsString('Not committed', $text);
        self::assertStringContainsString('aborted', $text);
        self::assertFalse(self::getContainer()->get(ContentModel::class)->isBlocks());

        [$code] = $this->command(skipBackup: true);
        self::assertSame(Command::FAILURE, $code, 'A staged run with an aborted content exits non-zero.');

        $this->db()->executeStatement('UPDATE blog_post_translation SET body_markdown = ? WHERE post_id = ?', ['Fixed text', self::BROKEN]);
        [$code] = $this->command(commit: true, skipBackup: true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertTrue(self::getContainer()->get(ContentModel::class)->isBlocks());
        self::assertCount(1, self::getContainer()->get(BlockStore::class)->find(self::BROKEN), 'The fixed content was converted before the flip.');
    }

    public function testRollbackAfterTheCommitIsRefusedWithTheRestoreHint(): void
    {
        $this->legacy();
        $upgrade = self::getContainer()->get(ContentUpgrade::class);
        $upgrade->run(true);
        $upgrade->commit();
        $before = $this->dump();

        [$code, $text] = $this->command(rollback: true);
        self::assertSame(Command::FAILURE, $code);
        self::assertStringContainsString('restoring the pre-upgrade backup', $text);
        self::assertStringContainsString('bin/restore.sh', $text);
        self::assertSame($before, $this->dump());

        [$code, $text] = $this->command(skipBackup: true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertStringContainsString('already', $text, 'A re-run after the commit is a no-op.');
        self::assertSame($before, $this->dump());
    }

    public function testTheCommandNeedsAVerifiedBackupToWriteButNotToReport(): void
    {
        $this->legacy();
        self::getContainer()->set(BackupEvidence::class, new class() implements BackupEvidence {
            public function verified(): string
            {
                throw new \App\Core\Blog\Application\Upgrade\BackupRefused('No sqlite backup archive found.');
            }
        });
        $before = $this->counts();

        [$code, $text] = $this->command();
        self::assertSame(Command::FAILURE, $code);
        self::assertStringContainsString('Refused: No sqlite backup archive found.', $text);
        self::assertSame($before, $this->counts());

        [$code] = $this->command(commit: true);
        self::assertSame(Command::FAILURE, $code);
        self::assertFalse(self::getContainer()->get(ContentModel::class)->isBlocks());

        [$code] = $this->command(dryRun: true);
        self::assertSame(Command::SUCCESS, $code);

        [$code, $text] = $this->command(skipBackup: true, json: true);
        self::assertSame($this->hasBroken() ? Command::FAILURE : Command::SUCCESS, $code);
        $report = json_decode($text, true, 8, \JSON_THROW_ON_ERROR);
        self::assertSame('staged', $report['mode']);
        self::assertSame($this->hasBroken() ? 1 : 0, $report['aborted']);
        self::assertGreaterThan($before['content_block'], $this->counts()['content_block']);

        [$code] = $this->command(commit: true, rollback: true);
        self::assertSame(Command::INVALID, $code, 'The three modes exclude each other.');
    }

    /** The legacy installation: a page with a 25,000 character body in two languages, a page with an empty language, a page with invalid UTF-8, a scheduled post and a page that already has authored blocks. */
    private function legacy(): void
    {
        self::bootKernel();
        $c = self::getContainer();
        $c->get(ContentModel::class)->switchTo(ContentModel::MARKDOWN);
        $blog = $c->get(BlogRepository::class);
        $past = new \DateTimeImmutable('2030-01-01 00:00:00', new \DateTimeZone('UTC'));
        $future = new \DateTimeImmutable('2032-01-01 00:00:00', new \DateTimeZone('UTC'));
        $blog->savePost(new Post(self::PAGE, [], 'published', $past, kind: 'page'), [$this->translation(self::PAGE, 'en', $this->longBody()), $this->translation(self::PAGE, 'de', 'Kurzer Text')]);
        $blog->savePost(new Post(self::EMPTY_LANGUAGE, [], 'draft', kind: 'page'), [$this->translation(self::EMPTY_LANGUAGE, 'en', 'English only'), $this->translation(self::EMPTY_LANGUAGE, 'de', '', true)]);

        if ($this->hasBroken()) {
            $blog->savePost(new Post(self::BROKEN, [], 'published', $past, kind: 'page'), [$this->translation(self::BROKEN, 'en', 'Fine')]);
            // Invalid UTF-8 can only be in an old database around the domain object, and only where the engine stores any bytes (SQLite).
            $this->db()->executeStatement('UPDATE blog_post_translation SET body_markdown = ? WHERE post_id = ?', ["Broken \xC3\x28 text", self::BROKEN]);
        }
        $blog->savePost(new Post(self::POST, [], 'published', $future, kind: 'post'), [$this->translation(self::POST, 'en', 'A post body')]);
        $blog->savePost(new Post(self::AUTHORED, [], 'published', $past, kind: 'page'), [$this->translation(self::AUTHORED, 'en', '', true)]);
        $blog->savePost(new Post(self::PUBLISHED_WITH_DRAFT_STATE, [], 'published', $past, kind: 'page'), [$this->translation(self::PUBLISHED_WITH_DRAFT_STATE, 'en', 'Live body')]);
        $c->get(BlockStore::class)->replace(self::AUTHORED, [new Block('0197a1b2-c3d4-7e5f-8a6b-0000000000a1', 'text', 1, [], ['en' => ['body' => 'Authored']])]);
        $c->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
    }

    /** MariaDB and PostgreSQL refuse invalid UTF-8 at the door; only a SQLite database can hold it. */
    private function hasBroken(): bool
    {
        return $this->db()->getDatabasePlatform() instanceof SQLitePlatform;
    }

    private function translation(string $post, string $locale, string $body, bool $optional = false): PostTranslation
    {
        return new PostTranslation('0197a1b2-c3d4-7e5f-8a6b-' . substr(md5($post . $locale), 0, 12), $post, $locale, 'Title ' . $locale, 'slug-' . substr($post, -2) . '-' . $locale, 'Excerpt', $body, bodyOptional: $optional, teaserCaption: self::POST === $post ? 'Scheduled caption' : null);
    }

    private function longBody(): string
    {
        return "# Intro\n\n" . str_repeat('lorem ', 2500) . "\n\n## Second\n\n" . str_repeat('ipsum ', 1500);
    }

    private function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }

    /** @return array<string, int> */
    private function counts(): array
    {
        $counts = [];

        foreach (explode(' ', self::TABLES) as $table) {
            $counts[$table] = (int) $this->db()->fetchOne('SELECT COUNT(*) FROM ' . $table);
        }

        return $counts;
    }

    /** Every row of the new tables, to prove a run changed nothing. */
    private function dump(): string
    {
        $all = [];

        foreach (explode(' ', self::TABLES) as $table) {
            $all[$table] = $this->db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1, 2');
        }

        return hash('sha256', serialize($all));
    }

    private function bodies(): string
    {
        return hash('sha256', serialize($this->db()->fetchAllAssociative('SELECT id, body_markdown FROM blog_post_translation ORDER BY id')));
    }

    /** @param list<UpgradeRow> $rows
     * @return array<string, UpgradeRow> */
    private function rows(array $rows): array
    {
        return array_column(array_map(static fn (UpgradeRow $row): array => [$row->id, $row], $rows), 1, 0);
    }

    /** @return array{action: string, blocks: int, languages: array<string, string>} */
    private function summary(UpgradeRow $row): array
    {
        return ['action' => $row->action, 'blocks' => $row->blocks, 'languages' => $row->languages];
    }

    /** @return list<string> */
    private function locales(Block $block): array
    {
        $locales = array_keys($block->texts);
        sort($locales);

        return $locales;
    }

    /** @return array<string, string> */
    private function states(string $id): array
    {
        return array_column($this->db()->fetchAllAssociative('SELECT locale, state FROM content_language_state WHERE content_id = ? ORDER BY locale', [$id]), 'state', 'locale');
    }

    /** @return array{int, string} */
    private function command(bool $dryRun = false, bool $commit = false, bool $rollback = false, bool $skipBackup = false, bool $json = false): array
    {
        $output = new BufferedOutput();
        $code = (self::getContainer()->get(UpgradeContentCommand::class))($output, $dryRun, $commit, $rollback, $skipBackup, $json);

        return [$code, $output->fetch()];
    }
}
