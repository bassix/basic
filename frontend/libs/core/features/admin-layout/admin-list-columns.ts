import { type TableColumn } from '@basic/components';

/** Projects visible columns, preserving the first column's row heading and caller-required columns. */
export function visibleAdminListColumns<T extends TableColumn>(
  columns: readonly T[],
  hiddenKeys: readonly string[],
  requiredKeys: readonly string[],
): readonly T[] {
  const hidden = new Set(hiddenKeys);
  const required = new Set(requiredKeys);

  return columns.filter(
    (column, index) => index === 0 || required.has(column.key) || !hidden.has(column.key),
  );
}
