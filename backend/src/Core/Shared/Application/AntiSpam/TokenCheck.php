<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/**
 * Signature, purpose and expiry of the form token (R-95-11), then the minimum time against `ts0` for contact and comment:
 * a form younger than 3 whole seconds is dropped quietly. A refresh keeps `ts0`, so the minimum time is not applied again.
 * The sign-in forms (`login`, `forgot`, `reset`, `invite`) have no minimum time: password managers submit at once.
 */
#[AutoconfigureTag('app.spam_check', ['priority' => 700])]
final readonly class TokenCheck implements SpamCheck
{
    public const int MINIMUM_SECONDS = 3;

    private const array TIMED_FORMS = [FormTokens::CONTACT, FormTokens::COMMENT];

    public function __construct(private FormTokens $tokens, private Clock $clock)
    {
    }

    public function check(Submission $submission): ?Verdict
    {
        if (!$submission->token instanceof FormToken) {
            return Verdict::invalid(Rejection::TokenInvalid->value);
        }

        try {
            $this->tokens->verify($submission->form, $submission->token);
        } catch (Rejected $rejected) {
            return Rejection::TokenExpired === $rejected->reason ? Verdict::expired() : Verdict::invalid($rejected->reason->value);
        }

        if (\in_array($submission->form, self::TIMED_FORMS, true) && $this->clock->now()->getTimestamp() - $submission->token->ts0 < self::MINIMUM_SECONDS) {
            return Verdict::dropped('too_fast');
        }

        return null;
    }
}
