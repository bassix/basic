<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/** Bounded, retryable membership changes. Only confirmed people may be changed; assignment never confirms consent. */
final readonly class BulkSubscriberLists
{
    public const int CAP = 500;

    public function __construct(
        private SubscriberDirectory $directory,
        private Subscribers $subscribers,
        private NewsletterLists $lists,
        private NewsletterErasures $erasures,
        private NewsletterTokens $tokens,
        private ListConsent $consent,
        private Clock $clock,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * @param array<array-key, mixed> $input
     *
     * @return array{changed: int, skipped: int, unchanged: int, failed: int, rows: list<array{id: ?string, outcome: string, reason: string}>}
     */
    public function __invoke(array $input, SubscriberFilter $filter, string $actor): array
    {
        $action = $input['action'] ?? null;
        $list = $input['list'] ?? null;

        if ([] !== array_diff(array_keys($input), ['action', 'list', 'ids', 'allMatching', 'filter', 'consentConfirmed']) || !\in_array($action, ['add', 'remove'], true) || !\is_string($list) || !$this->uuid($list)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if ('add' === $action && true !== ($input['consentConfirmed'] ?? null)) {
            throw $this->invalid('consentConfirmed', 'required');
        }

        if (!$this->lists->byId($list) instanceof NewsletterList) {
            throw $this->invalid('list', 'unknown_list');
        }
        $ids = $this->selection($input, $filter);
        $counts = ['changed' => 0, 'skipped' => 0, 'unchanged' => 0, 'failed' => 0];
        $rows = [];
        $stopped = false;

        foreach ($ids as $id) {
            if ($stopped) {
                ++$counts['skipped'];
                $rows[] = ['id' => null, 'outcome' => 'skipped', 'reason' => 'unattempted'];

                continue;
            }
            // The same lock as manual membership changes: a retry cannot append another assignment record.
            $lock = $this->locks->createLock('newsletter-subscriber-' . $id);
            $visibleId = null;

            try {
                if (!$lock->acquire(true)) {
                    throw new \RuntimeException('Subscriber lock unavailable.');
                }
                $person = $this->subscribers->byId($id);

                if ($person instanceof Subscriber && !$this->erasures->has($this->tokens->addressHash($person->email))) {
                    $visibleId = $id;
                }
                $outcome = $this->transaction->runWriting(function () use ($id, $list, $action, $actor): string {
                    if (!$this->lists->byIdForWriting($list) instanceof NewsletterList) {
                        return 'unavailable';
                    }
                    $subscriber = $this->subscribers->byId($id);

                    if (!$subscriber instanceof Subscriber || $this->erasures->has($this->tokens->addressHash($subscriber->email))) {
                        return 'unavailable';
                    }

                    if (SubscriberStatus::Confirmed !== $subscriber->status()) {
                        return 'ineligible';
                    }
                    $before = $this->lists->listsOf($id);
                    $member = \in_array($list, $before, true);

                    if (('add' === $action) === $member) {
                        return 'unchanged';
                    }
                    $after = 'add' === $action ? [...$before, $list] : array_values(array_diff($before, [$list]));
                    $now = $this->clock->now();
                    $this->lists->replace($id, $after, $now);
                    $this->consent->changed($subscriber, $before, $after, ConsentRecord::SOURCE_ADMIN, $now, $actor);

                    return 'changed';
                });
            } catch (\Throwable) {
                // Each row owns its transaction. Earlier commits remain acknowledged; no exception text escapes.
                $outcome = 'failed';
                $stopped = true;
                $this->securityLogger->error('Newsletter bulk membership row failed.', ['event' => 'newsletter_bulk_membership_failed', 'subscriber' => $id]);
            } finally {
                $lock->release();
            }
            $status = \in_array($outcome, ['unavailable', 'ineligible'], true) ? 'skipped' : $outcome;
            ++$counts[$status];
            $rows[] = ['id' => 'unavailable' === $outcome ? null : $visibleId, 'outcome' => $status, 'reason' => $outcome];
        }
        $this->securityLogger->info('Newsletter bulk memberships changed.', ['event' => 'newsletter_bulk_memberships', 'actor' => $actor, 'action' => $action, 'list' => $list, 'time' => $this->clock->now()->format(\DATE_ATOM)] + $counts);

        return $counts + ['rows' => $rows];
    }

    /**
     * Snapshot the bounded selection before writing: removing a filtered membership must not skip later pages.
     *
     * @param array<array-key, mixed> $input
     *
     * @return list<string>
     */
    private function selection(array $input, SubscriberFilter $filter): array
    {
        if (true === ($input['allMatching'] ?? null) && !array_key_exists('ids', $input)) {
            $ids = [];

            foreach ($this->directory->all($filter) as $row) {
                if (self::CAP === \count($ids)) {
                    throw $this->invalid('ids', 'too_many_rows');
                }
                $ids[] = (string) $row['id'];
            }

            return $ids;
        }
        $ids = $input['ids'] ?? null;

        if (array_key_exists('allMatching', $input) || array_key_exists('filter', $input) || !\is_array($ids) || !array_is_list($ids) || [] === $ids || \count($ids) > self::CAP) {
            throw $this->invalid('ids', \count((array) $ids) > self::CAP ? 'too_many_rows' : 'invalid');
        }

        foreach ($ids as $id) {
            if (!\is_string($id) || !$this->uuid($id)) {
                throw $this->invalid('ids', 'invalid');
            }
        }

        return array_values(array_unique($ids));
    }

    private function uuid(string $id): bool
    {
        return 1 === preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $id);
    }

    private function invalid(string $field, string $code): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => $code]]);
    }
}
