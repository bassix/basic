<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/** Optional proof-of-work challenge (R-95-14) behind `Settings.antispam.challenge`: `off` needs no field, `contact` guards that form, `all` every form. */
#[AutoconfigureTag('app.spam_check', ['priority' => 100])]
final readonly class ChallengeCheck implements SpamCheck
{
    public function __construct(private ChallengeVerifier $verifier, private AntiSpamSettings $settings)
    {
    }

    public function check(Submission $submission): ?Verdict
    {
        $mode = $this->settings->challenge();

        if ('off' === $mode || ('all' !== $mode && $mode !== $submission->form)) {
            return null;
        }

        return $this->verifier->verify($submission->challenge) ? null : Verdict::invalid('challenge');
    }
}
