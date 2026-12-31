<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\Exception\UnexpectedResponseException;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mailer\Transport\AbstractTransport;
use Symfony\Component\Mime\RawMessage;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * The SMTP server of the worker tests. A script of outcomes decides each send in order: `accept` records the message,
 * `reject` answers like a server that refuses the recipient (550, text with a canary), `down` fails like an
 * unreachable host, `crash` records the message and then dies like a worker killed after SMTP acceptance. The
 * dispatcher is the container's, so MailerAssertionsTrait sees every attempted message.
 */
final class RecordingTransport extends AbstractTransport
{
    public const string ACCEPT = 'accept';

    public const string REJECT = 'reject';

    public const string LOST = 'lost';

    public const string CRASH = 'crash';

    /** @var list<RawMessage> messages the server accepted (including the ones followed by a crash) */
    public array $accepted = [];

    /** @var list<string> envelope senders of the accepted messages */
    public array $envelopeSenders = [];

    /** @var (callable(RawMessage): void)|null runs while the message is "on the wire", before the outcome is applied */
    private $onSend;

    /** @param list<string> $script outcomes in order; the last one repeats */
    public function __construct(private array $script = [self::ACCEPT], ?EventDispatcherInterface $dispatcher = null, ?callable $onSend = null)
    {
        parent::__construct($dispatcher);
        $this->onSend = $onSend;
    }

    public function __toString(): string
    {
        return 'recording://';
    }

    protected function doSend(SentMessage $message): void
    {
        $email = $message->getOriginalMessage();
        $outcome = \count($this->script) > 1 ? array_shift($this->script) : $this->script[0];

        if (null !== $this->onSend) {
            ($this->onSend)($email);
        }

        match ($outcome) {
            self::REJECT => throw new UnexpectedResponseException('Expected response code 250 but got 550 with message "5.1.1 canary-smtp-text <' . implode(',', array_map(static fn (\Symfony\Component\Mime\Address $a): string => $a->getAddress(), $message->getEnvelope()->getRecipients())) . '>".', 550),
            default      => null,
        };
        $this->accepted[] = $email;
        $this->envelopeSenders[] = $message->getEnvelope()->getSender()->getAddress();

        if (self::CRASH === $outcome) {
            throw new WorkerCrashed('The worker died after the server accepted the message.');
        }

        if (self::LOST === $outcome) {
            throw new TransportException('Connection to "canary-smtp-host.invalid:587" has been closed unexpectedly.');
        }
    }
}
