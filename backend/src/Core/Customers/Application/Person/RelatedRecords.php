<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Customers\Domain\Person\CustomerName;
use App\Core\Shared\Application\CustomerRecordSource;
use App\Core\Shared\Application\ModuleGate;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * Customers and the records with the same address, both ways (plan 31, section 12). An area takes part only while its
 * module is on and the viewer may read it; otherwise it is not asked at all, so the answer holds no sign of it
 * (R-31-80). A customer in the trash is shown in neither direction.
 */
final readonly class RelatedRecords
{
    /** @param iterable<CustomerRecordSource> $sources */
    public function __construct(
        private People $people,
        private CustomerContacts $contacts,
        private ModuleGate $modules,
        #[AutowireIterator('app.customer_record_source')]
        private iterable $sources,
    ) {
    }

    /**
     * What holds each address of a customer: that of every person and every contact detail of the kind e-mail (R-31-135).
     * The line `customer` says that more than one customer has the address; it needs no module and no right of its own,
     * because whoever asks here may read customers.
     *
     * @param callable(string): bool $may whether the viewer holds a permission
     *
     * @return list<array{address: string, member: string, items: list<array{kind: string, count: int, view: string}>}> only what holds something
     */
    public function of(string $id, callable $may): array
    {
        $customerId = new CustomerId($id);
        $record = $this->people->find($customerId);

        if (!$record instanceof PersonRecord || $record->customer->trashedAt instanceof \DateTimeImmutable) {
            throw new UnknownPerson();
        }
        $sources = array_values(array_filter($this->sources(), fn (CustomerRecordSource $source): bool => $this->open($source, $may)));
        $groups = [];

        foreach ($this->addresses($customerId) as $address => $member) {
            $items = [];

            foreach ($sources as $source) {
                $records = $source->recordsOf($address);

                if (null !== $records) {
                    $items[] = ['kind' => $source->kind(), 'count' => $records->count, 'view' => $records->view];
                }
            }
            $holders = $this->contacts->customersWithAddress($address);

            if ($holders > 1) {
                $items[] = ['kind' => 'customer', 'count' => min($holders, 100), 'view' => 'all'];
            }

            if ([] !== $items) {
                $groups[] = ['address' => $address, 'member' => $member, 'items' => $items];
            }
        }

        return $groups;
    }

    /**
     * The customer with the address of one record, for a viewer who may read customers: the caller has checked that.
     *
     * @param callable(string): bool $may
     *
     * @return array{id: string, label: string}|null
     */
    public function customerFor(string $kind, string $recordId, callable $may): ?array
    {
        $source = array_find($this->sources(), static fn (CustomerRecordSource $source): bool => $source->kind() === $kind);

        if (null === $source || !$this->open($source, $may)) {
            return null;
        }

        $owner = $source->ownerOf($recordId);

        return null === $owner ? null : [
            'id'    => $owner['id'],
            'label' => CustomerName::of($owner['company'], $owner['first'], $owner['last'], $owner['mainAddress']),
        ];
    }

    /**
     * The persons first, then the contact details; every address once. A company without either has no address that
     * somebody could have written with.
     *
     * @return array<string, string> address to person or contact id
     */
    private function addresses(CustomerId $customer): array
    {
        $addresses = [];

        foreach ($this->people->persons($customer) as $person) {
            if (null !== $person->email) {
                $addresses[$person->email] ??= $person->id;
            }
        }

        foreach ($this->contacts->of($customer) as $contact) {
            if (ContactKind::Email === $contact->kind) {
                $addresses[$contact->value] ??= $contact->id;
            }
        }

        return $addresses;
    }

    /** @param callable(string): bool $may */
    private function open(CustomerRecordSource $source, callable $may): bool
    {
        return $this->modules->isActive($source->module()) && $may($source->permission());
    }

    /** @return list<CustomerRecordSource> in the order of the page: subscription, contact requests, comments */
    private function sources(): array
    {
        $sources = [...$this->sources];
        $order = ['subscriber' => 0, 'enquiry' => 1, 'comment' => 2];
        usort($sources, static fn (CustomerRecordSource $a, CustomerRecordSource $b): int => [$order[$a->kind()] ?? 3, $a->kind()] <=> [$order[$b->kind()] ?? 3, $b->kind()]);

        return $sources;
    }
}
