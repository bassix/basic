<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Newsletter\Application\CampaignAudience;
use App\Core\Newsletter\Application\CampaignTarget;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Infrastructure\Persistence\CarriedWithdrawals;
use App\Core\Shared\Infrastructure\Backup\SealedArchive;
use App\Core\Shared\Infrastructure\Retention\FilesystemErasureLedger;
use App\Tests\Support\NewsletterSignups;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class NewsletterRecoveryTest extends ApiTestCase
{
    use NewsletterSignups;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testOnlyVerifiedEvidenceOrAnExplicitDatedDecisionReleasesCampaigns(): void
    {
        $container = self::getContainer();
        $console = new Application(self::$kernel ?? throw new \LogicException());
        $hold = new CommandTester($console->find('app:newsletter:hold-recovery'));
        $release = new CommandTester($console->find('app:newsletter:release-recovery'));
        $holds = $container->get(\App\Core\Newsletter\Application\NewsletterHolds::class);
        self::assertSame(0, $hold->execute([]));

        foreach ([[], ['--reason' => 'Loss'], ['--since' => '2025-01-01'], ['--since' => '2025-02-30', '--reason' => 'Loss']] as $options) {
            self::assertSame(2, $release->execute($options));
            self::assertTrue($holds->recoveryHeld());
        }
        self::assertSame(0, $release->execute(['--since' => '2025-01-01', '--reason' => 'Source lost']));
        self::assertFalse($holds->recoveryHeld());
        self::assertSame(['release_since' => '2025-01-01', 'release_reason' => 'Source lost'], self::db()->fetchAssociative("SELECT release_since, release_reason FROM mail_newsletter_hold WHERE id = 'withdrawals'"));
        $logs = $container->get('monolog.handler.main');
        self::assertInstanceOf(\Monolog\Handler\TestHandler::class, $logs);
        $records = array_values(array_filter($logs->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'newsletter_recovery_release' === ($record->context['event'] ?? null)));
        self::assertCount(1, $records);
        self::assertSame('security', $records[0]->channel);
        self::assertSame('2025-01-01', $records[0]->context['since']);
        self::assertSame('Source lost', $records[0]->context['reason']);
        self::assertSame(0, $hold->execute([]));
        $ledger = $container->get(NewsletterErasureLedger::class);
        @unlink($ledger->livePath());
        @unlink($ledger->withdrawalPath());
        $ledger->record(Uuid::v7()->toRfc4122(), new \DateTimeImmutable());
        $digest = hash_file('sha256', $ledger->livePath());
        self::assertSame(1, $release->execute(['--sha256' => $digest]));
        touch($ledger->withdrawalPath());
        chmod($ledger->withdrawalPath(), 0600);
        self::assertSame(1, $release->execute(['--sha256' => str_repeat('0', 64)]));
        self::assertStringContainsString('digest does not match', $release->getDisplay());
        self::assertTrue($holds->recoveryHeld());
        self::assertSame(0, $release->execute(['--sha256' => $digest]));
        self::assertSame(['releaseSince' => '2025-01-01', 'releaseReason' => 'Source lost'], $holds->lastRecoveryDecision());
        self::assertFalse($holds->recoveryHeld());
    }

    public function testOlderBackupCannotMakeAWithdrawnRecipientEligibleAgain(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $container = self::getContainer();
        $ledger = $container->get(NewsletterErasureLedger::class);
        @unlink($ledger->livePath());
        @unlink($ledger->withdrawalPath());
        $ledger->record(Uuid::v7()->toRfc4122(), new \DateTimeImmutable());
        $container->get(\App\Core\Newsletter\Application\NewsletterHolds::class)->setRecoveryHold(true, $clock->now());
        $address = 'withdrawal@example.org';
        self::assertSame(202, $this->signup($client, $this->signupPayload($address, now: $clock->now()->getTimestamp()))->getStatusCode());
        self::assertSame(204, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $this->confirmationToken($address)]])->getStatusCode());
        $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE email = ?', [$address]);
        $audience = $container->get(CampaignAudience::class);
        self::assertTrue($audience->isConfirmed($id));
        $token = $container->get(NewsletterTokens::class)->unsubscribeToken($id);
        $backup = fopen(\dirname($ledger->livePath()) . '/.snapshot.lock', 'c');
        self::assertIsResource($backup);
        self::assertTrue(flock($backup, \LOCK_EX));

        try {
            self::assertSame(204, $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $token]])->getStatusCode());
        } finally {
            fclose($backup);
        }
        self::assertFalse($audience->isConfirmed($id));

        $proof = self::db()->fetchAssociative("SELECT * FROM newsletter_consent WHERE event = 'withdrawn'");
        self::assertIsArray($proof);
        $legacy = new FilesystemErasureLedger(\dirname($ledger->livePath()), 'newsletter-erasures.jsonl');
        self::assertCount(1, $legacy->idsFrom($ledger->livePath()));
        $journal = file_get_contents($ledger->livePath()) . file_get_contents($ledger->withdrawalPath());
        self::assertStringContainsString((string) $proof['id'], $journal);
        self::assertStringNotContainsString($address, $journal);
        self::assertStringNotContainsString($token, $journal);

        // Restore the pre-click database state, retaining the live journal as restore.sh does.
        self::db()->delete('newsletter_consent', ['subscriber_id' => $id, 'event' => 'withdrawn']);
        self::db()->update('newsletter_subscriber', ['status' => 'confirmed', 'unsubscribed_at' => null], ['id' => $id]);
        $container->get(EntityManagerInterface::class)->clear();
        self::assertTrue($audience->isConfirmed($id));
        $replay = $container->get(ReplayNewsletterErasures::class);
        $command = new CommandTester(new Application(self::$kernel ?? throw new \LogicException())->find('app:newsletter:replay-erasures-and-withdrawals'));
        self::assertSame(0, $command->execute(['ledger' => $ledger->livePath()]));
        self::assertFalse($audience->isConfirmed($id));
        $replay($ledger->livePath());
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_consent WHERE subscriber_id = ? AND event = 'withdrawn'", [$id]));

        self::assertSame($proof, self::db()->fetchAssociative("SELECT * FROM newsletter_consent WHERE event = 'withdrawn'"));
        self::assertSame([], $audience->after('', 10, new CampaignTarget()));
        self::assertSame($journal, file_get_contents($ledger->livePath()) . file_get_contents($ledger->withdrawalPath()));

        // A backup that includes a later double opt-in also contains the earlier withdrawal.
        $clock->advance(86401);
        self::assertSame(202, $this->signup($client, $this->signupPayload($address, now: $clock->now()->getTimestamp()))->getStatusCode());
        $replay($ledger->livePath());
        self::assertFalse($audience->isConfirmed($id));
        self::assertSame(204, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $this->confirmationToken($address)]])->getStatusCode());
        $replay($ledger->livePath());
        self::assertTrue($audience->isConfirmed($id));
        self::assertSame(204, $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $token]])->getStatusCode());
        self::db()->executeStatement("DELETE FROM newsletter_consent WHERE event = 'withdrawn' AND id <> ?", [$proof['id']]);
        self::db()->update('newsletter_subscriber', ['status' => 'confirmed', 'unsubscribed_at' => $proof['occurred_at']], ['id' => $id]);
        $container->get(EntityManagerInterface::class)->clear();
        $replay($ledger->livePath());
        self::assertFalse($audience->isConfirmed($id), 'A second withdrawal wins even in the same second as confirmation.');
        self::assertSame(2, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_consent WHERE event = 'withdrawn'"));

        // A still older backup lacks both withdrawals. Replay must end at the second time.
        self::db()->delete('newsletter_consent', ['subscriber_id' => $id]);
        self::db()->update('newsletter_subscriber', ['status' => 'confirmed', 'unsubscribed_at' => null], ['id' => $id]);
        $container->get(EntityManagerInterface::class)->clear();
        $replay($ledger->livePath());
        self::assertSame($clock->now()->format('Y-m-d H:i:s'), self::db()->fetchOne('SELECT unsubscribed_at FROM newsletter_subscriber WHERE id = ?', [$id]));
        $ledger->record($id, $clock->now());
        $sealed = file_get_contents($ledger->livePath()) . file_get_contents($ledger->withdrawalPath());
        self::assertSame(1, $replay($ledger->livePath()));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent WHERE subscriber_id = ?', [$id]));
        self::assertSame(0, $replay($ledger->livePath()));
        self::assertSame($sealed, file_get_contents($ledger->livePath()) . file_get_contents($ledger->withdrawalPath()), 'Replaying erasure must preserve the trusted source digest.');
    }

    /** @return iterable<string, array{int, int}> */
    public static function registrationTimes(): iterable
    {
        yield 'next day' => [0, 86401];

        yield 'same second as the retry' => [86401, 0];
    }

    #[DataProvider('registrationTimes')]
    public function testFailedCommitThenRetryCannotUndoFreshDoubleOptIn(int $beforeClick, int $beforeSignup): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $container = self::getContainer();
        $ledger = $container->get(NewsletterErasureLedger::class);
        @unlink($ledger->livePath());
        @unlink($ledger->withdrawalPath());

        try {
            $address = 'retry@example.org';
            self::assertSame(202, $this->signup($client, $this->signupPayload($address, now: $clock->now()->getTimestamp()))->getStatusCode());
            self::assertSame(204, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $this->confirmationToken($address)]])->getStatusCode());
            $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE email = ?', [$address]);
            $token = $container->get(NewsletterTokens::class)->unsubscribeToken($id);
            $audience = $container->get(CampaignAudience::class);
            $clock->advance($beforeClick);
            // Roll back only the database side of the first click, leaving its durable append.
            self::db()->createSavepoint('first_click');
            self::assertSame(204, $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $token]])->getStatusCode());
            self::db()->rollbackSavepoint('first_click');
            self::db()->releaseSavepoint('first_click');
            $container->get(EntityManagerInterface::class)->clear();
            self::assertTrue($audience->isConfirmed($id));
            self::assertSame(204, $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $token]])->getStatusCode());
            self::assertFalse($audience->isConfirmed($id));
            self::assertSame(2, iterator_count($ledger->withdrawalsFrom($ledger->livePath())));
            self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_consent WHERE event = 'withdrawn'"));

            $clock->advance($beforeSignup);
            self::assertSame(202, $this->signup($client, $this->signupPayload($address, now: $clock->now()->getTimestamp()))->getStatusCode());
            self::assertSame(204, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $this->confirmationToken($address)]])->getStatusCode());
            self::assertTrue($audience->isConfirmed($id));
            $replay = $container->get(ReplayNewsletterErasures::class);

            for ($pass = 0; $pass < 2; ++$pass) {
                $container->get(EntityManagerInterface::class)->clear();
                $replay($ledger->livePath());
                self::assertTrue($audience->isConfirmed($id));
                self::assertCount(1, $audience->after('', 10, new CampaignTarget()));
                self::assertSame(2, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_consent WHERE event = 'withdrawn'"));
            }

            // A new click after confirmation must still win, even with both older proofs in the same second.
            self::db()->createSavepoint('last_click');
            self::assertSame(204, $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $token]])->getStatusCode());
            self::db()->rollbackSavepoint('last_click');
            self::db()->releaseSavepoint('last_click');
            $container->get(EntityManagerInterface::class)->clear();
            $replay($ledger->livePath());
            self::assertFalse($audience->isConfirmed($id));
            self::assertSame([], $audience->after('', 10, new CampaignTarget()));
        } finally {
            @unlink($ledger->withdrawalPath());
            @unlink($ledger->livePath());
        }
    }

    public function testBackupAndReplayReachWithdrawalsBeyond64MiB(): void
    {
        $client = $this->signupClient();
        $container = self::getContainer();
        $ledger = $container->get(NewsletterErasureLedger::class);
        $path = $ledger->withdrawalPath();
        @unlink($ledger->livePath());
        @unlink($path);

        try {
            $address = 'tail@example.org';
            self::assertSame(202, $this->signup($client, $this->signupPayload($address))->getStatusCode());
            self::assertSame(204, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $this->confirmationToken($address)]])->getStatusCode());
            $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE email = ?', [$address]);
            $erased = Uuid::v7()->toRfc4122();
            $at = new \DateTimeImmutable();
            $ledger->record($erased, $at);
            $proof = Uuid::v7()->toRfc4122();
            $ledger->withdraw(new ConsentRecord($proof, $erased, 'newsletter', 'withdrawn', str_repeat('a', 64), 'en', 'form', $at));
            $line = (string) file_get_contents($path);
            $file = fopen($path, 'ab');
            self::assertIsResource($file);

            try {
                for ($i = 1; $i * \strlen($line) <= 67108864; ++$i) {
                    fwrite($file, str_replace($proof, Uuid::v7()->toRfc4122(), $line));
                }
            } finally {
                fclose($file);
            }
            clearstatcache(true, $path);
            self::assertGreaterThan(67108864, filesize($path));
            $token = $container->get(NewsletterTokens::class)->unsubscribeToken($id);
            self::db()->createSavepoint('tail_click');
            self::assertSame(204, $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $token]])->getStatusCode());
            self::db()->rollbackSavepoint('tail_click');
            self::db()->releaseSavepoint('tail_click');
            $container->get(EntityManagerInterface::class)->clear();
            self::assertTrue($container->get(CampaignAudience::class)->isConfirmed($id));
            // The PHP container's temporary filesystem has only 64 MiB. Require no staging copy.
            $program = [\PHP_BINARY, '-d', 'sys_temp_dir=' . $path, \dirname(__DIR__, 3) . '/bin/erasure-list-check.php', 'newsletter-withdrawals'];
            $process = proc_open($program, [['file', $path, 'r'], ['pipe', 'w']], $pipes);
            self::assertIsResource($process);
            $answer = stream_get_contents($pipes[1]);
            fclose($pipes[1]);
            self::assertSame(0, proc_close($process));
            self::assertSame("whole\n", $answer);
            $this->verifyEncryptedCopy($path);

            $replay = $container->get(ReplayNewsletterErasures::class);
            $replay($ledger->livePath());
            $replay($ledger->livePath());
            self::assertFalse($container->get(CampaignAudience::class)->isConfirmed($id));
            self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_consent WHERE event = 'withdrawn'"));
        } finally {
            @unlink($path);
            @unlink($ledger->livePath());
        }
    }

    public function testImportWithOnlyWithdrawalsRecreatesTheEmptyErasureFile(): void
    {
        $container = self::getContainer();
        $ledger = $container->get(NewsletterErasureLedger::class);
        $carried = $container->get(CarriedWithdrawals::class);
        @unlink($ledger->livePath());
        @unlink($ledger->withdrawalPath());
        $ledger->record(Uuid::v7()->toRfc4122(), new \DateTimeImmutable());
        rename($ledger->livePath(), $ledger->withdrawalPath());

        try {
            self::assertSame($ledger->withdrawalPath(), $carried->logPath());
            $carried->replay();
            self::fail('An erasure in the separate withdrawal file must stop import replay.');
        } catch (\RuntimeException $error) {
            self::assertSame('Invalid newsletter withdrawal evidence.', $error->getMessage());
            self::assertSame('', file_get_contents($ledger->livePath()));
        } finally {
            @unlink($ledger->withdrawalPath());
            @unlink($ledger->livePath());
        }
    }

    public function testMalformedWithdrawalStopsReplayBeforeErasure(): void
    {
        $client = $this->signupClient();
        $ledger = self::getContainer()->get(NewsletterErasureLedger::class);
        $path = $ledger->livePath();
        @unlink($path);
        self::assertSame(202, $this->signup($client, $this->signupPayload('retained@example.org'))->getStatusCode());
        $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber');
        $ledger->record($id, new \DateTimeImmutable());

        try {
            file_put_contents($path, json_encode(['id' => $id, 'at' => 'yesterday', 'withdrawn' => 'broken'], \JSON_THROW_ON_ERROR) . "\n", \FILE_APPEND);
            self::getContainer()->get(ReplayNewsletterErasures::class)($path);
            self::fail('Replay accepted a malformed withdrawal.');
        } catch (\RuntimeException $error) {
            self::assertSame('Invalid newsletter withdrawal evidence.', $error->getMessage());
        } finally {
            unlink($path);
            self::assertSame([$id], self::db()->fetchFirstColumn('SELECT id FROM newsletter_subscriber'));
        }
    }

    private function verifyEncryptedCopy(string $path): void
    {
        $root = \dirname($path) . '/seal-' . bin2hex(random_bytes(8));
        $name = 'acme-prod-backup-20270115T031500Z-sqlite.tar.gz';
        $archive = $root . '/' . $name;
        $program = \dirname(__DIR__, 3) . '/bin/backup-seal.php';
        $key = SealedArchive::createPrivateKey();

        try {
            mkdir($root . '/mail', 0700, true);
            mkdir($root . '/db', 0700);
            file_put_contents($root . '/db/recovery.json', '{"schema_version":1,"doctrine_migration":"Version1","installation_ready":true,"schema_checked":true}');
            link($path, $root . '/mail/newsletter-withdrawals.jsonl');
            new Process(['tar', '-czf', $archive, '-C', $root, 'mail', 'db'])->mustRun();
            $digest = hash_file('sha256', $archive);
            file_put_contents($archive . '.sha256', $digest . '  ' . $name . "\n");
            $seal = new Process([\PHP_BINARY, '-d', 'sys_temp_dir=' . $path, $program, 'seal', SealedArchive::publicKeyOf($key), $archive]);
            // Collect the pipes directly. Process otherwise spills large output to the temporary disk.
            $copy = $report = '';
            $seal->disableOutput();
            $status = $seal->run(static function (string $type, string $chunk) use (&$copy, &$report): void {
                if (Process::OUT === $type) {
                    $copy .= $chunk;
                } else {
                    $report .= $chunk;
                }
            });
            self::assertSame(0, $status, $report);
            self::assertSame('backup-seal: sealed=' . \strlen($copy) . ' ' . hash('sha256', $copy) . ' ' . hash('sha256', substr($copy, -1048576)) . ' ' . $digest . " verified\n", $report);
            $open = new Process([\PHP_BINARY, $program, 'open']);
            $open->setInput($key . "\n" . $copy);
            $hash = hash_init('sha256');
            $open->disableOutput();
            self::assertSame(0, $open->run(static function (string $type, string $chunk) use ($hash): void {
                if (Process::OUT === $type) {
                    hash_update($hash, $chunk);
                }
            }));
            self::assertSame($digest, hash_final($hash));
        } finally {
            new Filesystem()->remove($root);
        }
    }
}
