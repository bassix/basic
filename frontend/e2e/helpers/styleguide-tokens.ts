import type tokenData from '../../libs/project/basics-generated/styleguide-data.json';

/** Report jobs list the guide without generated tokens; only executing its assertions needs the data. */
export async function styleguideTokens(): Promise<typeof tokenData> {
  const { default: data } = await import(
    '../../libs/project/basics-generated/styleguide-data.json',
    { with: { type: 'json' } }
  );
  return data;
}
