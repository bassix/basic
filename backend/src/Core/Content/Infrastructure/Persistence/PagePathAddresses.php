<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Application\Records\AddressSource;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** Every page and every Group with its current address and the former ones; comments need the pages without a former address too. */
final readonly class PagePathAddresses implements AddressSource
{
    public function __construct(private Connection $db)
    {
    }

    public function addresses(): iterable
    {
        $address = null;

        foreach ($this->db->iterateAssociative('SELECT COALESCE(r.page_id, r.entry_id) AS owner, r.locale, r.path, r.current, p.type FROM page_path r LEFT JOIN page p ON p.id = r.page_id ORDER BY COALESCE(r.page_id, r.entry_id), r.locale, r.path') as $row) {
            if (null !== $address && ($address['owner'] !== (string) $row['owner'] || $address['locale'] !== (string) $row['locale'])) {
                yield $address;
                $address = null;
            }
            $address ??= ['owner' => (string) $row['owner'], 'locale' => (string) $row['locale'], 'post' => 'post' === $row['type'], 'current' => null, 'former' => []];

            if ((bool) $this->db->convertToPHPValue($row['current'], Types::BOOLEAN)) {
                $address['current'] = (string) $row['path'];
            } else {
                $address['former'][] = (string) $row['path'];
            }
        }

        if (null !== $address) {
            yield $address;
        }
    }
}
