import { type TableColumn } from '@basic/components';

import { visibleAdminListColumns } from './admin-list-columns';

interface ListColumn extends TableColumn {
  readonly priority: 1 | 2 | 3 | 4;
}

const COLUMNS: readonly ListColumn[] = Object.freeze([
  Object.freeze({ key: 'name', label: 'Name', priority: 1 }),
  Object.freeze({ key: 'status', label: 'Status', priority: 2 }),
  Object.freeze({ key: 'updated', label: 'Updated', priority: 3 }),
  Object.freeze({ key: 'actions', label: 'Actions', priority: 4 }),
]);

function keys(columns: readonly ListColumn[]): readonly string[] {
  return columns.map(column => column.key);
}

describe('visibleAdminListColumns', () => {
  it('keeps the row heading and drops hidden columns', () => {
    const hidden = Object.freeze(['status', 'updated']);
    const required: readonly string[] = Object.freeze([]);
    const visible = visibleAdminListColumns(COLUMNS, hidden, required);

    expect(keys(visible)).toEqual(['name', 'actions']);
    expect(visible[0]).toBe(COLUMNS[0]);
    expect(visible[1]).toBe(COLUMNS[3]);
    expect(visible.map(column => column.priority)).toEqual([1, 4]);
    expect(hidden).toEqual(['status', 'updated']);
  });

  it('keeps required columns when every column is hidden', () => {
    const hidden = Object.freeze(['name', 'status', 'updated', 'actions']);
    const required = Object.freeze(['actions', 'actions']);
    const visible = visibleAdminListColumns(COLUMNS, hidden, required);

    expect(keys(visible)).toEqual(['name', 'actions']);
    expect(visible[0]).toBe(COLUMNS[0]);
    expect(visible[1]).toBe(COLUMNS[3]);
    expect(visible.map(column => column.priority)).toEqual([1, 4]);
  });

  it('ignores unknown and repeated hidden and required keys', () => {
    const hidden = Object.freeze(['status', 'status', 'updated', 'ghost']);
    const required = Object.freeze(['ghost', 'ghost']);
    const visible = visibleAdminListColumns(COLUMNS, hidden, required);

    expect(keys(visible)).toEqual(['name', 'actions']);
    expect(visible[0]).toBe(COLUMNS[0]);
    expect(visible[1]).toBe(COLUMNS[3]);
  });

  it('projects empty columns to an empty array', () => {
    const empty: readonly ListColumn[] = Object.freeze([]);
    const hidden = Object.freeze(['name']);
    const required = Object.freeze(['name']);
    const visible = visibleAdminListColumns(empty, hidden, required);

    expect(visible).toEqual([]);
  });
});
