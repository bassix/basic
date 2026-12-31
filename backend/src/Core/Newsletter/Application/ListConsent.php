<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use Symfony\Component\Uid\Uuid;

/**
 * Joining or leaving a list is evidence like any other consent event (#1332): the preference centre, the operator and the
 * import write `list_joined` / `list_left` into the consent timeline, with the list key (never an address) as evidence.
 */
final readonly class ListConsent
{
    public function __construct(private NewsletterLists $lists, private ConsentRecords $consents)
    {
    }

    /**
     * Records the difference between two memberships of one person.
     *
     * @param list<string> $before list ids
     * @param list<string> $after  list ids
     */
    public function changed(Subscriber $subscriber, array $before, array $after, string $source, \DateTimeImmutable $now, ?string $actor = null): void
    {
        $keys = [];

        foreach ($this->lists->all() as $list) {
            $keys[$list->id] = $list->key();
        }

        foreach (array_diff($after, $before) as $id) {
            $this->consents->add(self::record($subscriber, ConsentRecord::LIST_JOINED, $keys[$id] ?? $id, $source, $now, $actor));
        }

        foreach (array_diff($before, $after) as $id) {
            $this->consents->add(self::record($subscriber, ConsentRecord::LIST_LEFT, $keys[$id] ?? $id, $source, $now, $actor));
        }
    }

    /**
     * The ticks of the sign-up form become consent when the link is used (double opt-in: the visitor consents at the confirmation,
     * before it the ticks only ask). Lists the timeline still names as joined (an operator's) get no second record; a list the person left and ticks again gets a new one.
     */
    public function confirmed(Subscriber $subscriber, string $source, \DateTimeImmutable $now): void
    {
        $named = [];

        foreach ($this->consents->of($subscriber->id) as $record) {
            if (ConsentRecord::WITHDRAWN === $record->event) {
                $named = [];
            } elseif (ConsentRecord::LIST_JOINED === $record->event) {
                $named[explode(';', (string) $record->evidence, 2)[0]] = true;
            } elseif (ConsentRecord::LIST_LEFT === $record->event) {
                unset($named[explode(';', (string) $record->evidence, 2)[0]]);
            }
        }
        $member = $this->lists->listsOf($subscriber->id);

        foreach ($this->lists->all() as $list) {
            if (\in_array($list->id, $member, true) && !isset($named['list:' . $list->key()])) {
                $this->consents->add(self::record($subscriber, ConsentRecord::LIST_JOINED, $list->key(), $source, $now));
            }
        }
    }

    public static function record(Subscriber $subscriber, string $event, string $listKey, string $source, \DateTimeImmutable $now, ?string $actor = null): ConsentRecord
    {
        return new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, ConsentRecord::PURPOSE_NEWSLETTER, $event, $subscriber->textVersion(), $subscriber->locale(), $source, $now, 'list:' . $listKey . (null === $actor ? '' : '; ' . (ConsentRecord::LIST_JOINED === $event ? 'assigned' : 'removed') . ' by ' . $actor . ' on ' . $now->format(\DATE_ATOM)));
    }
}
