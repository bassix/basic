<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailHistory;
use App\Core\Mail\Application\MailLeftovers;
use App\Core\Mail\Application\SweepLeftovers;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationGuard;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/**
 * The notice about an assigned request names the visitor, but it is a mail to a colleague. The deletion of the request empties
 * it (DoctrineContactActivities). This is for what the deletion did not find: notices from before the update and from a
 * backup. None of them is sent, and the daily task and the replay after a restore empty them (#2836).
 */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class AssignmentNotices implements NotificationGuard, MailLeftovers
{
    private const string OCCASION = IdentityContactAssignmentNotice::OCCASION;

    public function __construct(private Connection $db, private MailHistory $history, private ForgetMailRecords $mails, private SweepLeftovers $sweep, private FieldSealer $sealer)
    {
    }

    public function __invoke(): void
    {
        $this->sweep->each(self::OCCASION, $this->history->recordsWithContent(self::OCCASION), function (string $record): void {
            if (!$this->hasRequest($record)) {
                $this->mails->forget(self::OCCASION, [$record], keepRecipient: true);
            }
        });
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        return self::OCCASION === $occasion && !$this->hasRequest($recordId) ? 'contact_deleted' : null;
    }

    private function hasRequest(string $record): bool
    {
        // The history of a request goes with the request.
        if (false !== $this->db->fetchOne('SELECT id FROM contact_activity WHERE id = ?', [$record], [ParameterType::STRING])) {
            return true;
        }

        // Before the update a notice had an id of its own, and only its link says which request it is about.
        try {
            $link = $this->sealer->open($this->history->fieldOf(self::OCCASION, $record, 'link') ?? '');
        } catch (\InvalidArgumentException) {
            // Sealed with another key: the worker cannot open it either, so this notice can never be sent.
            return false;
        }

        return false !== $this->db->fetchOne('SELECT id FROM contact_request WHERE id = ?', [basename($link)], [ParameterType::STRING]);
    }
}
