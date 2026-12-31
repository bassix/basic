<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\OperatorRecord;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\OperatorEdit;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class OperatorDemoSeedTest extends KernelTestCase
{
    public function testFreshDemoIsCompleteAndPublishesItsApplicableExampleFields(): void
    {
        $container = self::getContainer();
        $seeder = $container->get(OperatorSeeder::class);
        self::assertInstanceOf(OperatorSeeder::class, $seeder);
        $seeder->seed();
        $operator = $this->operator();
        $rules = OperatorRules::fromFile(dirname(__DIR__, 3) . '/config/operator-rules.yaml');
        [, $violations] = OperatorRecord::check(OperatorRecord::of($operator), $rules, complete: true);

        self::assertSame([], $violations);
        self::assertSame('editorial', $operator->offering);
        self::assertNull($operator->developerCompany, 'The starter invents no developer credit.');

        $project = $container->get(GetPublicOperator::class);
        self::assertInstanceOf(GetPublicOperator::class, $project);
        $public = $project();
        self::assertNotNull($public);
        self::assertSame('Demo Studio', $public['tradeName']);
        self::assertSame('Demo office', $public['address']['addressSuffix']);
        self::assertSame('Nordrhein-Westfalen', $public['address']['region']);
        self::assertArrayHasKey('mobile', $public['contacts']);
        self::assertSame('Amtsgericht Neuss', $public['details']['registerCourt']);
        self::assertSame('DEMO-HRB', $public['details']['registerNumber']);
        self::assertSame('DEMO-VAT', $public['details']['vatId']);
        self::assertSame('DEMO-ECONOMIC-ID', $public['details']['economicId']);
        self::assertSame('Fictional demo supervisory authority', $public['details']['supervisoryAuthority']);
        self::assertSame('Demo Privacy Officer (fictional)', $public['details']['dpoName']);
        self::assertSame('Fictional demo profession; no real qualification or chamber membership.', $public['details']['professionalInfo']);
        self::assertSame('Alex Demo', $public['responsiblePerson']);
        self::assertSame('Meßweg 7, 41542 Dormagen, DE (fictional company, real office address)', $public['details']['responsibleAddress']);
    }

    public function testSeedingTheCompleteDemoAgainIsIdempotent(): void
    {
        $this->seed();
        $operator = $this->operator();
        $before = OperatorRecord::of($operator);

        $this->seed();

        self::assertSame($before, OperatorRecord::of($this->operator()));
    }

    /** @return iterable<string, array{\Closure(Operator): void}> */
    public static function legacyOptionalVariants(): iterable
    {
        yield 'original optional values' => [static function (Operator $operator): void {}];

        yield 'website absent' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'website', null); }];

        yield 'WhatsApp absent' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'whatsapp', null); }];

        yield 'DPO e-mail absent' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'dpoEmail', null); }];

        yield 'moderation recipients absent' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'moderationRecipients', []); }];

        yield 'all older optional values absent' => [static function (Operator $operator): void {
            OperatorEdit::plant($operator, 'website', null);
            OperatorEdit::plant($operator, 'whatsapp', null);
            OperatorEdit::plant($operator, 'dpoEmail', null);
            OperatorEdit::plant($operator, 'moderationRecipients', []);
        }];
    }

    /** @param \Closure(Operator): void $change */
    #[DataProvider('legacyOptionalVariants')]
    public function testExactLegacyProfileIsUpgradedAndKeepsItsExistingPrivateData(\Closure $change): void
    {
        $this->seed();
        $operator = $this->operator();
        $this->makeLegacy($operator);
        $change($operator);
        $privateBefore = [$operator->publicEmail, $operator->publicPhone, $operator->contactRecipients, $operator->systemRecipients, $operator->fromAddress, $operator->bounceAddress, $operator->publicReplyAddress, $operator->dpoEmail];

        $this->seed();

        $upgraded = $this->operator();
        self::assertSame('editorial', $upgraded->offering);
        self::assertSame('Demo Studio', $upgraded->tradeName);
        self::assertSame('+49 151 5550144', $upgraded->mobile);
        self::assertSame('DEMO-HRB', $upgraded->registerNumber);
        self::assertSame(['sameAs' => 'owner'], $upgraded->responsiblePerson);
        self::assertSame('Meßweg 7, 41542 Dormagen, DE (fictional company, real office address)', $upgraded->responsibleAddress);
        self::assertSame([$upgraded->publicEmail, $upgraded->publicPhone, $upgraded->contactRecipients, $upgraded->systemRecipients, $upgraded->fromAddress, $upgraded->bounceAddress, $upgraded->publicReplyAddress, $upgraded->dpoEmail], $privateBefore);
        self::assertSame([], OperatorRecord::check(OperatorRecord::of($upgraded), OperatorRules::fromFile(dirname(__DIR__, 3) . '/config/operator-rules.yaml'), complete: true)[1]);
    }

    /** @return iterable<string, array{\Closure(Operator): void}> */
    public static function editedProfiles(): iterable
    {
        yield 'edited legacy private recipients' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'contactRecipients', ['custom-private@example.invalid']); }];

        yield 'edited legacy public contact' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'publicPhone', '+49 221 4710199'); }];

        yield 'stored legacy website that today\'s rules refuse' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'website', 'http://old.example.org'); }];

        yield 'edited legacy website' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'website', 'https://custom.example.org'); }];

        yield 'edited legacy developer credit' => [static function (Operator $operator): void { OperatorEdit::plant($operator, 'developerCompany', 'Operator chosen agency'); }];
    }

    /** @param \Closure(Operator): void $change */
    #[DataProvider('editedProfiles')]
    public function testEditedLegacyProfilesArePreserved(\Closure $change): void
    {
        $this->seed();
        $operator = $this->operator();
        $this->makeLegacy($operator);
        $change($operator);
        $before = OperatorRecord::of($operator);
        $this->seed();
        self::assertSame($before, OperatorRecord::of($this->operator()), 'An edited legacy record is not treated as the demo seed.');
    }

    public function testReseedLeavesPendingRoutingEditsForTheCallerToFlush(): void
    {
        $this->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $operator = $this->operator();
        $this->makeLegacy($operator);
        $em->flush();
        $original = $operator->contactRecipients;
        OperatorEdit::plant($operator, 'contactRecipients', ['office@company.org']);
        $pending = OperatorRecord::of($operator);

        $rules = OperatorRules::fromFile(dirname(__DIR__, 3) . '/config/operator-rules.yaml');
        new OperatorSeeder($em, $rules, 'prod', 'prod')->seed();

        self::assertSame($pending, OperatorRecord::of($operator));
        self::assertSame($original, $em->getUnitOfWork()->getOriginalEntityData($operator)['contactRecipients']);
        $em->flush();
        $em->clear();
        self::assertSame($pending, OperatorRecord::of($this->operator()));
    }

    public function testConcurrentSqliteWriterKeepsItsEditWhenReseedingConflicts(): void
    {
        $path = tempnam(dirname(__DIR__, 3) . '/var', 'operator-');
        self::assertNotFalse($path);
        $params = ['driver' => 'pdo_sqlite', 'path' => $path];
        $connection = DriverManager::getConnection($params);
        $writer = DriverManager::getConnection($params);

        try {
            $em = new EntityManager($connection, self::getContainer()->get(EntityManagerInterface::class)->getConfiguration());
            new SchemaTool($em)->createSchema([$em->getClassMetadata(Operator::class)]);
            $rules = OperatorRules::fromFile(dirname(__DIR__, 3) . '/config/operator-rules.yaml');
            new OperatorSeeder($em, $rules)->seed();
            $operator = $em->find(Operator::class, 1);
            self::assertNotNull($operator);
            $this->makeLegacy($operator);
            $em->flush();

            $writer->beginTransaction();
            $writer->executeStatement("UPDATE operators SET trade_name = 'Concurrent edit' WHERE id = 1");

            try {
                new OperatorSeeder($em, $rules, 'prod', 'prod')->seed();
                self::fail('A conflicting seed must not report success.');
            } catch (LockWaitTimeoutException) {
                self::assertFalse($connection->isTransactionActive());
            }

            $writer->commit();
            self::assertSame('Concurrent edit', $connection->fetchOne('SELECT trade_name FROM operators WHERE id = 1'));
            self::assertSame('company', $connection->fetchOne('SELECT offering FROM operators WHERE id = 1'));
        } finally {
            $connection->close();
            $writer->close();
            unlink($path);
        }
    }

    public function testReseedRechecksLegacyRowAfterAnAdministratorEditOutsideTheIdentityMap(): void
    {
        $this->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $this->makeLegacy($this->operator());
        $em->flush();
        // Another writer has committed an edit since Doctrine first loaded this legacy profile.
        $em->getConnection()->executeStatement("UPDATE operators SET trade_name = 'Edited company' WHERE id = 1");
        $rules = OperatorRules::fromFile(dirname(__DIR__, 3) . '/config/operator-rules.yaml');
        new OperatorSeeder($em, $rules, 'prod', 'prod')->seed();
        $em->clear();
        self::assertSame('Edited company', $this->operator()->tradeName);
        self::assertSame('company', $this->operator()->offering);
    }

    public function testProductionReseedPreservesEachPrivateEditOnAnOtherwiseLegacyRow(): void
    {
        $this->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $rules = OperatorRules::fromFile(dirname(__DIR__, 3) . '/config/operator-rules.yaml');
        $production = new OperatorSeeder($em, $rules, 'prod', 'prod');
        $this->makeLegacy($this->operator());

        foreach (['dpoEmail' => 'privacy@company.org', 'moderationRecipients' => ['team@company.org']] as $field => $value) {
            $operator = $this->operator();
            $original = $operator->{$field};
            OperatorEdit::plant($operator, $field, $value);
            $before = OperatorRecord::of($operator);
            $em->flush();
            $em->clear();
            $production->seed();
            $em->clear();
            self::assertSame($before, OperatorRecord::of($this->operator()), $field);
            OperatorEdit::plant($this->operator(), $field, $original);
        }

        $em->flush();
        $em->clear();
        $production->seed();
        $em->clear();
        self::assertSame([], $this->operator()->systemRecipients, 'The same legacy row without either edit qualifies for replacement.');
    }

    public function testOnlyAnUntouchedPreviousDemoGetsTheNewPublicContact(): void
    {
        $this->seed();
        $operator = $this->operator();
        OperatorEdit::plant($operator, 'publicEmail', 'canary-public-email@public.invalid');
        OperatorEdit::plant($operator, 'tradeName', 'Fictional demo - replace before publication');
        OperatorEdit::plant($operator, 'city', 'Köln');
        $this->seed();
        self::assertSame('canary-public-email@public.invalid', $this->operator()->publicEmail);

        OperatorEdit::plant($this->operator(), 'city', 'Dormagen');
        $this->seed();
        self::assertSame('hello@demo-studio.invalid', $this->operator()->publicEmail);
        self::assertSame('Demo Studio', $this->operator()->tradeName);
    }

    public function testEditedOrClearedCompleteDemoFieldsArePreserved(): void
    {
        $this->seed();
        $operator = $this->operator();
        OperatorEdit::plant($operator, 'tradeName', '');
        OperatorEdit::plant($operator, 'responsibleAddress', null);
        $before = OperatorRecord::of($operator);

        $this->seed();

        self::assertSame($before, OperatorRecord::of($this->operator()), 'Edited and intentionally cleared complete-demo fields remain unchanged.');
    }

    private function seed(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->flush();
        $em->clear();
        $seeder = self::getContainer()->get(OperatorSeeder::class);
        self::assertInstanceOf(OperatorSeeder::class, $seeder);
        $seeder->seed();
    }

    private function operator(): Operator
    {
        $operator = self::getContainer()->get(EntityManagerInterface::class)->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $operator);

        return $operator;
    }

    private function makeLegacy(Operator $operator): void
    {
        OperatorEdit::plant($operator, 'offering', 'company');
        OperatorEdit::plant($operator, 'tradeName', null);
        OperatorEdit::plant($operator, 'addressSuffix', null);
        OperatorEdit::plant($operator, 'region', null);
        OperatorEdit::plant($operator, 'mobile', null);
        OperatorEdit::plant($operator, 'registerCourt', null);
        OperatorEdit::plant($operator, 'registerNumber', null);
        OperatorEdit::plant($operator, 'vatId', null);
        OperatorEdit::plant($operator, 'economicId', null);
        OperatorEdit::plant($operator, 'supervisoryAuthority', null);
        OperatorEdit::plant($operator, 'professionalInfo', null);
        OperatorEdit::plant($operator, 'dpoName', null);
        OperatorEdit::plant($operator, 'responsiblePerson', null);
        OperatorEdit::plant($operator, 'responsibleAddress', null);
    }
}
