<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Domain\EmailAddress;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-95-34, R-95-35: a reset link works once, before its expiry, for the active account and security version it was issued for. */
#[Group('critical')]
final class PasswordResetRequestTest extends TestCase
{
    public function testTheLinkIsRedeemedOnceAndDiesWithTheNextSecurityVersion(): void
    {
        $now = new \DateTimeImmutable('2031-03-04 10:00:00');
        $user = User::active('0192f0e4-0000-7000-8000-000000000001', EmailAddress::fromString('anna@example.org'), [Profile::Editorial], 'hash', 'de', $now);
        $request = PasswordResetRequest::issue('0192f0e4-0000-7000-8000-000000000002', $user, str_repeat('a', 64), $now->modify('+1 hour'), $now);
        $other = PasswordResetRequest::issue('0192f0e4-0000-7000-8000-000000000003', $user, str_repeat('b', 64), $now->modify('+1 hour'), $now);

        self::assertSame([null, 'expired', 'unknown'], [$request->refusal($user, $now), $request->refusal($user, $now->modify('+1 hour')), $request->refusal(null, $now)]);
        $request->redeem($user, $now);
        $user->changePassword('new-hash');

        self::assertSame([$now, 'used', 'version'], [$request->usedAt(), $request->refusal($user, $now), $other->refusal($user, $now)]);
        $this->expectException(\LogicException::class);
        $other->redeem($user, $now);
    }

    public function testOnlyAnActiveAccountGetsALink(): void
    {
        $now = new \DateTimeImmutable('2031-03-04 10:00:00');
        $pending = User::pending('0192f0e4-0000-7000-8000-000000000001', EmailAddress::fromString('pia@example.org'), [Profile::Editorial], null, 'de', $now);

        $this->expectException(\LogicException::class);
        PasswordResetRequest::issue('0192f0e4-0000-7000-8000-000000000002', $pending, str_repeat('a', 64), $now, $now);
    }
}
