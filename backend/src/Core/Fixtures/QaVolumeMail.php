<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;

/** Fixture-only metadata history. No dispatcher, restorable request, prepared bytes or archive work.
 *
 * @phpstan-import-type Entry from QaVolumePlan
 */
final class QaVolumeMail
{
    /** @param Entry $row
     *
     * @return list<MailIntent|MailEvent|MailDeliveryReport>
     */
    public function records(QaVolumePlan $plan, array $row, string $subject): array
    {
        $data = $row['data'];
        $intent = MailIntent::queue($data['occasion'], $data['recordId'], $data['role'], $data['address'], [], $row['at']);

        if ($intent->id !== $row['id'] || !str_ends_with($intent->address, '@example.invalid') || !\in_array($data['outcome'], ['accepted', 'failed', 'bounced', 'delayed'], true)) {
            throw new \DomainException('QA volume refused: invalid historical mail identity or outcome.');
        }
        $intent->claim(QaVolumePlan::OWNER, $row['at'], 60);
        $intent->recordSubject($subject);
        'failed' === $data['outcome'] ? $intent->failEvidence('snapshot_unavailable') : $intent->accept($row['at']);
        $key = substr($row['key'], \strlen(QaVolumePlan::OWNER . ':intent:'));
        $records = [$intent, new MailEvent($plan->uuid('event', $key), $intent->id, 'sending', $intent->status()->value, $row['at'])];

        if (\in_array($data['outcome'], ['bounced', 'delayed'], true)) {
            $hard = 'bounced' === $data['outcome'];
            $code = $hard ? '5.1.1' : '4.2.0';
            $at = $row['at']->modify('+60 seconds');
            $records[] = new MailDeliveryReport($plan->uuid('report', $key), hash('sha256', $intent->id), $intent->id, $intent->address, $hard ? MailDeliveryReport::HARD : MailDeliveryReport::DELAYED, $code, $at);
            $records[] = new MailEvent($plan->uuid('event', $key . ':delivery'), $intent->id, 'delivery', $data['outcome'], $at, $code);
        }

        return $records;
    }
}
