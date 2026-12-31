<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Mime;

/**
 * The generated e-mail token set (design/tokens.email.json) is missing or fails the validation rule shared with
 * `yarn tokens:build`, including both palettes and the fixed logo height. The message names the file and the offending
 * token, never a value from a mail or a user.
 */
final class MailTokensInvalid extends \RuntimeException
{
}
