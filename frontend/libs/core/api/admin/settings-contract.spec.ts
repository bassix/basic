import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SETTINGS_AREAS, type SettingsArea } from '../../contexts/website/api/admin/settings';
import { FAKE_SETTINGS } from '../fake';

interface Schema {
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly additionalProperties?: Schema | boolean;
}

const SCHEMAS: Readonly<Record<SettingsArea, string>> = {
  identity: 'SettingsIdentity',
  security: 'SettingsSecurity',
  content: 'SettingsContent',
};

/** The dotted paths of the leaves of a schema: an object with `properties` is a group, everything else a field. */
function schemaPaths(schema: Schema, prefix = ''): string[] {
  return Object.entries(schema.properties ?? {}).flatMap(([key, child]) =>
    child.properties ? schemaPaths(child, `${prefix}${key}.`) : [`${prefix}${key}`],
  );
}

/** Fixed objects are groups; dictionaries, lists, scalars and null are fields of the API contract. */
function valuePaths(value: object, schema: Schema | undefined, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    const definition = schema?.properties?.[key];
    const dictionary =
      definition?.additionalProperties !== undefined && definition.additionalProperties !== false;
    return child !== null && typeof child === 'object' && !Array.isArray(child) && !dictionary
      ? valuePaths(child, definition, `${prefix}${key}.`)
      : [`${prefix}${key}`];
  });
}

describe('settings contract (R-12-10)', () => {
  const openapi = JSON.parse(
    readFileSync(
      join(__dirname, '..', '..', '..', '..', '..', 'docs', 'api', 'openapi.json'),
      'utf8',
    ),
  ) as { components: { schemas: Record<string, Schema> } };

  it.each(SETTINGS_AREAS)('knows exactly the fields of the %s area of the API', area => {
    const schema = openapi.components.schemas[SCHEMAS[area]];
    if (schema === undefined) {
      throw new Error('Missing schema: ' + SCHEMAS[area]);
    }
    expect(schemaPaths(schema).sort()).toEqual(valuePaths(FAKE_SETTINGS[area], schema).sort());
  });
});
