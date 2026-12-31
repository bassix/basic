<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Shared\Application\CustomerRecordSource;
use App\Core\Shared\Application\CustomerRecordSummary;
use App\Core\Shared\Infrastructure\Persistence\AddressMatch;
use App\Core\Shared\Infrastructure\Persistence\CustomerMatch;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

/** The subscription under a customer's address; one at most, the address is unique. */
final readonly class NewsletterCustomerRecords implements CustomerRecordSource
{
    public function __construct(private Connection $db)
    {
    }

    public function kind(): string
    {
        return 'subscriber';
    }

    public function module(): string
    {
        return ModuleRegistry::NEWSLETTER;
    }

    public function permission(): string
    {
        return 'newsletter.subscribers.read';
    }

    public function recordsOf(string $address): ?CustomerRecordSummary
    {
        // Every writer stores this address normalized, so the unique index answers; the second condition keeps an
        // accent apart where the column collation of MariaDB would not.
        $status = $this->db->fetchOne('SELECT status FROM newsletter_subscriber WHERE email = :address AND ' . AddressMatch::condition($this->db, 'newsletter_subscriber.email') . " AND status <> 'trash' LIMIT 1", ['address' => $address]);

        return \is_string($status) ? new CustomerRecordSummary(1, $status) : null;
    }

    public function ownerOf(string $id): ?array
    {
        return CustomerMatch::owner($this->db, "SELECT email FROM newsletter_subscriber WHERE id = ? AND status <> 'trash'", $id);
    }
}
