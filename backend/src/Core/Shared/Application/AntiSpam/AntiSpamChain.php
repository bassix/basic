<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * Runs the steps in the order of their `app.spam_check` priority (R-95-11, R-31-02): honeypot → token → rate limits →
 * budgets → double POST → validation → heuristic → challenge. The first Verdict wins. Every verdict except `ok` is one
 * record on the `abuse` channel with the event, the result and the deciding reason, never a value, token or address.
 */
final readonly class AntiSpamChain implements AntiSpamInterface
{
    /** @var list<SpamCheck> */
    private array $checks;

    /** @param iterable<SpamCheck> $checks */
    public function __construct(#[AutowireIterator('app.spam_check')] iterable $checks, private LoggerInterface $abuseLogger)
    {
        $list = [];

        foreach ($checks as $check) {
            $list[] = $check;
        }
        $this->checks = $list;
    }

    public function check(Submission $submission): Verdict
    {
        foreach ($this->checks as $check) {
            $verdict = $check->check($submission);

            if ($verdict instanceof Verdict) {
                $this->abuseLogger->info('Form submission refused.', ['event' => $submission->form . '_submission', 'result' => $verdict->result->value, 'reason' => $verdict->reason]);

                return $verdict;
            }
        }

        return Verdict::ok();
    }

    /** @return list<class-string<SpamCheck>> */
    public function order(): array
    {
        return array_map(static fn (SpamCheck $check): string => $check::class, $this->checks);
    }
}
