<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Crypto;

use App\Core\Mail\Application\MailCredentialVault;

final readonly class SodiumMailCredentialVault implements MailCredentialVault
{
    private string $key;
    private string $id;

    public function __construct(?string $secretsKey, ?string $appSecret, string $environment)
    {
        $raw = '' === ($secretsKey ?? '') ? (('prod' === $environment || '' === ($appSecret ?? '')) ? '' : sodium_crypto_generichash('mail-credential|' . $appSecret, '', SODIUM_CRYPTO_SECRETBOX_KEYBYTES)) : base64_decode((string) $secretsKey, true);

        if (!\is_string($raw) || SODIUM_CRYPTO_SECRETBOX_KEYBYTES !== \strlen($raw)) {
            throw new \InvalidArgumentException('SECRETS_KEY must be 32 bytes Base64 and is required in prod.');
        }
        $this->key = $raw;
        $this->id = substr(hash('sha256', $raw), 0, 16);
    }

    public function seal(string $plain): string
    {
        $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);

        return 'v1:' . $this->id . ':' . sodium_bin2base64($nonce, SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING) . ':' . sodium_bin2base64(sodium_crypto_secretbox($plain, $nonce, $this->key), SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
    }

    public function open(string $sealed): string
    {
        $parts = explode(':', $sealed);

        if (4 !== \count($parts) || 'v1' !== $parts[0] || !hash_equals($this->id, $parts[1])) {
            throw new \InvalidArgumentException('Credential key is unavailable or ciphertext is malformed.');
        }

        try {
            $nonce = sodium_base642bin($parts[2], SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
            $ciphertext = sodium_base642bin($parts[3], SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
        } catch (\SodiumException) {
            throw new \InvalidArgumentException('Credential ciphertext is malformed.');
        }

        if (SODIUM_CRYPTO_SECRETBOX_NONCEBYTES !== \strlen($nonce) || \strlen($ciphertext) < SODIUM_CRYPTO_SECRETBOX_MACBYTES) {
            throw new \InvalidArgumentException('Credential ciphertext is malformed.');
        }

        try {
            $plain = sodium_crypto_secretbox_open($ciphertext, $nonce, $this->key);
        } catch (\SodiumException) {
            $plain = false;
        }

        return false === $plain ? throw new \InvalidArgumentException('Credential ciphertext cannot be opened with this key.') : $plain;
    }

    public function keyId(): string
    {
        return $this->id;
    }
}
