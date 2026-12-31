import { TestBed } from '@angular/core/testing';
import { TranslocoService, provideTransloco, provideTranslocoTranspiler } from '@jsverse/transloco';

import { LiteralParamsTranspiler } from './literal-transpiler';

describe('LiteralParamsTranspiler', () => {
  it('shows operator text in a parameter as text and still resolves catalogue references', () => {
    TestBed.configureTestingModule({
      providers: [
        provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
        provideTranslocoTranspiler(LiteralParamsTranspiler),
      ],
    });
    const transloco = TestBed.inject(TranslocoService);
    transloco.setTranslation(
      { retry: 'Retry “{{name}}”?', close: 'Close', both: '{{ close }} {{name}}' },
      'en',
    );

    // `{{name}}` last: Transloco's default transpiler replaces it with itself forever (issue 1795).
    for (const subject of [
      'Hi {{name|dear reader}}',
      'Hi {{ x }}',
      'Hi {{ close }}',
      'Lone {{ brace',
      'Hi {{name}} prefs',
    ])
      expect(transloco.translate('retry', { name: subject, x: 'X' })).toBe(`Retry “${subject}”?`);
    expect(transloco.translate('both', { name: '{{name}}' })).toBe('Close {{name}}');
  });
});
