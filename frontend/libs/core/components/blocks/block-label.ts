import { type TranslocoService } from '@jsverse/transloco';

import { type BlockRegistry } from './block-registry';

/** Core names keep their catalogue keys; an unlabelled project type stays recognisable by its id. */
export function blockTypeLabel(
  type: string,
  registry: BlockRegistry,
  text: TranslocoService,
): string {
  const key = registry.labels(type).labelKey ?? `admin.blocks.types.${type}`;
  return typeof text.getTranslation(text.activeLang())[key] === 'string'
    ? text.translate<string>(key)
    : type;
}

export function blockTypeDescription(
  type: string,
  registry: BlockRegistry,
  text: TranslocoService,
): string | undefined {
  const key = registry.labels(type).descriptionKey;
  return key !== undefined && typeof text.getTranslation(text.activeLang())[key] === 'string'
    ? text.translate<string>(key)
    : undefined;
}
