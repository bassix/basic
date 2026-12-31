<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Infrastructure\Security\SymfonyPasswordHasher;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** The configured hasher of the Identity context is Argon2id (R-95-31), with the length rule applied before it runs. */
#[Group('critical')]
final class PasswordHasherTest extends KernelTestCase
{
    public function testTheConfiguredHasherProducesArgon2idHashesThatVerify(): void
    {
        self::bootKernel();
        $hasher = self::getContainer()->get(PasswordHasher::class);
        $password = PlainPassword::fromString(str_repeat('ä', 128));

        $hash = $hasher->hash($password);

        self::assertStringStartsWith('$argon2id$', $hash);
        self::assertTrue($hasher->verify($hash, $password));
        self::assertFalse($hasher->verify($hash, PlainPassword::fromString(str_repeat('ä', 127) . 'a')));
    }

    /** R-95-15: the stand-in hash for unknown and `pending` accounts costs exactly what a real one costs. */
    public function testTheNoAccountHashHasTheCostOfTheConfiguredHasher(): void
    {
        self::bootKernel();
        $real = self::getContainer()->get(PasswordHasher::class)->hash(PlainPassword::fromString('correct horse battery staple'));

        self::assertSame(password_get_info($real), password_get_info(SymfonyPasswordHasher::NO_ACCOUNT_HASH));
    }

    public function testWithoutAHashNothingMatches(): void
    {
        self::bootKernel();

        self::assertFalse(self::getContainer()->get(PasswordHasher::class)->verify(null, PlainPassword::fromString('correct horse battery staple')));
    }
}
