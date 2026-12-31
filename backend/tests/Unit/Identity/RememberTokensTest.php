<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Identity\Presentation\Security\RememberTokens;
use App\Core\Identity\Presentation\Security\SessionEntry;
use App\Core\Shared\Application\RememberedDevicePolicy;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\HttpFoundation\Session\Session;
use Symfony\Component\HttpFoundation\Session\Storage\MockArraySessionStorage;
use Symfony\Component\Security\Core\Authentication\RememberMe\PersistentToken;
use Symfony\Component\Security\Core\Exception\AuthenticationException;
use Symfony\Component\Security\Core\Exception\CookieTheftException;

#[Group('critical')]
final class RememberTokensTest extends TestCase
{
    public function testAnAcceptedPreviousValidatorNeverRotatesAcrossTheGraceBoundary(): void
    {
        $now = new FixedClock()->now();
        $clock = self::createStub(\App\Core\Shared\Application\Clock::class);
        $clock->method('now')->willReturnCallback(static function () use (&$now): \DateTimeImmutable { return $now; });
        $old = hash_hmac('sha256', 'old', 'synthetic-device-key');
        $devices = self::createMock(SignedInDevices::class);
        $device = new SignedInDeviceRecord('id', 'user', 'Browser', $now->getTimestamp(), $now->getTimestamp(), $now->getTimestamp() + 600, 1, 'series', 'current-hash', $now->getTimestamp() - 59, $now->getTimestamp() + 600, $old, entry: 'account');
        $devices->method('bySeries')->willReturn($device);
        $devices->expects(self::never())->method('rotate');
        $devices->expects(self::never())->method('removeFor');
        $policy = self::createStub(RememberedDevicePolicy::class);
        $policy->method('days')->willReturn(14);
        $request = Request::create('/api/me');
        $request->setSession(new Session(new MockArraySessionStorage()));
        $requests = new RequestStack();
        $requests->push($request);
        $tokens = new RememberTokens($devices, $requests, $policy, 'synthetic-device-key', $clock);
        $token = $tokens->loadTokenBySeries('series');
        self::assertSame($device->entry, $request->getSession()->get(SessionEntry::KEY));
        self::assertTrue($tokens->verifyToken($token, 'old'));
        $now = $now->modify('+2 seconds');

        try {
            $tokens->updateExistingToken($token, 'must-not-replace-the-current-cookie', $now);
            self::fail('A previous validator accepted before the boundary cannot rotate after it.');
        } catch (AuthenticationException $error) {
            self::assertNotInstanceOf(CookieTheftException::class, $error);
            self::assertTrue($request->attributes->get(RememberTokens::CONCURRENT));
        }
    }

    /** @return iterable<string,array{?int,bool}> */
    public static function lostRotation(): iterable
    {
        yield 'concurrent use' => [0, false];

        yield 'device ended during restore' => [null, false];

        yield 'replay outside grace' => [61, true];
    }

    #[DataProvider('lostRotation')]
    public function testALostRotationDoesNotMistakeConcurrentUseOrRevocationForTheft(?int $age, bool $theft): void
    {
        $clock = new FixedClock();
        $now = $clock->now()->getTimestamp();
        $old = hash_hmac('sha256', 'old', 'synthetic-device-key');
        $devices = self::createMock(SignedInDevices::class);
        $devices->expects(self::once())->method('rotate')->willReturn(false);
        $devices->method('bySeries')->willReturn(null === $age ? null : new SignedInDeviceRecord('id', 'user', 'Browser', $now, $now, $now + 600, 1, 'series', 'new-hash', $now - $age, $now + 600, $old));
        $devices->expects(self::never())->method('removeFor');
        $policy = self::createStub(RememberedDevicePolicy::class);
        $policy->method('days')->willReturn(14);
        $request = Request::create('/api/me');
        $request->setSession(new Session(new MockArraySessionStorage()));
        $requests = new RequestStack();
        $requests->push($request);
        $tokens = new RememberTokens($devices, $requests, $policy, 'synthetic-device-key', $clock);

        try {
            $tokens->updateExistingToken(new PersistentToken('user', 'series', $old, $clock->now()), 'new-value', $clock->now());
            self::fail('The losing request must not commit another token.');
        } catch (AuthenticationException $error) {
            self::assertSame($theft, $error instanceof CookieTheftException);
            self::assertSame(!$theft, true === $request->attributes->get(RememberTokens::CONCURRENT));
        }
    }
}
