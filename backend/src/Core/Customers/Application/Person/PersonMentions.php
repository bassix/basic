<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonAddress;
use App\Core\Shared\Domain\ComposedText;

/**
 * Where the records of a company name one of its persons outside the person's own record (plan 31, R-31-128, R-31-130; #3050).
 *
 * The recipient of an address stands in fields of its own. When it is the complete name of the person and no colleague has the
 * same one, the removal of the person takes the name out of it. Everything else is a text somebody typed, where a name can
 * also be a street, a firm or somebody else. No code changes such a text and none decides what it means: staff see it before
 * they remove the person, and beside the download of the person's file, which holds no such text (#3060).
 *
 * Two ways to compare, and never one for the other. What the removal takes away without a question has the very name, letter by
 * letter (`isFor`): José and Jose are two persons. What staff only look at is found with every spelling (`PersonTraces`).
 *
 * The removal has to find what is left of everybody. What staff copy for the person ends where the file ends: nothing from before
 * the present address, which can be a former holder's (R-31-132).
 *
 * @phpstan-type Mention array{place: string, id: ?string, field: string, value: string, cleared: bool}
 * @phpstan-type FreeText array{place: string, id: ?string, value: string, shared: bool}
 * @phpstan-type LeftOut array{before: string, records: int}
 */
