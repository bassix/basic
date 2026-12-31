<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * Unsubscribing by the signed per-subscriber token (R-30-15, RFC 8058): no session, cookie or form token. The caller
 * answers the same whether the token was valid, unknown or already used, so nothing is learned from the answer. A
 * `pending` or `confirmed` subscriber becomes `unsubscribed` and a `withdrawn` consent record is appended; the next
 * recipient selection already sees it. Idempotent.
 */
final readonly class UnsubscribeSubscriber
{
    public function __construct(
        private NewsletterTokens $tokens,
        private Subscribers $subscribers,
        private ConsentRecords $consents,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private NewsletterErasureLedger $ledger,
        private Clock $clock,
    ) {
    }

    public function __invoke(#[\SensitiveParameter] mixed $token): void
    {
        $id = $this->tokens->subscriberOf($token);

        if (null === $id) {
            return;
        }
        $lock = $this->locks->createLock('newsletter-subscriber-' . $id);
        $lock->acquire(true);

        try {
            $this->transaction->runWriting(function () use ($id): void {
                $subscriber = $this->subscribers->byId($id);
                $now = $this->clock->now();

                if ($subscriber instanceof Subscriber && $subscriber->unsubscribe($now)) {
                    $record = new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::WITHDRAWN, $subscriber->textVersion(), $subscriber->locale(), ConsentRecord::SOURCE_FORM, $now);
                    $this->ledger->withdraw($record);
                    $this->subscribers->save($subscriber);
                    $this->consents->add($record);
                }
            });
        } finally {
            $lock->release();
        }
    }
}
