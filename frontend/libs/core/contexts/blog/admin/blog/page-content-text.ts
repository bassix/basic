/** Operator names follow Pages while the existing content contract stays unchanged. */
export function pageContentText(key: string, pages: boolean): string {
  const suffix = key.startsWith('admin.blog.') ? key.slice('admin.blog.'.length) : '';
  if (suffix === 'saved' || suffix === 'notFound') return 'admin.pages.editor.' + suffix;
  return pages &&
    [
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
    ].includes(suffix)
    ? 'admin.pages.editor.' + suffix
    : key;
}
