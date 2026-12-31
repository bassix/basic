<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Domain\EmailAddress;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-32-30, R-32-34, R-32-35: a different profile set and a deactivation raise the version once; repeats change nothing. */
#[Group('critical')]
final class UserAccessTest extends TestCase
{
    public function testADifferentProfileSetRaisesTheVersionAndTheSameSetInAnyOrderDoesNot(): void
    {
        $user = $this->admin();

        self::assertFalse($user->assign([Profile::Admin]));
        self::assertTrue($user->assign([Profile::Contact, Profile::Editorial]));
        self::assertFalse($user->assign([Profile::Editorial, Profile::Contact, Profile::Editorial]));

        self::assertSame([[Profile::Contact, Profile::Editorial], 2, false], [$user->profiles(), $user->securityVersion(), $user->isActiveAdmin()]);
    }

    public function testADeactivationHappensOnceAndKeepsTheProfiles(): void
    {
        $user = $this->admin();

        self::assertTrue($user->isActiveAdmin());
        self::assertTrue($user->deactivate());
        self::assertFalse($user->deactivate());

        self::assertSame([UserStatus::Deactivated, 2, false], [$user->status(), $user->securityVersion(), $user->isActiveAdmin()]);
        $this->expectException(\LogicException::class);
        $user->assign([Profile::Editorial]);
    }

    public function testAPendingAdminIsNoActiveAdmin(): void
    {
        self::assertFalse(User::pending('id', EmailAddress::fromString('p@example.org'), [Profile::Admin], null, 'en', new \DateTimeImmutable())->isActiveAdmin());
    }

    private function admin(): User
    {
        return User::active('id', EmailAddress::fromString('a@example.org'), [Profile::Admin], 'hash', 'en', new \DateTimeImmutable());
    }
}
