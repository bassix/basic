<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Application\Records\AddressSource;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\AsTaggedItem;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * Pages and Groups come from the content set and get new ids. All addresses an old one ever had in a language find the new one: the
 * first that is a current address of the new site decides, and the others redirect to it. An address the new site uses is never
 * overwritten. A Group owns its addresses through its menu entry, so its rows have `entry_id` instead of `page_id`.
 * Several rows can carry the same address. A post of the old model even comes twice, under its own id and under the id of its page,
 * because comments can name either. The report names an address under one message (`NAMED`), in whatever order the rows come (#2743).
 *
 * @phpstan-type Target array{id: string, group: bool}
 */
#[AsTaggedItem(priority: 80)]
final readonly class CarriedAddresses implements CarriedRecords
{
    public const string CARRIED = 'Former addresses that redirect again';
    public const string UNMATCHED = 'Former addresses without a page or Group in the content set';
    public const string DEAD = 'Addresses of today without a page or Group in the content set';
    public const string TAKEN = 'Former addresses that the new site uses for something else';

    /** The messages that name an address, the one that wins first. One that the new site has, if only as a redirect, is never missing. */
    private const array NAMED = [self::TAKEN, self::DEAD, self::UNMATCHED];

    /** @param iterable<AddressSource> $sources */
    public function __construct(private Connection $db, #[AutowireIterator('app.record_addresses')] private iterable $sources)
    {
    }

    public function tables(): array
    {
        return [new RecordTable('References', 'reference:address', 'owner locale post:bool current former:json', source: $this->addresses(...), adapt: $this->resolve(...), helper: true)];
    }

    /** @return iterable<array<string, mixed>> */
    private function addresses(): iterable
    {
        foreach ($this->sources as $source) {
            foreach ($source->addresses() as $address) {
                yield ['former' => json_encode($address['former'], \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES|\JSON_UNESCAPED_UNICODE)] + $address;
            }
        }
    }

    /** @param array<string, bool|int|string|null> $row */
    private function resolve(array $row, RecordReferences $references): null
    {
        $locale = (string) $row['locale'];
        $former = array_values(array_filter((array) json_decode((string) $row['former'], true), \is_string(...)));
        $known = array_values(array_unique(\is_string($row['current']) ? [$row['current'], ...$former] : $former));
        $stored = $this->stored($locale, $known);
        $target = $this->target($locale, $known, $stored, true === $row['post'], \is_string($row['current']));

        if (null === $target) {
            foreach (array_diff($known, array_keys($stored)) as $path) {
                $this->name($references, $path === $row['current'] ? self::DEAD : self::UNMATCHED, $this->shown($locale, $path));
            }

            return null;
        }

        // Per language: the new site can use the German address for another post than the English one.
        if (!$target['group']) {
            $references->set(RecordReferences::PAGE, (string) $row['owner'], $target['id'], $locale);
        }

        foreach ($known as $path) {
            $present = $stored[$path] ?? null;
            $references->forget(self::DEAD, $this->shown($locale, $path));
            $references->forget(self::UNMATCHED, $this->shown($locale, $path));

            if (null === $present) {
                $this->db->insert('page_path', ['page_id' => $target['group'] ? null : $target['id'], 'entry_id' => $target['group'] ? $target['id'] : null, 'locale' => $locale, 'path' => $path, 'path_key' => hash('sha256', $path), 'current' => false], ['current' => ParameterType::BOOLEAN]);
                $references->note(self::CARRIED);
            } elseif ($present['target'] !== $target) {
                $this->name($references, self::TAKEN, $this->shown($locale, $path));
            }
        }

        return null;
    }

    private function name(RecordReferences $references, string $message, string $address): void
    {
        foreach (self::NAMED as $stronger) {
            if ($stronger === $message) {
                break;
            }

            if ($references->noted($stronger, $address)) {
                return;
            }
        }

        foreach (self::NAMED as $other) {
            $references->forget($other, $address);
        }
        $references->note($message, $address);
    }

    /**
     * The address of today decides first, also when the content set has it as a former one. A former address can belong to somebody else by now.
     *
     * @param list<string>                                        $known
     * @param array<string, array{target: Target, current: bool}> $stored
     * @param bool                                                $today  the first address is the one of today
     *
     * @return Target|null
     */
    private function target(string $locale, array $known, array $stored, bool $post, bool $today): ?array
    {
        if ($today && isset($stored[$known[0]])) {
            return $stored[$known[0]]['target'];
        }

        foreach ($known as $path) {
            if (isset($stored[$path]) && $stored[$path]['current']) {
                return $stored[$path]['target'];
            }
        }

        if (!$post || [] === $known) {
            return null;
        }
        // The listing of the old site can have another name in the content set: the last part of the address decides if it is unique.
        $slugs = array_values(array_unique(array_map(basename(...), $known)));
        $pages = $this->db->fetchFirstColumn("SELECT DISTINCT p.id FROM page p JOIN page_translation t ON t.page_id = p.id JOIN page_path r ON r.page_id = p.id AND r.locale = t.locale AND r.current = ? WHERE p.type = 'post' AND t.locale = ? AND t.slug IN (?)", [true, $locale, $slugs], [ParameterType::BOOLEAN, ParameterType::STRING, ArrayParameterType::STRING]);

        return 1 === \count($pages) ? ['id' => (string) $pages[0], 'group' => false] : null;
    }

    /**
     * @param list<string> $paths
     *
     * @return array<string, array{target: Target, current: bool}>
     */
    private function stored(string $locale, array $paths): array
    {
        $stored = [];

        foreach (array_chunk($paths, 200) as $chunk) {
            $keys = array_map(static fn (string $path): string => hash('sha256', $path), $chunk);

            foreach ($this->db->fetchAllAssociative('SELECT page_id, entry_id, path, current FROM page_path WHERE locale = ? AND path_key IN (?)', [$locale, $keys], [ParameterType::STRING, ArrayParameterType::STRING]) as $row) {
                $stored[(string) $row['path']] = ['target' => ['id' => (string) ($row['page_id'] ?? $row['entry_id']), 'group' => null === $row['page_id']], 'current' => (bool) $this->db->convertToPHPValue($row['current'], Types::BOOLEAN)];
            }
        }

        return $stored;
    }

    private function shown(string $locale, string $path): string
    {
        return '/' . $locale . ('' === $path ? '' : '/' . $path);
    }
}
