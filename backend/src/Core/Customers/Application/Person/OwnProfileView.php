<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerName;
use App\Core\Customers\Domain\Person\Person;

/**
 * A person of a customer as they see themselves (plan 31, R-31-70, R-31-131): the address and the language always, the name
 * only when they entered it or staff shared it, and kind, company name and VAT id of the customer by the same rule. While staff
 * keep a company hidden, the person sees a private customer. `version` is the number a change has to name: one over these
 * values and nothing else (`HolderVersion`), not the revision staff name.
 */
final readonly class OwnProfileView
{
    /**
     * @param 'person'|'company' $kind
     * @param string             $customerName R-31-120 over what the person sees
     */
    public function __construct(
        public PersonId $personId,
        public CustomerId $customerId,
        public string $email,
        public ?string $firstName,
        public ?string $lastName,
        public string $locale,
        public string $kind,
        public ?string $companyName,
        public ?string $vatId,
        public string $customerName,
        public int $version,
    ) {
    }

    public static function of(Customer $customer, Person $person): self
    {
        $address = $person->email ?? throw new \LogicException('Only a person with an address signs in.');
        $own = $person->visibleToHolder();
        [$first, $last] = $own ? [$person->firstName, $person->lastName] : [null, null];
        ['kind' => $kind, 'companyName' => $company, 'vatId' => $vat] = $customer->seenByHolder();

        return new self(
            new PersonId($person->id),
            new CustomerId($customer->id),
            $address,
            $first,
            $last,
            $person->locale,
            $kind->value,
            $company,
            $vat,
            CustomerName::of($company, $first, $last, $address),
            HolderVersion::of([$address, $first, $last, $person->locale, $kind->value, $company, $vat]),
        );
    }

    /** The person's own name, null without one. */
    public function name(): ?string
    {
        $name = trim(trim((string) $this->firstName) . ' ' . trim((string) $this->lastName));

        return '' === $name ? null : $name;
    }
}
