<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Customers\Application\Person\CustomerContacts;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Mail\Application\ForgetMailRecords;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;

/** DBAL, like the tables of the customer (decision D1 of #2506). */
final readonly class DbalCustomerContacts implements CustomerContacts
{
    private const array TYPES = ['shared_at' => Types::DATETIME_IMMUTABLE, 'created_at' => Types::DATETIME_IMMUTABLE, 'updated_at' => Types::DATETIME_IMMUTABLE];

    public function __construct(private Connection $db, private ForgetMailRecords $mails)
    {
    }

    public function add(ContactDetail $contact): void
    {
        $this->db->insert('customer_contact', ['id' => $contact->id, 'customer_id' => $contact->customerId, 'person_id' => $contact->personId] + $this->columns($contact), self::TYPES);
    }

    public function update(ContactDetail $contact): void
    {
        $former = $this->address($contact->customerId, $contact->id);
        $this->db->update('customer_contact', $this->columns($contact), ['id' => $contact->id, 'customer_id' => $contact->customerId], self::TYPES);

        if (null !== $former && (ContactKind::Email !== $contact->kind || $former !== $contact->value)) {
            $this->mails->forgetAddressesWithoutReason([$former]);
        }
    }

    public function remove(CustomerId $customer, string $contactId): void
    {
        $former = $this->address($customer->value, $contactId);
        $this->db->delete('customer_contact', ['id' => $contactId, 'customer_id' => $customer->value]);

        if (null !== $former) {
            $this->mails->forgetAddressesWithoutReason([$former]);
        }
    }

    public function customersWithAddress(string $address): int
    {
        return (int) $this->db->fetchOne(
            "SELECT COUNT(*) FROM customer c WHERE c.status <> 'trash' AND (EXISTS (SELECT 1 FROM customer_person p WHERE p.customer_id = c.id AND p.email = ?)"
            . " OR EXISTS (SELECT 1 FROM customer_contact k WHERE k.customer_id = c.id AND k.kind = 'email' AND LOWER(k.value) = ?))",
            [$address, $address],
            [ParameterType::STRING, ParameterType::STRING],
        );
    }

    public function of(CustomerId $id): array
    {
        $rows = $this->db->fetchAllAssociative('SELECT id, customer_id, person_id, kind, value, label, source, shared_at, created_at, updated_at FROM customer_contact WHERE customer_id = ? ORDER BY created_at, id', [$id->value], [ParameterType::STRING]);

        return array_map(fn (array $row): ContactDetail => new ContactDetail(
            (string) $row['id'],
            (string) $row['customer_id'],
            $row['person_id'],
            ContactKind::from((string) $row['kind']),
            (string) $row['value'],
            $row['label'],
            Source::from((string) $row['source']),
            $this->time($row['shared_at']),
            $this->time($row['created_at']) ?? throw new \LogicException('A contact detail without a creation time.'),
            $this->time($row['updated_at']) ?? throw new \LogicException('A contact detail without a change time.'),
        ), $rows);
    }

    public function shareOf(PersonId $id, \DateTimeImmutable $now): void
    {
        $this->db->executeStatement(
            "UPDATE customer_contact SET shared_at = ? WHERE person_id = ? AND source = 'staff' AND shared_at IS NULL",
            [$now, $id->value],
            [Types::DATETIME_IMMUTABLE, ParameterType::STRING],
        );
    }

    /** The e-mail address the row holds now, null for another kind or a missing row. */
    private function address(string $customerId, string $contactId): ?string
    {
        $value = $this->db->fetchOne("SELECT value FROM customer_contact WHERE id = ? AND customer_id = ? AND kind = 'email'", [$contactId, $customerId], [ParameterType::STRING, ParameterType::STRING]);

        return \is_string($value) ? $value : null;
    }

    /** @return array<string, mixed> */
    private function columns(ContactDetail $contact): array
    {
        return [
            'kind'       => $contact->kind->value,
            'value'      => $contact->value,
            'label'      => $contact->label,
            'source'     => $contact->source->value,
            'shared_at'  => $contact->sharedAt,
            'created_at' => $contact->createdAt,
            'updated_at' => $contact->updatedAt,
        ];
    }

    private function time(mixed $value): ?\DateTimeImmutable
    {
        $time = $this->db->convertToPHPValue($value, Types::DATETIME_IMMUTABLE);

        return $time instanceof \DateTimeImmutable ? $time : null;
    }
}
