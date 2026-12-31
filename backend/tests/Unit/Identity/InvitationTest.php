<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Domain\EmailAddress;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-32-31, R-95-35: an invitation opens once, for its own `pending` account at the version it was issued for, until it expires. */
#[Group('critical')]
final class InvitationTest extends TestCase
{
    private \DateTimeImmutable $now {
        get => new \DateTimeImmutable('2031-03-04 10:00:00');
    }

    public function testAnOpenInvitationActivatesItsPendingAccountOnce(): void
    {
        $user = $this->pending();
        $invitation = $this->invitation($user);

        self::assertSame([UserStatus::Pending, null, 1], [$user->status(), $user->passwordHash(), $user->securityVersion()]);
        self::assertNull($invitation->refusal($user, $this->now));
        $invitation->accept($user, $this->now);
        $user->activate('hash');

        self::assertSame([UserStatus::Active, 'hash', 2], [$user->status(), $user->passwordHash(), $user->securityVersion()]);
        self::assertEquals($this->now, $invitation->acceptedAt());
        self::assertSame('accepted', $invitation->refusal($user, $this->now));
        $invitation->revoke($this->now);
        self::assertNull($invitation->revokedAt(), 'An accepted invitation is not revoked afterwards.');
    }

    public function testEveryOtherStateIsARefusalWithItsReason(): void
    {
        $user = $this->pending();
        $invitation = $this->invitation($user);

        self::assertSame('expired', $invitation->refusal($user, $this->now->modify('+48 hours')));
        self::assertSame('unknown', $invitation->refusal(null, $this->now));
        self::assertSame('unknown', $invitation->refusal($this->pending(), $this->now), 'Another account.');

        $active = User::active('0192f0e4-0000-7000-8000-00000000000a', EmailAddress::fromString('a@example.org'), [Profile::Admin], 'hash', 'en', $this->now);
        $invitationOfActivated = $this->invitation($user);
        $user->activate('hash');
        self::assertSame('status', $invitationOfActivated->refusal($user, $this->now));
        self::assertSame('unknown', $invitationOfActivated->refusal($active, $this->now));

        $revoked = $this->invitation($other = $this->pending());
        $revoked->revoke($this->now);
        self::assertSame('revoked', $revoked->refusal($other, $this->now));

        $this->expectException(\LogicException::class);
        $revoked->accept($other, $this->now);
    }

    public function testOnlyAPendingAccountIsInvitedOrActivated(): void
    {
        $active = User::active('0192f0e4-0000-7000-8000-00000000000a', EmailAddress::fromString('a@example.org'), [Profile::Admin], 'hash', 'en', $this->now);

        try {
            Invitation::issue('0192f0e4-0000-7000-8000-0000000000b1', $active, str_repeat('a', 64), $this->now, null, $this->now);
            self::fail('An active account was invited.');
        } catch (\LogicException) {
        }

        $this->expectException(\LogicException::class);
        $active->activate('other-hash');
    }

    private function pending(): User
    {
        static $n = 0;

        return User::pending(\sprintf('0192f0e4-0000-7000-8000-%012d', ++$n), EmailAddress::fromString('p' . $n . '@example.org'), [Profile::Editorial], ' Eve ', 'de', $this->now);
    }

    private function invitation(User $user): Invitation
    {
        return Invitation::issue('0192f0e4-0000-7000-8000-0000000000a1', $user, str_repeat('a', 64), $this->now->modify('+48 hours'), null, $this->now);
    }
}
