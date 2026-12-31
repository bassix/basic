<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/** What the chain decided; `reason` is a fixed word from the step that decided (never input), `violations` only for `invalid`. */
final readonly class Verdict
{
    /** @param list<array<string, string>> $violations */
    private function __construct(public Result $result, public string $reason = '', public int $retryAfter = 0, public array $violations = [])
    {
    }

    public static function ok(): self
    {
        return new self(Result::Ok);
    }

    public static function dropped(string $reason): self
    {
        return new self(Result::Dropped, $reason);
    }

    public static function spam(string $reason): self
    {
        return new self(Result::Spam, $reason);
    }

    public static function rateLimited(int $retryAfter, string $reason): self
    {
        return new self(Result::RateLimited, $reason, max(1, $retryAfter));
    }

    public static function budgetExceeded(int $retryAfter, string $reason): self
    {
        return new self(Result::BudgetExceeded, $reason, max(1, $retryAfter));
    }

    public static function expired(): self
    {
        return new self(Result::Expired, 'token_expired');
    }

    /** @param list<array<string, string>> $violations */
    public static function invalid(string $reason, array $violations = []): self
    {
        return new self(Result::Invalid, $reason, 0, $violations);
    }

    public function isOk(): bool
    {
        return Result::Ok === $this->result;
    }
}
