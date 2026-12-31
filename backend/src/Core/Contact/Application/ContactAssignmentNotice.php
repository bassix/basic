<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** Tells a staff member that a contact request was assigned to them; the address never leaves Identity. */
interface ContactAssignmentNotice
{
    /**
     * Runs the work in one writing transaction under the mail admission lock, so an assignment and its MailIntent commit
     * or roll back together (R-95-51). With `$assigneeId` the account lock of that person is taken first, the one every
     * account change holds, so a deactivation or a lost contact right is committed or not yet started while the work runs.
     *
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    public function within(\Closure $work, ?string $assigneeId = null): mixed;

    /**
     * Queues the notice; call it only inside within(). A full queue (rejected as 429) or a failed queue write throws and rolls the
     * caller's work back: a notification is never lost silently (R-95-51).
     *
     * @param string $activityId the assignment in the history of the request: the deletion of the request finds the notice by it (#2836)
     */
    public function queue(string $assigneeId, string $activityId, string $requestId, string $senderName, ?string $subject): void;
}
