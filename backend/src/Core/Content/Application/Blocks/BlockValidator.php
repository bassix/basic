<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\BlockEmbed;
use App\Core\Content\Domain\BlockField;
use App\Core\Content\Domain\BlockFieldKind;
use App\Core\Content\Domain\BlockLink;
use App\Core\Media\Application\MediaPublication;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\VisibilityPeriodInput;
use App\Core\Shared\Domain\MediaLink;
use App\Core\Site\Application\PageTargets;
use Symfony\Component\Uid\Uuid;

/**
 * Validates the whole replacement of the blocks of one content row against the schemas of the catalog (R-32-01,
 * R-32-60 to R-32-62): an unknown type, an unknown field, a value outside its limit, a link that is not `/path` or
 * `https://` and a media reference that is not an existing ready image all answer 422 with the path of the first
 * offenders. Nothing is stored here and no value is echoed.
 *
 * A stored block whose type is not registered (a build-out type removed by mistake) or whose version is newer than the
 * code knows is kept untouched and never dropped by a save (R-32-05): the client echoes it, or the server restores its position.
 */
final class BlockValidator
{
    public const int MAX_BLOCKS = 60;
    public const int MAX_BYTES = 262144;
    private const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    /** @var array<string, bool> */
    private array $images = [];

    /** @var array<string,bool> */
    private array $documents = [];

    /** Set while a content set is checked ahead of its media import: a `media` value must be well-formed, but need not exist yet (#1268). */
    private bool $deferMedia = false;

    /** Set while a content set is imported: its Pages are created after its blocks, so a `page` value must be well-formed but need not exist yet. */
    private bool $deferPages = false;

    public function __construct(private readonly BlockCatalog $catalog, private readonly BlockStore $store, private readonly MediaReferences $media, private readonly ?PageTargets $pages = null, private readonly ?MediaPublication $publication = null, private readonly LocalizedValues $localized = new LocalizedValues())
    {
    }

    /** The same validation without the existence check of media, for a content set whose images are not imported yet (#1268). The caller must check the media values itself.
     * @return list<Block> */
    public function validateBeforeImport(string $contentId, string $kind, mixed $input): array
    {
        $this->deferMedia = true;

        try {
            return $this->validateForSet($contentId, $kind, $input);
        } finally {
            $this->deferMedia = false;
        }
    }

    /** The validation of a content set: media must exist, Pages of the same set are created later and are not checked for existence. The caller checks the `page` values itself.
     * @return list<Block> */
    public function validateForSet(string $contentId, string $kind, mixed $input): array
    {
        $this->deferPages = true;

        try {
            return $this->validate($contentId, $kind, $input);
        } finally {
            $this->deferPages = false;
        }
    }

