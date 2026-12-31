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
 * R-32-31 step 7, R-32-38 "two parallel acceptances → one hash, one state change": PHP processes with their own
 * database connections, like php-fpm workers or hosts, redeem one invitation at the same instant; in the second case an
 * admin's revocation competes under the same account lock; two admins invite one address in two spellings at once. The rows are committed on a connection of their own outside
 * the test transaction and removed afterwards. CI runs this on SQLite, MariaDB and PostgreSQL.
 */
#[Group('serial')]
final class ParallelInvitationAcceptanceTest extends KernelTestCase
{
    use CommittedSettings;

    private const string USER = '01890000-0000-7000-8000-0000000eee01';

    public function testParallelAcceptancesActivateTheAccountExactlyOnce(): void
    {
        [$shared, $token] = $this->commitInvitation();

        try {
            self::assertSame(['accepted', 'refused link_invalid', 'refused link_invalid', 'refused link_invalid'], $this->hammer(array_fill(0, 4, ['accept', $token])), 'Every loser gets the 410, never 429 or 503.');
            $row = $shared->fetchAssociative('SELECT status, password_hash, security_version FROM app_user');
            self::assertIsArray($row);
            self::assertSame(['active', 2], [$row['status'], (int) $row['security_version']], 'One state change.');
            self::assertStringStartsWith('$argon2id$', (string) $row['password_hash']);
            self::assertNotNull($shared->fetchOne('SELECT accepted_at FROM invitation'));
        } finally {
            $this->cleanUp($shared);
        }
    }

    public function testAnAcceptanceRacingARevocationNeverActivatesARevokedInvitation(): void
    {
        [$shared, $token] = $this->commitInvitation();

        try {
            $results = $this->hammer([['accept', $token], ['accept', $token], ['revoke', self::USER]]);
            $row = $shared->fetchAssociative('SELECT u.status, u.password_hash, i.accepted_at, i.revoked_at FROM app_user u JOIN invitation i ON i.user_id = u.id');
            self::assertIsArray($row);

            if (\in_array('accepted', $results, true)) {
                self::assertSame(['accepted', 'refused', 'refused link_invalid'], $results, 'The revocation came too late and changed nothing.');
                self::assertSame(['active', null], [$row['status'], $row['revoked_at']]);
            } else {
                self::assertSame(['refused link_invalid', 'refused link_invalid', 'revoked'], $results);
                self::assertSame(['pending', null, null], [$row['status'], $row['password_hash'], $row['accepted_at']]);
            }
        } finally {
            $this->cleanUp($shared);
        }
    }

    public function testTwoSimultaneousInvitationsOfOneAddressCreateOneAccount(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $this->commitSettings($shared, 30);

        try {
            self::assertSame(['conflict', 'invited'], $this->hammer([['invite', 'New@X.org'], ['invite', 'new@x.org']]));
            self::assertSame(['new@x.org'], $shared->fetchFirstColumn('SELECT email FROM app_user'));
            self::assertSame([1, 1], [(int) $shared->fetchOne('SELECT COUNT(*) FROM invitation'), (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** @return array{Connection, string} the connection outside the test transaction and the raw token */
    private function commitInvitation(): array
    {
        self::bootKernel();
        $connection = self::getContainer()->get(Connection::class);
        $shared = DriverManager::getConnection($connection->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM app_user'), 'The test database holds no committed account.');
        $token = self::getContainer()->get(LinkTokens::class)->issue(LinkPurpose::Invite, new \DateTimeImmutable('2031-03-04 10:00:00'));

        $shared->insert('app_user', ['id' => self::USER, 'email' => 'parallel@example.org', 'display_name' => null, 'password_hash' => null, 'profiles' => '["ROLE_EDITORIAL"]', 'status' => 'pending', 'locale' => 'en', 'security_version' => 1, 'created_at' => '2031-03-04 09:00:00']);
        $shared->insert('invitation', ['id' => '01890000-0000-7000-8000-0000000eee02', 'user_id' => self::USER, 'purpose' => 'invite', 'token_hash' => $token->hash, 'expires_at' => '2031-03-06 09:00:00', 'created_by' => null, 'security_version' => 1, 'created_at' => '2031-03-04 09:00:00', 'accepted_at' => null, 'revoked_at' => null]);

        return [$shared, $token->raw];
    }

    private function cleanUp(Connection $shared): void
    {
        foreach (['invitation', 'app_user', 'rate_limit_states', 'lock_keys', 'mail_intent', 'messenger_messages', 'settings'] as $table) {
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
