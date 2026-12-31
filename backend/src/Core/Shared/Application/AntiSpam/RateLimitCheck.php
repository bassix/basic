<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;

/**
 * Symfony RateLimiter per client and per e-mail (R-95-12, limits in `config/packages/rate_limiter.yaml`), keyed on
 * `ClientKey` hashes. The contact limits fail open: when the limiter storage is unavailable the submission passes with
 * one warning without address or e-mail; the budgets and the following steps still apply.
 */
#[AutoconfigureTag('app.spam_check', ['priority' => 600])]
final readonly class RateLimitCheck implements SpamCheck
{
    public function __construct(
        #[Target('contact_ip')]
        private RateLimiterFactoryInterface $clientLimiter,
        #[Target('contact_email')]
        private RateLimiterFactoryInterface $emailLimiter,
        private ClientKey $keys,
        private LoggerInterface $abuseLogger,
    ) {
    }

    public function check(Submission $submission): ?Verdict
    {
        try {
            $limiters = ['client' => $this->clientLimiter->create($this->keys->hash($submission->client)), 'email' => $this->emailLimiter->create($this->keys->emailKey($submission->email))];

            foreach ($limiters as $reason => $limiter) {
                $limit = $limiter->consume();

                if (!$limit->isAccepted()) {
                    return Verdict::rateLimited($limit->getRetryAfter()->getTimestamp() - time(), $reason);
                }
            }
        } catch (\Throwable $failure) {
            $this->abuseLogger->warning('Limiter storage unavailable, the submission is admitted.', ['event' => $submission->form . '_submission', 'result' => 'store_unavailable', 'exception' => $failure]);
        }

        return null;
    }
}