    /** @return list<Block> */
    public function validate(string $contentId, string $kind, mixed $input, bool $writing = false): array
    {
        $this->images = $this->documents = [];
        $violations = [];
        $stored = $this->store->find($contentId);
        $previous = array_column($stored, null, 'id');
        $languages = $writing ? new BlockLanguages($this->localized) : null;
        $keep = [];

        foreach ($stored as $block) {
            if ($this->unavailable($block)) {
                $keep[$block->id] = $block;
            }
        }

        if (!\is_array($input) || !array_is_list($input) || \count($input) > self::MAX_BLOCKS) {
            $this->fail([['field' => 'blocks', 'code' => \is_array($input) && array_is_list($input) ? 'too_many' : 'invalid']]);
        }

        if ('page' !== $kind && [] !== $input) {
            $this->fail([['field' => 'blocks', 'code' => 'page_only']]);
        }
        $blocks = [];
        $seen = [];

        foreach ($input as $index => $row) {
            $path = 'blocks.' . $index;

            if (!\is_array($row) || [] !== array_diff(array_keys($row), ['id', 'type', 'version', 'shared', 'translations', 'omittedIn', 'visibleFrom', 'visibleUntil'])) {
                $violations[] = ['field' => $path, 'code' => 'invalid'];

                continue;
            }
            $id = $row['id'] ?? Uuid::v7()->toRfc4122();

            if (!\is_string($id) || 1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $id) || isset($seen[$id]) || (null !== ($owner = $this->store->owner($id)) && $owner !== $contentId)) {
                $violations[] = ['field' => $path . '.id', 'code' => 'invalid'];

                continue;
            }
            $seen[$id] = true;
            $name = $row['type'] ?? null;

            if (!\is_string($name)) {
                $violations[] = ['field' => $path . '.type', 'code' => 'invalid'];

                continue;
            }

            if (isset($keep[$id])) {
                $protected = $keep[$id];

                if ($protected->type !== $name || ($row['version'] ?? $protected->version) !== $protected->version) {
                    $violations[] = ['field' => $path . '.type', 'code' => 'invalid'];
                } else {
                    $languages?->merge($protected, null, $row, $path);
                }

                continue;
            }
            $type = $this->catalog->get($name);

            if (!$type instanceof BlockType) {
                $violations[] = ['field' => $path . '.type', 'code' => 'unknown_type'];

                continue;
            }
            $row = $this->upgradeRow($type, $row);

            if (($row['version'] ?? $type->version()) !== $type->version()) {
                $violations[] = ['field' => $path . '.version', 'code' => 'invalid'];

                continue;
            }
            $row = $languages?->merge($previous[$id] ?? null, $type, $row, $path) ?? $row;
            $block = $this->block($id, $type, $row, $path, $violations, $writing, ($previous[$id]->type ?? null) === $name ? $previous[$id] : null);

            if ($block instanceof Block) {
                $blocks[] = $block;
            }
        }

        if ([] !== $violations) {
            $this->fail(\array_slice($violations, 0, 20));
        }

        // Reinsert protected blocks in their stored slots among surviving siblings.
        $positions = array_keys(array_filter($blocks, static fn (Block $block): bool => isset($previous[$block->id])));
        $surviving = $inserted = 0;
        $end = [] === $positions ? \count($blocks) : array_last($positions) + 1;

        foreach ($stored as $block) {
            if (isset($keep[$block->id])) {
                array_splice($blocks, ($positions[$surviving] ?? $end) + $inserted, 0, [$block]);
                ++$inserted;
            } elseif (isset($seen[$block->id])) {
                ++$surviving;
            }
        }

        if (\count($blocks) > self::MAX_BLOCKS) {
            $this->fail([['field' => 'blocks', 'code' => 'too_many']]);
        }
        $sizes = [];

        foreach ($blocks as $block) {
            foreach ([...array_keys($block->texts), ''] as $locale) {
                $sizes[$locale] = ($sizes[$locale] ?? 0) + \strlen(json_encode('' === $locale ? $block->shared : ($block->texts[$locale] ?? []), \JSON_THROW_ON_ERROR));
            }
        }
        $shared = $sizes[''] ?? 0;

        foreach ($sizes as $locale => $bytes) {
            if ('' !== $locale && $bytes + $shared > self::MAX_BYTES) {
                $this->fail([['field' => 'blocks', 'code' => 'too_long']]);
            }
        }

