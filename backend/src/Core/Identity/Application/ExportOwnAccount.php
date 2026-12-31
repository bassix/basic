<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\MailHistory;
use App\Core\Shared\Application\Clock;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;

/**
 * Explicit export allowlist. Devices and comments use bounded pages; mail metadata is streamed without a disk copy.
 *
 * @phpstan-import-type OwnComment from AccountComments
 *
 * @phpstan-type AccountExportData array{
 *     email: string,
 *     name: ?string,
 *     language: string,
 *     profiles: list<string>,
 *     createdAt: string,
 *     confirmedAt: ?string,
 *     lastSignInAt: ?string,
 *     devices: iterable<array{label: string, createdAt: string, lastUsedAt: string, expiresAt: string, rememberedUntil: ?string}>,
 *     messages: iterable<array{kind: string, sentAt: string}>,
 *     comments: iterable<OwnComment>,
 *     ...<string, mixed>
 * }
 */
final readonly class ExportOwnAccount
{
    public function __construct(
        private LiveOwnAccount $accounts,
        private AccountExportBudget $budget,
        private SignedInDevices $devices,
        private Invitations $links,
        private MailHistory $mails,
        private Clock $clock,
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        private PasswordResetRequests $resets,
        private AccountComments $comments,
        private AccountRecordSet $records,
    ) {
    }

    /** @return AccountExportData */
    public function __invoke(string $id, int $version): array
    {
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($id));
        $lock->acquire(true);

        try {
            $user = $this->accounts->get($id, 'account', $version);
            $this->budget->admit($id);
            $data = $this->data($user);
        } catch (\Throwable $failure) {
            $this->audit($id, 'failure');

            throw $failure;
        } finally {
            $lock->release();
        }

        return $data;
    }

    /**
     * The caller authorises customers.read. Re-read membership under the same account lock as the own export;
     * inactive and trashed accounts remain exportable for access requests, including while the module is off.
     *
     * @param \Closure(): void $stillAllowed runs under the lock before anything is read, and throws when the actor may not have the
     *                                       file any more
     *
     * @return AccountExportData
     */
    public function forCustomer(string $actorId, string $id, CustomerDirectory $directory, \Closure $stillAllowed): array
    {
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($id));
        $lock->acquire(true);

        try {
            $stillAllowed();
            $user = $directory->account($id);
            $this->budget->admit($actorId);

            return $this->data($user);
        } catch (\Throwable $failure) {
            $this->audit($id, 'failure', $actorId);

            throw $failure;
        } finally {
            $lock->release();
        }
    }

    /** @param callable(): void $consume */
    public function stream(string $id, callable $consume, ?string $actorId = null): void
    {
        try {
            $consume();
        } catch (\Throwable $failure) {
            $this->audit($id, 'failure', $actorId);

            throw $failure;
        }
        $this->audit($id, 'success', $actorId);
    }

    /** @return AccountExportData */
    private function data(User $user): array
    {
        $id = $user->id;

        return [
            'email'    => $user->email()->value,
            'name'     => $user->displayName(),
            'language' => $user->locale(),
            'profiles' => array_map(static fn (Profile $profile): string => match ($profile) {
                Profile::Admin     => 'Administrator',
                Profile::Editorial => 'Editorial',
                Profile::Contact   => 'Contact',
                Profile::Customer  => 'Customer',
            }, $user->profiles()),
            'createdAt'    => $user->createdAt->format(DATE_ATOM),
            'confirmedAt'  => $this->links->confirmedAt($id)?->format(DATE_ATOM),
            'lastSignInAt' => $user->lastLoginAt()?->format(DATE_ATOM),
            'devices'      => $this->devices($id),
            'messages'     => new AccountMessages($this->mails, $this->links, $this->resets)->of($id),
            'comments'     => $this->comments->export($id),
        ] + $this->records->export($id);
    }

    /** @return iterable<array{label: string, createdAt: string, lastUsedAt: string, expiresAt: string, rememberedUntil: ?string}> */
    private function devices(string $id): iterable
    {
        $now = $this->clock->now()->getTimestamp();
        $pages = (int) ceil($this->devices->countFor($id, $now) / SignedInDevices::PAGE_SIZE);

        for ($page = 1; $page <= $pages; ++$page) {
            foreach ($this->devices->forUser($id, $now, $page) as $device) {
                yield [
                    'label'           => $device->label,
                    'createdAt'       => gmdate(DATE_ATOM, $device->createdAt),
                    'lastUsedAt'      => gmdate(DATE_ATOM, $device->lastUsedAt),
                    'expiresAt'       => gmdate(DATE_ATOM, $device->expiresAt),
                    'rememberedUntil' => null === $device->rememberUntil ? null : gmdate(DATE_ATOM, $device->rememberUntil),
                ];
            }
        }
    }

    private function audit(string $id, string $result, ?string $actorId = null): void
    {
        $this->securityLogger->info('Account export.', [
            'event'   => 'account_exported',
            'result'  => $result,
            'userId'  => $id,
            'actorId' => $actorId ?? $id,
        ]);
    }
}
