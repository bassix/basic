<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * What a person of a customer reads and changes about themselves and the customer (plan 31, R-31-117, R-31-70, R-31-131,
 * R-31-133). Published for the customer area, which signs the person in and calls this with the person of the session; nothing
 * here takes an id from a request. A customer in the trash has no own profile.
 *
 * The lock is the customer's. Its id is read from the person and compared under the lock (R-31-122): somebody who belongs to
 * another customer meanwhile gets the answer of one who is gone.
 */
final readonly class OwnProfile
{
    public function __construct(
        private People $people,
        private PersonAddresses $addresses,
        private PersonInput $input,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private ClientKey $keys,
        private Clock $clock,
    ) {
    }

    public function of(PersonId $id): ?OwnProfileView
    {
        $record = $this->active($id);

        return null === $record ? null : OwnProfileView::of(...$record);
    }

    /**
     * The own change of name and language, and under `customer` of kind, company name and VAT id. The address is refused here,
     * it changes only through the confirmed e-mail change.
     *
     * @param array<array-key, mixed> $body          `version` is the one of `of()`: the number over what the person sees (`HolderVersion`)
     * @param \Closure(): void        $stillSignedIn runs under the lock before anything is read, and throws when the session has ended:
     *                                               closing an account of a company changes nothing the version would show
     *
     * @throws Rejected 422 for the body, 409 `version_conflict` when what the person sees has changed since they read it, 409
     *                  `state_conflict` for changes to a company with several persons
     */
    public function change(PersonId $id, array $body, \Closure $stillSignedIn): ?OwnProfileView
    {
        [$version, $company, $changes] = $this->input->forOwnChange($body);
        $customerId = $this->active($id)[0]->id ?? null;

        if (null === $customerId) {
            return null;
        }
        $lock = $this->locks->createLock('customer-' . $customerId);
        $lock->acquire(true);

        try {
            $stillSignedIn();
            $record = $this->active($id);

            if (null === $record || $record[0]->id !== $customerId) {
                return null;
            }
            [$customer, $before] = $record;

            // The number of what the person sees, not the revision: a write of staff that is hidden from them must neither
            // refuse this change nor show in it. Both rows were read under the lock, so the change is made on top of that
            // write and leaves it as it is.
            if (OwnProfileView::of($customer, $before)->version !== $version) {
                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => OwnProfileView::of($customer, $before)->version]);
            }
            $now = $this->clock->now();
            $next = $this->companyAfter($customer, $company, $now);
            $person = $before->changedByHolder($changes, $now);

            if ($next === $customer && $person === $before) {
                return OwnProfileView::of($customer, $before);
            }
            $next = $next === $customer ? $customer->touched($now) : $next;

            if (true !== $this->transaction->runWriting(fn (): bool => $this->people->replace($next, $customer, $person === $before ? null : $person))) {
                // Somebody wrote without the lock between the read and the write: the number of what stands now.
                $current = $this->of($id);

                throw new Rejected(Rejection::VersionConflict, members: $current instanceof OwnProfileView ? ['currentVersion' => $current->version] : []);
            }

            return OwnProfileView::of($next, $person);
        } finally {
            $lock->release();
        }
    }

    /** The stored form of an address a customer types in, by the rule of `PersonInput`; null when it is refused. */
    public function typedAddress(string $raw): ?string
    {
        return PersonInput::normalizedAddress($raw);
    }

    /** Whether another person holds this normalized address, a colleague and one of a trashed customer included (R-31-113). */
    public function heldByAnother(PersonId $id, string $email): bool
    {
        $legacy = $this->people->legacyOwner($email);

        if (null !== $legacy) {
            return true;
        }
        $holder = $this->people->holderOf($email);

        return null !== $holder && $holder['person']->value !== $id->value;
    }

    /**
     * The confirmed e-mail change (R-31-117): the address moves, is proven, and everything staff shared is withdrawn
     * (R-31-132). The caller holds the lock of the address and of the customer and runs this inside its transaction.
     * False when the person is gone, the customer is in the trash or was changed in the meantime.
     *
     * @throws Rejected `customer_exists` when the unique index refuses the address; the caller's transaction is lost then
     */
    public function moveTo(PersonId $id, string $email): bool
    {
        $record = $this->active($id);

        if (null === $record) {
            return false;
        }
        [$customer, $person] = $record;
        $now = $this->clock->now();

        try {
            if (!$this->people->replace($customer->touched($now), $customer, $person->movedByHolder($email, $now))) {
                return false;
            }
            $this->people->withdrawShares(new CustomerId($customer->id));

            return true;
        } catch (PersonExists $refused) {
            throw new Rejected(Rejection::CustomerExists, previous: $refused);
        }
    }

    /**
     * The person closes their account. Of a private customer the addresses they see go, and the customer moves to the trash,
     * which also ends every session (R-31-101, R-31-102). What staff entered and did not share stays for staff: closing is no
     * erasure, and nobody deletes what they never saw. Of a company nothing changes here but the
     * revision: book, contact details, the person and the colleagues stay, and the caller removes the account (R-31-127).
     * The caller holds the lock of the customer and runs this inside its transaction. Null when the person is gone, the
     * customer is in the trash or was changed in the meantime; the caller then takes its transaction back.
     */
    public function close(PersonId $id): ?ClosedProfile
    {
        $record = $this->active($id);

        if (null === $record) {
            return null;
        }
        [$customer] = $record;
        $now = $this->clock->now();

        if ($customer->isCompany()) {
            return $this->people->replace($customer->touched($now), $customer) ? ClosedProfile::Person : null;
        }
        $customerId = new CustomerId($customer->id);
        $book = $this->addresses->book($customerId);
        $seen = array_column($book->forHolder()->addresses, 'id');
        // The pointers first: they are foreign keys into the book.
        $this->addresses->point($customerId, \in_array($book->billing, $seen, true) ? null : $book->billing, \in_array($book->shipping, $seen, true) ? null : $book->shipping);

        foreach ($seen as $address) {
            $this->addresses->remove($customerId, $address);
        }

        return $this->people->replace($customer->trashed($now), $customer) ? ClosedProfile::Customer : null;
    }

    /** The lock staff take before they give an address to a customer; the e-mail change takes it for its target. */
    public function addressLockKey(string $email): string
    {
        return 'customer-email-' . $this->keys->emailKey($email);
    }

    /** @return array{Customer, Person}|null a person whose customer is outside the trash */
    private function active(PersonId $id): ?array
    {
        $record = $this->people->person($id);

        return $record?->person instanceof Person && PersonStatus::Active === $record->customer->status ? [$record->customer, $record->person] : null;
    }

    /**
     * What the person sees is changed, never what is hidden from them: a refusal for the number of persons would tell of a
     * hidden company, and a hidden company reads as a private customer (R-31-72, R-31-133).
     *
     * @param array{kind?: CustomerKind, companyName?: ?string, vatId?: ?string} $changes
     */
    private function companyAfter(Customer $customer, array $changes, \DateTimeImmutable $now): Customer
    {
        if ([] === $changes) {
            return $customer;
        }
        $seen = $customer->seenByHolder();
        $company = PersonInput::company($seen, $changes);

        if ($company !== $seen && $customer->isCompany() && 1 !== \count($this->people->persons(new CustomerId($customer->id)))) {
            throw new Rejected(Rejection::StateConflict);
        }

        return $customer->changedByHolder($company, $now);
    }
}
