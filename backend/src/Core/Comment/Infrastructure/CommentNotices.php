<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailHistory;
use App\Core\Mail\Application\MailLeftovers;
use App\Core\Mail\Application\SweepLeftovers;
use App\Core\Shared\Application\NotificationGuard;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/**
 * The notice to the editors names the author of a comment and quotes the text, but it is a mail to somebody else: no
 * erasure of a person finds it in the outbox. So it is emptied here, with the comment and with the author (#2827). The
 * editors keep the entry with its recipient, time and state; a notice that still waits is not sent any more.
 */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class CommentNotices implements NotificationGuard, MailLeftovers
{
    private const int BATCH_SIZE = 500;

    public function __construct(private Connection $db, private MailHistory $history, private ForgetMailRecords $mails, private SweepLeftovers $sweep)
    {
    }

    /** Notices whose comment or author went before the update, or came back with a backup or a record file. */
    public function __invoke(): void
    {
        $orphans = [];

        foreach (array_chunk($this->history->recordsWithContent(PlanCommentNotification::OCCASION), self::BATCH_SIZE) as $comments) {
            array_push($orphans, ...$this->orphans($comments));
        }
        $this->sweep->each(PlanCommentNotification::OCCASION, $orphans, fn (string $comment) => $this->forget([$comment]));
    }

    /** @param list<string> $comments called in the transaction that takes these comments or their author, while they are there */
    public function forget(array $comments): void
    {
        if ([] !== $comments) {
            $this->mails->forget(PlanCommentNotification::OCCASION, $comments, keepRecipient: true);
            // No mail goes to somebody who comments, so a block of their address has its name from elsewhere (#2848).
            $this->mails->forgetAddressesWithoutReason(array_map(strval(...), $this->db->fetchFirstColumn('SELECT DISTINCT author_email FROM post_comment WHERE id IN (?) AND author_email IS NOT NULL', [$comments], [ArrayParameterType::STRING])));
        }
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        return PlanCommentNotification::OCCASION === $occasion && [] !== $this->orphans([$recordId]) ? 'comment_erased' : null;
    }

    /**
     * @param list<string> $comments
     *
     * @return list<string> those that are gone, and those of a customer whose account is gone
     */
    private function orphans(array $comments): array
    {
        $kept = $this->db->fetchFirstColumn(
            "SELECT id FROM post_comment WHERE id IN (?) AND (author_kind <> 'customer' OR account_id IS NOT NULL)",
            [$comments],
            [ArrayParameterType::STRING],
        );

        return array_values(array_diff($comments, array_map(strval(...), $kept)));
    }
}
