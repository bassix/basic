<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Uid\Uuid;

/**
 * What an invitation to an account does to the person and the customer (plan 31, 6.3, 8.2 and 25.4; R-31-49, R-31-73).
 * Published for the customer area, which creates the account and the link in the same transaction. The answer is the person
 * as they see themselves, so the mail can greet with nothing that is still hidden from them, and the revision for staff: the
 * version in the view is the number a person names (`HolderVersion`).
 *
 * @phpstan-import-type Somebody from PersonInput
 *
 * @phpstan-type Invited array{kind: \App\Core\Customers\Domain\Person\CustomerKind, companyName: ?string, vatId: ?string, mainPerson: array{email: string, firstName: ?string, lastName: ?string, locale: string, function?: ?string}, contacts: list<array{kind: \App\Core\Customers\Domain\Person\ContactKind, value: string, label: ?string}>}
 */
final readonly class InvitedPerson
{
    /** The member of `mainPerson` that holds the address. */
    public const string ADDRESS = PersonInput::ADDRESS;

    public function __construct(private People $people, private CustomerContacts $contacts, private PersonInput $input, private Clock $clock)
    {
    }

    /**
     * The customer of an invitation without a record, by the rules of a customer staff create, but always with a person.
     *
     * @param array<array-key, mixed> $body
     *
     * @return Invited
     *
     * @throws Rejected 422 for the fields
     */
    public function input(array $body): array
    {
        $values = $this->input->forCreate($body);
        $person = $values[PersonInput::MAIN];
        // Also a person of a company needs an address here: the invitation goes to it.
        $address = $person[PersonInput::ADDRESS] ?? throw new Rejected(Rejection::Validation, violations: [['field' => PersonInput::ADDRESS, 'code' => 'required']]);

        return [PersonInput::MAIN => [PersonInput::ADDRESS => $address] + $person] + $values;
    }

    /**
     * Creates that customer with its person. The caller holds the lock of the address and runs this inside its transaction.
     *
     * @param Invited $values
     *
     * @return array{OwnProfileView, int} the person as they see themselves, and the revision staff name
     *
     * @throws Rejected 409 `customer_exists` when the unique index refuses the address; the caller's transaction is lost then
     */
    public function add(array $values, bool $share): array
    {
        $now = $this->clock->now();
        $main = $values[PersonInput::MAIN];
        $new = Customer::created(Uuid::v7()->toRfc4122(), ['kind' => $values['kind'], 'companyName' => $values['companyName'], 'vatId' => $values['vatId']], Source::Staff, null, $now);
        $person = Person::enteredByStaff(Uuid::v7()->toRfc4122(), $new->id, $main[self::ADDRESS], $main['firstName'], $main['lastName'], $main['locale'], $now, $main['function'] ?? null);
        $customer = $this->after($new, $share, $now);
        $person = $share ? $person->shared($now) : $person;

        try {
            $this->people->add($customer, $person);

            // The contact details of the form are shown with the rest of it, when staff say so (R-31-73).
            foreach ($values['contacts'] as $one) {
                $this->contacts->add(new ContactDetail(Uuid::v7()->toRfc4122(), $new->id, $customer->isCompany() ? null : $person->id, $one['kind'], $one['value'], $one['label'], Source::Staff, $share ? $now : null, $now, $now));
            }
        } catch (PersonExists) {
            throw PersonExists::refusal(null, false);
        }

        return [OwnProfileView::of($customer, $person), $customer->revision];
    }

    /**
     * Raises the revision of the customer staff looked at. When the invitation says so it shares the name and the contact
     * details of the person, and kind, company name and VAT id of the customer (R-31-131). The caller holds the lock of the
     * customer and runs this inside its transaction.
     *
     * @return array{OwnProfileView, int}|null as above, null when the person is gone, or the customer is in the trash or was changed since this version
     */
    public function invite(PersonId $id, int $version, bool $share): ?array
    {
        $record = $this->people->person($id);

        if (!$record?->person instanceof Person || PersonStatus::Active !== $record->customer->status || $record->customer->revision !== $version) {
            return null;
        }

        if (1 !== \count($this->people->persons(new CustomerId($record->customer->id)))) {
            throw new Rejected(Rejection::StateConflict);
        }
        $now = $this->clock->now();
        $customer = $this->after($record->customer, $share, $now);
        $person = $share ? $record->person->shared($now) : $record->person;

        if (!$this->people->replace($customer, $record->customer, $person === $record->person ? null : $person)) {
            return null;
        }

        if ($share) {
            $this->contacts->shareOf($id, $now);
        }

        return [OwnProfileView::of($customer, $person), $customer->revision];
    }

    /** The refusal of an address that a person holds, as for a customer staff create (R-31-113); null when it is free. */
    public function refusal(string $email): ?Rejected
    {
        $legacy = $this->people->legacyOwner($email);

        if (null !== $legacy) {
            return PersonExists::legacy($legacy);
        }
        $holder = $this->people->holderOf($email);

        return null === $holder ? null : PersonExists::refusal($holder['customer'], $holder['trashed']);
    }

    /** The revision rises either way, because an account changes what staff may do with the customer (R-31-123). */
    private function after(Customer $customer, bool $share, \DateTimeImmutable $now): Customer
    {
        $shared = $share ? $customer->shared($now) : $customer;

        return $shared === $customer ? $customer->touched($now) : $shared;
    }
}
