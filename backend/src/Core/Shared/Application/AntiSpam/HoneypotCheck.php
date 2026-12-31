<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/** A filled honeypot field drops the submission before anything else is touched (R-95-10). */
#[AutoconfigureTag('app.spam_check', ['priority' => 800])]
final readonly class HoneypotCheck implements SpamCheck
{
    public function check(Submission $submission): ?Verdict
    {
        return '' === $submission->honeypot ? null : Verdict::dropped('honeypot');
    }
}
