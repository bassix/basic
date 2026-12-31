<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailArchive;
use Symfony\Component\Messenger\MessageBusInterface;

final readonly class RetryMailArchive
{
    public function __construct(private MailArchives $archives, private MailIntents $intents, private MailAccounts $accounts, private MailSnapshotStore $snapshots, private SentMailbox $mailbox, private MessageBusInterface $bus)
    {
    }

    public function retry(string $id): MailArchive
    {
        $archive = $this->archives->get($id);
        $intent = $this->intents->get($id);
        $account = $this->accounts->current();

        if (!$archive instanceof MailArchive || !$intent instanceof \App\Core\Mail\Domain\MailIntent || !$account instanceof \App\Core\Mail\Domain\MailAccount || $account->id !== $archive->accountId || !$account->imapVerified() || null === $archive->imapFingerprint || !hash_equals($archive->imapFingerprint, $account->imapFingerprint()) || str_starts_with($intent->address, 'anonymized:')) {
            throw new \DomainException('The Sent copy source is unavailable.');
        }
        $this->snapshots->read($intent);
        $folders = $this->mailbox->verify($account);

        if (!\in_array($archive->folder, $folders->folders, true)) {
            throw new \DomainException('The Sent folder is unavailable.');
        }

        if (!$this->archives->retry($archive)) {
            throw new \DomainException('The Sent copy is not retryable.');
        }
        $this->bus->dispatch(new ArchiveMailIntent($id));

        return $archive;
    }
}
