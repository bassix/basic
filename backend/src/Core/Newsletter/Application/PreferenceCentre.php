<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberName;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * The preference centre behind `/:locale/newsletter/preferences/<token>` (R-30-16, AK-30-06): the person changes their lists and
 * their language and optional name, with a token of their own kind (no session, no cookie). The address is shown masked and nothing of anyone
 * else. The person is offered the public lists and the lists they are on (a private one they can only leave, never join); a
 * list outside that offer in the request is ignored. An unknown token reads as 404 and changes nothing as 204, so the answers of
 * `update()` never tell a valid token from an invalid or an expired one; `show()` answers an expired link with 410 so the page can ask for a newer mail. Unsubscribing stays the job of the one-click link.
 */
final readonly class PreferenceCentre
{
    public function __construct(
        private NewsletterTokens $tokens,
        private Subscribers $subscribers,
        private NewsletterLists $lists,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private SiteBrandReader $brand,
        private Clock $clock,
        private ListConsent $listConsent,
    ) {
    }

    /** @return list<array{id: string, key: string, names: array<string, string>}> the lists the sign-up form offers */
    public function publicLists(): array
    {
        return array_values(array_map(
            static fn (NewsletterList $list): array => ['id' => $list->id, 'key' => $list->key(), 'names' => $list->names()],
            array_filter($this->lists->all(), static fn (NewsletterList $list): bool => $list->isPublic()),
        ));
    }

    /** @return array{address: string, name: ?string, status: string, locale: string, locales: list<string>, unsubscribeToken: string, lists: list<array{id: string, key: string, names: array<string, string>, subscribed: bool}>}|null */
    public function show(#[\SensitiveParameter] mixed $token): ?array
    {
        $opened = $this->tokens->openPreferences($token);
        $subscriber = null === $opened ? null : $this->subscribers->byId($opened['id']);

        if (!$subscriber instanceof Subscriber || SubscriberStatus::Trash === $subscriber->status()) {
            return null;
        }

        if ($opened['expired']) {
            throw new Rejected(Rejection::LinkExpired);
        }
        $member = $this->lists->listsOf($subscriber->id);

        return [
            'name'    => $subscriber->name(), 'address' => self::mask($subscriber->email), 'status' => $subscriber->status()->value, 'locale' => $subscriber->locale(),
            'locales' => ($this->brand)()->locales ?? [], 'unsubscribeToken' => $this->tokens->unsubscribeToken($subscriber->id),
            'lists'   => array_values(array_map(
                static fn (NewsletterList $list): array => ['id' => $list->id, 'key' => $list->key(), 'names' => $list->names(), 'subscribed' => \in_array($list->id, $member, true)],
                array_filter($this->lists->all(), static fn (NewsletterList $list): bool => $list->isPublic() || \in_array($list->id, $member, true)),
            )),
        ];
    }

    /**
     * @param list<string> $selected the ids of the lists the person wants to be on
     *
     * @throws Rejected 422 for a language the site does not offer or an invalid name
     */
    public function update(#[\SensitiveParameter] mixed $token, string $locale, array $selected, #[\SensitiveParameter] mixed $name = null, bool $nameProvided = false): void
    {
        if (!\in_array($locale, ($this->brand)()->locales ?? [], true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'locale', 'code' => 'invalid']]);
        }
        $normalizedName = null;

        if ($nameProvided) {
            try {
                if (null !== $name && !\is_string($name)) {
                    throw new \InvalidArgumentException();
                }
                $normalizedName = SubscriberName::normalize($name);
            } catch (\InvalidArgumentException) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'name', 'code' => 'invalid']]);
            }
        }
        $opened = $this->tokens->openPreferences($token);

        if (null === $opened || $opened['expired']) {
            return;
        }
        $id = $opened['id'];
        $lock = $this->locks->createLock('newsletter-subscriber-' . $id);
        $lock->acquire(true);

        try {
            $this->transaction->runWriting(function () use ($id, $locale, $selected, $normalizedName, $nameProvided): void {
                $subscriber = $this->subscribers->byId($id);

                if (!$subscriber instanceof Subscriber || !\in_array($subscriber->status(), [SubscriberStatus::Pending, SubscriberStatus::Confirmed], true)) {
                    return;
                }
                $member = $this->lists->listsOf($id);
                $result = $member;

                foreach ($this->lists->all() as $list) {
                    $offered = $list->isPublic() || \in_array($list->id, $member, true);
                    $wanted = \in_array($list->id, $selected, true);

                    if ($offered && $wanted) {
                        $result[] = $list->id;
                    } elseif ($offered) {
                        $result = array_diff($result, [$list->id]);
                    }
                }
                $now = $this->clock->now();
                $after = array_values(array_unique($result));
                $this->lists->replace($id, $after, $now);
                $this->listConsent->changed($subscriber, $member, $after, ConsentRecord::SOURCE_FORM, $now);

                if ($subscriber->locale() !== $locale || $nameProvided) {
                    if ($nameProvided) {
                        $subscriber->changeName($normalizedName);
                    }
                    $subscriber->changeLocale($locale);
                    $this->subscribers->save($subscriber);
                }
            });
        } finally {
            $lock->release();
        }
    }

    /** `a***@example.com`: the first character and the domain, so the person recognises the address and a stranger learns almost nothing. */
    public static function mask(string $address): string
    {
        $at = strrpos($address, '@');

        return false === $at ? '***' : mb_substr($address, 0, 1) . '***' . substr($address, $at);
    }
}
