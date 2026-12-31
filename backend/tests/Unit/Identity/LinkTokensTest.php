<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Domain\LinkPurpose;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The shared token helper of invitations and resets (R-95-35, R-95-37): random, hashed with key and purpose, shape checked first. */
#[Group('critical')]
final class LinkTokensTest extends TestCase
{
    private const string SECRET = 'test-secret-of-at-least-16-chars';

    public function testATokenIsRandomUrlSafeAndStoredOnlyAsItsKeyedHash(): void
    {
        $tokens = new LinkTokens(self::SECRET);
        $now = new \DateTimeImmutable('2031-03-04 10:00:00');

        $first = $tokens->issue(LinkPurpose::Invite, $now);
        $second = $tokens->issue(LinkPurpose::Invite, $now);

        self::assertMatchesRegularExpression('/^[A-Za-z0-9_-]{43}$/D', $first->raw);
        self::assertNotSame($first->raw, $second->raw);
        self::assertSame(hash_hmac('sha256', 'link|invite|' . $first->raw, self::SECRET), $first->hash);
        self::assertSame($first->hash, $tokens->hashOf(LinkPurpose::Invite, $first->raw));
        self::assertTrue($tokens->matches(LinkPurpose::Invite, $first->raw, $first->hash));
        self::assertFalse($tokens->matches(LinkPurpose::Invite, $second->raw, $first->hash));
        self::assertNotSame($first->hash, new LinkTokens('another-secret-of-16-chars')->hashOf(LinkPurpose::Invite, $first->raw));
    }

    /** A record that sent no link holds the mark of what was asked for in the place of a token hash. */
    public function testTheMarkOfARequestWithoutALinkIsBoundToItsRecordAndIsTheHashOfNoToken(): void
    {
        $tokens = new LinkTokens(self::SECRET);
        $mark = $tokens->mark(LinkPurpose::EmailChange, 'record-1', 'dora@example.org');

        self::assertSame(hash_hmac('sha256', 'asked|email_change|record-1|dora@example.org', self::SECRET), $mark);
        self::assertSame($mark, $tokens->mark(LinkPurpose::EmailChange, 'record-1', 'dora@example.org'), 'The same request is recognized.');
        self::assertNotSame($mark, $tokens->mark(LinkPurpose::EmailChange, 'record-2', 'dora@example.org'), 'Two records never share a mark, so the unique index holds.');
        self::assertNotSame($mark, $tokens->mark(LinkPurpose::EmailChange, 'record-1', 'erik@example.org'));
        self::assertNotSame($mark, new LinkTokens('another-secret-of-16-chars')->mark(LinkPurpose::EmailChange, 'record-1', 'dora@example.org'), 'Without the key nobody tests an address against a stored mark.');
        // A token is hashed under another prefix: whoever sends the subject as a token does not arrive at the mark.
        self::assertNotSame($mark, hash_hmac('sha256', 'link|email_change|record-1|dora@example.org', self::SECRET));
    }

    public function testEachPurposeHasItsOwnHashAndLifetime(): void
    {
        $tokens = new LinkTokens(self::SECRET);
        $now = new \DateTimeImmutable('2031-03-04 10:00:00');
        $reset = $tokens->issue(LinkPurpose::Reset, $now);

        self::assertFalse($tokens->matches(LinkPurpose::Invite, $reset->raw, $reset->hash), 'A reset token is no invitation token.');
        self::assertTrue($tokens->matches(LinkPurpose::Reset, $reset->raw, $reset->hash));
        self::assertEquals(new \DateTimeImmutable('2031-03-04 11:00:00'), $reset->expiresAt);
        self::assertEquals(new \DateTimeImmutable('2031-03-06 10:00:00'), $tokens->issue(LinkPurpose::Invite, $now)->expiresAt);
    }

    /** @return iterable<string, array{mixed}> */
    public static function malformed(): iterable
    {
        yield 'null' => [null];

        yield 'integer' => [42];

        yield 'array' => [[str_repeat('a', 43)]];

        yield 'too short' => [str_repeat('a', 42)];

        yield 'too long' => [str_repeat('a', 44)];

        yield 'padding' => [str_repeat('a', 42) . '='];

        yield 'trailing line break' => [str_repeat('a', 43) . "\n"];

        yield 'not url-safe' => [str_repeat('a', 42) . '+'];
    }

    #[DataProvider('malformed')]
    public function testInputThatCannotBeATokenIsNeverHashed(mixed $raw): void
    {
        self::assertNull(new LinkTokens(self::SECRET)->hashOf(LinkPurpose::Invite, $raw));
        self::assertFalse(new LinkTokens(self::SECRET)->matches(LinkPurpose::Invite, $raw, str_repeat('0', 64)));
    }
}
