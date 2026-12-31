<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Infrastructure\WorkerTransactionGuard;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Middleware\MiddlewareInterface;
use Symfony\Component\Messenger\Middleware\StackInterface;
use Symfony\Component\Messenger\Middleware\StackMiddleware;
use Symfony\Component\Messenger\Stamp\ConsumedByWorkerStamp;

/**
 * After a failed message of a worker the connection counts no transaction (#3082). What a real worker does with it is
 * in HiddenDeadlockTest.
 */
#[Group('critical')]
final class WorkerTransactionGuardTest extends TestCase
{
    /**
     * @param bool $fromQueue whether a worker took the message from a queue
     * @param bool $counted   whether Doctrine still counts a transaction when the handler has failed
     * @param bool $fails     whether the handler fails
     */
    #[DataProvider('messages')]
    public function testOnlyAFailedMessageOfAWorkerThatLeftACountedTransactionClosesTheConnection(bool $fromQueue, bool $counted, bool $fails, bool $closes): void
    {
        $connection = $this->createMock(Connection::class);
        $connection->method('isTransactionActive')->willReturn($counted);
        $connection->expects($closes ? self::once() : self::never())->method('close');
        $failure = new \RuntimeException('the handler failed');
        $envelope = new Envelope(new \stdClass(), $fromQueue ? [new ConsumedByWorkerStamp()] : []);

        try {
            $handled = new WorkerTransactionGuard($connection)->handle($envelope, $this->stack($fails ? $failure : null));
            self::assertFalse($fails);
            self::assertSame($envelope, $handled);
        } catch (\RuntimeException $thrown) {
            self::assertSame($failure, $thrown, 'The failure of the handler passes as it is.');
        }
    }

    /** @return iterable<string, array{bool, bool, bool, bool}> */
    public static function messages(): iterable
    {
        yield 'a failed message of a worker with a counted transaction' => [true, true, true, true];

        yield 'a failed message of a worker without one' => [true, false, true, false];

        yield 'a message handled at once inside the transaction of a request' => [false, true, true, false];

        yield 'a message of a worker that was handled' => [true, true, false, false];
    }

    private function stack(?\Throwable $failure): StackInterface
    {
        return new StackMiddleware(new readonly class($failure) implements MiddlewareInterface {
            public function __construct(private ?\Throwable $failure)
            {
            }

            public function handle(Envelope $envelope, StackInterface $stack): Envelope
            {
                return $this->failure instanceof \Throwable ? throw $this->failure : $envelope;
            }
        });
    }
}
