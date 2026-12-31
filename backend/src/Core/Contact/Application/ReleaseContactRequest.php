<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\MessageBusInterface;

/**
 * Releases a quarantined request (R-95-13, R-32-24): one conditional write moves it from `spam` to `new`, and in the
 * same transaction ContactRequestReceived runs the delivery plan of a fresh request (PlanContactMails). Of concurrent
 * or repeated releases exactly one wins; the others change nothing and plan nothing. The release runs under the
 * submission lock, because the plan checks the queue budget like an intake (R-95-18); a full queue refuses with 429
 * and leaves the request in the quarantine.
 */
final readonly class ReleaseContactRequest
{
    public function __construct(
        private ContactRequests $requests,
        private ContactActivities $activities,
        private ContactStaffDirectory $staff,
        private \App\Core\Shared\Application\Clock $clock,
        private Transaction $transaction,
        private MessageBusInterface $eventBus,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private ContactAttachments $attachments,
    ) {
    }

    /**
     * @throws UnknownContactRequest
     * @throws ContactStatusRefused  when the request is not (or no longer) `spam`
     * @throws Rejected              when the queue budget cannot hold the planned mails
     */
    public function __invoke(string $id, ?string $actorId = null): ContactRequestView
    {
        $lock = $this->locks->createLock(SubmitContactRequest::LOCK, SubmitContactRequest::LOCK_TTL);
        $lock->acquire(true);

        try {
            $this->transaction->run(function () use ($id, $actorId): void {
                if (!$this->requests->release($id)) {
                    throw $this->requests->get($id) instanceof \App\Core\Contact\Domain\ContactRequest ? new ContactStatusRefused(ContactStatusRefused::TRANSITION) : new UnknownContactRequest();
                }

                if (null !== $actorId) {
                    $this->activities->add(\App\Core\Contact\Domain\ContactActivity::status(\Symfony\Component\Uid\Uuid::v7()->toRfc4122(), $id, \App\Core\Contact\Domain\ContactRequestStatus::New, $actorId, $this->clock->now()));
                }
                $this->eventBus->dispatch(new ContactRequestReceived($id));
            });
        } catch (HandlerFailedException $failure) {
            throw array_first($failure->getWrappedExceptions(Rejected::class, true)) ?? $failure;
        } finally {
            $lock->release();
        }

        $request = $this->requests->get($id) ?? throw new UnknownContactRequest();

        return ContactRequestView::of($request, null === $request->assigneeId ? null : $this->staff->findEligible($request->assigneeId))->withAttachments($this->attachments->forContact($id));
    }
}
