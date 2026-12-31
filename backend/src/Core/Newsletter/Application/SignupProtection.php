<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Aggregate admin read; neither reserves a budget nor exposes subscriber or limiter identifiers. */
final readonly class SignupProtection
{
    public function __construct(private NewsletterBudgets $budgets, private Subscribers $subscribers, #[Autowire('%app.newsletter.signup_waiting_max%')] private int $waitingMax)
    {
    }

    /** @return array{resetsAt: ?string, mails: array{used: int, limit: int}, refused: int, waiting: array{rows: int, limit: int}, publicWaiting: array{rows: int, limit: int}} */
    public function __invoke(): array
    {
        $data = $this->budgets->signupProtection();
        $data['waiting']['rows'] = $this->subscribers->countUnmailed(ConsentRecord::SOURCE_IMPORT);
        $data['publicWaiting'] = ['rows' => $this->subscribers->countUnmailed(ConsentRecord::SOURCE_FORM), 'limit' => $this->waitingMax];

        return $data;
    }
}
