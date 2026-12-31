<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * The double opt-in step (R-30-13, R-33-03): `POST` with the token of the confirmation mail. Only this use case ever sets
 * `confirmed`, and only a POST reaches it, so mail scanners and link prefetchers that follow a link cannot confirm. The
 * attempt is counted per client before the token is looked at; a token that is malformed, unknown, expired or already
 * used is one 410 `link_invalid`. The token is deleted with the confirmation, and the consent record keeps the version of
 * the text the visitor saw at the sign-up.
 */
final readonly class ConfirmSubscription
{
    public function __construct(
        private NewsletterBudgets $budgets,
        private NewsletterTokens $tokens,
        private Subscribers $subscribers,
        private ConsentRecords $consents,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private Clock $clock,
        private ListConsent $listConsent,
        private NewsletterErasures $erasures,
    ) {
    }

    /** @throws Rejected 410 `link_invalid`, 429 or 503 */
    public function __invoke(string $client, #[\SensitiveParameter] mixed $token): void
    {
        $this->budgets->admitRedemption($client);
        $hash = $this->tokens->confirmationHash($token) ?? throw new Rejected(Rejection::LinkInvalid);
        $lock = $this->locks->createLock('newsletter-confirm-' . $hash);
        $lock->acquire(true);
        $subscriberLock = null;

        try {
            $subscriber = $this->subscribers->byConfirmHash($hash) ?? throw new Rejected(Rejection::LinkInvalid);
            $subscriberLock = $this->locks->createLock('newsletter-subscriber-' . $subscriber->id);
            $subscriberLock->acquire(true);
            $confirmed = $this->transaction->runWriting(function () use ($hash): bool {
                $subscriber = $this->subscribers->byConfirmHash($hash);
                $now = $this->clock->now();

                if (!$subscriber instanceof Subscriber || !$subscriber->confirm($now)) {
                    return false;
                }
                $this->subscribers->save($subscriber);
                $this->consents->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::CONFIRMED, $subscriber->textVersion(), $subscriber->locale(), ConsentRecord::SOURCE_FORM, $now));
                $this->listConsent->confirmed($subscriber, ConsentRecord::SOURCE_FORM, $now);
                $this->erasures->forget($this->tokens->addressHash($subscriber->email));

                return true;
            });
        } finally {
            $subscriberLock?->release();
            $lock->release();
        }

        if (!$confirmed) {
            throw new Rejected(Rejection::LinkInvalid);
        }
    }
}
