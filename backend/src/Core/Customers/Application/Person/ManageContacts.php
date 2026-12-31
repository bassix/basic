<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * The contact details of a customer, for staff and for the person who signs in (plan 31, R-31-119, R-31-131 and 25.6).
 * Every call names the customer, and a detail of another customer is unknown. The person sees the details of the customer
 * and their own, and of those only what they entered or staff shared; `$person` is the one of the session, never one of the
 * request.
 *
 * The version of the list is the customer's revision for staff and a value over what the person sees for the person. A
 * write takes the customer's lock, and inside one transaction first compares and raises the revision and then writes the
 * row (R-31-123). Trashed customers are read by staff and written by nobody. The security log names the event, the actor
 * and the ids, never a value.
 */
final readonly class ManageContacts
{
    public function __construct(
        private People $people,
        private CustomerContacts $contacts,
        private Transaction $transaction,
        private LockFactory $locks,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @return array{items: list<array<string, ?string>>, total: int, max: int, version: int} */
    public function list(CustomerId $customer, Viewer $viewer, ?PersonId $person = null): array
    {
        $owner = $this->customer($customer, $viewer);
        $seen = $this->seen($customer, $viewer, $person);
        $items = array_map(static fn (ContactDetail $contact): array => self::item($contact, $viewer), $seen);

        // The person's version is made of the very items that go out: a second read could answer for another state.
        $version = Viewer::Staff === $viewer ? $owner->revision : HolderVersion::of($items);

        return ['items' => $items, 'total' => \count($items), 'max' => ContactDetail::LIMIT, 'version' => $version];
    }

    /**
     * @param array<array-key, mixed> $body  `version`, the owner (`personId` for staff, `of` for the person) and the fields
     * @param ?\Closure(): void       $guard runs under the lock before anything is read and throws to refuse the write
     *
     * @return array{id: string, version: int}
     */
    public function add(CustomerId $customer, Viewer $viewer, string $actor, array $body, ?PersonId $person = null, ?\Closure $guard = null): array
    {
        $id = Uuid::v7()->toRfc4122();
        $context = $this->context('customer_contact_added', $customer, $actor, $id);
        [$version, $fields, $owner, $detail] = $this->logged($context, function () use ($body, $viewer, $person): array {
            [$version, $fields] = $this->versioned($body);
            $owner = $this->owner($fields, $viewer, $person);
            unset($fields['personId'], $fields['of']);

            return [$version, $fields, $owner, ContactInput::detail($fields)];
        });

        return ['id' => $id, 'version' => $this->write($context, $customer, $viewer, $person, $version, null, function (?ContactDetail $none, \DateTimeImmutable $now) use ($customer, $viewer, $owner, $detail, $id): \Closure {
            if (Viewer::Self === $viewer && null === $owner && 1 !== \count($this->people->persons($customer))) {
                throw new Rejected(Rejection::StateConflict);
            }

            if ($owner instanceof PersonId && !\in_array($owner->value, array_column($this->people->persons($customer), 'id'), true)) {
                throw new UnknownPerson();
            }

            // The limit covers every owner, including hidden details.
            if (\count($this->contacts->of($customer)) >= ContactDetail::LIMIT) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'contacts', 'code' => 'limit']]);
            }
            $contact = new ContactDetail($id, $customer->value, $owner?->value, $detail['kind'], $detail['value'], $detail['label'], $viewer->source(), null, $now, $now);

            return fn () => $this->contacts->add($contact);
        }, $guard)];
    }

    /**
     * A partial change: what is not sent stays, and whose the detail is never changes.
     *
     * @param array<array-key, mixed> $body  `version` and at least one of kind, value and label
     * @param ?\Closure(): void       $guard as for `add`
     *
     * @return array{id: string, version: int}
     */
    public function change(CustomerId $customer, string $contactId, Viewer $viewer, string $actor, array $body, ?PersonId $person = null, ?\Closure $guard = null): array
    {
        $context = $this->context('customer_contact_changed', $customer, $actor, $contactId);
        [$version, $fields] = $this->logged($context, function () use ($body): array {
            [$version, $fields] = $this->versioned($body);

            return [] === $fields ? throw new Rejected(Rejection::InvalidRequest) : [$version, $fields];
        });

        return ['id' => $contactId, 'version' => $this->write($context, $customer, $viewer, $person, $version, $contactId, function (?ContactDetail $before, \DateTimeImmutable $now) use ($viewer, $fields): ?\Closure {
            $before ?? throw new UnknownContact();
            $detail = ContactInput::changed($fields, $before);
            $after = $before->changed($detail['kind'], $detail['value'], $detail['label'], $viewer->source(), $now);

            return $after === $before ? null : fn () => $this->contacts->update($after);
        }, $guard)];
    }

    /**
     * @param array<array-key, mixed> $body  `version`
     * @param ?\Closure(): void       $guard as for `add`
     */
    public function remove(CustomerId $customer, string $contactId, Viewer $viewer, string $actor, array $body, ?PersonId $person = null, ?\Closure $guard = null): void
    {
        $context = $this->context('customer_contact_removed', $customer, $actor, $contactId);
        $version = $this->logged($context, static fn (): int => PersonInput::version($body));
        $this->write($context, $customer, $viewer, $person, $version, $contactId, fn (): \Closure => fn () => $this->contacts->remove($customer, $contactId), $guard);
    }

    /**
     * @param array<array-key, mixed> $body
     *
     * @return array{0: int, 1: array<array-key, mixed>}
     */
    private function versioned(array $body): array
    {
        $version = PersonInput::version(array_intersect_key($body, ['version' => true]));
        unset($body['version']);

        return [$version, $body];
    }

    /** @return array<string, ?string> */
    private static function item(ContactDetail $contact, Viewer $viewer): array
    {
        $fields = ['kind' => $contact->kind->value, 'value' => $contact->value, 'label' => $contact->label];

        if (Viewer::Self === $viewer) {
            return ['id' => $contact->id, 'of' => null === $contact->personId ? 'customer' : 'person'] + $fields;
        }

        return ['id' => $contact->id, 'personId' => $contact->personId] + $fields + [
            'source'    => $contact->source->value,
            'sharedAt'  => $contact->sharedAt?->format(\DATE_ATOM),
            'createdAt' => $contact->createdAt->format(\DATE_ATOM),
            'updatedAt' => $contact->updatedAt->format(\DATE_ATOM),
        ];
    }

    /**
     * Whose a new detail is. Staff name a person of the customer or nobody; the person says `person`, meaning themselves,
     * or `customer`. A member of the other side is refused like any unknown one.
     *
     * @param array<array-key, mixed> $fields
     */
    private function owner(array $fields, Viewer $viewer, ?PersonId $person): ?PersonId
    {
        if (\array_key_exists(Viewer::Self === $viewer ? 'personId' : 'of', $fields)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (Viewer::Staff === $viewer) {
            return ContactInput::person($fields['personId'] ?? null);
        }

        return match ($fields['of'] ?? null) {
            'person'   => $person,
            'customer' => null,
            default    => throw new Rejected(Rejection::Validation, violations: [['field' => 'of', 'code' => 'invalid']]),
        };
    }

    /** @return list<ContactDetail> */
    private function seen(CustomerId $customer, Viewer $viewer, ?PersonId $person): array
    {
        $all = $this->contacts->of($customer);

        return Viewer::Staff === $viewer ? $all : array_values(array_filter(
            $all,
            static fn (ContactDetail $one): bool => $one->visibleToHolder() && (null === $one->personId || $one->personId === $person?->value),
        ));
    }

    /**
     * One write: an id the viewer does not see is refused, then `$plan` gets that detail and returns the statement, or
     * null when nothing differs.
     *
     * @param \Closure(?ContactDetail, \DateTimeImmutable): ?\Closure                      $plan
     * @param array{event: string, actorId: string, customerId: string, contactId: string} $context what the security log names
     * @param ?\Closure(): void                                                            $guard
     *
     * @return int the version after the write, as the viewer counts it
     */
    private function write(array $context, CustomerId $customer, Viewer $viewer, ?PersonId $person, int $version, ?string $contactId, \Closure $plan, ?\Closure $guard): int
    {
        $after = $version;
        $work = function () use ($customer, $viewer, $person, $version, $contactId, $plan, $guard, $context, &$after): void {
            if ($guard instanceof \Closure) {
                $guard();
            }
            $before = $this->customer($customer, $viewer);

            if (PersonStatus::Active !== $before->status) {
                throw new UnknownPerson();
            }
            $contact = null === $contactId ? null : array_find($this->seen($customer, $viewer, $person), static fn (ContactDetail $one): bool => $one->id === $contactId);

            // A foreign or hidden id is unknown, whatever the revision says.
            if (null !== $contactId && !$contact instanceof ContactDetail) {
                throw new UnknownContact();
            }
            $current = $this->version($before, $viewer, $person);

            if ($current !== $version) {
                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $current]);
            }
            $now = $this->clock->now();

            if (Viewer::Self === $viewer && $contact instanceof ContactDetail && null === $contact->personId && 1 !== \count($this->people->persons($customer))) {
                throw new Rejected(Rejection::StateConflict);
            }
            $statement = $plan($contact, $now);

            if (!$statement instanceof \Closure) {
                return;
            }
            $next = $before->touched($now);
            // The compare-and-set first: a lost one writes no row at all.
            $written = $this->transaction->runWriting(function () use ($next, $before, $statement): bool {
                if (!$this->people->replace($next, $before)) {
                    return false;
                }
                $statement();

                return true;
            });

            if (true !== $written) {
                $stored = $this->customer($customer, $viewer);

                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $this->version($stored, $viewer, $person)]);
            }
            $after = $this->version($next, $viewer, $person);
            $this->securityLogger->info('Customer contact detail changed.', ['result' => 'success'] + $context);
        };
        $lock = $this->locks->createLock('customer-' . $customer->value);
        $lock->acquire(true);

        try {
            $this->logged($context, $work);
        } finally {
            $lock->release();
        }

        return $after;
    }

    /** @return array{event: string, actorId: string, customerId: string, contactId: string} */
    private function context(string $event, CustomerId $customer, string $actor, string $contactId): array
    {
        return ['event' => $event, 'actorId' => $actor, 'customerId' => $customer->value, 'contactId' => $contactId];
    }

    /**
     * A refusal is a line of the security log, also one of the body that is read before anything else.
     *
     * @template T
     *
     * @param array<string, string> $context
     * @param \Closure(): T         $work
     *
     * @return T
     */
    private function logged(array $context, \Closure $work): mixed
    {
        try {
            return $work();
        } catch (Rejected $refusal) {
            $this->securityLogger->info('Customer change refused.', ['result' => 'failure', 'reason' => $refusal->reason->value] + $context);

            throw $refusal;
        }
    }

    private function customer(CustomerId $id, Viewer $viewer): Customer
    {
        $customer = $this->people->find($id)?->customer;

        if (!$customer instanceof Customer || (Viewer::Self === $viewer && PersonStatus::Active !== $customer->status)) {
            throw new UnknownPerson();
        }

        return $customer;
    }

    /** The revision for staff; for the person the number over what they see (`HolderVersion`). */
    private function version(Customer $customer, Viewer $viewer, ?PersonId $person): int
    {
        if (Viewer::Staff === $viewer) {
            return $customer->revision;
        }
        $seen = $this->seen(new CustomerId($customer->id), $viewer, $person);

        return HolderVersion::of(array_map(static fn (ContactDetail $one): array => self::item($one, Viewer::Self), $seen));
    }
}
