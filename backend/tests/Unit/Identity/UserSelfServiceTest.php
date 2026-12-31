<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Domain\AccountName;
use App\Core\Shared\Domain\EmailAddress;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-32-30, R-32-33: name and language leave the security version alone, a new password raises it by one. */
#[Group('critical')]
final class UserSelfServiceTest extends TestCase
{
    public function testNameAndLanguageKeepTheVersionAndAPasswordRaisesIt(): void
    {
        $user = $this->user();

        $user->rename('  Anna  ');
        $user->speak('it');
        self::assertSame(['Anna', 'it', 1], [$user->displayName(), $user->locale(), $user->securityVersion()]);
        $user->rename('');
        self::assertNull($user->displayName());

        $user->changePassword('new-hash');
        self::assertSame(['new-hash', 2], [$user->passwordHash(), $user->securityVersion()]);
    }

    public function testTheSharedAccountNameLimitAcceptsTheCompleteName(): void
    {
        $user = $this->user();
        $name = str_repeat('李', AccountName::MAX_LENGTH);
        $user->rename($name);
        self::assertSame($name, $user->displayName());
    }

    /** @return iterable<string, array{string}> */
    public static function badNames(): iterable
    {
        yield 'line break' => ["Anna\r\nBcc: x@example.org"];

        yield 'tab' => ["Anna\tB"];

        yield '101 characters' => [str_repeat('ä', 101)];

        yield 'invalid UTF-8' => ["Anna \xC3"];
    }

    #[DataProvider('badNames')]
    public function testABadNameIsRefusedAndKeepsTheOldOne(string $name): void
    {
        $user = $this->user();
        $user->rename('Anna');

        try {
            $user->rename($name);
            self::fail('Refused.');
        } catch (\InvalidArgumentException) {
            self::assertSame('Anna', $user->displayName());
        }
    }

    public function testOnlyTheSevenAdminLanguages(): void
    {
        $user = $this->user();
        $this->expectException(\InvalidArgumentException::class);

        try {
            $user->speak('sv');
        } finally {
            self::assertSame('de', $user->locale());
        }
    }

    private function user(): User
    {
        return User::active('0192f0e4-0000-7000-8000-000000000001', EmailAddress::fromString('anna@example.org'), [Profile::Editorial], 'hash', 'de', new \DateTimeImmutable('2031-03-01'));
    }
}
