import { InjectionToken, type Signal, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { TIMEZONE, TIMEZONE_READER, provideTimezone } from './timezone';

const SOURCE_MARKER = new InjectionToken<string>('SOURCE_MARKER');

describe('provideTimezone with a reactive source', () => {
  it('follows the signal while the injected string keeps its first value', () => {
    const zone = signal<string | undefined>(undefined);
    let marker = '';
    const source = jest.fn((): Signal<string | undefined> => {
      marker = inject(SOURCE_MARKER);

      return zone;
    });

    TestBed.configureTestingModule({
      providers: [
        { provide: SOURCE_MARKER, useValue: 'injection context' },
        provideTimezone(source),
      ],
    });

    const snapshot = TestBed.inject(TIMEZONE);
    const reader = TestBed.inject(TIMEZONE_READER);

    expect(marker).toBe('injection context');
    expect(snapshot).toBe('Europe/Berlin');
    expect(reader()).toBe('Europe/Berlin');

    zone.set('Asia/Tokyo');
    expect(reader()).toBe('Asia/Tokyo');
    expect(snapshot).toBe('Europe/Berlin');

    zone.set('Mars/Olympus');
    expect(reader()).toBe('Europe/Berlin');
    expect(snapshot).toBe('Europe/Berlin');

    zone.set('UTC');
    expect(reader()).toBe('UTC');
    expect(snapshot).toBe('Europe/Berlin');

    zone.set(undefined);
    expect(reader()).toBe('Europe/Berlin');
    expect(snapshot).toBe('Europe/Berlin');

    expect(TestBed.inject(TIMEZONE)).toBe('Europe/Berlin');
    expect(source).toHaveBeenCalledTimes(1);
  });
});
