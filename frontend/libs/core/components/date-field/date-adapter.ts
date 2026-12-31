import { Injectable } from '@angular/core';
import {
  MAT_NATIVE_DATE_FORMATS,
  type MatDateFormats,
  NativeDateAdapter,
} from '@angular/material/core';

export const DATE_FIELD_FORMATS: MatDateFormats = {
  ...MAT_NATIVE_DATE_FORMATS,
  display: {
    ...MAT_NATIVE_DATE_FORMATS.display,
    dateInput: { day: '2-digit', month: '2-digit', year: 'numeric' },
  },
};

/** Native calendar arithmetic with strict locale-shaped typing instead of Date.parse. */
@Injectable()
export class LocaleDateAdapter extends NativeDateAdapter {
  public override parse(value: unknown): Date | null {
    if (typeof value !== 'string') return null;
    const separator =
      new Intl.DateTimeFormat(typeof this.locale === 'string' ? this.locale : 'en-GB')
        .formatToParts(new Date(2026, 10, 19))
        .find(part => part.type === 'literal')?.value ?? '/';
    const parts = value.trim().split(separator);
    if (
      parts.length !== 3 ||
      !/^\d{1,2}$/.test(parts[0] ?? '') ||
      !/^\d{1,2}$/.test(parts[1] ?? '') ||
      !/^\d{4}$/.test(parts[2] ?? '')
    )
      return null;
    return this.build(Number(parts[2]), Number(parts[1]), Number(parts[0]));
  }

  public override deserialize(value: unknown): Date | null {
    if (value instanceof Date) return this.isValid(value) ? value : null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    return this.build(Number(value.slice(0, 4)), Number(value.slice(5, 7)), Number(value.slice(8)));
  }

  private build(year: number, month: number, day: number): Date | null {
    if (year < 1 || month < 1 || month > 12 || day < 1) return null;
    try {
      const date = this.createDate(year, month - 1, day);
      return this.getDate(date) === day ? date : null;
    } catch {
      return null;
    }
  }
}
