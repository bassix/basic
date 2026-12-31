<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Fixtures\PersonaMailFixtureCommand;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\MailTestRecipientCatalog;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Console\Tester\CommandTester;

final class PersonaMailFixtureTest extends KernelTestCase
{
    private const array IDENTITIES = ['admin' => 'owner@example.invalid', 'editorial' => 'writer@example.invalid', 'contact' => 'desk@example.invalid'];

    public function testCustomEnsuredRoutesAreExactIdempotentAndChangeOnlyOnExplicitRerun(): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $operator = self::getContainer()->get(AdministerOperator::class);
        $before = $operator->record();
        self::assertNotNull($before);
        self::assertSame(0, $this->runFixture());
        $mapped = [...$before, 'contactRecipients' => [self::IDENTITIES['contact']], 'systemRecipients' => [self::IDENTITIES['admin']], 'moderationRecipients' => [self::IDENTITIES['editorial']]];
        self::assertSame($mapped, $operator->record());
        self::assertSame(0, $this->runFixture());
        self::assertSame(2, self::getContainer()->get(EntityManagerInterface::class)->getRepository(FixtureLoad::class)->count([]));
        self::assertSame([self::IDENTITIES['contact'], self::IDENTITIES['admin'], self::IDENTITIES['editorial']], self::getContainer()->get(MailTestRecipientCatalog::class)->recipients());
        $changed = [...self::IDENTITIES, 'admin' => 'replacement@example.invalid'];
        // Refusal is checked before a separate explicit rerun; never infer new ownership from recipient values.
        self::assertSame(1, $this->runFixture($changed));
        self::assertSame($mapped, $operator->record());
    }

    public function testExplicitRerunRequiresThePreviouslyRecordedWholeProfile(): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();
        self::assertSame(0, $this->runFixture());
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $previous = $entities->getRepository(FixtureLoad::class)->findAll();
        self::assertSame(0, $this->runFixture([...self::IDENTITIES, 'admin' => 'replacement@example.invalid'], rerun: true));
        $entities->clear();
        self::assertSame(2, $entities->getRepository(FixtureLoad::class)->count([]));

        foreach ($previous as $receipt) {
            self::assertSame('persona-mail-initialized' === $receipt->id, null !== $entities->find(FixtureLoad::class, $receipt->id));
        }
        $record = self::getContainer()->get(AdministerOperator::class)->record();
        self::assertNotNull($record);
        self::assertSame(['replacement@example.invalid'], $record['systemRecipients'] ?? null);
        self::assertSame(0, $this->runFixture([...self::IDENTITIES, 'admin' => 'replacement@example.invalid']));
        self::assertSame($record, self::getContainer()->get(AdministerOperator::class)->record());
        self::assertSame(2, $entities->getRepository(FixtureLoad::class)->count([]));
    }

    public function testRestoredPersonaRoutesWithoutTheirOwnershipReceiptArePreserved(): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $operator = self::getContainer()->get(AdministerOperator::class);
        $before = $operator->replace([...($operator->record() ?? []), 'contactRecipients' => [self::IDENTITIES['contact']], 'systemRecipients' => [self::IDENTITIES['admin']], 'moderationRecipients' => [self::IDENTITIES['editorial']]]);
        self::assertSame(1, $this->runFixture(rerun: true));
        self::assertSame($before, $operator->record());
    }

    /** @return iterable<string,array{string,mixed,bool}> */
    public static function preservedProfiles(): iterable
    {
        yield 'real operator with demo label' => ['publicEmail', 'real@example.org', false];

        yield 'edited recipient' => ['contactRecipients', ['custom@example.invalid'], false];

        yield 'edited private field after mapping' => ['dpoEmail', 'privacy@example.invalid', true];

        yield 'edited recipient after mapping' => ['moderationRecipients', ['other@example.invalid'], true];
    }

    #[DataProvider('preservedProfiles')]
    public function testEditedAndRestoredOperatorRecordsArePreserved(string $field, mixed $value, bool $mapped): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();

        if ($mapped) {
            self::assertSame(0, $this->runFixture());
        }
        $operator = self::getContainer()->get(AdministerOperator::class);
        $before = $operator->replace([...($operator->record() ?? []), $field => $value]);
        self::assertSame(1, $this->runFixture(rerun: true));
        self::assertSame($before, $operator->record());
    }

    public function testMissingOperatorProductionMissingContextAndUnboundedIdentitiesRefuse(): void
    {
        self::assertSame(1, $this->runFixture());
        self::ensureKernelShutdown();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $operator = self::getContainer()->get(AdministerOperator::class);
        $before = $operator->record();
        self::assertSame(1, $this->runFixture(mode: 'prod'));
        self::assertSame(1, $this->runFixture(setup: false));
        self::assertSame(1, $this->runFixture(bounded: false));
        self::assertSame($before, $operator->record());
    }

    public function testRegisteredCommandRequiresSetupContext(): void
    {
        $kernel = self::bootKernel();
        $tester = new CommandTester(new Application($kernel)->find('app:fixtures:persona-mail'));
        self::assertSame(1, $tester->execute([], ['interactive' => false]));
        self::assertStringStartsWith('Persona fixture refused:', $tester->getDisplay());
    }

    /** @param array<string,string> $identities */
    private function runFixture(array $identities = self::IDENTITIES, string $mode = 'dev', bool $setup = true, bool $rerun = false, bool $bounded = true): int
    {
        $container = self::getContainer();
        $fixture = ['MAIL_TEST_SMTP_HOST' => 'mailer', 'MAIL_TEST_SMTP_PORT' => '1025', 'MAIL_TEST_SMTP_ENCRYPTION' => 'none', 'MAIL_TEST_SMTP_USERS' => implode(',', array_values($identities))];
        $command = new PersonaMailFixtureCommand($container->get(AdministerOperator::class), MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode]), $container->get(EntityManagerInterface::class), $container->get(Transaction::class), $bounded ? $fixture : []);
        $stream = fopen('php://memory', 'r+');
        self::assertIsResource($stream);
        fwrite($stream, json_encode($identities, JSON_THROW_ON_ERROR));
        rewind($stream);
        $input = new ArrayInput([]);
        $input->setStream($stream);
        $output = new BufferedOutput();

        try {
            $status = $command($input, $output, $setup, $rerun);
            self::assertStringNotContainsString($identities['admin'], $output->fetch());

            return $status;
        } finally {
            fclose($stream);
        }
    }
}
