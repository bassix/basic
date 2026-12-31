<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Messenger;

use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Middleware\MiddlewareInterface;
use Symfony\Component\Messenger\Middleware\StackInterface;
use Symfony\Component\Messenger\Stamp\ReceivedStamp;
use Symfony\Component\Messenger\Stamp\SentToFailureTransportStamp;

/**
 * The only path that restarts a failed intent (R-95-51): a SendMailIntent that comes back from the failure transport
 * (`messenger:failed:retry`, a human's decision) carries the SentToFailureTransportStamp; Messenger's own
 * FailedMessageProcessingMiddleware has already re-addressed it to the original transport, so a handler could not tell
 * it from an ordinary redelivery. A failed intent gets a fresh delivery plan, and the delivery itself is queued anew on
 * `async` instead of running on the `failed` receiver: there Messenger would not write a third rejection back into the
 * failure transport, and the message would be lost for the next retry. The message from the failure transport is
 * acknowledged without reaching the handler.
 * Module state never drops a manual retry: it restarts and requeues as usual. SendMailIntentHandler then holds
 * bulk delivery with delayed replacements while the module is off and resumes it on reactivation.
 */
final readonly class RestartFailedMailIntentMiddleware implements MiddlewareInterface
{
    public function __construct(private MailIntents $intents, private MessageBusInterface $bus, private LoggerInterface $logger)
    {
    }

    public function handle(Envelope $envelope, StackInterface $stack): Envelope
    {
        $message = $envelope->getMessage();

        if (!$message instanceof SendMailIntent || !$envelope->last(ReceivedStamp::class) instanceof \Symfony\Component\Messenger\Stamp\StampInterface || !$envelope->last(SentToFailureTransportStamp::class) instanceof \Symfony\Component\Messenger\Stamp\StampInterface) {
            return $stack->next()->handle($envelope, $stack);
        }
        $intent = $this->intents->get($message->intentId);

        $context = ['intentId' => $message->intentId];

        if ($intent instanceof MailIntent && MailIntentStatus::Failed === $intent->status()) {
            $intent->restart();

            if ($this->intents->writeIfFailed($intent)) {
                $this->logger->info('Mail intent restarted.', $context + ['occasion' => $intent->occasion, 'role' => $intent->role]);
            }
        }
        $this->bus->dispatch(new SendMailIntent($message->intentId));
        $this->logger->info('Mail intent requeued from the failure transport.', $context);

        return $envelope;
    }
}
