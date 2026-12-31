<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Optional, bounded paging for admin collections; omitting both keys preserves the catalogue contract. */
final readonly class AdminListWindow
{
    public const array SIZES = [20, 25, 50, 100];

    private function __construct(public int $page, public int $size)
    {
    }

    /** @param array<string,mixed> $query */
    public static function read(array $query, int $defaultSize): ?self
    {
        if (!array_key_exists('page', $query) && !array_key_exists('size', $query)) {
            return null;
        }
        $page = $query['page'] ?? '1';
        $size = $query['size'] ?? (string) $defaultSize;

        foreach (['page' => $page, 'size' => $size] as $field => $value) {
            if (!is_string($value) || 1 !== preg_match('/^[1-9][0-9]{0,5}$/D', $value) || ('size' === $field && !in_array((int) $value, self::SIZES, true))) {
                throw new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
            }
        }

        return new self((int) $page, (int) $size);
    }

    /** @template T
     * @param list<T> $items
     *
     * @return list<T>
     */
    public function slice(array $items): array
    {
        return array_slice($items, ($this->page - 1) * $this->size, $this->size);
    }

    public function pages(int $total): int
    {
        return max(1, (int) ceil($total / $this->size));
    }
}
