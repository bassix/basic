import { readFileSync } from 'node:fs';
import { join } from 'node:path';

it.each([
  ['de', 'Kein Alternativtext in dieser Sprache. Ergänzen Sie ihn in der Medienbibliothek.'],
  ['en', 'No alt text in this language. Add it in the media library.'],
  ['fr', 'Aucun texte alternatif dans cette langue. Ajoutez-le dans la médiathèque.'],
  ['es', 'No hay texto alternativo en este idioma. Añádalo en la biblioteca de medios.'],
  ['it', 'Nessun testo alternativo in questa lingua. Lo aggiunga nella libreria multimediale.'],
  ['nl', 'Geen alternatieve tekst in deze taal. U kunt die toevoegen in de mediabibliotheek.'],
  ['pl', 'Brak tekstu alternatywnego w tym języku. Proszę go dodać w bibliotece mediów.'],
])('uses the formal teaser alt-text hint in %s', (locale, expected) => {
  const catalog = JSON.parse(readFileSync(join(__dirname, '..', locale, 'admin.json'), 'utf8')) as {
    blog: { teaser: { noAlt: string } };
  };
  expect(catalog.blog.teaser.noAlt).toBe(expected);
});
