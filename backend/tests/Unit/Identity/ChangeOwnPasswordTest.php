<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\ChangeOwnPassword;
use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Application\LeakedPasswords;
use App\Core\Identity\Application\MailAdmission;
use App\Core\Identity\Application\PasswordPolicy;
use App\Core\Identity\Application\StaffMails;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Domain\EmailAddress;
use App\Tests\Support\SingleUser;
use App\Tests\Support\SpyPasswordHasher;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

/** R-95-31: a new password outside 8 to 128 characters is refused before any hashing, verification or remote check. */
#[Group('critical')]
final class ChangeOwnPasswordTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function outOfRange(): iterable
    {
        yield '7 characters' => [str_repeat('p', 7), 'too_short'];

        yield '129 characters' => [str_repeat('p', 129), 'too_long'];
    }

    #[DataProvider('outOfRange')]
    public function testTheLengthIsCheckedBeforeTheHasherIsCalled(string $password, string $code): void
    {
        $hasher = new SpyPasswordHasher();
        $user = User::active('0192f0e4-0000-7000-8000-000000000001', EmailAddress::fromString('anna@example.org'), [Profile::Editorial], $hasher->hash(PlainPassword::fromString('the current one')), 'de', new \DateTimeImmutable('2031-03-01'));
        $hasher->hashed = 0;
        $leaked = new class() implements LeakedPasswords {
            public int $calls = 0;

            public function isLeaked(PlainPassword $password): bool
            {
                ++$this->calls;

                return false;
            }
        };
        // The mail helper is never reached: the refusal comes first.
        $change = new ChangeOwnPassword(
            new SingleUser($user),
            $hasher,
            new PasswordPolicy($leaked),
            new \ReflectionClass(MailAdmission::class)->newInstanceWithoutConstructor(),
            new \ReflectionClass(StaffMails::class)->newInstanceWithoutConstructor(),
            new CorePermissionCatalog(),
            new NullLogger(),
            new LockFactory(new InMemoryStore()),
            new \ReflectionClass(\App\Core\Identity\Application\SaveAccessChange::class)->newInstanceWithoutConstructor(),
            new \ReflectionClass(\App\Core\Identity\Application\VerifyAccountPassword::class)->newInstanceWithoutConstructor(),
        );

        try {
            $change($user->id, 'the current one', $password);
            self::fail('The change must be refused.');
        } catch (Rejected $rejected) {
            self::assertSame([['field' => 'newPassword', 'code' => $code]], $rejected->violations);
        }

        self::assertSame([0, [], 0], [$hasher->hashed, $hasher->verified, $leaked->calls], 'Neither hashed, verified nor sent anywhere.');
        self::assertSame([User::FIRST_SECURITY_VERSION, 'hash-of:the current one'], [$user->securityVersion(), $user->passwordHash()]);
    }
}
