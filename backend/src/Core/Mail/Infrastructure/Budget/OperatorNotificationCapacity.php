<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Budget;

use App\Core\Mail\Application\NotificationCapacity;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Site\Application\MailLimits;
use App\Core\Site\Application\MailLimitsReader;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

final readonly class OperatorNotificationCapacity implements NotificationCapacity
{
    public function __construct(
        private Connection $db,
        private MailLimitsReader $rules,
        private Clock $clock,
        private QueueBacklog $queue,
    ) {
    }

    public function allows(int $newIntents): bool
    {
        $rules = ($this->rules)();

        if (!$rules instanceof MailLimits || $newIntents < 1) {
            return false;
        }
        $since = $this->clock->now()->modify('-' . MailBudget::WINDOW_SECONDS . ' seconds');
        $sql = 'SELECT COUNT(*) FROM mail_intent WHERE budgeted_at > ? OR (status = ? AND budgeted_at IS NULL)';
        $reserved = (int) $this->db->fetchOne($sql, [$since, 'queued'], [Types::DATETIME_IMMUTABLE, Types::STRING]);

        return $reserved + $newIntents <= $rules->mailsPerHour
            && $this->queue->queued() + $newIntents <= $rules->queueMax;
    }
}
