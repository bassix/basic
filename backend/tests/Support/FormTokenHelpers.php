<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** Test helpers for the form token: forged valid tokens and the signature computed independently. */
trait FormTokenHelpers
{
    /** The test container's FixedClock, as a Unix timestamp. */
    private static function now(): int
    {
        return new FixedClock()->now()->getTimestamp();
    }

    /**
     * A token signed with the test kernel secret. Fixed nonces per timestamp make repeated calls reproducible.
     *
     * @return array{ts0: int, ts: int, nonce: string, sig: string}
     */
    private static function forge(int $ts0, int $ts, string $form = 'contact'): array
    {
        $nonce = substr(hash('sha256', $form . '|' . $ts0 . '|' . $ts), 0, 32);

        return ['ts0' => $ts0, 'ts' => $ts, 'nonce' => $nonce, 'sig' => self::sign($ts0, $ts, $nonce, $form)];
    }

    /** The signature the server must produce for these raw values, computed independently with the kernel secret. */
    private static function sign(int $ts0, int $ts, string $nonce, string $form = 'contact'): string
    {
        $secret = self::getContainer()->getParameter('kernel.secret');
        self::assertIsString($secret);

        return hash_hmac('sha256', $form . '|' . $ts0 . '|' . $ts . '|' . $nonce, $secret);
    }
}
