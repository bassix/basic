<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\CustomerAccount\Application\CustomerSignIn;
use App\Core\CustomerAccount\Application\UnknownHolder;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Domain\LinkPurpose;
use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\DoctrineDbalStore;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

/**
 * Invitation, reset, deactivation and trash of one customer at the same instant (#2513; plan 31, R-31-37, R-31-57,
 * R-31-100, R-31-103, AK-31-15): PHP processes with their own database connections, like php-fpm workers or hosts. The
 * rows are committed outside the test transaction and removed afterwards. CI runs this on SQLite, MariaDB and
 * PostgreSQL.
 */
#[Group('serial')]
final class CustomerCredentialConcurrencyTest extends KernelTestCase
{
    use CommittedSettings;

    private const string ADDRESS = 'parallel@example.org';

    private const string CUSTOMER = '01890000-0000-7000-8000-0000000eee31';

    private const string PERSON = '01890000-0000-7000-8000-00000000c9e5';

    private const string COLLEAGUE = '01890000-0000-7000-8000-00000000c9e6';

    private const string ACCOUNT = '01890000-0000-7000-8000-0000000eee32';

    /** The file whose appearance starts the waiting processes. */
    private string $start;

    #[\Override]
    protected function setUp(): void
    {
        $this->start = sys_get_temp_dir() . '/customer-credential-' . bin2hex(random_bytes(8));
    }

    #[\Override]
    protected function tearDown(): void
    {
        parent::tearDown();

        if (is_file($this->start)) {
            unlink($this->start);
        }
    }

