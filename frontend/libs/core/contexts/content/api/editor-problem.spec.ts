import { editorProblem } from './editor-problem';

describe('the editor conflict projection', () => {
  it('keeps only bounded localized address changes, including an explicitly withdrawn address', () => {
    expect(
      editorProblem({
        code: 'paths_change',
        secret: 'discard',
        paths: [
          { locale: 'en', from: 'before', to: 'after', internal: 'discard' },
          { locale: 'de', from: 'bisher', to: null },
        ],
      }),
    ).toEqual({
      conflicts: [],
      paths: [
        { locale: 'en', from: 'before', to: 'after' },
        { locale: 'de', from: 'bisher', to: null },
      ],
    });
    expect(
      editorProblem({ code: 'paths_change', paths: [{ locale: 'zz', from: 'a', to: 'b' }] }),
    ).toBeUndefined();
    expect(
      editorProblem({ code: 'paths_change', paths: [{ locale: 'en', from: 'a', to: 1 }] }),
    ).toBeUndefined();
    expect(
      editorProblem({
        code: 'paths_change',
        paths: [{ locale: 'en', from: 'a'.repeat(16385), to: null }],
      }),
    ).toBeUndefined();
  });
  it('accepts only versioned page/content conflicts without retaining arbitrary metadata', () => {
    expect(
      editorProblem({
        code: 'version_conflict',
        secret: 'never-copy',
        conflicts: [
          {
            scope: 'content',
            contentId: '019b204b-5d45-7430-8288-41ae6e3b165f',
            currentVersion: 4,
            name: 'private',
          },
          { scope: 'page', currentVersion: 2 },
          { scope: 'content', contentId: '../invalid', currentVersion: 1 },
        ],
      }),
    ).toEqual({
      conflicts: [
        { scope: 'content', contentId: '019b204b-5d45-7430-8288-41ae6e3b165f', currentVersion: 4 },
        { scope: 'page', currentVersion: 2 },
      ],
    });
  });

  it('keeps a finite locale-specific collision and refuses malformed conflict metadata', () => {
    const collision = {
      locale: 'de',
      path: 'services',
      pageId: '019b204b-5d45-7430-8288-41ae6e3b165f',
      pageTitle: 'Services',
    };
    expect(editorProblem({ code: 'route_collision', title: 'Conflict', ...collision })).toEqual({
      conflicts: [],
      collision: {
        locale: collision.locale,
        path: collision.path,
        pageId: collision.pageId,
        title: collision.pageTitle,
      },
    });
    expect(
      editorProblem({ code: 'route_collision', ...collision, pageTitle: 'x'.repeat(201) }),
    ).toBeUndefined();
    expect(editorProblem({ code: 'route_collision', ...collision, locale: 'zz' })).toBeUndefined();
  });
});
