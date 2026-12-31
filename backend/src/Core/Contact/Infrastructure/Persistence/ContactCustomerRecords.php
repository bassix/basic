<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Shared\Application\CustomerRecordSource;
use App\Core\Shared\Application\CustomerRecordSummary;
use App\Core\Shared\Infrastructure\Persistence\AddressMatch;
use App\Core\Shared\Infrastructure\Persistence\CustomerMatch;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

/** The contact requests under a customer's address. */
final readonly class ContactCustomerRecords implements CustomerRecordSource
{
    public function __construct(private Connection $db)
    {
    }

    public function kind(): string
    {
        return 'enquiry';
    }

    public function module(): string
    {
        return ModuleRegistry::CONTACT;
    }

    public function permission(): string
    {
        return 'contact.read';
    }

    public function recordsOf(string $address): ?CustomerRecordSummary
    {
        $sql = 'SELECT status, COUNT(*) AS total FROM (SELECT status FROM contact_request WHERE ' . AddressMatch::condition($this->db, 'contact_request.email')
            . " AND status <> 'trash' LIMIT " . self::COUNT_LIMIT . ') AS found GROUP BY status';
        $counts = array_map(intval(...), $this->db->fetchAllKeyValue($sql, ['address' => $address]));
        $total = array_sum($counts);

        if ($total < 1) {
            return null;
        }

        // A capped sample may miss a state. Only choose a narrower view when it holds the entire count.
        $view = match (true) {
            $total >= self::COUNT_LIMIT                               => 'all',
            ($counts['new'] ?? 0) + ($counts['read'] ?? 0) === $total => 'open',
            ($counts['done'] ?? 0) === $total                         => 'done',
            ($counts['spam'] ?? 0) === $total                         => 'spam',
            default                                                   => 'all',
        };

        return new CustomerRecordSummary($total, $view);
    }

    public function ownerOf(string $id): ?array
    {
        return CustomerMatch::owner($this->db, "SELECT email FROM contact_request WHERE id = ? AND status <> 'trash'", $id);
    }
}