final readonly class PersonMentions
{
    private const array RECIPIENT = ['firstName' => true, 'lastName' => true];

    public function __construct(private People $people, private PersonAddresses $addresses, private CustomerContacts $contacts, private CustomerRecordSet $records)
    {
    }

    /**
     * `items`: every place that names the person, first what goes with the removal. `free`: every text that is not in the file
     * of the person, first what names them. `leftOut`: since when `free` counts and how much that keeps out, null for nothing. The
     * version of the customer is read first, so a change on the way makes all of it stale.
     *
     * @return array{items: list<Mention>, free: list<FreeText>, leftOut: ?LeftOut, version: int}
     *
     * @throws UnknownPerson also for a person of another customer
     */
    public function of(CustomerId $id, PersonId $personId): array
    {
        $customer = ($this->people->find($id) ?? throw new UnknownPerson())->customer;
        $persons = $this->people->persons($id);
        $person = array_find($persons, static fn (Person $one): bool => $one->id === $personId->value) ?? throw new UnknownPerson();
        $contacts = $this->contacts->of($id);
        $addresses = $this->addresses->book($id)->addresses;
        $own = $this->traces($person, $persons, $contacts, $addresses);
        $colleagues = array_values(array_filter($persons, static fn (Person $one): bool => $one->id !== $person->id));
        $others = array_map(fn (Person $one): PersonTraces => $this->traces($one, $persons, $contacts, $addresses), $colleagues);
        $firm = (string) $customer->companyName;
        $all = $this->free($own, $others, $firm, $colleagues, $person, $contacts, $addresses, null);
        $free = $person->heldSince instanceof \DateTimeImmutable ? $this->freeNow($others, $firm, $persons, $person, $contacts, $addresses) : $all;

        return [
            'items'   => $this->items($own, $firm, $persons, $person, $contacts, $addresses),
            'free'    => $free,
            'leftOut' => $person->heldSince instanceof \DateTimeImmutable && \count($free) < \count($all) ? ['before' => $person->heldSince->format(\DATE_ATOM), 'records' => \count($all) - \count($free)] : null,
            'version' => $customer->revision,
        ];
    }

    /**
     * The name goes from the addresses that have the person as recipient; they stay addresses of the company. Without a last
     * name an address needs a company, so its name takes the place (R-31-137). Who sees the address stays as it was, unless
     * that would show the name of a company that staff keep to themselves (R-31-70).
     *
     * @param list<Person> $persons everybody of the customer, the one who goes among them
     */
    public function clear(Customer $customer, array $persons, Person $person, \DateTimeImmutable $now): void
    {
        foreach ($this->addresses->book(new CustomerId($customer->id))->addresses as $address) {
            if (self::isRecipient($address, $persons, $person)) {
                $this->addresses->update($address->withoutRecipient((string) $customer->companyName, $customer->visibleToHolder(), $now));
            }
        }
    }

    /**
     * @param list<Person>        $persons
     * @param list<ContactDetail> $contacts
     * @param list<PersonAddress> $addresses
     *
     * @return list<Mention>
     */
    private function items(PersonTraces $own, string $firm, array $persons, Person $person, array $contacts, array $addresses): array
    {
        $cleared = [];
        // The company's own name stands in the list once, here and in no other text.
        $found = $own->in($firm) ? [['place' => 'company', 'id' => null, 'field' => 'companyName', 'value' => $firm, 'cleared' => false]] : [];

        foreach ($addresses as $address) {
            $texts = array_diff_key($address->postal->values(), self::RECIPIENT);

            if (self::isRecipient($address, $persons, $person)) {
                $cleared[] = ['place' => 'address', 'id' => $address->id, 'field' => 'recipient', 'value' => self::recipient($address), 'cleared' => true];

                // The number beside the name can be the person's or the one of the office.
                if ('' !== $texts['phone']) {
                    $found[] = ['place' => 'address', 'id' => $address->id, 'field' => 'phone', 'value' => $texts['phone'], 'cleared' => false];
                }
                unset($texts['phone']);
            } else {
                $texts = ['recipient' => self::recipient($address)] + $texts;
            }
            array_push($found, ...$this->found('address', $address->id, $texts, $own, $firm));
        }

        foreach ($contacts as $contact) {
            if ($contact->personId !== $person->id) {
                array_push($found, ...$this->found('contactDetail', $contact->id, ['value' => $contact->value, 'label' => (string) $contact->label], $own, $firm));
            }
        }

        foreach ($persons as $colleague) {
            if ($colleague->id !== $person->id) {
                array_push($found, ...$this->found('person', $colleague->id, ['function' => (string) $colleague->function], $own, $firm));
            }
        }

        return [...$cleared, ...$found];
    }

    /**
     * `free()` of what was created after staff gave the person the present address, not of what somebody only changed since. An older
     * number or address does not lead to a newer entry either.
     *
     * @param list<PersonTraces>  $others    of the colleagues
     * @param list<Person>        $persons
     * @param list<ContactDetail> $contacts
     * @param list<PersonAddress> $addresses
     *
     * @return list<FreeText>
     */
    private function freeNow(array $others, string $firm, array $persons, Person $person, array $contacts, array $addresses): array
    {
        $contacts = array_values(array_filter($contacts, static fn (ContactDetail $one): bool => $person->holds($one->createdAt)));
        $addresses = array_values(array_filter($addresses, static fn (PersonAddress $one): bool => $person->holds($one->createdAt)));
        $colleagues = array_values(array_filter($persons, static fn (Person $one): bool => $one->id !== $person->id));

        return $this->free($this->traces($person, $persons, $contacts, $addresses), $others, $firm, $colleagues, $person, $contacts, $addresses, $person->heldSince);
    }

    /**
     * Of the person and of the company everything, without a choice, also what another context leaves out of the file. What is a
     * colleague's is only there when it names the person. The function of the person stays whatever its age, like the name: staff
     * entered both for this record. The one of a colleague has no moment of its own and counts as old as the colleague.
     *
     * @param list<PersonTraces>  $others     of the colleagues
     * @param list<Person>        $colleagues
     * @param list<ContactDetail> $contacts
     * @param list<PersonAddress> $addresses
     *
     * @return list<FreeText>
     */
    private function free(PersonTraces $own, array $others, string $firm, array $colleagues, Person $person, array $contacts, array $addresses, ?\DateTimeImmutable $since): array
    {
        $detail = static fn (ContactDetail $one): array => ['contactDetail', $one->id, self::line($one->value, $one->label)];
        $of = static fn (?string $owner): array => array_values(array_filter($contacts, static fn (ContactDetail $one): bool => $one->personId === $owner));
        $entries = [
            ['person', $person->id, (string) $person->function],
            ...array_map($detail, array_values(array_filter($of($person->id), static fn (ContactDetail $one): bool => null !== $one->label))),
            ['company', null, $firm],
            ...array_map(static fn (PersonAddress $one): array => ['address', $one->id, self::line(self::recipient($one), ...array_values(array_diff_key($one->postal->values(), self::RECIPIENT)))], $addresses),
            ...array_map($detail, $of(null)),
        ];
        // Whose name somebody typed in another context is what staff decide.
        $typed = array_map(static fn (array $one): array => [$one['place'], null, $one['value']], $this->records->typedByOthers(new PersonId($person->id), $since));
        $theirs = array_merge(...array_map(static fn (Person $one): array => [['person', $one->id, !$since instanceof \DateTimeImmutable || $one->createdAt > $since ? (string) $one->function : ''], ...array_map($detail, $of($one->id))], $colleagues));
        $named = [];
        $rest = [];

        foreach ([...$entries, ...$typed, ...$theirs] as $number => [$place, $id, $value]) {
            $isTheirs = $number >= \count($entries) + \count($typed);
            $isNamed = $own->in($value, $firm);
            $text = ['place' => $place, 'id' => $id, 'value' => $value, 'shared' => $number >= \count($entries) || array_any($others, static fn (PersonTraces $one): bool => $one->in($value, $firm))];

            if ('' !== $value && $isNamed) {
                $named[] = $text;
            } elseif ('' !== $value && !$isTheirs) {
                $rest[] = $text;
            }
        }

        return [...$named, ...$rest];
    }

    private static function line(?string ...$texts): string
    {
        return implode(', ', array_filter($texts, static fn (?string $text): bool => '' !== (string) $text));
    }

    /** @param list<Person> $persons */
    private static function isRecipient(PersonAddress $address, array $persons, Person $person): bool
    {
        return self::isFor($address, $person) && 1 === \count(array_filter($persons, static fn (Person $one): bool => self::isFor($address, $one)));
    }

    /**
     * Whether the recipient has the complete name of the person, also when a colleague has the same one. This decides what is taken
     * away, so only upper and lower case, spaces and the encoding of a letter do not count.
     */
    private static function isFor(PersonAddress $address, Person $person): bool
    {
        $name = self::canonical(self::name($person->firstName, $person->lastName));

        return '' !== $name && self::canonical(self::recipient($address)) === $name;
    }

    /**
     * @param array<string, string> $texts by field
     *
     * @return list<Mention> those that name the person
     */
    private function found(string $place, string $id, array $texts, PersonTraces $own, string $firm): array
    {
        $found = [];

        foreach ($texts as $field => $text) {
            if ($own->in($text, $firm)) {
                $found[] = ['place' => $place, 'id' => $id, 'field' => $field, 'value' => $text, 'cleared' => false];
            }
        }

        return $found;
    }

    /**
     * All that is kept of a person and can stand in a text elsewhere, also the number in an address with them as recipient.
     *
     * @param list<Person>        $persons
     * @param list<ContactDetail> $contacts
     * @param list<PersonAddress> $addresses
     */
    private function traces(Person $person, array $persons, array $contacts, array $addresses): PersonTraces
    {
        $own = array_values(array_filter($addresses, static fn (PersonAddress $one): bool => self::isRecipient($one, $persons, $person)));

        $kept = array_values(array_filter($contacts, static fn (ContactDetail $one): bool => $one->personId === $person->id));

        return PersonTraces::of($person, [...array_map(static fn (ContactDetail $one): string => $one->value, $kept), ...array_map(static fn (PersonAddress $one): string => $one->postal->phone, $own)]);
    }

    /** Accents stay, and so does a sharp s: the simple folding makes one letter of one letter. */
    private static function canonical(string $text): string
    {
        return trim((string) preg_replace('/[\s\p{Z}]+/u', ' ', mb_convert_case(ComposedText::of($text), \MB_CASE_FOLD_SIMPLE)));
    }

    private static function recipient(PersonAddress $address): string
    {
        return self::name($address->postal->firstName, $address->postal->lastName);
    }

    private static function name(?string $first, ?string $last): string
    {
        return trim(trim((string) $first) . ' ' . trim((string) $last));
    }
}
