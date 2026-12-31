<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Mail\Application\MailHistory;

/** The accepted mails of one account for its export: kind and date, never an address, a subject or a text. */
final readonly class AccountMessages
{
    private const int BATCH_SIZE = 100;

    public function __construct(private MailHistory $mails, private Invitations $links, private PasswordResetRequests $resets)
    {
    }

    /**
     * @param ?\DateTimeImmutable $since only mails asked for after this moment, also when an older one went out later
     *
     * @return iterable<array{kind: string, sentAt: string}> streamed, without a copy in memory
     */
    public function of(string $accountId, ?\DateTimeImmutable $since = null): iterable
    {
        foreach ($this->all($accountId) as $mail) {
            if (!$since instanceof \DateTimeImmutable || new \DateTimeImmutable($mail['createdAt']) > $since) {
                yield ['kind' => $mail['kind'], 'sentAt' => $mail['sentAt']];
            }
        }
    }

    /** @return iterable<array{kind: string, sentAt: string, createdAt: string}> */
    private function all(string $accountId): iterable
    {
        foreach ($this->mails->sentToAccount($accountId) as $mail) {
            // Before confirmation, exposing the mail would distinguish a free address from an occupied one.
            if ('account-email-change' === $mail['kind'] && !$this->links->emailChangeConfirmed($mail['recordId'], $accountId)) {
                continue;
            }

            yield $mail;
        }

        // Recovery links prove ownership through their business record without marking the neutral mail context.
        $records = [];

        foreach ($this->resets->mailRecordIds($accountId) as $record) {
            $records[] = $record;

            if (self::BATCH_SIZE === \count($records)) {
                yield from $this->mails->sentWithoutOwnerForRecords(RequestPasswordReset::MAIL, $records);
                $records = [];
            }
        }

        yield from $this->mails->sentWithoutOwnerForRecords(RequestPasswordReset::MAIL, $records);
    }
}
