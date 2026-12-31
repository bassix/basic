import {
  type ApiViolation,
  type BlockFieldSchema,
  type BlockTypeSchema,
  type PageBlock,
} from '@basic/api';
import { isLocale, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

import { documentId } from '../../document-link';

/** The most blocks of one page (R-32-01). */
export const MAX_BLOCKS = 60;

type Values = Readonly<Record<string, unknown>>;
export type ItemRecord = Readonly<Record<string, string>>;

/** What a new field starts with: the first option of a choice (the server default), an empty list, else nothing. */
export function defaultValue(field: BlockFieldSchema): unknown {
  if (field.kind === 'choice') return field.options?.[0] ?? '';
  return field.kind === 'items' ? [] : '';
}
/** A new block holds the defaults of its shared fields; text starts empty in every language. */
export function newBlock(type: BlockTypeSchema, id: string): PageBlock {
  return {
    id,
    type: type.name,
    version: type.version,
    shared: Object.fromEntries(
      type.fields
        .filter(field => !field.translated)
        .map(field => [field.name, defaultValue(field)]),
    ),
    translations: {},
    omittedIn: [],
  };
}
export function addBlock(
  blocks: readonly PageBlock[],
  type: BlockTypeSchema,
  id: string,
): readonly PageBlock[] {
  return blocks.length >= MAX_BLOCKS ? blocks : [...blocks, newBlock(type, id)];
}
export function removeBlock(blocks: readonly PageBlock[], index: number): readonly PageBlock[] {
  return blocks[index]?.unavailable === true ? blocks : blocks.filter((_, at) => at !== index);
}
/** One position up (-1) or down (+1): the one shared list, so every language follows (R-32-10). */
export function moveBlock(
  blocks: readonly PageBlock[],
  index: number,
  delta: -1 | 1,
): readonly PageBlock[] {
  const target = index + delta;
  const moved = blocks[index];
  const other = blocks[target];
  if (moved === undefined || other === undefined) return blocks;
  return blocks.map((block, at) => (at === index ? other : at === target ? moved : block));
}
export function readValue(block: PageBlock, field: BlockFieldSchema, locale: Locale): unknown {
  return (field.translated ? block.translations[locale] : block.shared)?.[field.name];
}
export function readText(block: PageBlock, field: BlockFieldSchema, locale: Locale): string {
  const value = readValue(block, field, locale);
  return typeof value === 'string' ? value : '';
}
/**
 * A list whose records are shared by all languages (the images of a gallery and their order) while some of their
 * fields are translated (alt text, caption): the records in `shared`, their texts per language in `translations`, by
 * index (R-32-10).
 */
export function isSplit(field: BlockFieldSchema): boolean {
  return (
    field.kind === 'items' && !field.translated && (field.items ?? []).some(sub => sub.translated)
  );
}
const asRecords = (value: unknown): readonly ItemRecord[] =>
  Array.isArray(value) ? (value as readonly ItemRecord[]) : [];
export function readItems(
  block: PageBlock,
  field: BlockFieldSchema,
  locale: Locale,
): readonly ItemRecord[] {
  const records = asRecords(readValue(block, field, locale));
  if (!isSplit(field)) return records;
  const texts = asRecords(block.translations[locale]?.[field.name]);
  return records.map((record, at) => ({ ...record, ...(texts[at] ?? {}) }));
}
/** A shared field writes into `shared`, a translated one only into the text of the selected language. */
export function writeValue(
  blocks: readonly PageBlock[],
  index: number,
  field: BlockFieldSchema,
  locale: Locale,
  value: unknown,
): readonly PageBlock[] {
  return blocks.map((block, at): PageBlock => {
    if (at !== index || block.unavailable === true) return block;
    return field.translated
      ? {
          ...block,
          translations: {
            ...block.translations,
            [locale]: { ...(block.translations[locale] ?? {}), [field.name]: value },
          },
        }
      : { ...block, shared: { ...block.shared, [field.name]: value } };
  });
}
function setValue(
  blocks: readonly PageBlock[],
  index: number,
  field: BlockFieldSchema,
  locale: Locale,
  value: unknown,
  translated: boolean,
): readonly PageBlock[] {
  return writeValue(blocks, index, { ...field, translated }, locale, value);
}
export function writeItem(
  blocks: readonly PageBlock[],
  index: number,
  field: BlockFieldSchema,
  locale: Locale,
  item: number,
  name: string,
  value: string,
): readonly PageBlock[] {
  const current = blocks[index];
  if (current === undefined) return blocks;
  if (isSplit(field) && field.items?.find(sub => sub.name === name)?.translated === true) {
    // the text of one record in the selected language only; the records themselves stay shared
    const texts = [...asRecords(current.translations[locale]?.[field.name])];
    while (texts.length <= item) texts.push({});
    texts[item] = { ...texts[item], [name]: value };
    return setValue(blocks, index, field, locale, texts, true);
  }
  const rows = (
    isSplit(field) ? asRecords(current.shared[field.name]) : readItems(current, field, locale)
  ).map((row, at) => (at === item ? { ...row, [name]: value } : row));
  return writeValue(blocks, index, field, locale, rows);
}
export function addItem(
  blocks: readonly PageBlock[],
  index: number,
  field: BlockFieldSchema,
  locale: Locale,
): readonly PageBlock[] {
  const current = blocks[index];
  if (current === undefined) return blocks;
  const rows = readItems(current, field, locale);
  return rows.length >= (field.max ?? 0)
    ? blocks
    : writeValue(blocks, index, field, locale, [
        ...(isSplit(field) ? asRecords(current.shared[field.name]) : rows),
        {},
      ]);
}
/** Removes the record at `item`; in a shared list it goes in every language, so the texts keep their images. */
export function removeItem(
  blocks: readonly PageBlock[],
  index: number,
  field: BlockFieldSchema,
  locale: Locale,
  item: number,
): readonly PageBlock[] {
  const current = blocks[index];
  if (current === undefined) return blocks;
  const without = (rows: readonly ItemRecord[]): readonly ItemRecord[] =>
    rows.filter((_, at) => at !== item);
  if (!isSplit(field)) {
    return writeValue(blocks, index, field, locale, without(readItems(current, field, locale)));
  }
  return blocks.map((block, at): PageBlock => {
    if (at !== index) return block;
    return {
      ...block,
      shared: { ...block.shared, [field.name]: without(asRecords(block.shared[field.name])) },
      translations: Object.fromEntries(
        Object.entries(block.translations).map(([code, values]) => [
          code,
          values?.[field.name] === undefined
            ? values
            : { ...values, [field.name]: without(asRecords(values[field.name])) },
        ]),
      ),
    };
  });
}
/** `omittedIn` hides the block in one language only; the admin always shows it (R-32-12). */
export function setOmitted(
  blocks: readonly PageBlock[],
  index: number,
  locale: Locale,
  omitted: boolean,
): readonly PageBlock[] {
  return blocks.map((block, at): PageBlock => {
    if (at !== index) return block;
    const rest = block.omittedIn.filter(item => item !== locale);
    return {
      ...block,
      omittedIn: SUPPORTED_LOCALES.filter(item =>
        item === locale ? omitted : rest.includes(item),
      ),
    };
  });
}
/** The request body: no marker of the read model; empty texts are left out, the server treats them as absent. */
export function blockPayload(blocks: readonly PageBlock[]): readonly PageBlock[] {
  const clean = (values: Values): Values =>
    Object.fromEntries(
      Object.entries(values)
        .map(([key, value]): [string, unknown] => [
          key,
          Array.isArray(value)
            ? (value as readonly ItemRecord[]).map(row =>
                Object.fromEntries(Object.entries(row).filter(([, item]) => item !== '')),
              )
            : value,
        ])
        .filter(([, value]) => value !== '' && value !== undefined),
    );
  return blocks.map(block => ({
    ...(block.access === undefined ? {} : { access: block.access }),
    ...(block.accessGroups === undefined ? {} : { accessGroups: block.accessGroups }),
    ...(block.id === undefined ? {} : { id: block.id }),
    type: block.type,
    version: block.version,
    shared: clean(block.shared),
    translations: Object.fromEntries(
      Object.entries(block.translations).map(([locale, values]) => [locale, clean(values ?? {})]),
    ),
    omittedIn: block.omittedIn,
    visibleFrom: block.visibleFrom ?? null,
    visibleUntil: block.visibleUntil ?? null,
  }));
}
/** The client-side twin of the server rule for links (R-32-61): `/path` or `https://`, or a library document. */
export function validLink(value: string, external = false): boolean {
  return (
    value === '' ||
    (value.length <= 2048 &&
      ((!external && documentId(value) !== undefined) ||
        (!external && /^\/(?![/\\])[^\s\\\p{Cc}]*$/u.test(value)) ||
        /^https:\/\/[^\s\\\p{Cc}@]+$/iu.test(value)))
  );
}

/** The key of the error of the whole list. */
export const LIST_ERROR = 'list';
/** The embed allowlist, the client twin of `BlockEmbed` (R-32-60): the server stays the authority. */
export function validEmbed(value: string): boolean {
  return (
    value === '' ||
    /^https:\/\/(?:www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}|player\.vimeo\.com\/video\/[0-9]{1,12})$/.test(
      value,
    )
  );
}

