<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\SentMailbox;
use App\Core\Mail\Application\SentMailboxFolders;
use App\Core\Mail\Application\SentMailboxResult;
use App\Core\Mail\Domain\MailAccount;
use Ddeboer\Imap\ConnectionInterface;

/** Filing never sends SMTP, changes a source message or expunges a mailbox. */
final readonly class DdeboerSentMailbox implements SentMailbox
{
    private const int MAX_OVERVIEW = 10000;

    /** As mail servers and mail programs name the folder in the seven languages; the first one that exists is offered. */
    private const array NAMES = [
        'Sent', 'Sent Items', 'Sent Messages', 'INBOX.Sent', 'Sent Mail', 'Gesendet', 'Gesendete Objekte', 'Gesendete Elemente', 'Gesendete Nachrichten',
        'Envoyés', 'Éléments envoyés', 'Messages envoyés', 'Enviados', 'Elementos enviados', 'Mensajes enviados', 'Inviati', 'Posta inviata', 'Elementi inviati', 'Messaggi inviati',
        'Verzonden', 'Verzonden items', 'Verzonden berichten', 'Wysłane', 'Elementy wysłane', 'Wiadomości wysłane',
    ];

    public function __construct(private ImapConnection $connection, private ?ImapFolderCheck $check = null)
    {
    }

    public function search(MailAccount $account, string $folder, string $messageId): SentMailboxResult
    {
        if (1 !== preg_match('/^<[^<>\x00-\x20\x7f"\\\\]+>$/D', $messageId)) {
            return new SentMailboxResult('uncertain');
        }

        try {
            return $this->connection->with($account, function (ConnectionInterface $connection) use ($folder, $messageId): SentMailboxResult {
                $mailbox = $connection->getMailbox($folder);
                $stream = $connection->getResource()->getStream();

                if (!@imap_reopen($stream, $mailbox->getFullEncodedName())) {
                    return new SentMailboxResult('uncertain');
                }
                $status = @imap_status($stream, $mailbox->getFullEncodedName(), SA_UIDVALIDITY|SA_MESSAGES);

                if (false === $status || $status->uidvalidity < 1) {
                    return new SentMailboxResult('uncertain');
                }
                imap_errors();
                $matches = @imap_search($stream, 'HEADER Message-ID "' . $messageId . '"', SE_UID);
                $errors = imap_errors();

                // Verify the exact header, rather than trusting a substring HEADER search match.
                if (false === $errors && \is_array($matches) && [] !== $matches) {
                    $overview = @imap_fetch_overview($stream, implode(',', $matches), FT_UID);

                    return $this->fromOverview($overview, $messageId, $status->uidvalidity, false);
                }

                if (0 === $status->messages) {
                    return new SentMailboxResult('absent');
                }

                // smtp4dev 3.15 can falsely return no HEADER matches in Sent. Corroborate absence
                // using selected-folder metadata only; a bound is a visible uncertainty, never absence.
                if ($status->messages > self::MAX_OVERVIEW) {
                    return new SentMailboxResult('uncertain');
                }
                $overview = @imap_fetch_overview($stream, '1:*');

                if (!\is_array($overview) || \count($overview) !== $status->messages || false !== imap_errors()) {
                    return new SentMailboxResult('uncertain');
                }

                return $this->fromOverview($overview, $messageId, $status->uidvalidity, true);
            });
        } catch (MailServerNotReached $notReached) {
            throw $notReached;
        } catch (\Throwable) {
            return new SentMailboxResult('uncertain');
        }
    }

    public function append(MailAccount $account, string $folder, string $bytes, \DateTimeImmutable $date): SentMailboxResult
    {
        try {
            $accepted = $this->connection->with($account, static fn (ConnectionInterface $connection): bool => $connection->getMailbox($folder)->addMessage($bytes, '\\Seen', $date));

            if (!$accepted || 1 !== preg_match('/^Message-ID:\s*(<[^\r\n]+>)\r?$/mi', $bytes, $match)) {
                return new SentMailboxResult('uncertain');
            }

            try {
                return $this->search($account, $folder, $match[1]);
            } catch (MailServerNotReached $notReached) {
                throw new MailServerNotReached($notReached->reason, filed: true);
            }
        } catch (MailServerNotReached $notReached) {
            throw $notReached;
        } catch (\Throwable) {
            return new SentMailboxResult('uncertain');
        }
    }

    public function verify(MailAccount $account): SentMailboxFolders
    {
        $folders = ($this->check ?? new ImapFolderCheck($this->connection))->folders($account);
        sort($folders);
        $detected = array_find(array_unique([$account->sentFolder(), ...self::NAMES]), static fn (string $candidate): bool => '' !== $candidate && \in_array($candidate, $folders, true));

        // Authentication and LIST do not prove APPEND permission; only an actual filing does.
        return new SentMailboxFolders($folders, $detected, null);
    }

    /** @param array<object>|false $overview */
    private function fromOverview(array|false $overview, string $messageId, int $uidValidity, bool $complete): SentMailboxResult
    {
        if (false === $overview || false !== imap_errors()) {
            return new SentMailboxResult('uncertain');
        }
        $uids = [];

        foreach ($overview as $item) {
            if (($item->message_id ?? null) === $messageId && ($item->uid ?? 0) > 0) {
                $uids[] = (int) $item->uid;
            }
        }

        return match (\count($uids)) {
            1       => new SentMailboxResult('found', $uidValidity, $uids[0]),
            0       => new SentMailboxResult($complete ? 'absent' : 'uncertain'),
            default => new SentMailboxResult('uncertain'),
        };
    }

}
