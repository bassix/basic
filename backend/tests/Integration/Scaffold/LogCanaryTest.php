<?php

declare(strict_types=1);

namespace App\Tests\Integration\Scaffold;

use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * Log canary (R-95-70): writes canary strings under every redacted key through the real Monolog loggers of the kernel
 * and asserts that none of them reaches the handler, while non-sensitive context survives.
 */
#[Group('critical')]
final class LogCanaryTest extends KernelTestCase
{
    private const array KEYS = ['password', 'token', 'sig', 'authorization', 'cookie', 'toRecipients', 'email', 'message', 'body'];

    public function testCanariesNeverReachTheLogHandler(): void
    {
        $container = self::getContainer();
        $handler = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        $canaries = [];
        $context = ['requestId' => 'req-1234', 'result' => 'sent'];

        foreach (self::KEYS as $key) {
            $canaries[$key] = 'canary-' . $key . '-' . bin2hex(random_bytes(4));
            $context[$key] = $canaries[$key];
        }
        $context['nested'] = ['Authorization' => 'canary-nested-' . bin2hex(random_bytes(4)), 'userId' => 7];
        $canaries['nested'] = $context['nested']['Authorization'];

        // The default logger and a bundle channel logger: the processor must apply to all channels.
        foreach (['logger', 'monolog.logger.deprecation'] as $loggerId) {
            $logger = $container->get($loggerId);
            self::assertInstanceOf(LoggerInterface::class, $logger);
            $logger->warning('Canary run for ' . $loggerId . '.', $context);
        }

        $records = $handler->getRecords();
        self::assertCount(2, $records);

        $captured = '';

        foreach ($records as $record) {
            $captured .= $record->message . json_encode([$record->context, $record->extra], \JSON_THROW_ON_ERROR);
            self::assertSame('req-1234', $record->context['requestId']);
            self::assertSame('sent', $record->context['result']);
            self::assertSame(7, $record->context['nested']['userId']);
            self::assertSame('[redacted]', $record->context['password']);
        }

        foreach ($canaries as $key => $canary) {
            self::assertStringNotContainsString($canary, $captured, \sprintf('The canary of "%s" leaked into the log.', $key));
        }
    }
}