    /** AK-31-15: two links of one customer used at once, and one link used twice, set one password. */
    public function testParallelResetsChangeThePasswordOnce(): void
    {
        $shared = $this->shared('active');

        try {
            [$first, $second] = [$this->link($shared, LinkPurpose::Reset), $this->link($shared, LinkPurpose::Reset)];
            self::assertSame(['done', 'refused link_invalid', 'refused link_invalid', 'refused link_invalid'], $this->hammer([['reset', $first], ['reset', $first], ['reset', $second], ['reset', $second]]), 'Every loser gets the 410, never 429 or 503.');
            self::assertSame(['active', 2], $this->account($shared));
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM password_reset_request WHERE used_at IS NULL'));
            self::assertSame(1, (int) $shared->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'password-reset-notice'"));
        } finally {
            $this->cleanUp($shared);
        }
    }

    public function testParallelAcceptancesActivateTheAccountOnce(): void
    {
        $shared = $this->shared('invited');

        try {
            $token = $this->link($shared, LinkPurpose::Invite);
            self::assertSame(['done', 'refused link_invalid', 'refused link_invalid'], $this->hammer(array_fill(0, 3, ['accept', $token])));
            self::assertSame([['active', 2], 2], [$this->account($shared), (int) $shared->fetchOne('SELECT revision FROM customer')]);
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** @return iterable<string, array{'accept'|'reset', 'trash'|'deactivate'}> */
    public static function endings(): iterable
    {
        foreach (['accept', 'reset'] as $redemption) {
            foreach (['trash', 'deactivate'] as $ending) {
                yield $redemption . ' against ' . $ending => [$redemption, $ending];
            }
        }
    }

    /** Whoever comes first: after the trash or a deactivation there is no usable account and no open link. */
    #[DataProvider('endings')]
    public function testARedemptionRacingStaffWhoEndTheAccessNeverLeavesAnOpenDoor(string $redemption, string $ending): void
    {
        $shared = $this->shared('accept' === $redemption ? 'invited' : 'active');

        try {
            $token = $this->link($shared, 'accept' === $redemption ? LinkPurpose::Invite : LinkPurpose::Reset);
            $results = $this->hammer([[$redemption, $token], [$ending, self::CUSTOMER]]);
            [$status] = $this->account($shared);
            $trashed = 'trash' === $shared->fetchOne('SELECT status FROM customer');

            if (['done', 'refused version_conflict'] === $results) {
                self::assertSame(['accept', 'active', false], [$redemption, $status, $trashed], 'The acceptance raised the revision staff had read; staff see the new state and decide again.');
            } else {
                self::assertContains($results, [['done', 'done'], ['done', 'refused link_invalid']]);
                self::assertTrue($trashed || 'deactivated' === $status);
            }
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM password_reset_request WHERE used_at IS NULL') + (int) $shared->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NULL AND revoked_at IS NULL'));
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** @return iterable<string, array{'accept'|'trash'|'deactivate'}> */
    public static function againstARenewal(): iterable
    {
        foreach (['accept', 'trash', 'deactivate'] as $other) {
            yield $other => [$other];
        }
    }

    /**
     * An invited person registers, which renews the invitation, at the instant the older link is used or staff end the
     * access: only an account that still waits has an open link, and it has one.
     *
     * @param 'accept'|'trash'|'deactivate' $other
     */
    #[DataProvider('againstARenewal')]
    public function testARenewedInvitationNeverOutlivesTheAccount(string $other): void
    {
        $shared = $this->shared('invited');

        try {
            for ($round = 0; $round < 4; ++$round) {
                $subject = 'accept' === $other ? $this->link($shared, LinkPurpose::Invite) : self::CUSTOMER;
                $results = $this->hammer([['register', self::ADDRESS], [$other, $subject]]);
                self::assertContains($results, [['done', 'done'], ['done', 'refused link_invalid']]);
                [$status] = $this->account($shared);
                $waits = 'invited' === $status && 'active' === $shared->fetchOne('SELECT status FROM customer');
                self::assertSame($waits ? 1 : 0, (int) $shared->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NULL AND revoked_at IS NULL'), $status . ' ' . json_encode($results));
                // The next round starts from an invited account again.
                $shared->executeStatement("UPDATE customer SET status = 'active', trashed_at = NULL, revision = 1");
                $shared->executeStatement("UPDATE customer_account SET status = 'invited', deactivated_from = NULL, password_hash = NULL, security_version = 1");

                foreach (['invitation', 'mail_event', 'mail_intent', 'messenger_messages', 'rate_limit_states'] as $table) {
                    $shared->executeStatement('DELETE FROM ' . $table);
                }
            }
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** @return iterable<string, array{'register'|'confirm', 'trash'|'delete', 'invited'|null}> what the person does, what staff do, the account of the person */
    public static function againstTheEndOfTheCustomer(): iterable
    {
        yield 'an invited person registers, staff move the customer to the trash' => ['register', 'trash', 'invited'];

        yield 'an invited person registers, staff delete the customer' => ['register', 'delete', 'invited'];

        yield 'a guest registers, staff delete the customer' => ['register', 'delete', null];

        yield 'a guest uses the link of a registration, staff delete the customer' => ['confirm', 'delete', null];
    }

    /**
     * AK-31-34: the address belongs to a person beside a colleague with an account, once as the younger and once as the main
     * person. Whoever comes first, no link of that person outlives the end of the customer, and nobody gets an account.
     *
     * @param 'register'|'confirm' $step
     * @param 'trash'|'delete'     $end
     * @param 'invited'|null       $account
     */
    #[DataProvider('againstTheEndOfTheCustomer')]
    public function testNoLinkOfASecondPersonOutlivesTheCustomer(string $step, string $end, ?string $account): void
    {
        foreach ([false, true, false, true] as $first) {
            $shared = $this->shared($account);

            try {
                $this->colleague($shared, $first);
                $subject = 'confirm' === $step ? $this->registration($shared) : self::ADDRESS;

                if ('invited' === $account) {
                    $this->link($shared, LinkPurpose::Invite);
                }

                if ('delete' === $end) {
                    $shared->executeStatement("UPDATE customer SET status = 'trash', trashed_at = '2031-03-04 09:00:00'");
                }
                $results = $this->hammer([[$step, $subject], [$end, self::CUSTOMER]]);
                self::assertSame(['done', 'confirm' === $step ? 'refused link_invalid' : 'done'], $results);
                self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NULL AND revoked_at IS NULL'), 'No open link.');

                if ('trash' === $end) {
                    self::assertSame(['trash', 0], [$shared->fetchOne('SELECT status FROM customer'), (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_registration')]);

                    continue;
                }
                self::assertSame([0, 0, 0], array_map(static fn (string $table): int => (int) $shared->fetchOne('SELECT COUNT(*) FROM ' . $table), ['customer', 'customer_person', 'customer_account']));
                // Registered after the deletion the person is a stranger with a registration of their own; before it, no
                // mail names the address any more.
                $registered = (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_registration');
                self::assertSame(array_fill(0, $registered, 'account-confirm'), $shared->fetchFirstColumn('SELECT occasion FROM mail_intent WHERE address = ?', [self::ADDRESS]));
                self::assertLessThanOrEqual('confirm' === $step ? 0 : 1, $registered);
            } finally {
                $this->cleanUp($shared);
            }
        }
    }

    /** @return iterable<string, array{'accept'|'register'}> */
    public static function againstACorrection(): iterable
    {
        yield 'the stranger uses the link' => ['accept'];

        yield 'the stranger registers, which would renew the link' => ['register'];
    }

    /**
     * Staff correct a mistyped address at the instant the holder of the wrong one uses the link or asks for a new one.
     * Exactly one of accepting and correcting wins, and a corrected customer has no link left that went to the old address.
     *
     * @param 'accept'|'register' $other
     */
    #[DataProvider('againstACorrection')]
    public function testACorrectedAddressLeavesNothingToTheOldOne(string $other): void
    {
        $shared = $this->shared('invited');

        try {
            for ($round = 0; $round < 6; ++$round) {
                $link = $this->link($shared, LinkPurpose::Invite);
                $results = $this->hammer([['correct', self::CUSTOMER], [$other, 'accept' === $other ? $link : self::ADDRESS]]);
                [$status] = $this->account($shared);
                $address = $shared->fetchOne('SELECT email FROM customer_person');

                if ('active' === $status) {
                    self::assertSame(['accept', self::ADDRESS], [$other, $address], 'The acceptance came first.');
                    self::assertContains($results, [['done', 'refused validation'], ['done', 'refused version_conflict']]);
                } else {
                    self::assertSame(['invited', 'corrected@example.org', 'accept' === $other ? ['done', 'refused link_invalid'] : ['done', 'done']], [$status, $address, $results]);
                }
                self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NULL AND revoked_at IS NULL'), json_encode($results, \JSON_THROW_ON_ERROR));
                $shared->executeStatement('UPDATE customer_person SET email = ?, verified_at = NULL', [self::ADDRESS]);
                $shared->executeStatement('UPDATE customer SET revision = 1');
                $shared->executeStatement("UPDATE customer_account SET status = 'invited', confirmed_at = NULL, password_hash = NULL, security_version = 1");

                foreach (['customer_registration', 'invitation', 'mail_event', 'mail_intent', 'messenger_messages', 'rate_limit_states'] as $table) {
                    $shared->executeStatement('DELETE FROM ' . $table);
                }
            }
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** Staff invite the guest at the instant the guest confirms a registration: one account, one way in. */
    public function testAnInvitationRacingARegistrationLeavesOneAccount(): void
    {
        $shared = $this->shared(null);

        try {
            $token = $this->registration($shared);
            $results = $this->hammer([['confirm', $token], ['invite', self::CUSTOMER]]);
            self::assertContains($results, [['done', 'refused link_invalid'], ['done', 'refused version_conflict']]);
            self::assertSame(1, (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_account'));
            self::assertSame(['done', 'refused link_invalid'] === $results ? ['invited', 1, 1] : ['active', 1, 0], [...$this->account($shared), (int) $shared->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'account-invitation'")]);
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** The same message at two workers, as after a worker that was too slow: one link and one mail. */
    public function testOneRequestAtTwoWorkersMakesOneLink(): void
    {
        $shared = $this->shared('active');

        try {
            $subject = self::ACCOUNT . ',01890000-0000-7000-8000-0000000eee34';
            self::assertSame(['done', 'done', 'done'], $this->hammer(array_fill(0, 3, ['worker', $subject])));
            self::assertSame([1, 1], [(int) $shared->fetchOne('SELECT COUNT(*) FROM password_reset_request'), (int) $shared->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'password-reset'")]);
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** @return iterable<string, array{'accept'|'reset'|'worker'|'deactivate'|'trash'|'invite'}> */
    public static function lockedSteps(): iterable
    {
        foreach (['accept', 'reset', 'worker', 'deactivate', 'trash', 'invite'] as $step) {
            yield $step => [$step];
        }
    }

    /**
     * The lock itself, not the compare-and-set behind it: while another connection holds the lock of the customer the step
     * waits, and what that connection wrote meanwhile decides. Without the lock the step would be done long before.
     *
     * @param 'accept'|'reset'|'worker'|'deactivate'|'trash'|'invite' $step
     */
    #[DataProvider('lockedSteps')]
    public function testEveryStepWaitsForTheLockOfTheCustomer(string $step): void
    {
        $shared = $this->shared(match ($step) {
            'accept' => 'invited',
            'invite' => null,
            default  => 'active',
        });

        try {
            $subject = match ($step) {
                'accept' => $this->link($shared, LinkPurpose::Invite),
                'reset'  => $this->link($shared, LinkPurpose::Reset),
                'worker' => self::ACCOUNT . ',01890000-0000-7000-8000-0000000eee34',
                default  => self::CUSTOMER,
            };
            $lock = new LockFactory(new DoctrineDbalStore($shared))->createLock(CustomerSignIn::lockKey(new CustomerId(self::CUSTOMER)), 60);
            self::assertTrue($lock->acquire());
            $process = $this->ready($step, $subject);
            $this->go();
            sleep(3);
            self::assertTrue($process->isRunning(), 'The step waits: ' . $process->getOutput() . $process->getErrorOutput());
            $before = [$this->account($shared), (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_intent')];
            // Whoever holds the lock moves the customer to the trash and lets go.
            $shared->executeStatement("UPDATE customer SET status = 'trash', trashed_at = '2031-03-04 10:00:00', revision = 2");
            $lock->release();
            $process->wait();
            // The worker has nobody to refuse: it is done and has sent nothing.
            self::assertContains($process->getOutput(), 'worker' === $step ? ['done'] : ['refused link_invalid', 'refused version_conflict', UnknownHolder::class]);
            self::assertSame($before, [$this->account($shared), (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_intent')], 'The step read again under the lock and changed nothing.');
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** @param 'invited'|'active'|null $account null for a guest */
    private function shared(?string $account): Connection
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM customer'), 'The test database holds no committed customer.');
        $this->commitSettings($shared, 30);
        $shared->insert('module_settings', ['module' => 'customers', 'setting_key' => 'registration', 'setting_value' => 'open', 'version' => 1, 'updated_at' => '2031-03-04 09:00:00'], ['setting_value' => Types::JSON]);
        $shared->insert('customer', ['id' => self::CUSTOMER, 'kind' => 'person', 'source' => 'staff', 'status' => 'active', 'revision' => 1, 'created_at' => '2031-03-04 09:00:00', 'updated_at' => '2031-03-04 09:00:00']);
        $shared->insert('customer_person', ['id' => self::PERSON, 'customer_id' => self::CUSTOMER, 'email' => self::ADDRESS, 'locale' => 'en', 'profile_source' => 'staff', 'created_at' => '2031-03-04 09:00:00', 'updated_at' => '2031-03-04 09:00:00']);
        $shared->update('customer', ['main_person_id' => self::PERSON], ['id' => self::CUSTOMER]);

        if (null !== $account) {
            $shared->insert('customer_account', ['id' => self::ACCOUNT, 'person_id' => self::PERSON, 'password_hash' => 'active' === $account ? 'unused' : null, 'status' => $account, 'security_version' => 1, 'version' => 1, 'created_at' => '2031-03-04 09:00:00']);
        }

        return $shared;
    }

    /** A colleague with an active account beside the person of the race, who is the older one and the main person with `$first`. */
    private function colleague(Connection $shared, bool $first): void
    {
        $at = $first ? '2031-03-04 09:30:00' : '2031-03-04 08:00:00';
        $shared->insert('customer_person', ['id' => self::COLLEAGUE, 'customer_id' => self::CUSTOMER, 'email' => 'colleague@example.org', 'locale' => 'en', 'profile_source' => 'staff', 'created_at' => $at, 'updated_at' => $at]);
        $shared->insert('customer_account', ['id' => Uuid::v7()->toRfc4122(), 'person_id' => self::COLLEAGUE, 'password_hash' => 'unused', 'status' => 'active', 'security_version' => 1, 'version' => 1, 'created_at' => $at]);
        $shared->update('customer', ['kind' => 'company', 'company_name' => 'Parallel Ltd'] + ($first ? [] : ['main_person_id' => self::COLLEAGUE]), ['id' => self::CUSTOMER]);
    }

    /** @return string the raw token of a registration that waits for the address of the race */
    private function registration(Connection $shared): string
    {
        $token = self::getContainer()->get(LinkTokens::class)->issue(LinkPurpose::Confirm, new \DateTimeImmutable('2031-03-04 10:00:00'));
        $shared->insert('customer_registration', ['id' => '01890000-0000-7000-8000-0000000eee33', 'email' => self::ADDRESS, 'pending_email' => self::ADDRESS, 'locale' => 'en', 'status' => 'pending', 'generation' => 1, 'token_hash' => $token->hash, 'expires_at' => '2031-03-06 09:00:00', 'pending_since' => '2031-03-04 09:00:00', 'created_at' => '2031-03-04 09:00:00']);

        return $token->raw;
    }

    /** @return string the raw token of a committed link */
    private function link(Connection $shared, LinkPurpose $purpose): string
    {
        $token = self::getContainer()->get(LinkTokens::class)->issue($purpose, new \DateTimeImmutable('2031-03-04 09:59:00'));
        $row = ['id' => Uuid::v7()->toRfc4122(), 'user_id' => self::ACCOUNT, 'entry' => 'account', 'token_hash' => $token->hash, 'expires_at' => $token->expiresAt->format('Y-m-d H:i:s'), 'security_version' => 1, 'created_at' => '2031-03-04 09:59:00'];
        LinkPurpose::Reset === $purpose ? $shared->insert('password_reset_request', $row) : $shared->insert('invitation', $row + ['purpose' => $purpose->value]);

        return $token->raw;
    }

    /** @return array{string, int} state and security version */
    private function account(Connection $shared): array
    {
        $row = $shared->fetchAssociative('SELECT status, security_version FROM customer_account');

        return false === $row ? ['none', 0] : [(string) $row['status'], (int) $row['security_version']];
    }

    private function cleanUp(Connection $shared): void
    {
        foreach (['customer_registration', 'customer_account', 'customer_person', 'customer', 'invitation', 'password_reset_request', 'reset_mail_record', 'remember_device', 'rate_limit_states', 'lock_keys', 'mail_event', 'mail_intent', 'messenger_messages', 'module_settings', 'settings'] as $table) {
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
        $processes = array_map(fn (array $command): Process => $this->ready($command[0], $command[1]), $commands);
        $this->go(microtime(true) + 0.2);
        $results = [];

        foreach ($processes as $process) {
            $process->wait();
            self::assertSame(0, $process->getExitCode(), $process->getErrorOutput() . $process->getOutput());
            $results[] = $process->getOutput();
        }
        // The next round waits for a file of its own.
        unlink($this->start);
        sort($results);

        return $results;
    }

    /** A process that has booted and waits for `go()`. */
    private function ready(string $mode, string $subject): Process
    {
        $projectDir = \dirname(__DIR__, 3);
        $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/customer-credential-hammer.php', $mode, $subject, $this->start], $projectDir, timeout: 120);
        $process->start();
        self::assertTrue($process->waitUntil(static fn (string $type, string $output): bool => Process::ERR === $type && str_contains($output, 'ready')), $process->getErrorOutput() . $process->getOutput());

        return $process;
    }

    /** Starts every waiting process at this instant. A file and not their input, which nobody hands on while the test sleeps. */
    private function go(float $at = 0.0): void
    {
        file_put_contents($this->start . '.new', (string) $at);
        rename($this->start . '.new', $this->start);
    }
}
