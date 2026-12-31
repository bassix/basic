<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The HTTP answers of the leaked-password service in tests (framework.http_client.mock_response_factory). Static,
 * because the test client reboots the kernel between requests; without a scripted answer the range is empty (not leaked).
 */
final class LeakedPasswordStub
{
    /** @var list<MockResponse> */
    public static array $answers = [];

    /** @var list<string> */
    public static array $requested = [];

    public function __invoke(string $method, string $url): ResponseInterface
    {
        self::$requested[] = $method . ' ' . $url;

        return array_shift(self::$answers) ?? new MockResponse('');
    }

    public static function reset(): void
    {
        self::$answers = [];
        self::$requested = [];
    }

    /** A range answer that lists the password with a count, between padding lines. */
    public static function leaked(string $password): MockResponse
    {
        $suffix = substr(strtoupper(sha1($password)), 5);

        return new MockResponse("0018A45C4D1DEF81644B54AB7F969B88D65:0\r\n" . $suffix . ":42\r\nFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:1");
    }

    public static function timeout(): MockResponse
    {
        return new MockResponse('', ['error' => 'Idle timeout reached for "https://api.pwnedpasswords.com/".']);
    }
}
