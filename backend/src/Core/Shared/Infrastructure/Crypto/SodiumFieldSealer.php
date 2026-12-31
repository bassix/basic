<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Crypto;

use App\Core\Shared\Application\FieldSealer;

/**
 * XSalsa20-Poly1305 (sodium secretbox) keyed by SECRETS_KEY, 32 bytes Base64 (R-95-55). Outside prod an empty key falls
 * back to a key derived from APP_SECRET so native development works without the Compose secrets; prod refuses to start
 * without SECRETS_KEY. A rotated key makes queued sealed fields unreadable: the worker rejects them until they fail.
 */
final readonly class SodiumFieldSealer implements FieldSealer
{
    private string $key;

    /** @throws \InvalidArgumentException naming SECRETS_KEY when it is malformed, or missing in prod */
    public function __construct(?string $secretsKey, ?string $appSecret, string $environment)
    {
        $secretsKey ??= '';
        $appSecret ??= '';

        if ('' === $secretsKey) {
            if ('prod' === $environment || '' === $appSecret) {
                throw new \InvalidArgumentException('SECRETS_KEY is required: 32 bytes Base64 (make setup generates it).');
            }
            $this->key = sodium_crypto_generichash('field-sealer|' . $appSecret, '', SODIUM_CRYPTO_SECRETBOX_KEYBYTES);

            return;
        }
        $key = base64_decode($secretsKey, true);

        if (false === $key || SODIUM_CRYPTO_SECRETBOX_KEYBYTES !== \strlen($key)) {
            throw new \InvalidArgumentException('SECRETS_KEY must be 32 bytes Base64.');
        }
        $this->key = $key;
    }

    public function seal(string $plain): string
    {
        $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);

        return self::PREFIX . sodium_bin2base64($nonce . sodium_crypto_secretbox($plain, $nonce, $this->key), SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
    }

    public function open(string $sealed): string
    {
        if (!str_starts_with($sealed, self::PREFIX)) {
            throw new \InvalidArgumentException('The field is not sealed.');
        }

        try {
            $box = sodium_base642bin(substr($sealed, \strlen(self::PREFIX)), SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
        } catch (\SodiumException) {
            $box = '';
        }
        $plain = \strlen($box) > SODIUM_CRYPTO_SECRETBOX_NONCEBYTES
            ? sodium_crypto_secretbox_open(substr($box, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES), substr($box, 0, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES), $this->key)
            : false;

        return false === $plain ? throw new \InvalidArgumentException('The sealed field cannot be opened with the current key.') : $plain;
    }
}