        return $blocks;
    }

    /** A stored block that this code cannot render or write: unknown type or a schema version newer than the code. */
    public function unavailable(Block $block): bool
    {
        $type = $this->catalog->get($block->type);

        return !$type instanceof BlockType || $block->version > $type->version();
    }

    /** Older input follows the same upgrader as stored reads; all upgraded fields still undergo validation.
     * @param array<array-key, mixed> $row
     *
     * @return array<array-key, mixed> */
    private function upgradeRow(BlockType $type, array $row): array
    {
        $version = $row['version'] ?? $type->version();
        $shared = $row['shared'] ?? [];
        $texts = $row['translations'] ?? [];
        $older = is_int($version) && $version > 0 && $version < $type->version();

        if (!$older || !is_array($shared) || !is_array($texts)) {
            return $row;
        }
        $sharedValues = [];

        foreach ($shared as $name => $value) {
            if (!is_string($name)) {
                return $row;
            }
            $sharedValues[$name] = $value;
        }
        $translations = [];

        foreach ($texts as $locale => $values) {
            if (!is_string($locale) || !is_array($values)) {
                return $row;
            }
            $translations[$locale] = [];

            foreach ($values as $name => $value) {
                if (!is_string($name)) {
                    return $row;
                }
                $translations[$locale][$name] = $value;
            }
        }
        $data = $type->upgrade($version, ['shared' => $sharedValues, 'translations' => $translations]);

        return [...$row, 'version' => $type->version(), ...$data];
    }

    /** @param array<array-key, mixed> $row
     * @param list<array<string, string>> $violations */
    private function block(string $id, BlockType $type, array $row, string $path, array &$violations, bool $writing, ?Block $stored): ?Block
    {
        [$from, $until] = VisibilityPeriodInput::read($row, path: $path . '.');
        $before = \count($violations);
        $sharedIn = $row['shared'] ?? [];
        $textsIn = $row['translations'] ?? [];
        $omitted = $row['omittedIn'] ?? [];

        if (!\is_array($sharedIn) || !\is_array($textsIn) || !\is_array($omitted) || !array_is_list($omitted) || [] !== array_diff($omitted, self::LOCALES) || \count($omitted) !== \count(array_unique($omitted))) {
            $violations[] = ['field' => $path, 'code' => 'invalid'];

            return null;
        }
        // a list that is shared with translated texts per record (a gallery) is two halves: the records in `shared`, their texts per language
        $sharedFields = array_map(static fn (BlockField $f): BlockField => $f->isSplit() ? $f->sharedView() : $f, array_values(array_filter($type->fields(), static fn (BlockField $f): bool => !$f->translated)));
        $textFields = [...array_values(array_filter($type->fields(), static fn (BlockField $f): bool => $f->translated)), ...array_map(static fn (BlockField $f): BlockField => $f->textView(), array_values(array_filter($type->fields(), static fn (BlockField $f): bool => $f->isSplit())))];
        $shared = $this->fields($sharedFields, $sharedIn, $path . '.shared', $violations, true, $stored->shared ?? []);
        $texts = [];

        foreach ($textsIn as $locale => $values) {
            if (!\is_string($locale) || !\in_array($locale, self::LOCALES, true) || !\is_array($values)) {
                $violations[] = ['field' => $path . '.translations', 'code' => 'invalid'];

                continue;
            }

            // Stored fields can contain empty gallery slots or references no longer editable.
            if ($writing && !$this->localized->editable($locale)) {
                $texts[$locale] = $values;

                continue;
            }
            $texts[$locale] = $this->fields($textFields, $values, $path . '.translations.' . $locale, $violations, false, $stored->texts[$locale] ?? []);
        }

        return \count($violations) > $before ? null : new Block($id, $type->name(), $type->version(), $shared, $texts, $omitted, $from, $until);
    }

    /** @param list<BlockField> $fields
     * @param array<array-key, mixed>     $stored
     * @param array<array-key, mixed>     $values
     * @param list<array<string, string>> $violations
     *
     * @return array<string, mixed> */
    private function fields(array $fields, array $values, string $path, array &$violations, bool $enforceRequired, array $stored): array
    {
        $known = array_column(array_map(static fn (BlockField $f): array => ['name' => $f->name], $fields), 'name');

        foreach (array_diff(array_map(strval(...), array_keys($values)), $known) as $name) {
            $violations[] = ['field' => $path . '.' . $name, 'code' => 'unknown_field'];
        }
        $result = [];

        foreach ($fields as $field) {
            $value = $this->value($field, $values[$field->name] ?? null, $path . '.' . $field->name, $violations, $enforceRequired, $stored[$field->name] ?? null);

            if (null !== $value) {
                $result[$field->name] = $value;
            }
        }

        return $result;
    }

    /** @param list<array<string, string>> $violations */
    private function value(BlockField $field, mixed $value, string $path, array &$violations, bool $enforceRequired, mixed $stored): mixed
    {
        if (null === $value || '' === $value || [] === $value) {
            if (BlockFieldKind::Choice === $field->kind && $field->required && $enforceRequired) {
                return $field->options[0];
            }

            if ($field->required && $enforceRequired) {
                $violations[] = ['field' => $path, 'code' => 'required'];
            }

            return null;
        }
        $code = null;
        $normalised = $value;

        switch ($field->kind) {
            case BlockFieldKind::Plain:
                $normalised = \is_string($value) ? trim($value) : $value;
                $code = $this->text($normalised, $field->max, false);

                break;

            case BlockFieldKind::Markdown:
                $code = $this->text($value, $field->max, true);

                break;

            case BlockFieldKind::Link:
                $code = \is_string($value) && BlockLink::valid($value) && (!$field->external || 0 === stripos($value, 'https://')) ? null : 'invalid_link';

                if (null === $code && !$this->deferMedia && null !== ($id = MediaLink::fieldId($value))) {
                    if ($value !== $stored && !($this->documents[$id] ??= $this->media->readyDocument($id))) {
                        $code = 'document_not_public';
                    }
                }

                break;

            case BlockFieldKind::Media:
                $code = \is_string($value) && 1 === preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $value) && ($this->deferMedia || ($this->images[$value] ??= $this->publication?->readyImage($value) ?? null !== $this->media->publicImage($value, 'en'))) ? null : 'invalid_media';

                break;

            case BlockFieldKind::Embed:
                $code = \is_string($value) && BlockEmbed::valid($value) ? null : 'invalid_embed';

                break;

            case BlockFieldKind::Document:
                $code = \is_string($value) && 1 === preg_match('/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/D', $value) && null !== $this->media->publicDocumentByKey($value, 'en') ? null : 'invalid_media';

                break;

            case BlockFieldKind::Page:
                $code = \is_string($value) && 1 === preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $value) && ($this->deferPages || true === $this->pages?->exists($value)) ? null : 'invalid_page';

                break;

            case BlockFieldKind::Choice:
                $code = \in_array($value, $field->options, true) ? null : 'invalid';
                // an optional choice is stored only where it differs from its default
                $normalised = !$field->required && $value === $field->options[0] ? null : $value;

                break;

            case BlockFieldKind::Items:
                if (!\is_array($value) || !array_is_list($value) || \count($value) > $field->max || \count($value) < $field->min) {
                    $code = \is_array($value) && array_is_list($value) ? (\count($value) > $field->max ? 'too_many' : 'required') : 'invalid';

                    break;
                }
                $normalised = [];

                foreach ($value as $i => $item) {
                    if (!\is_array($item)) {
                        $code = 'invalid';

                        continue;
                    }
                    $normalised[] = $this->fields($field->items, $item, $path . '.' . $i, $violations, true, is_array($stored[$i] ?? null) ? $stored[$i] : []);
                }

                break;
        }

        if (null !== $code) {
            $violations[] = ['field' => $path, 'code' => $code];

            return null;
        }

        return $normalised;
    }

    private function text(mixed $value, int $max, bool $multiline): ?string
    {
        if (!\is_string($value) || !mb_check_encoding($value, 'UTF-8')) {
            return 'invalid';
        }

        if (mb_strlen($value) > $max) {
            return 'too_long';
        }

        return 1 === preg_match($multiline ? '/[^\P{Cc}\n\r\t]|[\x{2028}\x{2029}]/u' : '/[\p{Cc}\x{2028}\x{2029}]/u', $value) ? 'invalid' : null;
    }

    /** @param list<array<string, string>> $violations
     */
    private function fail(array $violations): never
    {
        throw new Rejected(Rejection::Validation, violations: $violations);
    }
}
