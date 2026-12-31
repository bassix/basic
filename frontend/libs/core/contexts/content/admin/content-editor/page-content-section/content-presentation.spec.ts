import { TestBed } from '@angular/core/testing';
import { BlockRegistry } from '@basic/components';
import { TranslocoService } from '@jsverse/transloco';

import admin from '../../../../../i18n/en/admin.json';
import { provideCoreTexts, useLanguage } from '../../../../../testing/texts';

import { blockSummary, pageSummary } from './content-presentation';

describe('compact content summaries', () => {
  let text: TranslocoService;
  let registry: BlockRegistry;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage('en');
    text = TestBed.inject(TranslocoService);
    text.setTranslation({ admin }, 'en', { merge: true });
    registry = TestBed.inject(BlockRegistry);
  });

  it.each([
    { types: [], expected: 'No blocks yet' },
    { types: ['text'], expected: '1 block: Text' },
    { types: ['image', 'text'], expected: '2 blocks: Image, Text' },
  ])('summarizes block types as "$expected"', ({ types, expected }) => {
    expect(blockSummary(types, text, registry)).toBe(expected);
  });

  it.each([
    { titles: [], total: 0, expected: '' },
    { titles: ['Alpha', 'Beta'], total: 2, expected: 'Alpha, Beta' },
    {
      titles: ['Alpha', 'Beta', 'Gamma', 'Delta'],
      total: 4,
      expected: 'Alpha, Beta, Gamma and 1 more',
    },
    { titles: ['Alpha', 'Beta', 'Gamma'], total: 8, expected: 'Alpha, Beta, Gamma and 5 more' },
    { titles: ['Alpha', 'Beta', 'Gamma'], total: 2, expected: 'Alpha, Beta, Gamma' },
  ])('summarizes $total pages as "$expected"', ({ titles, total, expected }) => {
    expect(pageSummary(titles, total, text)).toBe(expected);
  });

  it('preserves the values and order of frozen title and type arrays', () => {
    const titles = Object.freeze(['Delta', 'Gamma', 'Beta', 'Alpha']);
    const types = Object.freeze(['image', 'text']);
    expect(pageSummary(titles, 4, text)).toBe('Delta, Gamma, Beta and 1 more');
    expect(blockSummary(types, text, registry)).toBe('2 blocks: Image, Text');
    expect(titles).toEqual(['Delta', 'Gamma', 'Beta', 'Alpha']);
    expect(types).toEqual(['image', 'text']);
  });
});
