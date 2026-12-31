<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Domain\Operator;
use App\Tests\Support\CanaryOperator;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;

/**
 * Regression for R-95-07 / R-95-70: the real `app:seed` run writes operator contacts and routing addresses to the
 * database with DBAL parameters. None of them may reach a log record (message, context, extra) produced during seeding;
 * no record is cleared.
 */
#[Group('critical')]
final class SeedLogCanaryTest extends KernelTestCase
{
    public function testSeedRunLeavesNoInternalOrContactValueInAnyLogRecord(): void
    {
        $kernel = self::bootKernel();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        self::assertSame(0, $em->getRepository(Operator::class)->count([]), 'The seed must run against an empty database.');

        self::assertSame(0, new CommandTester(new Application($kernel)->find('app:seed'))->execute([]));
        $operator = $em->find(Operator::class, 1);
        self::assertNotNull($operator);

        $secrets = [
            $operator->publicEmail, $operator->publicPhone, $operator->mobile, $operator->whatsapp, $operator->fromAddress, $operator->bounceAddress, $operator->publicReplyAddress,
            ...$operator->contactRecipients, ...$operator->systemRecipients, ...$operator->moderationRecipients,
            $operator->dpoEmail, $operator->owner['email'] ?? null, $operator->owner['phone'] ?? null, $operator->representatives[1]['email'] ?? null,
        ];
        $secrets = array_values(array_filter($secrets, static fn (?string $value): bool => null !== $value && '' !== $value));
        self::assertGreaterThanOrEqual(10, count($secrets));

        $log = '';

        foreach ($handler->getRecords() as $record) {
            $log .= $record->channel . ' ' . $record->message . json_encode([$record->context, $record->extra], \JSON_THROW_ON_ERROR) . "\n";
        }

        foreach ($secrets as $secret) {
            foreach (CanaryOperator::variants($secret) as $variant) {
                self::assertStringNotContainsString($variant, $log, 'A seeded value reached the log: ' . $secret);
            }
        }
    }

    public function testTheSearchWouldNoticeALeakAndDbalStatementsAreNotRecorded(): void
    {
        self::bootKernel();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();
        // Positive control: an ordinary application log line is recorded, a statement on the doctrine channel is not.
        self::getContainer()->get('logger')->info('control canary-control-line');
        self::getContainer()->get('monolog.logger.doctrine')->debug('Executing statement: INSERT canary-doctrine-line');

        $messages = array_map(static fn (\Monolog\LogRecord $record): string => $record->message, $handler->getRecords());
        self::assertContains('control canary-control-line', $messages);
        self::assertNotContains('Executing statement: INSERT canary-doctrine-line', $messages);
    }
}
