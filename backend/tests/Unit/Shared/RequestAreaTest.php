<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\RequestArea;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

/** The one path classification of the customer area (plan 31, R-31-11, R-31-32; AK-31-05). */
#[Group('critical')]
final class RequestAreaTest extends TestCase
{
    #[TestWith(['/api/customer', true])]
    #[TestWith(['/api/customer/', true])]
    #[TestWith(['/api/customer/me', true])]
    #[TestWith(['/api/customer/addresses/0190/default', true])]
    #[TestWith(['/api/%63ustomer/me', true])]
    #[TestWith(['/%61pi/customer/login', true])]
    #[TestWith(['/api/customer/me.json', true])]
    #[TestWith(['/api/customers', false])]
    #[TestWith(['/api/customer.json', false])]
    #[TestWith(['/api/customer%2F..', false])]
    #[TestWith(['/api/customer%2Fme', false])]
    #[TestWith(['/api%2Fcustomer/me', false])]
    #[TestWith(['/api/customer%00/me', false])]
    #[TestWith(['/api/Customer/me', false])]
    #[TestWith(['/api/%2e%2e/customer/me', false])]
    #[TestWith(['//api/customer/me', false])]
    #[TestWith(['api/customer/me', false])]
    #[TestWith(['/x/api/customer/me', false])]
    #[TestWith(['/api/admin/customers', false])]
    #[TestWith(['/api/account/profile', false])]
    #[TestWith(['/api/forms/token', false])]
    #[TestWith(['/api/login', false])]
    #[TestWith(['/', false])]
    #[TestWith(['', false])]
    public function testOnlyAPathWhoseThirdSegmentIsTheAreaBelongsToIt(string $path, bool $customer): void
    {
        self::assertSame($customer, RequestArea::isCustomer($path));
    }

    #[TestWith(['/api/customer%2F..', true])]
    #[TestWith(['/api/customer%2Flogin', true])]
    #[TestWith(['/api%2Fcustomer/session', true])]
    #[TestWith(['/api%2fcustomer', true])]
    #[TestWith(['/api/customer/login', false])]
    #[TestWith(['/api/%63ustomer/login', false])]
    #[TestWith(['/api/customers', false])]
    #[TestWith(['/api/customer%00/me', false])]
    #[TestWith(['/api/admin%2Fusers', false])]
    public function testAPathThatOnlyDecodesIntoTheAreaIsNamed(string $path, bool $shadows): void
    {
        self::assertSame($shadows, RequestArea::shadows($path));
        self::assertFalse($shadows && RequestArea::isCustomer($path), 'A shadow path is never in the area.');
    }

    public function testTheOpenRowsAreTheThirteenOfThePlanAndNothingElse(): void
    {
        self::assertSame(RequestArea::DISCOVERY, RequestArea::openRow('HEAD', '/api/customer/session'), 'HEAD is the row of GET.');
        self::assertNull(RequestArea::openRow('HEAD', '/api/customer/login'));

        $anonymous = ['register', 'confirm/check', 'confirm', 'password/forgot', 'password/check', 'password/reset', 'invitation/check', 'invitation/accept'];
        $expected = [];

        foreach ($anonymous as $path) {
            $expected['POST /api/customer/' . $path] = RequestArea::ANONYMOUS;
        }
        $expected += [
            'GET /api/customer/session'        => RequestArea::DISCOVERY,
            'POST /api/customer/email/check'   => RequestArea::DISCOVERY,
            'POST /api/customer/email/confirm' => RequestArea::DISCOVERY,
            'POST /api/customer/login'         => RequestArea::FIREWALL,
            'POST /api/customer/logout'        => RequestArea::FIREWALL,
        ];
        self::assertSame($expected, RequestArea::openRows());

        foreach ($expected as $row => $kind) {
            [$method, $path] = explode(' ', $row);
            self::assertSame($kind, RequestArea::openRow($method, $path));
            self::assertSame($kind, RequestArea::openRow(strtolower($method), str_replace('/api/customer/', '/api/%63ustomer/', $path)), 'Encoded like the router reads it.');
            self::assertSame(RequestArea::ANONYMOUS === $kind, RequestArea::isAnonymous($path));
            // The same path with another method, a suffix or a trailing slash is no open row.
            self::assertNull(RequestArea::openRow('GET' === $method ? 'POST' : 'GET', $path));
            self::assertNull(RequestArea::openRow($method, $path . '/'));
            self::assertNull(RequestArea::openRow($method, $path . '.json'));
            self::assertNull(RequestArea::openRow($method, $path . '%0A'));
            self::assertFalse(RequestArea::isAnonymous($path . '/'));
            self::assertFalse(RequestArea::isAnonymous($path . 'x'));
        }

        foreach ([['GET', '/api/customer/me'], ['POST', '/api/customer/login/confirm'], ['POST', '/api/customer'], ['GET', '/api/customer/'], ['POST', '/api/login'], ['POST', '/api/customer%2Flogin'], ['GET', '/api/session']] as [$method, $path]) {
            self::assertNull(RequestArea::openRow($method, $path), $method . ' ' . $path);
        }
        // An encoded slash below the area is the slash the router reads: the row is the same.
        self::assertTrue(RequestArea::isAnonymous('/api/customer/confirm%2Fcheck'));
        self::assertTrue(RequestArea::isAnonymous('/api/customer/password/%72eset'));
        self::assertFalse(RequestArea::isAnonymous('/api/customer/login'));
        self::assertFalse(RequestArea::isAnonymous('/api/customer/session'));
        self::assertFalse(RequestArea::isAnonymous('/api/account/register'));
    }
}
