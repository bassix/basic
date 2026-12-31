<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Application\ChangeOwnPassword;
use App\Core\Identity\Application\LeakedPasswords;
use App\Core\Identity\Application\MailAdmission;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\PasswordPolicy;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Application\StaffMails;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Shared\Application\Rejected;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;

/**
 * R-32-30, R-32-33: two changes of the same password that overlap. The second one completes while the first waits for
 * the leaked-password service; the first then reads the stored account again under the lock, finds the new hash and
 * fails the current-password check, so exactly one change wins and only its session can carry the new version.
 */
#[Group('critical')]
#[Group('serial')]
final class ConcurrentPasswordChangeTest extends KernelTestCase
{
    use StaffAccounts;

    public function testTheChangeThatLosesTheRaceIsRefused(): void
    {
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $id = self::staff('anna@example.org');
        $parallel = $container->get(ChangeOwnPassword::class);
        $interleaved = new readonly class($parallel, $id) implements LeakedPasswords {
            public function __construct(private ChangeOwnPassword $parallel, private string $id)
            {
            }

            public function isLeaked(PlainPassword $password): bool
            {
                // The other request runs to the end while this one waits for the remote answer.
                ($this->parallel)($this->id, 'correct horse battery staple', 'the winning passphrase');

                return false;
            }
        };
        $first = new ChangeOwnPassword(
            $container->get(Users::class),
            $container->get(PasswordHasher::class),
            new PasswordPolicy($interleaved),
            $container->get(MailAdmission::class),
            $container->get(StaffMails::class),
            $container->get(PermissionCatalog::class),
            $container->get(LoggerInterface::class),
            $container->get('app.limiter_lock_factory'),
            $container->get(\App\Core\Identity\Application\SaveAccessChange::class),
            $container->get(\App\Core\Identity\Application\VerifyAccountPassword::class),
        );

        try {
            $first($id, self::PASSWORD, 'the losing passphrase');
            self::fail('The overlapping change must be refused.');
        } catch (Rejected $rejected) {
            self::assertSame([['field' => 'currentPassword', 'code' => 'invalid']], $rejected->violations);
        }

        $row = self::db()->fetchAssociative('SELECT password_hash, security_version FROM app_user WHERE id = ?', [$id]);
        self::assertIsArray($row);
        self::assertSame(2, (int) $row['security_version'], 'Raised once, by the winner only.');
        self::assertTrue($container->get(PasswordHasher::class)->verify($row['password_hash'], PlainPassword::fromString('the winning passphrase')));
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'password-changed'"));
        self::assertInstanceOf(LockFactory::class, $container->get('app.limiter_lock_factory'));
    }
}
