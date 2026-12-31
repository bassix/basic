import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ProjectModuleDescriptor } from '@basic/features/admin-layout/project-modules';
import { PROJECT_ADMIN_MODULES } from '@project/admin';

interface ManifestEntry {
  readonly actions?: readonly string[];
  readonly services?: readonly string[] | Readonly<Record<string, unknown>>;
  readonly settings?: unknown;
  readonly public_route?: string;
}

function checkServices(
  names: ProjectModuleDescriptor['services'],
  services: ManifestEntry['services'],
): void {
  if (Array.isArray(services) || names?.length)
    expect(names ?? []).toEqual(Array.isArray(services) ? services : Object.keys(services ?? {}));
}

it('requires matching descriptor names for a service list', () => {
  checkServices(['archive'], ['archive']);
  expect(() => checkServices(undefined, ['archive'])).toThrow();
  expect(() => checkServices(['archive'], undefined)).toThrow();
});

it('compares descriptor names with mapping keys when the descriptor names services', () => {
  const services = { archive: { kind: 'external', provider: 'own' } };
  checkServices(['archive'], services);
  checkServices(undefined, services);
  checkServices([], services);
  expect(() => checkServices(['other'], services)).toThrow();
});

function check(descriptor: ProjectModuleDescriptor, entry: ManifestEntry): void {
  checkServices(descriptor.services, entry.services);
  expect(descriptor.settings?.schema).toEqual(entry.settings);
  expect(descriptor.publicRoute).toBe(entry.public_route);
  for (const page of descriptor.pages) expect(entry.actions).toContain(page.permission);
  if (descriptor.dashboardTile)
    expect(entry.actions).toContain(descriptor.dashboardTile.permission);
}

it('keeps build-out permissions, services, settings and public availability in sync', () => {
  const yaml = jest.requireActual<{
    load(source: string): { modules?: Record<string, ManifestEntry> } | null;
  }>('js-yaml');
  const path = join(__dirname, '../../../../../backend/config/project/modules.yaml');
  const source = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const modules = yaml.load(source)?.modules ?? {};
  const names = PROJECT_ADMIN_MODULES.map(module => 'project_' + module.name);
  expect(new Set(names).size).toBe(names.length);
  for (const descriptor of PROJECT_ADMIN_MODULES) {
    const entry = modules[`project_${descriptor.name}`];
    expect(entry).toBeDefined();
    if (entry) check(descriptor, entry);
  }
  for (const [id, entry] of Object.entries(modules)) {
    if (
      id.startsWith('project_') &&
      (entry.settings ||
        (Array.isArray(entry.services) && entry.services.length) ||
        entry.public_route)
    )
      expect(names).toContain(id);
  }
});
