<?php

declare(strict_types=1);

namespace App\Tests\Support;

use PHPUnit\Framework\Assert;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class IssuedCookie
{
    /** The expiry the server wrote. The cookie jar counts Max-Age from its own clock, which can be a second later. */
    public static function expires(ResponseInterface $response, string $name): int
    {
        foreach ($response->getHeaders(false)['set-cookie'] ?? [] as $header) {
            if (str_starts_with($header, $name . '=') && 1 === preg_match('/;\s*expires=([^;]+)/i', $header, $match)) {
                return (int) strtotime($match[1]);
            }
        }
        Assert::fail('No cookie with an expiry: ' . $name);
    }
}
