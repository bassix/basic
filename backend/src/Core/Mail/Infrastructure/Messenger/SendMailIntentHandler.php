<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Messenger;

use App\Core\Mail\Application\AccountAwareMailTransportFactory;
use App\Core\Mail\Application\BulkMailPolicy;
use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailAccountUnavailable;
use App\Core\Mail\Application\MailBudgetUnavailable;
use App\Core\Mail\Application\MailErrorText;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSendingGate;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\MailStorageBusy;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\MailTransportFactory;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Domain\MessageId;
use App\Core\Mail\Infrastructure\Budget\MailBudget;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Mail\Infrastructure\Mime\MailTokensInvalid;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationDeferral;
use App\Core\Shared\Application\NotificationDeliveryGuard;
use App\Core\Shared\Application\NotificationErasureGuard;
use App\Core\Shared\Application\NotificationGuard;
use App\Core\Shared\Application\OperatorDelivery;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\Mailer\Event\SentMessageEvent;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;
use Symfony\Component\Mailer\Exception\UnexpectedResponseException;
use Symfony\Component\Mailer\Transport\Smtp\SmtpTransport;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\DelayStamp;
use Symfony\Component\Mime\RawMessage;
use Twig\Error\Error as TwigError;

/**
 * The worker's side of R-95-51: one conditional claim that also charges the mail budget once per intent (R-95-18),
 * render, SMTP, `accepted`. Every write after the claim is conditional on still owning it, so a slow worker
 * never overwrites a takeover. A definite rejection (the server answered with an error, the connection could not be
 * opened, the payload or template is broken) is `reject`ed and retried by Messenger with the configured delay; the
 * third one makes the intent `failed` and the message unrecoverable, so it sits in the `failed` transport until
 * `messenger:failed:retry` brings it back through RestartFailedMailIntentMiddleware; an ordinary redelivery for a failed
 * intent (a crash before Messenger wrote that entry) sends nothing and is unrecoverable, so the entry is written now.
 * Right after the claim the requesting context's NotificationGuards are asked whether the record still wants the mail
 * (a revoked or expired invitation does not, R-32-31 step 4): a refusal cancels the intent unsent and drops its payload.
 * The transport's SentMessageEvent marks the server's acceptance: whatever fails afterwards (the reconnect of
 * SmtpTransport's restart threshold, a closed socket) does not turn an accepted mail into a rejection. An uncertain outcome (the connection broke after the message was on the wire) and any other error leave the
 * claim in place: after MAIL_CLAIM_TIMEOUT the next delivery takes over exactly once, then the intent is `unknown`.
 * While a backup holds the mail files the intent goes back to the queue and is tried again every minute; that is no attempt (#2095).
 * A message for an intent that another worker holds, or that waits for budget (above the limit, or the limit unknown
 * because the settings are missing: fail closed), is released: a delayed copy replaces it,
 * so neither the three attempts nor Messenger's retries are consumed. Logs carry the intent ID, occasion, role, result,
 * attempt and duration, never an address, a field or a transport message (R-95-70).
 * An off bulk module holds pending sends with a delayed replacement every 60 seconds (`module_off`), without
 * claiming or charging them. Reactivation resumes delivery; no queued job is acknowledged and forgotten. Terminal
 * intents retain their normal handling, including failed intents returning to the failure transport.
 */
