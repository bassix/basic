import { type EditorContent, type EditorPageContent, type PageBlock } from '@basic/api';

import {
  changedContent,
  contentChange,
  contentFingerprint,
  editorAddress,
  loadContent,
  moveContent,
  pageTranslationChange,
  translationModel,
  type WorkingContent,
  workingContent,
} from './editor-data';

const block: PageBlock = {
  type: 'text',
  version: 1,
  shared: {},
  translations: { en: { body: 'Original' } },
  omittedIn: [],
};
const summary: EditorPageContent = {
  contentId: '019b204b-5d45-7430-8288-41ae6e3b165f',
  name: 'Shared',
  type: 'section',
  version: 3,
  blockTypes: ['text'],
  position: 0,
  trashed: false,
  languages: [],
  usedOn: [],
  usedOnCount: 2,
};
const content: EditorContent = {
  id: summary.contentId,
  version: 4,
  name: 'Loaded section',
  type: 'section',
  blockTypes: ['text'],
  trashed: false,
  languages: [],
  usedOn: [],
  usedOnCount: 5,
  blocks: [block],
};

describe('the page editor working copy', () => {
  it('keeps an eyebrow on save while excluding computed address fields', () => {
    const saved = pageTranslationChange({
      ...translationModel([]).en,
      eyebrow: 'Journal',
      teaserCaption: 'The coast',
      path: '/en/news',
      parentPath: '/en',
      formerPaths: ['/en/old-news'],
    });
    expect(saved.eyebrow).toBe('Journal');
    expect(saved.teaserCaption).toBe('The coast');
    expect(saved.locale).toBe('en');
    expect(saved).not.toHaveProperty('path');
    expect(saved).not.toHaveProperty('parentPath');
    expect(saved).not.toHaveProperty('formerPaths');
  });
  it('keeps an unopened or unchanged content as a reference, without a versioned write', () => {
    const row = workingContent(summary);
    expect(contentChange(row)).toEqual({ contentId: summary.contentId });
    expect(
      changedContent({
        ...row,
        blocks: [block],
        baseline: contentFingerprint(summary.name, [block]),
      }),
    ).toBe(false);
  });

  it('writes a changed shared content with its version and the exact local blocks', () => {
    const row = {
      ...workingContent(summary),
      blocks: [block],
      baseline: contentFingerprint(summary.name, [block]),
      name: 'Changed',
    };
    expect(contentChange(row)).toEqual({
      contentId: summary.contentId,
      version: 3,
      name: 'Changed',
      blocks: [block],
    });
  });

  it('loads server content without changing working identity or either input', () => {
    const row: WorkingContent = {
      ...workingContent(summary),
      key: 'local-section',
      position: 7,
      attached: true,
    };
    const originalRow = JSON.stringify(row);
    const originalContent = JSON.stringify(content);
    const loaded = loadContent(row, content);

    expect(loaded.key).toBe('local-section');
    expect(loaded.position).toBe(7);
    expect(loaded.attached).toBe(true);
    expect(loaded.contentId).toBe(content.id);
    expect(loaded.version).toBe(content.version);
    expect(loaded.name).toBe(content.name);
    expect(loaded.blocks).toEqual(content.blocks);
    expect(loaded.usedOnCount).toBe(content.usedOnCount);
    expect(loaded.baseline).toBe(contentFingerprint(content.name, content.blocks));
    expect(changedContent(loaded)).toBe(false);
    expect(contentChange(loaded)).toEqual({ contentId: content.id });
    expect(JSON.stringify(row)).toBe(originalRow);
    expect(JSON.stringify(content)).toBe(originalContent);
  });

  it('detects block edits and becomes unchanged again when the original blocks return', () => {
    const loaded = loadContent(workingContent(summary), content);
    const edited: WorkingContent = {
      ...loaded,
      blocks: [{ ...block, translations: { ...block.translations, en: { body: 'Edited' } } }],
    };
    expect(edited.name).toBe(loaded.name);
    expect(changedContent(edited)).toBe(true);
    const restored = { ...edited, blocks: loaded.blocks };
    expect(restored.name).toBe(loaded.name);
    expect(changedContent(restored)).toBe(false);
  });

  it.each<{ label: string; blocks: readonly PageBlock[] | null }>([
    { label: 'unloaded', blocks: null },
    { label: 'populated', blocks: [block] },
  ])('represents a new $label local section without writing an original content', ({ blocks }) => {
    const row: WorkingContent = {
      ...workingContent(summary),
      key: 'new-section',
      mode: 'new',
      name: 'New section',
      blocks,
    };
    const change = contentChange(row);
    expect(changedContent(row)).toBe(true);
    expect(change).toEqual({ new: { name: 'New section', type: 'section', blocks: blocks ?? [] } });
    expect(change).not.toHaveProperty('contentId');
    expect(change).not.toHaveProperty('version');
    expect(change).not.toHaveProperty('copyOf');
  });

  it('preserves a copy mode and stable key when loading its original content', () => {
    const row: WorkingContent = {
      ...workingContent(summary),
      key: 'local-copy',
      mode: 'copy',
    };
    const loaded = loadContent(row, content);
    expect(loaded.mode).toBe('copy');
    expect(loaded.key).toBe('local-copy');
    expect(changedContent(loaded)).toBe(true);
  });

  it('copies local unsaved changes without sending a write to the shared original', () => {
    const row = {
      ...workingContent(summary),
      mode: 'copy' as const,
      name: 'Local copy',
      blocks: [block],
    };
    expect(contentChange(row)).toEqual({
      copyOf: summary.contentId,
      name: 'Local copy',
      blocks: [block],
    });
    expect(summary.name).toBe('Shared');
  });

  it('keeps source IDs after reordering and strips only local IDs on a section copy', () => {
    const source = { ...block, id: 'source' };
    const row = loadContent(workingContent(summary), { ...content, blocks: [source] });
    expect(
      contentChange({ ...row, mode: 'copy', blocks: [{ ...block, id: 'local' }, source] }),
    ).toEqual({
      copyOf: content.id,
      name: content.name,
      blocks: [block, source],
    });
  });

  it('moves by stable keys and keeps dense positions and out-of-range operations unchanged', () => {
    const one = workingContent(summary);
    const two = { ...one, key: 'second', contentId: 'second', position: 1 };
    const moved = moveContent([one, two], 'second', -1);
    expect(moved.map(row => [row.key, row.position])).toEqual([
      ['second', 0],
      [one.key, 1],
    ]);
    expect(moveContent(moved, 'second', -1)).toBe(moved);
  });

  it.each([
    ['/en/services/', 'consulting', false, '/en/services/consulting'],
    ['/en/services', 'consulting', false, '/en/services/consulting'],
    ['/en/', '', true, '/en'],
    ['', 'consulting', false, '/en/consulting'],
  ])(
    'previews the real full parent path %s without duplicating the locale',
    (parentPath, slug, home, expected) => {
      expect(editorAddress({ ...translationModel([]).en, parentPath }, home, slug)).toBe(expected);
    },
  );

  it('does not invent a translation or publication while preparing the seven language tabs', () => {
    const model = translationModel([]);
    expect(Object.keys(model)).toHaveLength(7);
    expect(model.fr).toEqual({
      locale: 'fr',
      title: '',
      slug: '',
      slugAutomatic: true,
      excerpt: '',
      seoTitle: '',
      metaDescription: '',
      noindex: false,
      nofollow: false,
    });
  });
});
