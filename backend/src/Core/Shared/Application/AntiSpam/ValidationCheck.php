<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/** Field validation after the limits, so a flood of malformed payloads is counted too; the violations travel in the verdict. */
#[AutoconfigureTag('app.spam_check', ['priority' => 300])]
final readonly class ValidationCheck implements SpamCheck
{
    public function __construct(private SubmissionValidator $validator)
    {
    }

    public function check(Submission $submission): ?Verdict
    {
        $violations = $this->validator->violations($submission);

        return [] === $violations ? null : Verdict::invalid('validation', $violations);
    }
}
