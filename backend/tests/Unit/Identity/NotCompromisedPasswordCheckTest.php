<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\LeakedPasswordCheckUnavailable;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Infrastructure\Security\NotCompromisedPasswordCheck;
use App\Tests\Support\LeakedPasswordStub;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;

/** R-95-31: k-anonymity range lookups with padding, 3 s per attempt, one retry, fail closed. */
#[Group('critical')]
final class NotCompromisedPasswordCheckTest extends TestCase
{
    public function testOnlyTheHashPrefixLeavesAndAListedSuffixIsLeaked(): void
    {
        $requests = [];
        $client = new MockHttpClient(static function (string $method, string $url, array $options) use (&$requests): MockResponse {
            $requests[] = [$method, $url, $options['timeout'], $options['max_duration'], $options['normalized_headers']['add-padding'][0] ?? null];

            return LeakedPasswordStub::leaked('password1234');
        }, 'https://api.pwnedpasswords.com/');

        self::assertTrue(new NotCompromisedPasswordCheck($client)->isLeaked(PlainPassword::fromString('password1234')));
        self::assertSame([['GET', 'https://api.pwnedpasswords.com/range/' . substr(strtoupper(sha1('password1234')), 0, 5), 3.0, 3.0, 'Add-Padding: true']], $requests);
    }

    public function testTheRangeApiComesFromItsConfiguredBaseUrl(): void
    {
        $requests = [];
        $client = new MockHttpClient(static function (string $method, string $url) use (&$requests): MockResponse {
            $requests[] = $url;

            return new MockResponse('');
        });

        self::assertFalse(new NotCompromisedPasswordCheck($client, 'http://127.0.0.1:10244/_hibp/')->isLeaked(PlainPassword::fromString('long enough')));
        self::assertSame(['http://127.0.0.1:10244/_hibp/range/' . substr(strtoupper(sha1('long enough')), 0, 5)], $requests);
    }

    public function testAPaddingLineWithCountZeroAndAnUnlistedSuffixAreNotLeaked(): void
    {
        $suffix = substr(strtoupper(sha1('a fresh and long passphrase')), 5);
        $client = new MockHttpClient([new MockResponse($suffix . ":0\r\n0018A45C4D1DEF81644B54AB7F969B88D65:3"), new MockResponse('0018A45C4D1DEF81644B54AB7F969B88D65:3')]);
        $range = new NotCompromisedPasswordCheck($client);

        self::assertFalse($range->isLeaked(PlainPassword::fromString('a fresh and long passphrase')));
        self::assertFalse($range->isLeaked(PlainPassword::fromString('a fresh and long passphrase')));
    }

    public function testOneFailureIsRetriedAndASecondFailsClosed(): void
    {
        self::assertFalse(new NotCompromisedPasswordCheck($this->answering($retried, LeakedPasswordStub::timeout(), new MockResponse('')))->isLeaked(PlainPassword::fromString('long enough')));
        self::assertSame(2, $retried);

        $check = new NotCompromisedPasswordCheck($this->answering($attempts, new MockResponse('', ['http_code' => 503]), LeakedPasswordStub::timeout(), new MockResponse('')));
        $this->expectException(LeakedPasswordCheckUnavailable::class);

        try {
            $check->isLeaked(PlainPassword::fromString('long enough'));
        } finally {
            self::assertSame(2, $attempts, 'One retry, no third attempt.');
        }
    }

    /** @param-out int $count */
    private function answering(?int &$count, MockResponse ...$answers): MockHttpClient
    {
        $count = 0;

        return new MockHttpClient(static function () use (&$count, &$answers): MockResponse {
            ++$count;

            return array_shift($answers) ?? new MockResponse('');
        });
    }
}
