<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;

/** Builds submissions for the chain tests: a valid contact token signed with the given secret, every field overridable. */
trait Submissions
{
    private static function submission(string $secret, int $now, int $ts0 = 0, ?int $ts = null, string $form = 'contact', string $client = '203.0.113.9', string $email = 'visitor@example.org', string $honeypot = '', string $message = 'Hello, I would like to know more about your offer.', ?string $challenge = null): Submission
    {
        $ts0 = 0 === $ts0 ? $now - 60 : $ts0;
        $ts ??= $ts0;

        return new Submission($form, $client, $email, $honeypot, self::token($secret, $ts0, $ts, $form), ['name' => 'Visitor', 'message' => $message], true, 'en', $challenge);
    }

    private static function token(string $secret, int $ts0, int $ts, string $form = 'contact', string $nonce = '0123456789abcdef0123456789abcdef'): FormToken
    {
        return new FormToken($ts0, $ts, $nonce, hash_hmac('sha256', $form . '|' . $ts0 . '|' . $ts . '|' . $nonce, $secret));
    }
}