#[AsMessageHandler]
final readonly class SendMailIntentHandler
{
    /** Delay before an intent is retried after the budget could not be read (nothing is claimed in that case). */
    private const int BUDGET_RETRY_SECONDS = 30;

    /** Delay before the next try while a backup holds the mail files (#2095). */
    private const int STORAGE_RETRY_SECONDS = 60;

    private string $workerId;

    /**
     * @param iterable<NotificationGuard>        $guards
     * @param iterable<NotificationDeferral>     $deferrals
     * @param iterable<NotificationErasureGuard> $erasureGuards
     */
    public function __construct(
        private MailIntents $intents,
        private BulkMailPolicy $bulk,
        private MailAccounts $accounts,
        private MailMessageBuilder $builder,
        private MailSnapshotStore $snapshots,
        private MailBudget $budget,
        private MailTransportFactory $transports,
        private EventDispatcherInterface $events,
        private MessageBusInterface $bus,
        private Clock $clock,
        private MailConfiguration $mail,
        private LoggerInterface $logger,
        private MailSuppressions $suppressions,
        #[AutowireIterator('app.notification_guard')]
        private iterable $guards = [],
        #[AutowireIterator('app.notification_deferral')]
        private iterable $deferrals = [],
        string $workerId = '',
        #[AutowireIterator('app.notification_erasure_guard')]
        private iterable $erasureGuards = [],
        private OperatorDelivery $delivery = new OperatorDelivery(),
    ) {
        $this->workerId = '' !== $workerId ? $workerId : \sprintf('%s:%d', (string) gethostname(), getmypid());
    }

    public function __invoke(SendMailIntent $message): void
    {
        $started = hrtime(true);
        $intent = $this->intents->get($message->intentId);
        $context = ['intentId' => $message->intentId];

        if (!$intent instanceof MailIntent) {
            $this->logger->warning('Mail intent not found, message dropped.', $context);

            return;
        }

        $context += ['occasion' => $intent->occasion, 'role' => $intent->role];

        // Erasure cannot wait for an unpaused account, transport or budget.
        if ($this->eraseIfOrphaned($intent)) {
            return;
        }

        // Contact intake is gated at HTTP only: queued notifications and replies still reach operators/visitors.
        if (str_starts_with($intent->occasion, $this->bulk->occasion()) && !$this->bulk->active() && \in_array($intent->status(), [MailIntentStatus::Queued, MailIntentStatus::Sending], true)) {
            $this->release($intent, 60, 'module_off', $context);

            return;
        }

        if (true === $this->accounts->current()?->paused()) {
            $this->release($intent, 60, 'paused', $context);

            return;
        }

        if ($this->bulk->occasion() === $intent->occasion && $this->bulk->isHeld()) {
            // The bounce safety stop holds bulk mail only (R-30-04); other kinds are never held by it.
            $this->release($intent, 60, MailSendingGate::HELD, $context);

            return;
        }

        foreach ($this->deferrals as $deferral) {
            // The requesting context asks to wait without ending the mail (a paused campaign); it goes out unchanged afterwards.
            $wait = $deferral->wait($intent->occasion, $intent->recordId);

            if (null !== $wait) {
                $this->release($intent, max(1, $wait), 'deferred', $context);

                return;
            }
        }
        $held = [];
        $guards = [];

        try {
            foreach ($this->guards as $guard) {
                $guards[] = $guard;

                if (!$guard instanceof NotificationDeliveryGuard) {
                    continue;
                }

                foreach ($guard->deliveryLocks($intent->occasion, $intent->recordId) as $lock) {
                    // Wait before claiming so contention never consumes a delivery attempt or budget.
                    if (!$lock->acquire()) {
                        $this->release($intent, 5, 'delivery_busy', $context);

                        return;
                    }
                    $held[] = $lock;
                }
            }
            $this->deliver($intent, $guards, $context, $started);
        } finally {
            foreach (array_reverse($held) as $lock) {
                $lock->release();
            }
        }
    }

    /**
     * @param list<NotificationGuard> $guards
     * @param array<string, mixed>    $context
     */
    private function deliver(MailIntent $intent, array $guards, array $context, int $started): void
    {
        $now = $this->clock->now();

        try {
            $claimed = $this->intents->claim($intent->id, $this->workerId, $now, $this->mail->claimTimeout, $this->budget->mailsPerHour());
        } catch (MailBudgetUnavailable $exception) {
            // Settings missing, lock store or count down: nothing was claimed or charged, the intent waits (fail closed). The
            // wait is short: a transient outage (for example right after a worker restart) must not park the mail for
            // the whole claim timeout (600 s by default), as nothing is held that has to expire first (#952).
            $this->release($intent, self::BUDGET_RETRY_SECONDS, 'budget_unavailable', $context + ['error' => ($exception->getPrevious() ?? $exception)::class]);

            return;
        }

        if (!$claimed instanceof MailIntent) {
            $intent = $this->intents->get($intent->id) ?? throw new UnrecoverableMessageHandlingException('The mail intent vanished during the claim.');
            $claimedAt = $intent->claimedAt();

            if (MailIntentStatus::Sending === $intent->status() && $claimedAt instanceof \DateTimeImmutable) {
                $this->release($intent, max(1, $claimedAt->getTimestamp() + $this->mail->claimTimeout - $now->getTimestamp()), 'claimed_elsewhere', $context);

                return;
            }

            if (MailIntentStatus::Queued === $intent->status() && !$intent->isBudgeted()) {
                $this->release($intent, $this->intents->budgetFreeIn($now), 'budget_exhausted', $context);

                return;
            }
            $this->logger->info('Mail intent not sent.', $context + ['result' => $intent->status()->value, 'durationMs' => $this->elapsed($started)]);

            if (MailIntentStatus::Failed === $intent->status()) {
                throw new UnrecoverableMessageHandlingException('The mail intent is failed; the message belongs to the failure transport.');
            }

            return;
        }
        $intent = $claimed;
        $claimedAt = $intent->claimedAt() ?? $now;
        $write = fn (string $step): bool => $this->intents->writeIfOwner($intent, $this->workerId, $claimedAt) || $this->lost($step, $context);

        $refusal = static function (bool $handoff = false) use ($guards, $intent): ?string {
            foreach ($guards as $guard) {
                if ($handoff && !$guard instanceof NotificationDeliveryGuard) {
                    continue;
                }
                $reason = $guard->refusal($intent->occasion, $intent->recordId);

                if (null !== $reason) {
                    return $reason;
                }
            }

            return null;
        };
        $cancel = function (string $reason) use ($intent, $write, $context, $started): void {
            $intent->cancel($reason);

            if ($write('cancel')) {
                $this->logger->info('Mail intent cancelled.', $context + ['result' => 'cancelled', 'reason' => $reason, 'durationMs' => $this->elapsed($started)]);
            }
        };
        $reason = $refusal();

        if (null !== $reason) {
            $cancel($reason);

            return;
        }

        // Also protect notifications queued before an upgrade and manual resends.
        $reason = $this->delivery->failure($intent->role, $intent->address);

        if (null !== $reason) {
            $intent->failEvidence($reason);

            if ($write($reason)) {
                $this->logger->warning('Operator notification not sent.', $context + ['result' => 'failed', 'reason' => $reason]);
            }

            return;
        }

        if ($this->suppressions->isSuppressed($intent->address)) {
            // R-33-31: a blocked address ends `failed` (`suppressed`) before anything is rendered or sent; no retry helps.
            $intent->failEvidence('suppressed');

            if ($write('suppressed')) {
                $this->logger->info('Mail intent suppressed.', $context + ['result' => 'failed', 'reason' => 'suppressed', 'durationMs' => $this->elapsed($started)]);
            }

            return;
        }
        $attempt = $intent->attempts() + 1;
        $connected = false;
        $accepted = false;
        $sent = static function (SentMessageEvent $event) use (&$accepted): void {
            $accepted = true;
        };
        $this->events->addListener(SentMessageEvent::class, $sent);

        try {
            try {
                $retained = BusinessMailKinds::retainsContent($intent->occasion);
                $snapshotBytes = null;

                if ($retained && null !== $intent->snapshotSha256()) {
                    $snapshotBytes = $this->snapshots->read($intent);
                    $raw = new RawMessage($snapshotBytes);
                    $envelope = $this->builder->envelope($intent);
                } else {
                    $mail = $this->builder->build($intent);

                    if ($retained) {
                        $serialized = $mail->email->toString();

                        if (!str_ends_with($serialized, "\r\n")) {
                            $serialized .= "\r\n";
                        }
                        $staged = $this->snapshots->stage($intent, $serialized, ['subject' => (string) $mail->email->getSubject(), 'html' => (string) $mail->email->getHtmlBody(), 'text' => (string) $mail->email->getTextBody()]);
                        $intent->prepare($staged['path'], hash('sha256', $staged['bytes']), $staged['sidecarSha256'], \strlen($staged['bytes']), (string) MessageId::inMail($staged['bytes'], $intent->id), (string) $mail->email->getSubject());

                        if (!$write('prepare')) {
                            return;
                        }
                        $snapshotBytes = $this->snapshots->read($intent);
                        $raw = new RawMessage($snapshotBytes);
                        $envelope = $mail->envelope;
                    } else {
                        $intent->recordSubject((string) $mail->email->getSubject(), $mail->email->getHeaders()->get('Message-ID')?->getBodyAsString());

                        if (!$write('subject')) {
                            return;
                        }
                        $raw = $mail->email;
                        $envelope = $mail->envelope;
                    }
                }
            } catch (MailTokensInvalid $exception) {
                $intent->failEvidence('mail_tokens_invalid');
                $write('mail_tokens');
                $this->logger->error('The e-mail token set is missing or invalid.', $context + ['reason' => 'mail_tokens_invalid', 'detail' => $exception->getMessage()]);

                return;
            } catch (MailStorageBusy $busy) {
                throw $busy;
            } catch (\RuntimeException $exception) {
                $intent->failEvidence();
                $write('snapshot_evidence');
                $this->logger->error('Mail snapshot evidence unavailable.', $context + ['reason' => 'snapshot_unavailable']);

                return;
            }
            $transport = $this->transports instanceof AccountAwareMailTransportFactory ? $this->transports->transportFor($intent) : $this->transports->transport();

            // Retained snapshots use their erasure lease; database work stays outside that lease.
            if ($retained && ($this->eraseIfOrphaned($intent) || !$write('delivery'))) {
                return;
            }

            $send = function (RawMessage $message) use ($transport, $envelope, &$connected, $retained, $intent, $write, $refusal): ?string {
                // The connection phase first: a host that refuses or rejects the session has received nothing.
                if ($transport instanceof SmtpTransport) {
                    $transport->start();
                }

                // Private identity notices have no retained snapshot. Check after connecting, before any message is sent.
                if (!$retained && ($this->eraseIfOrphaned($intent) || !$write('delivery'))) {
                    return null;
                }

                // Eligibility may have changed during rendering or SMTP startup.
                $reason = $refusal(handoff: true);

                if (null !== $reason) {
                    return $reason;
                }
                $connected = true;
                $transport->send($message, $envelope);

                return null;
            };

            if ($retained) {
                // Re-read the verified immutable snapshot under the erasure lease; cached bytes cannot cross erasure.
                // Write any refusal only after releasing the lease, just like acceptance and archive writes.
                $reason = $this->snapshots->useForDelivery($intent, static function (string $bytes) use ($transport, $send): ?string {
                    if ($transport instanceof SmtpTransport) {
                        if (!str_ends_with($bytes, "\r\n")) {
                            throw new \RuntimeException('The prepared SMTP snapshot has no terminal CRLF.');
                        }
                        // Symfony adds CRLF before DATA's terminator; keep the receiver's bytes equal to the snapshot.
                        $bytes = substr($bytes, 0, -2);
                    }

                    return $send(new RawMessage($bytes));
                });
            } else {
                $reason = $send($raw);
            }

            if (null !== $reason) {
                $cancel($reason);
            }

            if (!$connected) {
                return;
            }
        } catch (MailStorageBusy) {
            // The lease is taken before the first contact with the mail server, so nothing went out: the mail waits, however long the backup takes.
            $intent->postpone();

            if ($write('postpone')) {
                $this->release($intent, self::STORAGE_RETRY_SECONDS, 'storage_busy', $context);
            }

            return;
        } catch (TransportExceptionInterface|TwigError|\InvalidArgumentException|MailAccountUnavailable $exception) {
            if ($accepted) {
                $this->logger->notice('Mail transport failed after the server accepted the message.', $context + ['error' => $exception::class]);
            } elseif ($connected && !$exception instanceof UnexpectedResponseException) {
                // The connection broke while the message was on the wire: the server may have accepted it. Bounded like a
                // crash: the claim stays, the copy arrives after the claim timeout for the one takeover.
                $this->release($intent, $this->mail->claimTimeout, 'outcome_uncertain', $context + ['attempt' => $attempt, 'durationMs' => $this->elapsed($started)]);

                return;
            } else {
                $this->rejected($intent, $exception, $attempt, $write, $context + ['durationMs' => $this->elapsed($started)]);

                return;
            }
        } finally {
            $this->events->removeListener(SentMessageEvent::class, $sent);
        }
        $archive = MailArchive::forAccepted($intent, $this->clock->now());
        $intent->accept($this->clock->now());

        if ($this->intents->acceptWithArchive($intent, $archive, $this->workerId, $claimedAt)) {
            $this->logger->info('Mail intent accepted.', $context + ['result' => 'accepted', 'attempt' => $attempt, 'durationMs' => $this->elapsed($started)]);
        }
    }

    private function eraseIfOrphaned(MailIntent $intent): bool
    {
        foreach ($this->erasureGuards as $guard) {
            if ($guard->eraseIfOrphaned($intent->recordId)) {
                return true;
            }
        }

        return false;
    }

    /**
     * A definite rejection: back to the queue for Messenger's retry, or `failed` and unrecoverable after the third one.
     *
     * @param callable(string): bool $write
     * @param array<string, mixed>   $context
     */
    private function rejected(MailIntent $intent, \Throwable $exception, int $attempt, callable $write, array $context): void
    {
        $intent->reject($this->reason($exception));

        if (!$write('reject')) {
            return;
        }
        $this->logger->warning('Mail intent rejected.', $context + ['result' => $intent->status()->value, 'reason' => $intent->failureReason(), 'attempt' => $attempt] + ('payload_invalid' === $intent->failureReason() ? ['exception_class' => $exception::class] : []));

        // Messenger writes this into the log and into the queue of failed messages. So the answer of the server goes along
        // without the address, and the exception that holds it does not go along at all.
        $cause = $exception::class . ': ' . MailErrorText::withoutAddresses($exception->getMessage(), $intent->address);

        if (MailIntentStatus::Failed === $intent->status()) {
            throw new UnrecoverableMessageHandlingException(\sprintf('Mail intent failed after %d rejected attempts. %s', MailIntent::MAX_ATTEMPTS, $cause), $exception->getCode());
        }

        throw new RecoverableMessageHandlingException(\sprintf('Mail intent rejected, attempt %d. %s', $attempt, $cause), $exception->getCode());

    }

    /** @param array<string, mixed> $context */
    private function release(MailIntent $intent, int $seconds, string $result, array $context): void
    {
        $this->bus->dispatch(new Envelope(new SendMailIntent($intent->id), [new DelayStamp($seconds * 1000)]));
        $this->logger->info('Mail intent released.', $context + ['result' => $result, 'status' => $intent->status()->value, 'delaySeconds' => $seconds]);
    }

    /**
     * Another worker took the intent over after this one's claim expired; its result stands, this one is dropped. After
     * a send this is the one duplicate R-95-51 allows.
     *
     * @param array<string, mixed> $context
     */
    private function lost(string $step, array $context): bool
    {
        $this->logger->warning('Mail intent claim lost, result dropped.', $context + ['result' => 'claim_lost', 'step' => $step]);

        return false;
    }

    /** A reason code without the transport's text: SMTP responses may echo addresses, factories echo the DSN. */
    private function reason(\Throwable $exception): string
    {
        return match (true) {
            $exception instanceof MailAccountUnavailable      => $exception->reason,
            $exception instanceof UnexpectedResponseException => 'smtp_' . $exception->getCode(),
            $exception instanceof TransportExceptionInterface => 'transport_error',
            $exception instanceof TwigError                   => 'render_failed',
            default                                           => 'payload_invalid',
        };
    }

    private function elapsed(int $started): int
    {
        return (int) round((hrtime(true) - $started) / 1_000_000);
    }
}
