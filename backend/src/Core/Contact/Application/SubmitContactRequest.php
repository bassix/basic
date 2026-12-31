<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\AntiSpam\AntiSpamInterface;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Uid\Uuid;

/**
 * The contact use case behind `POST /api/contact` and the no-JS adapter (R-31-02, R-31-03). The chain decides: `ok`
 * stores a `new` request and dispatches ContactRequestReceived synchronously in the same transaction (a throwing
 * handler rolls the row back, R-95-51), `spam` stores the quarantined request without an event, `dropped` stores
 * nothing; every other verdict is a Rejected that the problem listener answers with 422 or 429. Returns the stored
 * request or null; the response is the same 202 in the three cases (R-95-10). Admission and storage run under one
 * database lock shared by every php and worker process (R-95-62): concurrent submissions see each other's rows, so the
 * intake budget and the double-POST window hold across workers and hosts.
 */
final readonly class SubmitContactRequest
{
    /** Shared with every other mail producer (QueueBacklog): the queue budget holds across them. */
    public const string LOCK = QueueBacklog::ADMISSION_LOCK;

    /** Seconds after which an abandoned lock (a crashed process) expires; a submission takes milliseconds. */
    public const int LOCK_TTL = QueueBacklog::ADMISSION_LOCK_TTL;

    /** Seconds until the same form may be sent again when nothing says a better time: the store fails for a moment (#3012). */
    public const int RETRY_AFTER = 5;

    public function __construct(
        private AntiSpamInterface $antiSpam,
        private ContactRequests $requests,
        private Transaction $transaction,
        private MessageBusInterface $eventBus,
        private SiteBrandReader $brand,
        private ClientKey $keys,
        private Clock $clock,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private ContactSubmissionContent $content,
        private ContactAttachments $attachments,
        private ContactAttachmentOwner $owners,
        private ContactStoreFailures $failures,
        private LoggerInterface $logger,
    ) {
    }

    /** Every way in which the store is away for a moment leaves here as one refusal that says when to try again. */
    public function __invoke(Submission $submission): ?ContactRequest
    {
        try {
            return $this->locked($submission);
        } catch (Rejected $rejected) {
            throw Rejection::StoreUnavailable === $rejected->reason && $rejected->retryAfter < 1 ? new Rejected(Rejection::StoreUnavailable, self::RETRY_AFTER, $rejected) : $rejected;
        } catch (\Throwable $failure) {
            // The transaction is rolled back, so nothing of the request is stored. Only when the connection ends during the commit itself
            // nobody can know; then the double-POST window takes the second try for the same request (R-95-11).
            throw $this->failures->isTemporary($failure) ? new Rejected(Rejection::StoreUnavailable, self::RETRY_AFTER, $failure) : $failure;
        }
    }

    private function locked(Submission $submission): ?ContactRequest
    {
        // Given back here and nowhere else: a lock that also releases itself would fail a second time, outside every guard.
        $lock = $this->locks->createLock(self::LOCK, self::LOCK_TTL, autoRelease: false);

        try {
            $lock->acquire(true);

            return $this->admit($submission);
        } finally {
            // The request may be stored by now, so nothing that fails here changes the answer. The lock ends by its time limit.
            try {
                $lock->release();
            } catch (\Throwable $failure) {
                $this->logger->warning('The lock of the contact form was not given back.', ['exception_class' => $failure::class]);
            }
        }
    }

    private function admit(Submission $submission): ?ContactRequest
    {
        $verdict = $this->antiSpam->check($submission);
        $status = match ($verdict->result) {
            Result::Ok                                  => ContactRequestStatus::New,
            Result::Spam                                => ContactRequestStatus::Spam,
            Result::Dropped                             => null,
            Result::RateLimited, Result::BudgetExceeded => throw new Rejected(Rejection::RateLimited, $verdict->retryAfter),
            Result::Expired                             => throw new Rejected(Rejection::TokenExpired),
            Result::Invalid                             => throw new Rejected(Rejection::tryFrom($verdict->reason) ?? Rejection::InvalidRequest, violations: $verdict->violations),
        };

        if (!$status instanceof ContactRequestStatus) {
            return null;
        }
        $request = $this->record($submission, $status);
        $stored = false;

        try {
            $this->transaction->run(function () use ($request, $submission, &$stored): void {
                $this->transaction->afterCommit(static function () use (&$stored): void { $stored = true; });
                $this->requests->add($request);
                // Quarantined requests keep their files too: a release plans the operator mail from the stored request.
                $this->attach($submission, $request);

                if ($request->isNew()) {
                    $this->eventBus->dispatch(new ContactRequestReceived($request->id));
                }
            });
        } catch (\Throwable $failure) {
            if ($stored) {
                // Something that waited for the commit has failed. The request is there with its mails, and the visitor hears so.
                $this->logger->warning('Work after a stored contact request failed.', ['requestId' => $request->id, 'exception_class' => $failure::class]);

                return $request;
            }

            // A handler's refusal (the queue budget of the planned mails) answers like the chain's; the row is rolled back.
            throw $failure instanceof HandlerFailedException ? array_first($failure->getWrappedExceptions(Rejected::class, true)) ?? $failure : $failure;
        }

        return $request;
    }

    /** Only an atomic claim of every pending upload can commit the new request. */
    private function attach(Submission $submission, ContactRequest $request): void
    {
        if ([] === $submission->attachments) {
            return;
        }
        $this->attachments->claim(
            array_values(array_unique($submission->attachments)),
            $this->owners->of($submission->client, $submission->token->ts0 ?? 0),
            $request->id,
            $this->clock->now()->modify(\sprintf('-%d seconds', ReceiveContactAttachment::PENDING_SECONDS)),
        );
    }

    private function record(Submission $submission, ContactRequestStatus $status): ContactRequest
    {
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $fields = $submission->fields;
        [$name, $subject, $message] = [$fields['name'] ?? '', $fields['subject'] ?? null, $fields['message'] ?? ''];
        $content = $this->content->of($submission) ?? throw new Rejected(Rejection::Validation, violations: [['field' => 'attachments', 'code' => 'invalid']]);

        return new ContactRequest(
            Uuid::v7()->toRfc4122(),
            trim($name),
            trim($submission->email),
            null === $subject || '' === trim($subject) ? null : trim($subject),
            trim($message),
            \in_array($submission->locale, $brand->locales, true) ? $submission->locale : $brand->defaultLocale,
            $status,
            $this->keys->hash($submission->client),
            $content['hash'],
            $content['extra'],
            $this->clock->now(),
        );
    }
}
