import { headingSlug } from './heading-slug';

describe('headingSlug', () => {
  it('keeps Unicode letters, combining marks, numbers and anchor separators', () => {
    expect(headingSlug('  MÓDULOS:\t  Cafe\u0301_2-a!  ')).toBe('módulos-cafe\u0301_2-a');
  });
});
