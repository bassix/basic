<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/** Called under the comment admission lock. Only limiter storage failures fail open (R-95-12). */
final readonly class CommentBudgets
{
    /**
     * @param array{
     *     client: array{limit: int, interval: int},
     *     email: array{limit: int, interval: int},
     *     site: array{limit: int, interval: int},
     * } $budgets
     */
    public function __construct(
        private StorageInterface $storage,
        private ClientKey $keys,
        private Clock $clock,
        private LoggerInterface $abuseLogger,
        #[Autowire(param: 'app.comments.budgets')]
        private array $budgets,
    ) {
    }

    public function admit(string $client, string $email, ?string $accountId = null): void
    {
        $kind = null === $accountId ? 'email' : 'account';
        $identity = null === $accountId ? $this->keys->emailKey($email) : $this->keys->hash('account:' . $accountId);
        $identities = ['client' => $this->keys->hash($client), $kind => $identity, 'site' => 'all'];

        try {
            foreach ($identities as $kind => $identity) {
                $id = 'comment_' . $kind . '-' . $identity;
                $state = $this->storage->fetch($id);
                $window = $state instanceof BudgetWindow ? $state : new BudgetWindow($id);
                $budget = $this->budgets['account' === $kind ? 'email' : $kind];
                $wait = $window->reserve($this->clock->now()->getTimestamp(), $budget['limit'], $budget['interval']);
                $this->storage->save($window);

                if ($wait > 0) {
                    $this->abuseLogger->info('Comment budget exhausted.', [
                        'event'  => 'comment_submission',
                        'result' => 'rate_limited',
                        'reason' => $kind,
                    ]);

                    throw new Rejected(Rejection::RateLimited, $wait);
                }
            }
        } catch (Rejected $refused) {
            throw $refused;
        } catch (\Throwable) {
            $this->abuseLogger->warning('Comment limiter storage unavailable.', [
                'event'  => 'comment_submission',
                'result' => 'store_unavailable',
            ]);
        }
    }
}
