<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Domain\LinkPurpose;
use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

/**
 * R-95-34 "two parallel redemptions: exactly one password change": PHP processes with their own database connections,
 * like php-fpm workers or hosts, redeem one reset link at the same instant; and "forgot" completes for every address
 * while other processes write the limiter and the queue tables (on SQLite file locks). The rows are committed on a connection of
 * their own outside the test transaction and removed afterwards. CI runs this on SQLite, MariaDB and PostgreSQL.
 */
#[Group('serial')]
final class ParallelPasswordResetTest extends KernelTestCase
{
    use CommittedSettings;

    private const string USER = '01890000-0000-7000-8000-0000000fff01';

    public function testParallelRedemptionsChangeThePasswordExactlyOnce(): void
    {
        self::bootKernel();
        $connection = self::getContainer()->get(Connection::class);
        $shared = DriverManager::getConnection($connection->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM app_user'), 'The test database holds no committed account.');
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM settings'), 'The test database holds no committed settings row.');
        // The notice of the winner needs the branding.
        $this->commitSettings($shared, 50);
        $token = self::getContainer()->get(LinkTokens::class)->issue(LinkPurpose::Reset, new \DateTimeImmutable('2031-03-04 10:00:00'));
        $shared->insert('app_user', ['id' => self::USER, 'email' => 'parallel@example.org', 'display_name' => null, 'password_hash' => 'old-hash', 'profiles' => '["ROLE_EDITORIAL"]', 'status' => 'active', 'locale' => 'en', 'security_version' => 1, 'created_at' => '2031-03-04 09:00:00']);
        $shared->insert('password_reset_request', ['id' => '01890000-0000-7000-8000-0000000fff02', 'user_id' => self::USER, 'token_hash' => $token->hash, 'expires_at' => '2031-03-04 11:00:00', 'security_version' => 1, 'created_at' => '2031-03-04 10:00:00', 'used_at' => null]);

        try {
            self::assertSame(['accepted', 'refused link_invalid', 'refused link_invalid', 'refused link_invalid'], $this->hammer(array_fill(0, 4, ['reset', $token->raw])), 'Every losing redemption gets the 410 link_invalid, never 429 or 503.');
            $row = $shared->fetchAssociative('SELECT password_hash, security_version FROM app_user');
            self::assertIsArray($row);
            self::assertSame(2, (int) $row['security_version'], 'One password change.');
            self::assertStringStartsWith('$argon2id$', (string) $row['password_hash']);
            self::assertNotNull($shared->fetchOne('SELECT used_at FROM password_reset_request'));
            self::assertSame(1, (int) $shared->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'password-reset-notice'"));
        } finally {
            $this->cleanUp($shared);
        }
    }

    public function testForgotAlwaysAnswersWhileTheLimiterAndTheQueueAreWrittenConcurrently(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM app_user'), 'The test database holds no committed account.');
        $this->commitSettings($shared, 50);
        $commands = [['write', '4'], ['write', '4']];

        for ($i = 1; $i <= 6; ++$i) {
            $shared->insert('app_user', ['id' => \sprintf('01890000-0000-7000-8000-0000000ff%03d', $i), 'email' => 'forgot' . $i . '@example.org', 'display_name' => null, 'password_hash' => 'old-hash', 'profiles' => '["ROLE_EDITORIAL"]', 'status' => 'active', 'locale' => 'en', 'security_version' => 1, 'created_at' => '2031-03-04 09:00:00']);
            $commands[] = ['forgot', 'forgot' . $i . '@example.org'];
            $commands[] = ['forgot', 'nobody' . $i . '@example.org'];
        }

        try {
            // Every request completes (the 202 of the endpoint), none fails on a lock held by a writer (R-95-34, R-95-15).
            self::assertSame([...array_fill(0, 12, 'accepted'), 'written', 'written'], $this->hammer($commands));
            self::assertSame(6, (int) $shared->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'password-reset'"));
            self::assertSame(6, (int) $shared->fetchOne('SELECT COUNT(*) FROM password_reset_request'));
        } finally {
            $this->cleanUp($shared);
        }
    }

    private function cleanUp(Connection $shared): void
    {
        foreach (['mail_intent', 'messenger_messages', 'password_reset_request', 'app_user', 'rate_limit_states', 'lock_keys', 'settings'] as $table) {
            $shared->executeStatement('DELETE FROM ' . $table);
        }
    }

    /**
     * @param list<array{string, string}> $commands
     *
     * @return list<string> the sorted results of all processes
     */
    private function hammer(array $commands): array
    {
        $projectDir = \dirname(__DIR__, 3);
        $start = (string) (microtime(true) + 3);
        $processes = [];

        foreach ($commands as [$mode, $subject]) {
            $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/invitation-hammer.php', $mode, $subject, $start], $projectDir, timeout: 120);
            $process->start();
            $processes[] = $process;
        }
        $results = [];

        foreach ($processes as $process) {
            $process->wait();
            self::assertSame(0, $process->getExitCode(), $process->getErrorOutput() . $process->getOutput());
            $results[] = $process->getOutput();
        }
        sort($results);

        return $results;
    }
}
