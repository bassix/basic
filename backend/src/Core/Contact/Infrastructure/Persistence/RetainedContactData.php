<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Shared\Application\RetainedModuleData;
use Doctrine\DBAL\Connection;

/** Retained records, including trash, require disclosure even while the feature is off. */
final readonly class RetainedContactData implements RetainedModuleData
{
    public const array DERIVED_COUNTS = ['attachments'];

    public function __construct(private Connection $db)
    {
    }

    public function existsFor(string $module): bool
    {
        return 'contact' === $module && (false !== $this->db->fetchOne('SELECT 1 FROM contact_request LIMIT 1'));
    }

    public function counts(): array
    {
        return [
            'enquiries'   => (int) $this->db->fetchOne('SELECT COUNT(*) FROM contact_request'),
            'attachments' => (int) $this->db->fetchOne('SELECT COUNT(*) FROM contact_attachment WHERE contact_id IS NOT NULL'),
        ];
    }

    public function targets(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id FROM contact_request') as $id) {
            yield 'enquiries' => (string) $id;
        }
    }
}
