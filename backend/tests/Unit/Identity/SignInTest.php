<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Application\SignIn;
use App\Core\Identity\Application\SignInFailed;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Domain\EmailAddress;
use App\Tests\Support\FixedClock;
use App\Tests\Support\SingleUser;
use App\Tests\Support\SpyPasswordHasher;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The credential check of R-32-10 and R-95-15: lengths before any lookup or hash, one verification for every address. */
#[Group('critical')]
final class SignInTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function outOfRange(): iterable
    {
        yield 'password of 129 characters' => ['anna@example.org', str_repeat('p', 129)];

        yield 'password of 7 characters' => ['anna@example.org', 'short12'];

        yield 'address of 255 characters' => [str_repeat('a', 243) . '@example.org', 'long enough password'];
    }

    #[DataProvider('outOfRange')]
    public function testOutOfRangeInputIsRefusedBeforeLookupAndHashing(string $email, string $password): void
    {
        [$signIn, $hasher, $users] = $this->fixture();

        self::assertSame('invalid_input', $this->refusal($signIn, $email, $password));
        self::assertSame([], $hasher->verified, 'The hasher is never called.');
        self::assertSame(0, $users->lookups);
    }

    public function testAnUnknownAddressCostsOneVerificationLikeAKnownOne(): void
    {
        [$signIn, $hasher] = $this->fixture();

        self::assertSame('unknown', $this->refusal($signIn, 'nobody@example.org', 'long enough password'));
        self::assertSame('wrong_password', $this->refusal($signIn, 'anna@example.org', 'not the password'));
        self::assertSame([null, 'hash-of:long enough password'], $hasher->verified);
    }

    public function testTheMatchingPasswordOfAnActiveAccountSignsInAndRecordsTheTime(): void
    {
        [$signIn, , $users] = $this->fixture();
        $account = $signIn('anna@example.org', 'long enough password');

        self::assertSame('anna@example.org', $account->email);
        self::assertSame(['ROLE_EDITORIAL'], $account->profiles);
        self::assertSame(new CorePermissionCatalog()->actionsFor(Profile::Editorial), $account->permissions);
        self::assertSame(User::FIRST_SECURITY_VERSION, $account->securityVersion);
        self::assertTrue($account->active);
        self::assertEquals(new FixedClock()->now(), $users->byId($account->id)?->lastLoginAt(), 'The sign-in is recorded for the user list.');
    }

    /** @return array{SignIn, SpyPasswordHasher, SingleUser} */
    private function fixture(): array
    {
        $hasher = new SpyPasswordHasher();
        $users = new SingleUser(User::active('0190f2a0-0000-7000-8000-000000000001', EmailAddress::fromString('anna@example.org'), [Profile::Editorial], 'hash-of:long enough password', 'en', new \DateTimeImmutable('2026-10-29')));

        $locks = new \Symfony\Component\Lock\LockFactory(new \Symfony\Component\Lock\Store\InMemoryStore());

        return [new SignIn($users, $hasher, new CorePermissionCatalog(), new FixedClock(), $locks), $hasher, $users];
    }

    private function refusal(SignIn $signIn, string $email, string $password): string
    {
        try {
            $signIn($email, $password);
        } catch (SignInFailed $failed) {
            return $failed->reason;
        }

        self::fail('The sign-in passed.');
    }
}