/** Errors by `<block index>.<path in the block>`, for example `0.translations.en.body`. */
export type BlockErrors = Readonly<Record<string, ApiViolation['code']>>;
export function blockErrors(violations: readonly ApiViolation[]): BlockErrors {
  const result: Record<string, ApiViolation['code']> = {};
  for (const violation of violations) {
    const match = /^blocks\.(\d+)\.(.+)$/.exec(violation.field);
    // `blocks` alone: the page has neither blocks nor a body, so the error belongs to the list
    const key =
      violation.field === 'blocks'
        ? LIST_ERROR
        : match === null
          ? undefined
          : `${match[1] ?? ''}.${match[2] ?? ''}`;
    if (key !== undefined && !(key in result)) result[key] = violation.code;
  }
  return result;
}
/** The key of one value in `BlockErrors`; `item` is set for a record of an `items` field. */
export function errorKey(
  index: number,
  field: BlockFieldSchema,
  locale: Locale,
  item?: { readonly at: number; readonly name: string },
): string {
  // the texts of a record of a shared list belong to the language, its other fields to every language
  const own =
    item !== undefined && isSplit(field)
      ? field.items?.find(sub => sub.name === item.name)?.translated === true
      : field.translated;
  const base = `${String(index)}.${own ? `translations.${locale}` : 'shared'}.${field.name}`;
  return item === undefined ? base : `${base}.${String(item.at)}.${item.name}`;
}
/** The language of the first refused translated value, so the editor can open that tab. */
export function errorLocale(errors: BlockErrors): Locale | null {
  for (const key of Object.keys(errors)) {
    const locale = /^\d+\.translations\.([a-z]{2})\./.exec(key)?.[1];
    if (isLocale(locale)) return locale;
  }
  return null;
}
