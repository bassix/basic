<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class EmailAddressTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function sameAccount(): iterable
    {
        yield 'case' => ['Admin@Example.ORG', 'admin@example.org'];

        yield 'surrounding whitespace' => ["  admin@example.org\t\n", 'admin@example.org'];

        yield 'inner whitespace' => ['admin @ example.org', 'admin@example.org'];

        yield 'unicode whitespace' => ["\u{00A0}admin@example.org\u{2003}", 'admin@example.org'];

        yield 'NFD to NFC' => ["jos\u{0065}\u{0301}@example.org", "jos\u{00E9}@example.org"];

        yield 'NFD upper case' => ["JOS\u{0045}\u{0301}@Example.org", "jos\u{00E9}@example.org"];
    }

    #[DataProvider('sameAccount')]
    public function testVariantsNormalizeToOneStoredForm(string $raw, string $expected): void
    {
        $address = EmailAddress::fromString($raw);

        self::assertSame($expected, $address->value);
        self::assertSame($address->value, EmailAddress::fromString($expected)->value, 'Normalizing is idempotent.');
    }

    public function testPlusAndDotAliasesStayDistinct(): void
    {
        $plus = EmailAddress::fromString('a+b@x.org');
        $dot = EmailAddress::fromString('a.b@x.org');

        self::assertSame('a+b@x.org', $plus->value);
        self::assertSame('a.b@x.org', $dot->value);
        self::assertNotSame($plus->value, $dot->value);
        self::assertNotSame(EmailAddress::fromString('ab@x.org')->value, $dot->value);
        self::assertNotSame(EmailAddress::fromString('jose@x.org')->value, EmailAddress::fromString("jos\u{00E9}@x.org")->value);
    }

    /** @return iterable<string, array{string}> */
    public static function invalid(): iterable
    {
        yield 'empty' => [''];

        yield 'whitespace only' => ['   '];

        yield 'no at' => ['admin.example.org'];

        yield 'two at' => ['a@b@example.org'];

        yield 'no local part' => ['@example.org'];

        yield 'no domain' => ['admin@'];

        yield 'too long' => [str_repeat('a', 250) . '@x.org'];

        yield 'invalid utf-8' => ["admin\xFF@example.org"];
    }

    #[DataProvider('invalid')]
    public function testMalformedAddressesAreRejected(string $raw): void
    {
        $this->expectException(InvalidEmailAddress::class);

        EmailAddress::fromString($raw);
    }
}
