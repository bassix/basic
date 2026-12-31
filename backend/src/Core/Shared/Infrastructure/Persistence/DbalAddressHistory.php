<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\AddressHistory;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\PublicAddress;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;

/** Full paths and content tombstones differ from the short, removable taxonomy aliases in blog_term_alias. */
final readonly class DbalAddressHistory implements AddressHistory
{
    public function __construct(private Connection $db, private SiteLanguages $languages = new SiteLanguages())
    {
    }
    public function remember(string $scope, array $addresses): void
    {
        $this->write($scope, $addresses, false);
    }
    public function claim(string $scope, array $addresses): void
    {
        $this->write($scope, $addresses, true);
    }
    public function get(string $scope, string $locale, string $path): ?PublicAddress
    {
        $row = $this->db->fetchAssociative('SELECT id, owner, content_id FROM public_address WHERE id = ? AND scope = ? AND locale = ? AND path = ?', [$this->key($scope, $locale, $path), $scope, $locale, $path]);

        return false === $row ? null : new PublicAddress((string) $row['id'], $scope, $locale, $path, (string) $row['owner'], null === $row['content_id'] ? null : (string) $row['content_id']);
    }

    /** Batch lookups, bounded below SQLite's parameter limit; unchanged records never write.
     * @param list<array{locale: string, path: string, owner: string, contentId: ?string}> $addresses */
    private function write(string $scope, array $addresses, bool $claim): void
    {
        if ([] === $addresses) {
            return;
        }

        if (!$this->db->isTransactionActive()) {
            throw new \LogicException('Address history requires the content/route write transaction.');
        }

        foreach (array_chunk($addresses, 200) as $chunk) {
            $ids = array_map(fn (array $row): string => $this->key($scope, $row['locale'], $row['path']), $chunk);
            $stored = array_column($this->db->fetchAllAssociative('SELECT id, owner, content_id FROM public_address WHERE id IN (?)', [$ids], [ArrayParameterType::STRING]), null, 'id');

            foreach ($chunk as $address) {
                $id = $this->key($scope, $address['locale'], $address['path']);
                $previous = $stored[$id] ?? null;
                $same = null !== $previous && $previous['owner'] === $address['owner'] && $previous['content_id'] === $address['contentId'];

                if ($same || !$this->languages->allows($address['locale'])) {
                    continue;
                }

                if ($claim) {
                    if (null !== $previous) {
                        $this->db->delete('public_address', ['id' => $id]);
                    }

                    continue;
                }
                $row = ['owner' => $address['owner'], 'content_id' => $address['contentId']];

                if (null === $previous) {
                    $this->db->insert('public_address', ['id' => $id, 'scope' => $scope, 'locale' => $address['locale'], 'path' => $address['path'], ...$row]);
                } else {
                    $this->db->update('public_address', $row, ['id' => $id]);
                }
                $stored[$id] = ['id' => $id, ...$row];
            }
        }
    }
    private function key(string $scope, string $locale, string $path): string
    {
        return hash('sha256', $scope . ':' . $locale . ':' . $path);
    }
}
