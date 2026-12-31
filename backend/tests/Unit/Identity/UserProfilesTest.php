<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Domain\EmptyProfileSet;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\UnknownProfile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Domain\EmailAddress;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class UserProfilesTest extends TestCase
{
    /** @return iterable<string, array{list<mixed>, class-string<\InvalidArgumentException>}> */
    public static function invalidProfiles(): iterable
    {
        yield 'empty' => [[], EmptyProfileSet::class];

        yield 'profile name instead of enum' => [[Profile::Admin, 'ROLE_EDITORIAL'], UnknownProfile::class];

        yield 'null' => [[null], UnknownProfile::class];

        yield 'integer' => [[1], UnknownProfile::class];

        yield 'object' => [[new \stdClass()], UnknownProfile::class];
    }

    /** @param class-string<\InvalidArgumentException> $exception */
    #[DataProvider('invalidProfiles')]
    public function testActiveRejectsInvalidProfiles(mixed $profiles, string $exception): void
    {
        $this->expectException($exception);

        User::active('id', EmailAddress::fromString('staff@example.org'), $profiles, 'hash', 'en', new \DateTimeImmutable('2031-03-01'));
    }

    /** @param class-string<\InvalidArgumentException> $exception */
    #[DataProvider('invalidProfiles')]
    public function testPendingRejectsInvalidProfiles(mixed $profiles, string $exception): void
    {
        $this->expectException($exception);

        User::pending('id', EmailAddress::fromString('staff@example.org'), $profiles, null, 'en', new \DateTimeImmutable('2031-03-01'));
    }

    /** @param class-string<\InvalidArgumentException> $exception */
    #[DataProvider('invalidProfiles')]
    public function testRejectedAssignmentKeepsProfilesAndSecurityVersion(mixed $profiles, string $exception): void
    {
        $user = $this->user();
        $previousProfiles = $user->profiles();
        $previousVersion = $user->securityVersion();
        $this->expectException($exception);

        try {
            $user->assign($profiles);
        } finally {
            self::assertSame($previousProfiles, $user->profiles());
            self::assertSame($previousVersion, $user->securityVersion());
        }
    }

    public function testFactoriesAcceptValidProfilesAndNormalizeDuplicates(): void
    {
        $profiles = [Profile::Admin, Profile::Admin, Profile::Editorial];
        $email = EmailAddress::fromString('staff@example.org');
        $now = new \DateTimeImmutable('2031-03-01');

        self::assertSame([Profile::Admin, Profile::Editorial], User::active('active', $email, $profiles, 'hash', 'en', $now)->profiles());
        self::assertSame([Profile::Admin, Profile::Editorial], User::pending('pending', $email, $profiles, null, 'en', $now)->profiles());
        self::assertSame([Profile::Admin], $this->user()->profiles());
    }

    public function testAssignmentNormalizesDuplicatesAndOnlyADifferentSetRaisesTheVersion(): void
    {
        $user = $this->user();
        $version = $user->securityVersion();

        self::assertFalse($user->assign([Profile::Admin, Profile::Admin]));
        self::assertSame($version, $user->securityVersion());
        self::assertTrue($user->assign([Profile::Admin, Profile::Admin, Profile::Editorial]));
        self::assertSame([Profile::Admin, Profile::Editorial], $user->profiles());
        self::assertSame($version + 1, $user->securityVersion());
        self::assertFalse($user->assign([Profile::Editorial, Profile::Admin, Profile::Editorial]));
        self::assertSame([Profile::Admin, Profile::Editorial], $user->profiles());
        self::assertSame($version + 1, $user->securityVersion());
    }

    /** @param class-string<\InvalidArgumentException> $exception */
    #[DataProvider('invalidProfiles')]
    public function testDeactivatedCheckPrecedesProfileValidation(mixed $profiles, string $exception): void
    {
        $user = $this->user();
        $user->deactivate();

        try {
            $user->assign($profiles);
            self::fail('A deactivated account cannot change profiles.');
        } catch (\LogicException $refusal) {
            self::assertSame(\LogicException::class, $refusal::class);
            self::assertSame('A deactivated or trashed account keeps its profiles.', $refusal->getMessage());
        }
        self::assertSame([Profile::Admin], $user->profiles());
        self::assertSame(User::FIRST_SECURITY_VERSION + 1, $user->securityVersion());
    }

    private function user(): User
    {
        return User::active('id', EmailAddress::fromString('staff@example.org'), [Profile::Admin], 'hash', 'en', new \DateTimeImmutable('2031-03-01'));
    }
}
