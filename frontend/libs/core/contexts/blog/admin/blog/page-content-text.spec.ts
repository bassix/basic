import { pageContentText } from './page-content-text';

describe('page content text mapper', () => {
  it.each([
    'content',
    'excerpt',
    'excerptHint',
    'image',
    'noImage',
    'teaser.where',
    'publishedNotice',
    'withdrawn',
    'confirmDelete',
    'confirmPublish',
    'confirmWithdraw',
    'liveWarning',
    'postPublicationHint',
    'publicationLiveHint',
    'invalidDate',
    'confirmSchedule',
    'scheduledNotice',
    'confirmCancelSchedule',
    'scheduleCancelled',
    'create',
    'edit',
    'search',
    'empty',
    'pages',
    'back',
  ])('maps the %s suffix to the Pages editor key only in Pages mode', suffix => {
    expect(pageContentText(`admin.blog.${suffix}`, true)).toBe(`admin.pages.editor.${suffix}`);
    expect(pageContentText(`admin.blog.${suffix}`, false)).toBe(`admin.blog.${suffix}`);
  });

  it.each(['saved', 'notFound'])('maps %s to the Pages editor key in both modes', suffix => {
    expect(pageContentText(`admin.blog.${suffix}`, true)).toBe(`admin.pages.editor.${suffix}`);
    expect(pageContentText(`admin.blog.${suffix}`, false)).toBe(`admin.pages.editor.${suffix}`);
  });

  it.each([
    'admin.blog.unknown',
    'admin.blog.content.extra',
    'other.admin.blog.content',
    'admin.pages.editor.content',
  ])('passes %s through unchanged in both modes', key => {
    expect(pageContentText(key, true)).toBe(key);
    expect(pageContentText(key, false)).toBe(key);
  });

  it('passes the empty string through unchanged in both modes', () => {
    expect(pageContentText('', true)).toBe('');
    expect(pageContentText('', false)).toBe('');
  });
});
