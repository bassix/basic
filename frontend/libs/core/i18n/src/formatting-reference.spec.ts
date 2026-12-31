import { formattingReferencePath } from './formatting-reference';
import { SUPPORTED_LOCALES } from './locales';

it.each(SUPPORTED_LOCALES)('links to the style guide formatting page in %s', locale => {
  expect(formattingReferencePath(locale)).toBe(`/${locale}/styleguide/content-formatting`);
});
