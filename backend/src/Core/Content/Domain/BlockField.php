<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

/**
 * One typed field of a block type: name, kind, limit and where its value lives. A translated field holds one value
 * per language (R-32-10); a shared field one value for all languages. `max` is a length in characters, or the item
 * count of an `Items` field. The schema is data, so the editor, the validation and the public projection all read the
 * same declaration.
 */
final readonly class BlockField
{
    /** @param list<string> $options values of a `Choice`
     * @param list<BlockField> $items fields of one record of an `Items` field */
    private function __construct(public string $name, public BlockFieldKind $kind, public bool $translated, public bool $required, public int $max = 0, public array $options = [], public array $items = [], public int $min = 0, public bool $external = false)
    {
        if (1 !== preg_match('/^[a-z][A-Za-z0-9]{0,31}$/D', $name)) {
            throw new \LogicException('Invalid block field name.');
        }
    }

    public static function plain(string $name, int $max, bool $translated = false, bool $required = false): self
    {
        return new self($name, BlockFieldKind::Plain, $translated, $required, $max);
    }

    public static function markdown(string $name, int $max = 20000, bool $translated = true, bool $required = false): self
    {
        return new self($name, BlockFieldKind::Markdown, $translated, $required, $max);
    }

    /** Restrict this field to HTTPS destinations; required still controls whether an empty value is allowed. */
    public static function link(string $name, bool $translated = false, bool $required = false, bool $external = false): self
    {
        return new self($name, BlockFieldKind::Link, $translated, $required, 2048, external: $external);
    }

    public static function media(string $name, bool $translated = false, bool $required = false): self
    {
        return new self($name, BlockFieldKind::Media, $translated, $required);
    }

    public static function embed(string $name, bool $translated = false, bool $required = false): self
    {
        return new self($name, BlockFieldKind::Embed, $translated, $required, 200);
    }

    public static function document(string $name, bool $translated = false, bool $required = false): self
    {
        return new self($name, BlockFieldKind::Document, $translated, $required, 64);
    }

    public static function page(string $name, bool $translated = false, bool $required = false): self
    {
        return new self($name, BlockFieldKind::Page, $translated, $required, 36);
    }

    /** @param non-empty-list<string> $options the first one is the default */
    public static function choice(string $name, array $options, bool $translated = false): self
    {
        return new self($name, BlockFieldKind::Choice, $translated, true, 0, $options);
    }

    /**
     * How wide a block stands on the page: the reading column (the default) or the wide content column. Every type that
     * offers it uses this one field. The default is never stored, so blocks from before the field stay byte for byte as
     * they are and no published page shows a change it does not have; the schema version stays as well.
     */
    public static function width(): self
    {
        return new self('width', BlockFieldKind::Choice, false, false, 0, ['normal', 'wide']);
    }

    /** @param non-empty-list<BlockField> $items
     * @param int $min fewest records of a non-empty list, for example 2 for a gallery */
    public static function items(string $name, int $max, array $items, bool $translated = true, bool $required = false, int $min = 0): self
    {
        foreach ($items as $item) {
            if (BlockFieldKind::Items === $item->kind) {
                throw new \LogicException('Blocks do not nest.');
            }
        }

        return new self($name, BlockFieldKind::Items, $translated, $required, $max, [], $items, $min);
    }

    /**
     * An `Items` field whose list is shared by all languages (the images and their order) while some fields of a record
     * are translated (alt text, caption): the records of every language answer to the shared record at the same index.
     */
    public function isSplit(): bool
    {
        return BlockFieldKind::Items === $this->kind && !$this->translated && [] !== $this->textItems();
    }

    /** @return list<BlockField> the fields of a record that every language shares */
    public function sharedItems(): array
    {
        return array_values(array_filter($this->items, static fn (self $item): bool => !$item->translated));
    }

    /** @return list<BlockField> the fields of a record that each language has of its own */
    public function textItems(): array
    {
        return array_values(array_filter($this->items, static fn (self $item): bool => $item->translated));
    }

    /** The shared half of a split list: the number and order of the records and their shared fields. */
    public function sharedView(): self
    {
        return new self($this->name, $this->kind, false, $this->required, $this->max, [], $this->sharedItems(), $this->min);
    }

    /** The translated half of a split list: per language the texts of the records, by index. */
    public function textView(): self
    {
        return new self($this->name, $this->kind, true, false, $this->max, [], $this->textItems(), 0);
    }

    /** @return array<string, mixed> */
    public function schema(): array
    {
        return array_filter(['name' => $this->name, 'kind' => $this->kind->value, 'translated' => $this->translated, 'required' => $this->required, 'external' => $this->external ? true : null, 'max' => 0 === $this->max ? null : $this->max, 'min' => 0 === $this->min ? null : $this->min, 'options' => [] === $this->options ? null : $this->options, 'items' => [] === $this->items ? null : array_map(static fn (self $item): array => $item->schema(), $this->items)], static fn (mixed $value): bool => null !== $value);
    }
}
