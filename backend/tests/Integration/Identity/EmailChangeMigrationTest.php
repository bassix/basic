<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Domain\Invitation;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class EmailChangeMigrationTest extends KernelTestCase
{
    public function testRollbackKeepsEmailChangeRowsAndTheWiderPurpose(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schema = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(Invitation::class)]);
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $version = new Version('DoctrineMigrations\Core\Version20261201113000');
        $class = $factory->getMigrationRepository()->getMigration($version)->getMigration()::class;
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        try {
            foreach ($schema->toSql(new SQLitePlatform()) as $sql) {
                $db->executeStatement($sql);
            }
            $row = [
                'id'               => 'migration-link',
                'user_id'          => 'migration-account',
                'purpose'          => 'email_change',
                'token_hash'       => str_repeat('a', 64),
                'expires_at'       => '2031-03-03 10:00:00',
                'security_version' => 1,
                'created_at'       => '2031-03-01 10:00:00',
            ];
            $db->insert('invitation', $row + ['new_email' => 'migration@example.invalid', 'entry' => 'account']);
            $migration = new $class($db, new NullLogger());
            $migration->down($db->createSchemaManager()->introspectSchema());

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            }
            $table = $db->createSchemaManager()->introspectTableByUnquotedName('invitation');
            self::assertSame(16, $table->getColumn('purpose')->getLength());
            self::assertFalse($table->hasColumn('new_email'));
            self::assertFalse($table->hasColumn('entry'));
            self::assertSame($row, $db->fetchAssociative(
                'SELECT id, user_id, purpose, token_hash, expires_at, security_version, created_at FROM invitation',
            ));
        } finally {
            $db->close();
        }
    }
}
