<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Messenger;

use App\Core\Mail\Application\MailErrorText;
use App\Core\Mail\Application\MailLeftovers;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Application\SweepLeftovers;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Symfony\Component\ErrorHandler\Exception\FlattenException;
use Symfony\Component\Messenger\Exception\MessageDecodingFailedException;
use Symfony\Component\Messenger\Stamp\ErrorDetailsStamp;
use Symfony\Component\Messenger\Transport\Serialization\SerializerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/**
 * Failed mails from before #2827: their entry in the queue holds the refusal of the mail server as it came, with the
 * address in it, and nothing removes such an entry by itself. SendMailIntentHandler takes the address out before it
 * throws, so entries of today need nothing. The entry keeps its id and can be retried as before.
 */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class FailedMailErrors implements MailLeftovers
{
    public function __construct(private Connection $db, private SerializerInterface $serializer, private SweepLeftovers $sweep)
    {
    }

    public function __invoke(): void
    {
        $ids = $this->db->fetchFirstColumn("SELECT id FROM messenger_messages WHERE queue_name = 'failed' ORDER BY id");
        $this->sweep->each('failed message', array_map(strval(...), $ids), $this->clean(...));
    }

    private function clean(string $id): void
    {
        $body = $this->db->fetchOne("SELECT body FROM messenger_messages WHERE id = ? AND queue_name = 'failed'", [$id], [ParameterType::STRING]);

        if (false === $body) {
            return; // Tried again or removed in the meantime.
        }
        $envelope = $this->serializer->decode(['body' => $body]);
        $message = $envelope->getMessage();

        if ($message instanceof MessageDecodingFailedException) {
            // The serializer hands this over instead of throwing it. Nobody can tell what the entry holds.
            throw new \RuntimeException('The entry cannot be read.');
        }
        $errors = $envelope->all(ErrorDetailsStamp::class);

        if (!$message instanceof SendMailIntent || !array_any($errors, static fn (ErrorDetailsStamp $error): bool => $error->getFlattenException()?->getPrevious() instanceof FlattenException)) {
            return;
        }
        $address = $this->db->fetchOne("SELECT address FROM mail_intent WHERE id = ? AND address NOT LIKE 'anonymized:%'", [$message->intentId], [ParameterType::STRING]);
        $envelope = $envelope->withoutAll(ErrorDetailsStamp::class);

        foreach ($errors as $error) {
            $envelope = $envelope->with(new ErrorDetailsStamp($error->getExceptionClass(), $error->getExceptionCode(), $error->getExceptionMessage() . $this->cause($error, $address)));
        }
        $this->db->update('messenger_messages', ['body' => $this->serializer->encode($envelope)['body']], ['id' => $id], ['body' => ParameterType::STRING]);
    }

    /** Without the address nobody can tell whether the server named its owner in another way, so only the kind of the error stays then. */
    private function cause(ErrorDetailsStamp $error, mixed $address): string
    {
        $cause = $error->getFlattenException()?->getPrevious();

        return match (true) {
            !$cause instanceof FlattenException => '',
            \is_string($address)                => ' ' . $cause->getClass() . ': ' . MailErrorText::withoutAddresses($cause->getMessage(), $address),
            default                             => ' ' . $cause->getClass(),
        };
    }
}
