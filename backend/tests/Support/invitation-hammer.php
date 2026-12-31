<?php

declare(strict_types=1);

/*
 * One competing process of the one-time link concurrency tests (ParallelInvitationAcceptanceTest,
 * ParallelPasswordResetTest): boots the application kernel on its own database connection like a php-fpm worker, waits
 * for the common start instant and either accepts the invitation with the given token, redeems the reset link with the
 * given token, revokes the open invitations of the given account under the account lock, as the admin's revocation
 * does, invites the given address as an admin (ParallelInvitationAcceptanceTest), or lets one admin deactivate, demote
 * or delete another (ParallelLastAdminTest); for ParallelForgotTest it requests a reset link for the given address, or
 * writes to the limiter and in short transactions for the given seconds. Prints `accepted`, `revoked`, `invited`,
 * `changed`, `conflict`, `written`, `refused` with the rejection code (`refused link_invalid`), `refused` alone for a
 * revocation that came too late, or the class of any other failure. Arguments: `accept <token>`, `reset <token>`,
 * `revoke <account id>`, `invite <address>`, `forgot <address>`, `write <seconds>`, `deactivate <actor id>:<target id>`,
 * `demote <actor id>:<target id>` or `delete <actor id>:<target id>`, then the start instant (Unix seconds with fractions).
 */

use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\EmailAlreadyInUse;
use App\Core\Identity\Application\ForgotBudgets;
use App\Core\Identity\Application\RequestPasswordReset;
use App\Core\Identity\Application\ResetPassword;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Application\StaffInvitations;
use App\Core\Identity\Domain\Invitation;
use App\Core\Shared\Application\Rejected;
use App\Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Lock\LockFactory;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
[, $mode, $subject, $start] = ($argv ?? []) + [null, '', '', '0'];
$wait = (float) $start - microtime(true);

if ($wait > 0) {
    usleep((int) ($wait * 1_000_000));
}

try {
    if ('revoke' === $mode) {
        $locks = $container->get('app.limiter_lock_factory');
        $em = $container->get(EntityManagerInterface::class);
        assert($locks instanceof LockFactory && $em instanceof EntityManagerInterface);
        $lock = $locks->createLock(AcceptInvitation::lockKey($subject));
        $lock->acquire(true);

        try {
            $invitation = $em->getRepository(Invitation::class)->findOneBy(['userId' => $subject]) ?? throw new LogicException('No invitation.');
            $invitation->revoke(new DateTimeImmutable('2031-03-04 10:00:00'));
            $em->flush();
            echo null === $invitation->acceptedAt() ? 'revoked' : 'refused';
        } finally {
            $lock->release();
        }
    } elseif ('deactivate' === $mode || 'demote' === $mode || 'delete' === $mode) {
        $access = $container->get(StaffAccess::class);
        assert($access instanceof StaffAccess);
        [$actor, $target] = explode(':', $subject);

        if ('delete' === $mode) {
            $access->trash($actor, $target);
        }
        match ($mode) {
            'demote' => $access->changeProfiles($actor, $target, ['profiles' => ['ROLE_EDITORIAL']]),
            'delete' => $access->delete($actor, $target),
            default  => $access->deactivate($actor, $target),
        };
        echo 'changed';
    } elseif ('invite' === $mode) {
        $invitations = $container->get(StaffInvitations::class);
        assert($invitations instanceof StaffInvitations);
        $invitations->invite('01890000-0000-7000-8000-0000000eee09', ['email' => $subject, 'profiles' => ['ROLE_EDITORIAL']]);
        echo 'invited';
    } elseif ('reset' === $mode) {
        $reset = $container->get(ResetPassword::class);
        assert($reset instanceof ResetPassword);
        $reset('198.51.100.20', $subject, 'a fresh and long passphrase');
        echo 'accepted';
    } elseif ('forgot' === $mode) {
        $forgot = $container->get(RequestPasswordReset::class);
        assert($forgot instanceof RequestPasswordReset);
        $forgot('198.51.100.' . (1 + crc32($subject) % 250), $subject);
        echo 'accepted';
    } elseif ('write' === $mode) {
        // Competing writers for the forgot test: limiter writes of other clients and short read-then-write transactions.
        $budgets = $container->get(ForgotBudgets::class);
        $connection = $container->get(Connection::class);
        assert($budgets instanceof ForgotBudgets && $connection instanceof Connection);
        $until = microtime(true) + (float) $subject;

        for ($i = 0; microtime(true) < $until; ++$i) {
            $budgets->admit('writer' . $i . '@example.org', '203.0.113.' . ($i % 250 + 1));

            try {
                $connection->transactional(static function (Connection $connection): void {
                    $connection->fetchOne('SELECT COUNT(*) FROM mail_intent');
                    usleep(2000);
                    $connection->executeStatement('UPDATE settings SET budget_queue_max = budget_queue_max');
                });
            } catch (Doctrine\DBAL\Exception\LockWaitTimeoutException|Doctrine\DBAL\Exception\DeadlockException) {
                // This writer is only load; its own lost upgrades do not matter.
            }
        }
        echo 'written';
    } else {
        $accept = $container->get(AcceptInvitation::class);
        assert($accept instanceof AcceptInvitation);
        $accept('198.51.100.20', $subject, 'a fresh and long passphrase');
        echo 'accepted';
    }
} catch (EmailAlreadyInUse) {
    echo 'conflict';
} catch (Rejected $rejected) {
    echo 'refused ' . $rejected->reason->value;
} catch (Throwable $failure) {
    echo $failure::class;
}
