import { TestBed } from '@angular/core/testing';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { AdminListResultPipe } from './admin-list-result.pipe';

beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
});

async function language(locale: Locale): Promise<void> {
  const service = TestBed.inject(TranslocoService);
  await firstValueFrom(service.load(locale));
  service.setActiveLang(locale);
}

it('omits zero counts, preserves outcome order and explains when nothing changed', async () => {
  await language('en');
  const pipe = TestBed.runInInjectionContext(() => new AdminListResultPipe());
  expect(pipe.transform({ changed: 2, unchanged: 0, skipped: 0, failed: 0, unknown: 0 })).toBe(
    '2 changed.',
  );
  expect(pipe.transform({ failed: 1, skipped: 1, changed: 2 })).toBe(
    '2 changed, 1 skipped, 1 failed.',
  );
  expect(pipe.transform({ unknown: 1, failed: 1, skipped: 1, unchanged: 1, changed: 1 })).toBe(
    '1 changed, 1 unchanged, 1 skipped, 1 failed, 1 unknown.',
  );
  expect(pipe.transform({ changed: 0, skipped: 2 })).toBe('Nothing changed: 2 skipped.');
  expect(pipe.transform({ unchanged: 1, unknown: 1 })).toBe(
    'Nothing changed: 1 unchanged, 1 unknown.',
  );
  expect(pipe.transform({ changed: 0, skipped: 0 })).toBe('Nothing changed.');
  expect(pipe.transform({ changed: 0, skipped: 2 }, 'published')).toBe('0 published, 2 skipped.');
  expect(pipe.transform({ changed: 2, skipped: 1 }, 'published')).toBe('2 published, 1 skipped.');
  expect(pipe.transform({ changed: 1 }, 'queued')).toBe('1 queued.');
  expect(pipe.transform({ ok: 2, unchanged: 0, failed: 1 }, 'done')).toBe('2 done, 1 failed.');
});

it.each([
  { counts: { ok: 2 }, expected: '2 changed.' },
  { counts: { changed: 1, ok: 9, failed: 1 }, expected: '1 changed, 1 failed.' },
  { counts: { changed: 0, ok: 9 }, expected: 'Nothing changed.' },
  { counts: { changed: 0, ok: 9, skipped: 2 }, expected: 'Nothing changed: 2 skipped.' },
])(
  'protects the precedence of changed over the legacy ok count ($expected)',
  async ({ counts, expected }) => {
    await language('en');
    const pipe = TestBed.runInInjectionContext(() => new AdminListResultPipe());
    expect(pipe.transform(Object.freeze(counts))).toBe(expected);
  },
);

it('names trash moves and restores in all seven languages with mixed results', async () => {
  const pipe = TestBed.runInInjectionContext(() => new AdminListResultPipe());
  const cases: readonly [Locale, string, string][] = [
    ['en', '2 moved to the trash.', '2 restored as drafts, 1 skipped.'],
    ['de', '2 in den Papierkorb verschoben.', '2 als Entwürfe wiederhergestellt, 1 übersprungen.'],
    ['pl', '2 przeniesione do kosza.', '2 przywrócone jako szkice, 1 pominięty.'],
    ['fr', '2 déplacés dans la corbeille.', '2 restaurés comme brouillons, 1 ignoré.'],
    ['es', '2 movidos a la papelera.', '2 restaurados como borradores, 1 omitido.'],
    ['nl', '2 naar de prullenbak verplaatst.', '2 als concepten hersteld, 1 overgeslagen.'],
    ['it', '2 spostati nel cestino.', '2 ripristinati come bozze, 1 ignorato.'],
  ];
  for (const [locale, moved, restored] of cases) {
    await language(locale);
    expect(pipe.transform({ changed: 2 }, 'moved')).toBe(moved);
    expect(pipe.transform({ changed: 2, skipped: 1 }, 'restored')).toBe(restored);
  }
});

it('names posts in mixed results in each language, including Polish few and many', async () => {
  const pipe = TestBed.runInInjectionContext(() => new AdminListResultPipe());
  const cases: readonly [Locale, string, string][] = [
    ['en', 'post', 'posts'],
    ['de', 'Beitrag', 'Beiträge'],
    ['fr', 'article', 'articles'],
    ['es', 'entrada', 'entradas'],
    ['it', 'articolo', 'articoli'],
    ['nl', 'artikel', 'artikelen'],
    ['pl', 'wpis', 'wpisy'],
  ];
  for (const [locale, one, several] of cases) {
    await language(locale);
    for (const label of [
      'postsMoved',
      'postsRestored',
      'postsWithdrawn',
      'postsDeleted',
    ] as const) {
      expect(pipe.transform({ changed: 1 }, label)).toContain('1 ' + one + ' ');
      expect(pipe.transform({ changed: 2, skipped: 1 }, label)).toContain('2 ' + several + ' ');
      if (locale === 'pl') expect(pipe.transform({ changed: 5 }, label)).toContain('5 wpisów ');
    }
  }
});

it('uses the active language and its singular and plural categories without recreating the pipe', async () => {
  const pipe = TestBed.runInInjectionContext(() => new AdminListResultPipe());
  const cases: readonly [Locale, readonly string[], string][] = [
    ['en', ['1 changed.', '2 changed.', '5 changed.'], 'Nothing changed: 2 skipped.'],
    ['de', ['1 geändert.', '2 geändert.', '5 geändert.'], 'Nichts geändert: 2 übersprungen.'],
    ['fr', ['1 modifié.', '2 modifiés.', '5 modifiés.'], 'Aucune modification : 2 ignorés.'],
    ['es', ['1 modificado.', '2 modificados.', '5 modificados.'], 'Sin cambios: 2 omitidos.'],
    ['it', ['1 modificato.', '2 modificati.', '5 modificati.'], 'Nessuna modifica: 2 ignorati.'],
    ['nl', ['1 gewijzigd.', '2 gewijzigd.', '5 gewijzigd.'], 'Niets gewijzigd: 2 overgeslagen.'],
    ['pl', ['1 zmieniony.', '2 zmienione.', '5 zmienionych.'], 'Nic nie zmieniono: 2 pominięte.'],
  ];
  for (const [locale, changed, skipped] of cases) {
    await language(locale);
    expect([1, 2, 5].map(count => pipe.transform({ changed: count }))).toEqual(changed);
    expect(pipe.transform({ skipped: 2 })).toBe(skipped);
  }
});

it('names permanent deletion in every language and Polish count category', async () => {
  const pipe = TestBed.runInInjectionContext(() => new AdminListResultPipe());
  const cases: readonly [Locale, string][] = [
    ['en', '3 permanently deleted.'],
    ['de', '3 endgültig gelöscht.'],
    ['pl', '3 trwale usunięte.'],
    ['fr', '3 supprimés définitivement.'],
    ['es', '3 eliminados permanentemente.'],
    ['nl', '3 definitief verwijderd.'],
    ['it', '3 eliminati definitivamente.'],
  ];
  for (const [locale, expected] of cases) {
    await language(locale);
    expect(pipe.transform({ changed: 3 }, 'deleted')).toBe(expected);
  }
  await language('pl');
  expect(pipe.transform({ changed: 1 }, 'deleted')).toBe('1 trwale usunięta.');
  expect(pipe.transform({ changed: 5 }, 'deleted')).toBe('5 trwale usuniętych.');
});
