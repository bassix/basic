<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use App\Core\Identity\Application\EmailAlreadyInUse;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Domain\EmailAddress;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/** The account table on the selected engine (CI runs it on SQLite, MariaDB and PostgreSQL): the database decides uniqueness. */
#[Group('critical')]
final class UsersTest extends KernelTestCase
{
    public function testTheDatabaseRejectsASecondAccountWithTheSameNormalizedAddress(): void
    {
        self::bootKernel();
        $users = self::getContainer()->get(Users::class);
        $users->add($this->user('Admin@Example.org'));

        $this->expectException(EmailAlreadyInUse::class);

        // Straight to the repository, past any application check: only the unique constraint can refuse it.
        $users->add($this->user(" admin@EXAMPLE.org\n"));
    }

    public function testAddressesThatDifferAfterNormalizationAreSeparateAccounts(): void
    {
        self::bootKernel();
        $users = self::getContainer()->get(Users::class);
        $addresses = ['a+b@x.org', 'a.b@x.org', 'ab@x.org', 'jose@x.org', "jos\u{00E9}@x.org"];

        foreach ($addresses as $address) {
            $users->add($this->user($address));
        }
        self::getContainer()->get(EntityManagerInterface::class)->clear();

        foreach ($addresses as $address) {
            $user = $users->byEmail(EmailAddress::fromString($address));
            self::assertInstanceOf(User::class, $user);
            self::assertSame($address, $user->email()->value);
            self::assertSame([Profile::Admin], $user->profiles());
            self::assertSame(UserStatus::Active, $user->status());
            self::assertSame(User::FIRST_SECURITY_VERSION, $user->securityVersion());
        }
        self::assertNotNull($users->byEmail(EmailAddress::fromString("JOS\u{0045}\u{0301}@x.org")), 'An NFD spelling finds the NFC account.');
    }

    public function testTheMigratedTableMatchesTheXmlMapping(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $connection = $em->getConnection();
        $schemaManager = $connection->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(User::class)])->getTable('app_user');

        if ($connection->getDatabasePlatform() instanceof MariaDBPlatform) {
            // Binary collation on MariaDB only: the default *_ci collation would fold case and accents, so `jose` and
            // `josé` would collide; the other engines compare bytes already.
            $expected = $expected->edit()->modifyColumnByUnquotedName('email', static function (ColumnEditor $column): void {
                $column->setCollation('utf8mb4_bin');
            })->create();
        }
        $difference = $schemaManager->createComparator()->compareTables($schemaManager->introspectTableByUnquotedName('app_user'), $expected);

        self::assertTrue($difference->isEmpty(), 'The migrated table app_user differs from the mapping.');
    }

    private function user(string $email): User
    {
        return User::active(Uuid::v7()->toRfc4122(), EmailAddress::fromString($email), [Profile::Admin], '$argon2id$placeholder', 'en', new \DateTimeImmutable('2026-10-29 10:00:00'));
    }
}
