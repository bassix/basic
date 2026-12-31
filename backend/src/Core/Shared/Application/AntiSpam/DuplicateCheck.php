<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/** A double POST (same `ipHash` and content within 60 s, R-95-11) is dropped: 202 without a new record or intent. */
#[AutoconfigureTag('app.spam_check', ['priority' => 400])]
final readonly class DuplicateCheck implements SpamCheck
{
    public function __construct(private DuplicateGuard $guard, private ClientKey $keys)
    {
    }

    public function check(Submission $submission): ?Verdict
    {
        return $this->guard->isDuplicate($submission, $this->keys->hash($submission->client)) ? Verdict::dropped('duplicate') : null;
    }
}
