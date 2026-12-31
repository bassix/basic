<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure;

use App\Core\Contact\Application\ContactAssignmentNotice;
use App\Core\Identity\Application\StaffNotices;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

final readonly class IdentityContactAssignmentNotice implements ContactAssignmentNotice
{
    public const string OCCASION = 'contact-assignment';

    private string $linkBase;

    public function __construct(private StaffNotices $notices, private FieldSealer $sealer, string $publicBaseUrl)
    {
        $this->linkBase = rtrim($publicBaseUrl, '/') . '/admin/contact/requests/';
    }

    public function within(\Closure $work, ?string $assigneeId = null): mixed
    {
        return $this->notices->within($work, $assigneeId);
    }

    public function queue(string $assigneeId, string $activityId, string $requestId, string $senderName, ?string $subject): void
    {
        if (!$this->notices->queue($assigneeId, self::OCCASION, [
            'link'    => $this->sealer->seal($this->linkBase . $requestId),
            'name'    => $senderName,
            'subject' => $subject ?? '',
        ], $activityId)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'assigneeId', 'code' => 'invalid']]);
        }
    }
}
