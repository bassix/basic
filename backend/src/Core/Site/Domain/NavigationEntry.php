<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Domain\MediaLink;

/** Menu content only; hierarchy and ordering belong to the shared nav:main tree. */
class NavigationEntry
{
    public const string TREE = 'nav:main';
    public const array ADDRESS_MODES = ['redirect_first_child', 'overview'];
    public const array ADDRESS_DEPTHS = ['first_level', 'all_levels'];

    /** @var array<string, string> */
    public readonly array $labels;

    /** Group-only "use name in the address" setting; null means the Group stays out of URLs.
     * @var array{enabled: bool, slugs: array<string, array{slug: string, automatic: bool}>, mode: string, depth: string}|null */
    public readonly ?array $address;

    /** @param array<string, string> $labels
     * @param array<array-key, mixed>|null $address
     * @param list<string> $accessGroups */
    public function __construct(public readonly string $id, array $labels, public readonly string $targetType, public readonly string $targetValue, public readonly bool $visible = true, public readonly bool $newTab = false, ?array $address = null, public readonly string $access = 'everyone', public readonly array $accessGroups = [], bool $inheritTitle = false)
    {
        if (1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $id) || ([] === $labels && (!$inheritTitle || !in_array($targetType, ['managed', 'category'], true))) || [] !== array_diff(array_keys($labels), Settings::LOCALES)) {
            throw new \InvalidArgumentException('Invalid navigation identity or languages.');
        }

        foreach ($labels as $label) {
            if (!mb_check_encoding($label, 'UTF-8') || '' === trim($label) || mb_strlen($label) > 120 || 1 === preg_match('/[\p{Cc}\p{Cf}]/u', $label)) {
                throw new \InvalidArgumentException('Invalid navigation label.');
            }
        }
        $this->labels = array_map(static fn (string $label): string => ComposedText::bounded(trim($label), 120), $labels);

        if (\strlen($targetValue) > 2048) {
            throw new \InvalidArgumentException('Invalid navigation target.');
        }
        $this->address = $this->address($address, $targetType);
        $valid = match ($targetType) {
            'page'     => 1 === preg_match('~^(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*)?$~D', $targetValue),
            'group'    => '' === $targetValue,
            'managed'  => 1 === preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $targetValue),
            'category' => 1 === preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $targetValue),
            'link'     => null !== MediaLink::fieldId($targetValue) || $this->link($targetValue),
            default    => false,
        };

        if (!$valid || ($newTab && !$this->external())) {
            throw new \InvalidArgumentException('Invalid navigation target.');
        }
    }

    public function external(): bool
    {
        return 'link' === $this->targetType && str_starts_with(strtolower($this->targetValue), 'https://');
    }

    /** @param array<array-key, mixed>|null $address
     * @return array{enabled: bool, slugs: array<string, array{slug: string, automatic: bool}>, mode: string, depth: string}|null */
    private function address(?array $address, string $targetType): ?array
    {
        if (null === $address) {
            return null;
        }
        $slugs = $address['slugs'] ?? null;

        if ('group' !== $targetType || [] !== array_diff(array_keys($address), ['enabled', 'slugs', 'mode', 'depth']) || !\is_bool($address['enabled'] ?? null) || !\is_array($slugs) || array_keys($slugs) !== array_keys($this->labels) || !\in_array($address['mode'] ?? null, self::ADDRESS_MODES, true) || !\in_array($address['depth'] ?? null, self::ADDRESS_DEPTHS, true)) {
            throw new \InvalidArgumentException('Invalid Group address.');
        }
        $clean = [];

        foreach ($slugs as $locale => $row) {
            if (!\is_array($row) || !\is_string($row['slug'] ?? null) || !\is_bool($row['automatic'] ?? null) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $row['slug']) || \strlen($row['slug']) > 160) {
                throw new \InvalidArgumentException('Invalid Group address.');
            }
            $clean[(string) $locale] = ['slug' => $row['slug'], 'automatic' => $row['automatic']];
        }

        return ['enabled' => $address['enabled'], 'slugs' => $clean, 'mode' => $address['mode'], 'depth' => $address['depth']];
    }

    private function link(string $value): bool
    {
        if ('' === $value || !mb_check_encoding($value, 'UTF-8') || 1 === preg_match('~[\p{Cc}\p{Cf}\s\\\\]~u', $value) || 1 === preg_match('/%(?:0[0-9a-f]|1[0-9a-f]|7f)/i', $value) || str_starts_with($value, '//')) {
            return false;
        }
        $parts = parse_url($value);

        if (false === $parts || isset($parts['user']) || isset($parts['pass'])) {
            return false;
        }

        return isset($parts['scheme'])
            ? 'https' === strtolower($parts['scheme']) && str_starts_with(strtolower($value), 'https://') && isset($parts['host']) && false !== filter_var($value, \FILTER_VALIDATE_URL)
            : !isset($parts['host']) && isset($parts['path']) && !str_contains($parts['path'], ':') && !str_starts_with($parts['path'], '//');
    }
}
