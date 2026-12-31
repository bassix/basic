<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Infrastructure\Crypto\SodiumFieldSealer;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class SodiumFieldSealerTest extends TestCase
{
    private const string LINK = 'https://example.org/admin/invitation?token=canary-token-7f3a';

    public function testASealedFieldHidesTheValueAndOpensWithTheSameKey(): void
    {
        $sealer = new SodiumFieldSealer(base64_encode(str_repeat('k', 32)), '', 'prod');
        $sealed = $sealer->seal(self::LINK);

        self::assertStringStartsWith(FieldSealer::PREFIX, $sealed);
        self::assertStringNotContainsString('canary', $sealed);
        self::assertNotSame($sealed, $sealer->seal(self::LINK), 'A fresh nonce per seal.');
        self::assertSame(self::LINK, $sealer->open($sealed));
    }

    public function testARotatedKeyOrATamperedValueCannotBeOpened(): void
    {
        $sealed = new SodiumFieldSealer(base64_encode(str_repeat('k', 32)), '', 'prod')->seal(self::LINK);
        $rotated = new SodiumFieldSealer(base64_encode(str_repeat('r', 32)), '', 'prod');
        $box = sodium_base642bin(substr($sealed, \strlen(FieldSealer::PREFIX)), SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
        // Flip an authenticated ciphertext bit: replacing a random suffix could leave the value unchanged.
        $box[SODIUM_CRYPTO_SECRETBOX_NONCEBYTES] = $box[SODIUM_CRYPTO_SECRETBOX_NONCEBYTES] ^ "\x01";
        $tampered = FieldSealer::PREFIX . sodium_bin2base64($box, SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);

        self::assertNotSame($sealed, $tampered);

        foreach ([[$rotated, $sealed], [new SodiumFieldSealer(base64_encode(str_repeat('k', 32)), '', 'prod'), $tampered], [$rotated, self::LINK], [$rotated, FieldSealer::PREFIX . '!!']] as [$sealer, $value]) {
            try {
                $sealer->open($value);
                self::fail('Opened ' . $value);
            } catch (\InvalidArgumentException $exception) {
                self::assertStringNotContainsString('canary', $exception->getMessage());
            }
        }
    }

    public function testProdRefusesAMissingOrMalformedKeyAndDevDerivesOneFromAppSecret(): void
    {
        foreach ([['', 'prod'], ['short', 'dev'], [base64_encode('16-bytes-only!!!'), 'prod']] as [$key, $environment]) {
            try {
                new SodiumFieldSealer($key, 'app-secret', $environment);
                self::fail('Accepted key "' . $key . '" in ' . $environment);
            } catch (\InvalidArgumentException $exception) {
                self::assertStringContainsString('SECRETS_KEY', $exception->getMessage());
            }
        }
        $dev = new SodiumFieldSealer('', 'app-secret', 'dev');

        self::assertSame(self::LINK, new SodiumFieldSealer('', 'app-secret', 'test')->open($dev->seal(self::LINK)));
    }
}
