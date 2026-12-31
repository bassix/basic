<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\FindAccount;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Presentation\Security\RememberTokens;
use App\Core\Identity\Presentation\Security\StaffRememberMe;
use App\Core\Identity\Presentation\Security\StaffUserProvider;
use App\Core\Shared\Application\RememberedDevicePolicy;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Http\RememberMe\RememberMeDetails;
use Symfony\Component\Security\Http\RememberMe\ResponseListener;

#[Group('critical')]
final class StaffRememberMeTest extends TestCase
{
    /** @return iterable<string,array{bool}> */
    public static function clearing(): iterable
    {
        yield 'explicit sign-out ends the device even when restore lost a race' => [true];

        yield 'a losing ordinary restore preserves the winning cookie' => [false];
    }

    #[DataProvider('clearing')]
    public function testCookieClearingDistinguishesSignOutFromALosingRestore(bool $logout): void
    {
        $clock = new FixedClock();
        $now = $clock->now()->getTimestamp();
        $raw = new RememberMeDetails('user', $now + 600, 'series:validator')->toString();
        $request = Request::create($logout ? '/api/logout' : '/api/me', $logout ? 'POST' : 'GET', cookies: [StaffRememberMe::COOKIE => $raw]);
        $request->attributes->set('_route', $logout ? 'api_logout' : 'me');
        $request->attributes->set(RememberTokens::CONCURRENT, true);
        $requests = new RequestStack();
        $requests->push($request);
        $devices = self::createMock(SignedInDevices::class);
        $devices->expects($logout ? self::once() : self::never())->method('bySeries')->with('series')->willReturn(new SignedInDeviceRecord('id', 'user', 'Browser', $now, $now, $now + 600, 1, 'series', 'current-hash', $now, $now + 600));
        $devices->expects($logout ? self::once() : self::never())->method('remove')->with('id', 'user');
        $policy = self::createStub(RememberedDevicePolicy::class);
        $policy->method('days')->willReturn(14);
        $tokens = new RememberTokens($devices, $requests, $policy, 'synthetic-device-key', $clock);
        $users = new StaffUserProvider(new FindAccount(self::createStub(Users::class), self::createStub(PermissionCatalog::class)));
        $handler = new StaffRememberMe($tokens, $users, $requests, $devices, new NullLogger(), $clock);
        $handler->clearRememberMeCookie();
        $cookie = $request->attributes->get(ResponseListener::COOKIE_ATTR_NAME);

        if ($logout) {
            self::assertInstanceOf(Cookie::class, $cookie);
            self::assertNull($cookie->getValue());
            self::assertLessThan(time(), $cookie->getExpiresTime());
        } else {
            self::assertNull($cookie);
        }
    }

    /** @return iterable<string, array{string, bool}> */
    public static function areaPaths(): iterable
    {
        yield 'the sign-out path of the area' => ['/api/customer/logout', true];

        yield 'the same path in another spelling, which the firewall reads as the sign-out too' => ['/api/customer/%6Cogout', true];

        yield 'another path of the area' => ['/api/customer/me', false];
    }

    /** An area names its sign-out by its path (plan 31, R-31-20); the path is read decoded, as the firewall reads it. */
    #[DataProvider('areaPaths')]
    public function testTheSignOutOfAnAreaIsRecognizedByItsDecodedPath(string $path, bool $signOut): void
    {
        $clock = new FixedClock();
        $now = $clock->now()->getTimestamp();
        $raw = new RememberMeDetails('user', $now + 600, 'series:validator')->toString();
        $request = Request::create($path, 'POST', cookies: ['__Host-bx_customer_remember' => $raw]);
        $request->attributes->set(RememberTokens::CONCURRENT, true);
        $requests = new RequestStack();
        $requests->push($request);
        $devices = self::createStub(SignedInDevices::class);
        $devices->method('bySeries')->willReturn(new SignedInDeviceRecord('id', 'user', 'Browser', $now, $now, $now + 600, 1, 'series', 'current-hash', $now, $now + 600, entry: 'account'));
        $policy = self::createStub(RememberedDevicePolicy::class);
        $policy->method('days')->willReturn(14);
        $tokens = new RememberTokens($devices, $requests, $policy, 'synthetic-device-key', $clock);
        $users = new StaffUserProvider(new FindAccount(self::createStub(Users::class), self::createStub(PermissionCatalog::class)));
        $handler = new StaffRememberMe($tokens, $users, $requests, $devices, new NullLogger(), $clock, '__Host-bx_customer_remember', '/api/customer/logout');
        $handler->clearRememberMeCookie();

        self::assertSame($signOut, $request->attributes->get(ResponseListener::COOKIE_ATTR_NAME) instanceof Cookie, 'Only a sign-out clears the cookie of a restore that lost its race.');
    }
}
