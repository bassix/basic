<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Infrastructure\Crypto\SodiumMailCredentialVault;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class SodiumMailCredentialVaultTest extends TestCase
{
    public function testCiphertextIsVersionedUniqueAndDoesNotContainTheCredential(): void
    {
        $vault = new SodiumMailCredentialVault(base64_encode(random_bytes(32)), null, 'prod');
        $cipher = $vault->seal('canary-secret-password');
        self::assertStringStartsWith('v1:' . $vault->keyId() . ':', $cipher);
        self::assertStringNotContainsString('canary-secret-password', $cipher);
        self::assertSame('canary-secret-password', $vault->open($cipher));
        self::assertNotSame($cipher, $vault->seal('canary-secret-password'));
    }

    public function testWrongKeyAndTamperingFailClosed(): void
    {
        $one = new SodiumMailCredentialVault(base64_encode(random_bytes(32)), null, 'prod');
        $two = new SodiumMailCredentialVault(base64_encode(random_bytes(32)), null, 'prod');
        $cipher = $one->seal('credential');

        $wrongKeyRejected = false;

        try {
            $two->open($cipher);
        } catch (\InvalidArgumentException) {
            $wrongKeyRejected = true;
        }
        self::assertTrue($wrongKeyRejected);

        $tamperRejected = false;

        try {
            $one->open(substr($cipher, 0, -2) . 'xx');
        } catch (\InvalidArgumentException) {
            $tamperRejected = true;
        }
        self::assertTrue($tamperRejected);

        $shortBox = 'v1:' . $one->keyId() . ':' . sodium_bin2base64(random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES), SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING) . ':' . sodium_bin2base64('x', SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
        $shortBoxRejected = false;

        try {
            $one->open($shortBox);
        } catch (\InvalidArgumentException) {
            $shortBoxRejected = true;
        }
        self::assertTrue($shortBoxRejected);
    }
}
