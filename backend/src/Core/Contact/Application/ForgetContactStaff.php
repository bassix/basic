<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\StaffAccessRevoked;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;

/** Called inside Identity's account transaction when staff access changes. */
final readonly class ForgetContactStaff
{
    public function __construct(private ContactRequests $requests, private ContactReplies $replies, private ContactActivities $activities)
    {
    }

    #[AsEventListener]
    public function __invoke(StaffAccessRevoked $event): void
    {
        $this->requests->unassignStaff($event->userId);

        // Only hard deletion removes historical attribution.
        if ($event->erased) {
            $this->replies->forgetAuthor($event->userId);
            $this->activities->forgetAuthor($event->userId);
        }
    }
}
