<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\InboundScan;
use App\Core\Shared\Application\MailConfiguration;

final readonly class ReadVerifiedInbox implements VerifiedInbox
{
    public function __construct(private MailAccounts $accounts, private IncomingMailbox $mailbox, private MailServerState $state)
    {
    }

    public function serverFault(): ?string
    {
        $account = $this->accounts->current();

        return $account instanceof \App\Core\Mail\Domain\MailAccount && $account->imapVerified() && $this->state->isSilent($account) ? MailServerNotReached::SILENT : null;
    }

    public function isSilence(\Throwable $failure): bool
    {
        return $failure instanceof MailServerNotReached && MailServerNotReached::SILENT === $failure->reason;
    }

    public function sourceKey(): ?string
    {
        $account = $this->accounts->current();

        return $account instanceof \App\Core\Mail\Domain\MailAccount && $account->imapVerified() ? $this->identity($account) : null;
    }

    /** @param InboundScan<InboundMessage>|null $scan */
    public function read(?int $cursorUidValidity, int $afterUid, int $limit, ?InboundScan $scan = null): ?InboundBatch
    {
        if ($limit < 1 || $limit > 100 || $afterUid < 0) {
            throw new \InvalidArgumentException('Invalid incoming mail cursor.');
        }
        $account = $this->accounts->current();

        if (!$account instanceof \App\Core\Mail\Domain\MailAccount || !$account->imapVerified()) {
            return null;
        }
        $sourceKey = $this->identity($account);

        if ($scan instanceof InboundScan && $sourceKey !== $scan->sourceKey) {
            return null;
        }
        $user = $account->imapConfiguration()['username'];

        if ($scan instanceof InboundScan) {
            $scan = new InboundScan($scan->sourceKey, $scan->matches, $scan->checkpoint, $scan->pending, $scan->through, $scan->since, MailConfiguration::isAddress($user) ? $user : null, $scan->deadline);
        }
        $batch = $this->mailbox->read($account, 'INBOX', $cursorUidValidity, $afterUid, $limit, $scan);

        return new InboundBatch($sourceKey, MailConfiguration::isAddress($user) ? $user : null, $batch->uidValidity, $batch->messages, $batch->highestScannedUid, $batch->hasMore, $batch->cursorReset);
    }

    private function identity(\App\Core\Mail\Domain\MailAccount $account): string
    {
        $config = $account->imapConfiguration();

        return hash('sha256', json_encode([$config['host'], $config['port'], $config['encryption'], $config['username']], JSON_THROW_ON_ERROR));
    }
}
