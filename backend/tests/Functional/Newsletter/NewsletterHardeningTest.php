<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Newsletter\Application\NewsletterBudgets;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use App\Core\Newsletter\Application\SendWaitingConfirmations;
use App\Core\Newsletter\Presentation\Console\ReplayNewsletterErasuresCommand;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The follow-ups of the security review of the subscriber management (#1248, F1 to F6): batches that stay flat, journal
 * lines with the actor, the erasure ledger a restore replays, no plain address in the bounce history
 * and an import that leaves the public sign-up budget alone.
 */
#[Group('critical')]
final class NewsletterHardeningTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private string $adminId = '';

    #[\Override]
    protected function setUp(): void
    {
        parent::setUp();
        // The ledger lives outside the database on purpose: the test starts from an empty journal.
        @unlink(self::getContainer()->get(NewsletterErasureLedger::class)->livePath());
    }

    public function testAnImportLeavesThePublicBudgetAloneAndTheRowsWithoutRoomGetTheirMailLater(): void
    {
        \App\Tests\Support\MailWorker::settings(self::getContainer(), 1000);
        $admin = $this->admin();
        $csv = "email\n" . implode("\n", array_map(static fn (int $i): string => "wait{$i}@example.org", range(1, 140))) . "\n";
        $report = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => $csv, 'mode' => 'pending'])->toArray();

        self::assertSame([140, 125, 15], [$report['created'], $report['mailed'], $report['waiting']], 'At most half of the queue of 250.');
        $budgets = self::getContainer()->get(NewsletterBudgets::class);
        $admitted = 0;

        for ($i = 0; $i < 100; ++$i) {
            $admitted += $budgets->admitMail() ? 1 : 0;
        }
        self::assertSame(100, $admitted, 'The public budget of 100 mails an hour was not touched by the import.');

        self::assertSame(0, self::getContainer()->get(SendWaitingConfirmations::class)(), 'The queue is still full.');
        self::db()->executeStatement("UPDATE mail_intent SET status = 'accepted'");
        self::assertSame(15, self::getContainer()->get(SendWaitingConfirmations::class)());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber WHERE confirm_mailed_at IS NULL'));
    }

    public function testTestMailsOfAllAccountsTogetherStayBelowTheReserve(): void
    {
        $budgets = self::getContainer()->get(NewsletterBudgets::class);
        $budgets->admitTest('admin-1', 5);

        $this->expectException(\App\Core\Shared\Application\Rejected::class);
        $budgets->admitTest('admin-2', 1);
    }

    public function testErasureWritesTheLedgerWithoutTheAddressAndAReplayErasesAgainAfterARestore(): void
    {
        $admin = $this->admin();
        $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "email\nada@example.org\nbob@example.org\n", 'mode' => 'pending']);
        $ada = (string) self::db()->fetchOne("SELECT id FROM newsletter_subscriber WHERE email = 'ada@example.org'");
        $backup = self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$ada]);
        self::assertIsArray($backup);
        self::assertSame(204, $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $ada . '/trash')->getStatusCode());
        $this->send($admin, 'DELETE', '/api/admin/newsletter/subscribers/' . $ada);

        $ledger = self::getContainer()->get(NewsletterErasureLedger::class);
        $content = (string) file_get_contents($ledger->livePath());
        self::assertSame([$ada], array_column(array_map(static fn (string $line): array => json_decode($line, true, 3, \JSON_THROW_ON_ERROR), array_filter(explode("\n", $content), static fn (string $line): bool => '' !== $line)), 'id'));
        self::assertStringNotContainsString('ada@example.org', $content);
        self::assertSame(0600, fileperms($ledger->livePath()) & 0777);

        // The older backup is restored: the person is back, the ledger remembers.
        self::db()->insert('newsletter_subscriber', $backup);
        self::assertSame(1, self::getContainer()->get(ReplayNewsletterErasures::class)($ledger->livePath()));
        self::assertSame($content, file_get_contents($ledger->livePath()));
        self::assertSame(['bob@example.org'], self::db()->fetchFirstColumn('SELECT email FROM newsletter_subscriber'));
        self::assertSame(0, self::getContainer()->get(ReplayNewsletterErasures::class)($ledger->livePath()), 'Idempotent.');
        self::assertSame($content, file_get_contents($ledger->livePath()));

        // The journal survives database rollback and may be replayed by the next test run.
        try {
            file_put_contents($ledger->livePath(), "not json\n", \FILE_APPEND);
            $this->expectException(\RuntimeException::class);
            $ledger->idsFrom($ledger->livePath());
        } finally {
            unlink($ledger->livePath());
        }
    }

    public function testAMismatchedExternalLedgerStopsReplayBeforeAnySubscriberIsErased(): void
    {
        $this->send($this->admin(), 'POST', '/api/admin/newsletter/imports', ['csv' => "email\nada@example.org\nbob@example.org\n", 'mode' => 'pending']);
        $ids = self::db()->fetchFirstColumn('SELECT id FROM newsletter_subscriber ORDER BY email');
        self::assertCount(2, $ids);
        $ledger = self::getContainer()->get(NewsletterErasureLedger::class);
        $now = self::getContainer()->get(Clock::class)->now();
        $ledger->record($ids[0], $now);
        $older = (string) file_get_contents($ledger->livePath());
        $ledger->record($ids[1], $now);
        $newer = (string) file_get_contents($ledger->livePath());
        $external = tempnam(\dirname($ledger->livePath()), 'restore');
        self::assertIsString($external);

        try {
            $command = self::getContainer()->get(ReplayNewsletterErasuresCommand::class);
            file_put_contents($external, $older);
            self::assertSame(1, $command(new BufferedOutput(), $external));
            self::assertSame($ids, self::db()->fetchFirstColumn('SELECT id FROM newsletter_subscriber ORDER BY email'));
            self::assertSame($newer, file_get_contents($ledger->livePath()));
            self::assertSame($older, file_get_contents($external));

            file_put_contents($external, $newer);
            file_put_contents($ledger->livePath(), $older);
            self::assertSame(1, $command(new BufferedOutput(), $external));
            self::assertSame($ids, self::db()->fetchFirstColumn('SELECT id FROM newsletter_subscriber ORDER BY email'));
            self::assertSame($older, file_get_contents($ledger->livePath()));
            self::assertSame($newer, file_get_contents($external));

            // The operator installs the complete ledger before retrying.
            file_put_contents($ledger->livePath(), $newer);
            self::assertSame(0, $command(new BufferedOutput(), $external));
            self::assertSame([], self::db()->fetchFirstColumn('SELECT id FROM newsletter_subscriber'));
            self::assertSame($newer, file_get_contents($ledger->livePath()));
        } finally {
            unlink($external);
            unlink($ledger->livePath());
        }
    }

    public function testTheBounceHistoryLosesThePlainAddressAndTheJournalNamesTheActorNotTheAddress(): void
    {
        $admin = $this->admin();
        $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "email\ngone@example.org\n", 'mode' => 'pending']);
        $this->assertJournaled('newsletter_import');
        $id = (string) self::db()->fetchOne("SELECT id FROM newsletter_subscriber WHERE email = 'gone@example.org'");
        self::db()->insert('mail_suppression', ['id' => '018f0000-0000-7000-8000-0000000000aa', 'address' => 'gone@example.org', 'reason' => 'bounce', 'status_code' => '5.1.1', 'created_at' => '2026-11-01 10:00:00']);

        $subscriberBackup = self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$id]);
        $suppressionBackup = self::db()->fetchAssociative('SELECT * FROM mail_suppression');
        self::assertIsArray($subscriberBackup);
        self::assertIsArray($suppressionBackup);

        $admin->request('GET', '/api/admin/newsletter/export.csv')->getContent();
        $this->assertJournaled('newsletter_export');
        $admin->request('GET', '/api/admin/newsletter/subscribers/' . $id . '/export');
        $this->assertJournaled('newsletter_access_export');
        self::assertSame(204, $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $id . '/trash')->getStatusCode());
        $this->send($admin, 'DELETE', '/api/admin/newsletter/subscribers/' . $id);
        $this->assertJournaled('newsletter_erase');
        $key = 'anonymized:' . self::getContainer()->get('app.mail.suppression_keys')->emailKey('mail-suppression|gone@example.org');
        self::assertSame([$key], self::db()->fetchFirstColumn('SELECT address FROM mail_suppression'));
        $suppressions = self::getContainer()->get(MailSuppressions::class);
        self::assertTrue($suppressions->isSuppressed(' GONE@EXAMPLE.ORG '));
        $response = $admin->request('GET', '/api/admin/mail/suppressions');
        self::assertNull($response->toArray()['items'][0]['address']);
        self::assertStringNotContainsString($key, $response->getContent());
        self::assertStringNotContainsString('gone@example.org', $response->getContent());

        // A consistent pre-erasure backup contains both rows. Replay must erase plaintext and retain the block again.
        self::db()->insert('newsletter_subscriber', $subscriberBackup);
        self::db()->executeStatement('DELETE FROM mail_suppression');
        self::db()->insert('mail_suppression', $suppressionBackup);
        self::assertSame(1, self::getContainer()->get(ReplayNewsletterErasures::class)(self::getContainer()->get(NewsletterErasureLedger::class)->livePath()));
        self::assertSame([$key], self::db()->fetchFirstColumn('SELECT address FROM mail_suppression'));
        self::assertTrue($suppressions->isSuppressed('gone@example.org'));
        self::assertSame(0, self::getContainer()->get(ReplayNewsletterErasures::class)(self::getContainer()->get(NewsletterErasureLedger::class)->livePath()));
        self::assertSame(204, $this->send($admin, 'DELETE', '/api/admin/mail/suppressions/' . $suppressionBackup['id'])->getStatusCode());
        self::assertFalse($suppressions->isSuppressed('gone@example.org'), 'An administrator can still lift the pseudonymous block by id.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_suppression WHERE address = ?', [$key]), 'Lifting immediately removes the erased person’s keyed identity without a second erasure.');
        $audit = self::db()->fetchAssociative('SELECT address, lifted_by, lifted_at FROM mail_suppression WHERE id = ?', [$suppressionBackup['id']]);
        self::assertIsArray($audit);
        self::assertSame('lifted:' . $suppressionBackup['id'], $audit['address']);
        self::assertSame($this->adminId, $audit['lifted_by']);
        self::assertNotNull($audit['lifted_at']);
        $afterLift = $admin->request('GET', '/api/admin/mail/suppressions');
        self::assertSame([], $afterLift->toArray()['items']);
        self::assertStringNotContainsString('lifted:', $afterLift->getContent());
    }

    public function testReplayRetriesFailedMailCleanupAfterTheSubscriberIsGone(): void
    {
        $this->send($this->admin(), 'POST', '/api/admin/newsletter/imports', ['csv' => "email\nada@example.org\n", 'mode' => 'pending']);
        $container = self::getContainer();
        $db = self::db();
        $ledger = $container->get(NewsletterErasureLedger::class);
        $ledger->record($db->fetchOne('SELECT id FROM newsletter_subscriber'), $container->get(Clock::class)->now());
        $path = $ledger->livePath();
        $before = file_get_contents($path);
        $command = $container->get(ReplayNewsletterErasuresCommand::class);
        $id = $db->fetchOne("SELECT id FROM mail_intent WHERE occasion = 'newsletter_confirm'");
        self::assertIsString($id);
        $intent = $container->get(MailIntents::class)->get($id);
        self::assertNotNull($intent);
        $relative = $intent->createdAt->format('Y/m/') . $id . '.eml';
        $file = $container->getParameter('app.mail_dir') . '/' . $relative;
        // A directory in place of a temporary file sorts before the message and cannot be unlinked.
        $obstruction = \dirname($file) . '/.mail-' . $id . '-blocked';

        try {
            mkdir($obstruction, 0700, true);
            file_put_contents($file, 'private message');
            file_put_contents($file . '.json', '{}');
            $db->update('mail_intent', ['snapshot_path' => $relative], ['id' => $id]);
            self::assertSame(1, $command(new BufferedOutput(), $path));
            self::assertSame([], $db->fetchFirstColumn('SELECT id FROM newsletter_subscriber'));
            self::assertSame([$id], $db->fetchFirstColumn('SELECT id FROM mail_content_erasure'));
            self::assertSame(1, $command(new BufferedOutput(), $path), 'Pending mail still blocks replay.');
            self::assertSame('private message', file_get_contents($file));
            self::assertSame($before, file_get_contents($path));

            rmdir($obstruction);
            self::assertSame(0, $command(new BufferedOutput(), $path));
            self::assertFileDoesNotExist($file);
            self::assertFileDoesNotExist($file . '.json');
            self::assertSame([], $db->fetchFirstColumn('SELECT id FROM mail_content_erasure'));
            self::assertSame($before, file_get_contents($path));
        } finally {
            @rmdir($obstruction);
            @unlink($file);
            @unlink($file . '.json');
            @unlink($path);
        }
    }

    /** The handler is reset after every request, so each request's journal line is read right after it. */
    private function assertJournaled(string $event): void
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $lines = array_values(array_filter($handler->getRecords(), static fn (\Monolog\LogRecord $record): bool => ($record->context['event'] ?? null) === $event));
        self::assertCount(1, $lines, $event);
        self::assertSame($this->adminId, $lines[0]->context['actor'] ?? null, $event);
        self::assertStringNotContainsString('gone@example.org', json_encode($lines[0]->toArray(), \JSON_THROW_ON_ERROR));
    }

    private function admin(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->getKernelBrowser()->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->adminId = self::staff('staff-Admin@example.org', profiles: [Profile::Admin]);
        self::signInAs($client, $this->adminId);

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        return $client->request($method, $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR)]);
    }
}
