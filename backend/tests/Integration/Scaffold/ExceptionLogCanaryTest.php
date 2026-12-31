<?php

declare(strict_types=1);

namespace App\Tests\Integration\Scaffold;

use App\Tests\Support\ProbeFailureController;
use App\Tests\Support\ProbeKernel;
use Monolog\Formatter\JsonFormatter;
use Monolog\Formatter\LineFormatter;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * Log canary for exceptions (R-95-70): an exception message is potentially sensitive. The request runs through the real
 * kernel, Symfony's error listener logs the uncaught exception (message text and `exception` context), and neither the
 * JSON nor the line formatted record may contain the secret of the exception message.
 */
#[Group('critical')]
final class ExceptionLogCanaryTest extends KernelTestCase
{
    public function testUncaughtExceptionMessageNeverReachesTheFormattedLog(): void
    {
        $kernel = self::bootKernel();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        $response = $kernel->handle(Request::create(ProbeKernel::ROUTE_FAILURE), HttpKernelInterface::MAIN_REQUEST, true);
        self::assertSame(500, $response->getStatusCode());

        $failures = array_filter(
            $handler->getRecords(),
            static fn (\Monolog\LogRecord $record): bool => \is_array($record->context['exception'] ?? null),
        );
        self::assertNotSame([], $failures, 'The uncaught exception must be logged, with a summary instead of the Throwable.');

        $formatted = '';

        foreach ($handler->getRecords() as $record) {
            $formatted .= new JsonFormatter()->format($record) . new LineFormatter()->format($record);
        }

        self::assertStringContainsString(\RuntimeException::class, $formatted);
        self::assertStringNotContainsString('hunter2', $formatted);
        self::assertStringNotContainsString('db.internal', $formatted);
        self::assertStringNotContainsString(ProbeFailureController::SECRET, $formatted);
    }

    /**
     * @param array<mixed> $options
     */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', true);
    }
}
