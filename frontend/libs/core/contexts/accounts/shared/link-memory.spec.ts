import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { LinkMemory } from './link-memory';

beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

it.each([
  ['same task, newer token', 'reset', 'newer-token'],
  ['another task, same token', 'confirm', 'old-token'],
])('keeps %s when an older operation clears its entry', (_label, purpose, token) => {
  const memory = TestBed.inject(LinkMemory);
  memory.read('reset', 'old-token');
  memory.read(purpose, token);
  memory.clear('reset', 'old-token');
  expect(memory.read(purpose, '')).toBe(token);
});

it('clears only the matching task and token', () => {
  const memory = TestBed.inject(LinkMemory);
  memory.read('reset', 'old-token');
  memory.clear('reset', 'old-token');
  expect(memory.read('reset', '')).toBe('');
});
