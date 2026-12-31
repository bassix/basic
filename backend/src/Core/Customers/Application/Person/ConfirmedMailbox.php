<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use Symfony\Component\Uid\Uuid;

/**
 * What a proven mailbox does to the person of its address (plan 31, R-31-06, R-31-52, R-31-125). Published for the customer
 * area: before redemption a registration can check Identity ownership but cannot change a customer. The acceptance of an invitation calls
 * `prove`: staff invited exactly this person while they were the only one.
 */
final readonly class ConfirmedMailbox
{
    /** The member of the form and the column that hold the address. */
    public const string ADDRESS = PersonInput::ADDRESS;

    private const array MEMBERS = [PersonInput::ADDRESS, 'firstName', 'lastName', 'locale'];

    public function __construct(private People $people, private PersonInput $input, private Clock $clock)
    {
    }

    /** @return array{id: string, status: string}|null */
    public function legacyCustomer(string $email): ?array
    {
        return $this->people->legacyCustomer($email);
    }

    /**
     * The address, the optional names and the language of a registration, by the rules of a person staff enter.
     *
     * @param array<array-key, mixed> $body other members are not looked at
     *
     * @return array{address: string, firstName: ?string, lastName: ?string, locale: string}
     *
     * @throws Rejected 422 `validation` with one violation per field
     */
    public function input(array $body): array
    {
        $values = $this->input->person(array_intersect_key($body, array_flip(self::MEMBERS)));

        $address = $values[self::ADDRESS] ?? throw new \LogicException('A registration has an address.');

        return ['address' => $address, 'firstName' => $values['firstName'], 'lastName' => $values['lastName'], 'locale' => $values['locale']];
    }

    /**
     * What the holder of the mailbox says about themselves when they prove it, by the same rules. What they leave out
     * stays as it stood in the registration, which anybody can have typed (plan 31, R-31-52).
     *
     * @param array<array-key, mixed>                                      $body   other members are not looked at
     * @param array{firstName: ?string, lastName: ?string, locale: string} $stored
     *
     * @return array{firstName: ?string, lastName: ?string, locale: string}
     *
     * @throws Rejected 422 `validation` with one violation per field
     */
    public function details(string $address, array $body, array $stored): array
    {
        $values = $this->input([self::ADDRESS => $address] + $body + $stored);

        return ['firstName' => $values['firstName'], 'lastName' => $values['lastName'], 'locale' => $values['locale']];
    }

    /**
     * Creates a private customer with the person of a proven address, or marks the guest staff entered as proven. The caller
     * holds the lock of the address and of that customer and runs this inside its transaction. The revision rises either way,
     * so a staff write that read the customer before the account loses its compare and set (R-31-123).
     *
     * A company guest is left alone: staff typed the address, and a typing error would let a stranger read what
     * colleagues entered (R-31-125). Of a private guest only the proof changes; the names of the registration fill a
     * person without any name, where nothing is lost and nothing staff typed becomes visible (R-31-70).
     *
     * @return ?PersonId null for a company contact or of a customer in the trash, and when the address was taken or the
     *                   customer changed in the meantime: the caller ends its transaction then
     */
    public function confirm(string $email, ?string $firstName, ?string $lastName, string $locale): ?PersonId
    {
        $legacy = $this->people->legacyOwner($email);

        if (null !== $legacy) {
            return null;
        }
        $holder = $this->people->holderOf($email);

        if (null !== $holder) {
            return 1 === $holder['persons'] && $this->proven($holder['person'], $firstName, $lastName) ? $holder['person'] : null;
        }
        $now = $this->clock->now();
        $customer = Customer::created(Uuid::v7()->toRfc4122(), ['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null], Source::Customer, null, $now);
        $person = new Person(Uuid::v7()->toRfc4122(), $customer->id, $email, $firstName, $lastName, $locale, Source::Customer, null, $now, $now, $now);

        try {
            $this->people->add($customer, $person);
        } catch (PersonExists) {
            return null;
        }

        return new PersonId($person->id);
    }

    /**
     * The person accepted an invitation, so the mailbox is theirs. The link went to the address the
     * person has under the caller's locks: a corrected address ends it (R-31-116). Transaction as for `confirm`.
     *
     * @return bool false for a person who is gone or whose customer is in the trash or changed meanwhile
     */
    public function prove(PersonId $id): bool
    {
        return $this->proven($id, null, null, true);
    }

    private function proven(PersonId $id, ?string $firstName, ?string $lastName, bool $invited = false): bool
    {
        $record = $this->people->person($id);

        if (!$record?->person instanceof Person || PersonStatus::Active !== $record->customer->status) {
            return false;
        }

        if ($record->customer->isCompany() && (!$invited || 1 !== \count($this->people->persons(new CustomerId($record->customer->id))))) {
            return false;
        }
        $now = $this->clock->now();

        return $this->people->replace($record->customer->touched($now), $record->customer, $record->person->proven($firstName, $lastName, $now));
    }
}
