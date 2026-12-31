import { TestBed } from '@angular/core/testing';
import { ModuleState } from '@basic/api';

import { type AdminModuleDescriptor, type AdminModuleEntry } from './admin-modules';
import { entriesOf, navigationOf } from './admin-page';

function entry(route: string, module?: string): AdminModuleEntry {
  return { title: route, route, ...(module === undefined ? {} : { module }) };
}

function home(
  id: string,
  module: string | undefined,
  entries: readonly [AdminModuleEntry, ...AdminModuleEntry[]],
): AdminModuleDescriptor {
  return {
    id,
    label: id,
    icon: 'mail',
    slot: 'work',
    order: 10,
    ...(module === undefined ? {} : { module }),
    entries,
  };
}

describe('navigationOf and the module switches', () => {
  it('leaves no trace of a module that is off and brings it back when it is switched on', () => {
    const homes = [
      home('contact', 'contact', [entry('/contact', 'contact')]),
      home('newsletter', 'newsletter', [entry('/newsletter', 'newsletter')]),
      home('content', undefined, [entry('/content'), entry('/blog', 'blog')]),
    ];
    const modules = TestBed.inject(ModuleState);
    const hrefs = (): string[] =>
      entriesOf(
        navigationOf(
          homes,
          () => true,
          module => modules.active(module),
        ),
      ).map(shown => shown.href);

    modules.adopt([]);
    expect(hrefs()).toEqual(['/content']);
    modules.adopt(['newsletter']);
    expect(hrefs()).toEqual(['/newsletter', '/content']);
    modules.adopt(['newsletter', 'blog']);
    expect(hrefs()).toEqual(['/newsletter', '/content', '/blog']);
    modules.adopt([]);
    expect(hrefs()).toEqual(['/content']);
  });

  it('shows a home without entries only while its page is permitted and its module is on', () => {
    const profile: AdminModuleDescriptor = {
      id: 'profile',
      label: 'profile',
      icon: 'mail',
      slot: 'work',
      order: 10,
      opens: { title: 'profile', route: '/profile', permission: 'me.update' },
    };

    expect(navigationOf([profile], () => false)).toEqual([]);
    expect(entriesOf(navigationOf([profile], permission => permission === 'me.update'))).toEqual([
      expect.objectContaining({ href: '/profile' }),
    ]);
  });
});
