<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\Block;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** Adapt the parallel shared and translated block fields before validating editable fields. */
final readonly class BlockLanguages
{
    public function __construct(private LocalizedValues $values)
    {
    }

    /** @param array<array-key,mixed> $row
     * @return array<array-key,mixed> */
    public function merge(?Block $stored, ?BlockType $type, array $row, string $path): array
    {
        $incoming = $row['translations'] ?? [];
        $hidden = $row['omittedIn'] ?? [];

        if (!\is_array($incoming) || !\is_array($hidden) || !array_is_list($hidden)
            || !array_all($hidden, static fn ($value): bool => \is_string($value)) || \count($hidden) !== \count(array_unique($hidden))) {
            $this->invalid($path);
        }
        $old = $stored->texts ?? [];
        $shared = $stored->shared ?? [];

        if ($stored instanceof Block && $type instanceof BlockType && $stored->version < $type->version() && $stored->type === $type->name()) {
            $data = $type->upgrade($stored->version, ['shared' => $shared, 'translations' => $old]);
            $old = $data['translations'];
            $shared = $data['shared'];
        }
        $original = $this->values->reconcile($old, $incoming);

        if ($stored instanceof Block && $stored->type !== $row['type'] && [] !== $original['kept']) {
            $this->invalid($path . '.type', $original['kept']);
        }
        $aligned = $old;
        $echo = $incoming;

        if ('gallery' === $type?->name() && \is_array($shared['images'] ?? null) && \is_array($row['shared']['images'] ?? null)
            && array_column($shared['images'], 'media') !== array_column($row['shared']['images'], 'media')) {
            foreach ($original['kept'] as $locale) {
                $texts = $old[$locale]['images'] ?? null;

                if (!\is_array($texts)) {
                    continue;
                }
                $items = $row['shared']['images'];
                $aligned[$locale]['images'] = $this->align($shared['images'], $items, $texts);
                $given = $incoming[$locale]['images'] ?? null;

                if (\is_array($given) && $this->sliced($shared['images'], $items, $texts, $given)) {
                    $echo[$locale]['images'] = [];
                }
            }
        }
        // Editors can echo the original array or move its entries with the shared items.
        $result = $this->values->reconcile($aligned, $echo);
        $flags = $this->values->reconcile(array_fill_keys($stored->omittedIn ?? [], true), array_fill_keys($hidden, true));

        $refused = array_values(array_intersect($original['refused'], $result['refused']));

        if ([] !== $refused) {
            $this->invalid($path . '.translations', $refused);
        }

        if ([] !== $flags['refused']) {
            $this->invalid($path . '.omittedIn', $flags['refused']);
        }
        $row['translations'] = $result['effective'];
        $row['omittedIn'] = array_keys($flags['effective']);

        return $row;
    }

    /** @param array<array-key,mixed> $old
     * @param array<array-key,mixed> $new
     * @param array<array-key,mixed> $texts
     *
     * @return list<mixed> */
    private function align(array $old, array $new, array $texts): array
    {
        $queues = $result = [];

        foreach ($old as $index => $item) {
            if (\is_string($item['media'] ?? null)) {
                $queues[$item['media']][] = $texts[$index] ?? [];
            }
        }

        foreach ($new as $item) {
            $media = $item['media'] ?? null;
            $result[] = \is_string($media) && isset($queues[$media]) ? (array_shift($queues[$media]) ?? []) : [];
        }

        return $result;
    }

    /** The editor can remove an earlier duplicate and slice both arrays. Accept that
     * subsequence as an echo, but keep the first occurrences from storage.
     *
     * @param array<array-key,mixed> $old
     * @param array<array-key,mixed> $new
     * @param array<array-key,mixed> $texts
     * @param array<array-key,mixed> $given */
    private function sliced(array $old, array $new, array $texts, array $given): bool
    {
        if (\count($old) <= \count($new) || !array_is_list($given) || \count($given) !== \count($new)) {
            return false;
        }
        $next = 0;

        foreach ($old as $index => $item) {
            if (isset($item['media']) && $item['media'] === ($new[$next]['media'] ?? null)
                && LocalizedValues::echoes($texts[$index] ?? null, $given[$next])) {
                ++$next;
            }
        }

        return $next === \count($new);
    }

    /** @param list<string> $refused */
    private function invalid(string $path, array $refused = []): never
    {
        throw new Rejected(Rejection::Validation, violations: [['field' => $path, 'code' => LocalizedValues::refusalCode($refused)]]);
    }
}
