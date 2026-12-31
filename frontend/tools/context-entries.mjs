// Only these named exports are public between contexts. Keys follow @basic/contexts/.
// The signed-in operator and permission checks are platform services for every context.
export const published = new Map([
  ['accounts/admin/auth', ['AdminSession', 'adminAuthInterceptor']],
  [
    'accounts/api',
    [
      'AdminMe',
      'SetPasswordRequest',
      'HttpUsersAdminApi',
      'StaffAccount',
      'StaffAccountPage',
      'StaffPageQuery',
    ],
  ],
  ['accounts/confirmation', ['EmailConfirmContent', 'EmailConfirmFlow']],
  ['accounts/session', ['ACCOUNT_SECTIONS', 'accountPage', 'ProfileEditing']],
  [
    'accounts/shared',
    [
      'accountEntries',
      'AuthFormToken',
      'AuthFormTrap',
      'clearRefusedPassword',
      'PasswordConfirmation',
      'PasswordConfirmationDialog',
      'passwordErrorKey',
      'PASSWORD_MAX',
      'PASSWORD_MIN',
      'passwordLength',
      'PUBLIC_PASSWORD_ENTRY',
      'safeReturnTo',
      'SetPasswordFlow',
      'SignedInDevices',
    ],
  ],
  [
    'accounts/forms',
    [
      'AccountConfirm',
      'accountActionLabel',
      'AccountDetails',
      'loadAccountDetails',
      'afterAnswer',
      'focusResult',
      'LinkMemory',
    ],
  ],
  ['blog/metadata', ['blogModule']],
  ['comments', ['Comments']],
  ['contact', ['loadContactPage']],
  ['customers/record-customer', ['RecordCustomer']],
  [
    'content/api',
    [
      'AdminLanguageState',
      'contentPageView',
      'PageBlock',
      'PageContentChange',
      'PageDetail',
      'PageSummary',
      'PageTranslation',
      'PreviewBlock',
      'PublicationCheck',
      'PublicPostTag',
      'PublicTeaserMedia',
      'ReleaseMedia',
    ],
  ],
  [
    'content/blocks',
    [
      'BlockEditor',
      'BlockErrors',
      'BlockExamples',
      'blockErrors',
      'blockPayload',
      'BlogBodyEditor',
      'errorLocale',
      'LIST_ERROR',
      'newBlock',
      'PageChoice',
    ],
  ],
  ['content/body-blocks', ['insertBodyBlock', 'insertBodyText']],
  ['content/list', ['blockSummary', 'PageCreateDialog']],
  [
    'content/publication',
    [
      'BlogCategoryChoices',
      'blogSlug',
      'BlogTagInput',
      'LanguagePublishResult',
      'LanguageStrip',
      'laterBlockNotice',
      'publicationDateLabel',
      'publicationTime',
      'publicationTimestamp',
      'unpublished',
      'visibilityBoundary',
      'publicationReferences',
      'PublishDialog',
      'publicationFailureReason',
      'invalidTaxonomyLocale',
      'taxonomyChange',
      'taxonomyDestinations',
      'taxonomyModel',
      'taxonomyName',
      'taxonomyPathName',
      'taxonomySiblingOrder',
      'taxonomyTree',
      'VisibilityPeriod',
    ],
  ],
  [
    'email',
    [
      'CampaignRecipientEntry',
      'CampaignRecipientQuery',
      'CampaignRecipientRead',
      'CampaignRecipientReport',
      'CampaignRecipientSending',
      'recipientBlob',
      'recipientParams',
      'MailState',
      'OUTBOX_INSPECTOR',
      'OutboxInspector',
    ],
  ],
  [
    'media',
    [
      'MediaAsset',
      'MediaDetail',
      'mediaDocumentLink',
      'mediaLabel',
      'mediaSelectionText',
      'MediaPicker',
      'mediaSourceSet',
      'mediaThumbnail',
    ],
  ],
  ['newsletter', ['NewsletterSection']],
  ['website', ['localizedRoutes', 'slugOfLanguage']],
  ['website/admin/site', ['AdminSite', 'SITE_NAME_FALLBACK']],
]);

// #2425: only fake API implementations can compose other contexts’ fakes.
export const fakeApi = /^[^/]+\/api\/fake\//;

// Frozen migration inventory. Each group shares an issue and reason. Rows pin the
// consumer, original module specifier and imported symbols, including in specs.
export const exceptions = [
  {
    issue: '#2062',
    reason: 'Blog editing and previews share Page blocks and publication data',
    imports: [
      [
        'blog/admin/blog/admin-blog-editor.ts',
        '@basic/contexts/content/admin/content',
        'ContentPlacements',
      ],
      [
        'blog/admin/blog/admin-blog-editor.ts',
        '@basic/contexts/content/list-data',
        'CONTENT_STATE_TONES contentParams contentView',
      ],
      [
        'blog/admin/blog/admin-blog-taxonomy.ts',
        '@basic/contexts/content/admin/structure',
        'RootLabelDialog rootLabelsModel',
      ],
    ],
  },
  {
    issue: '#2062',
    reason: 'The Content body editor uses the legal Markdown editor',
    imports: [
      [
        'content/admin/blocks/body-editor/body-editor.ts',
        '@basic/contexts/website/admin/legal',
        'MarkdownEditor',
      ],
    ],
  },
  {
    issue: '#2062',
    reason: 'Managed page specs use the Comments implementation',
    imports: [['blog/public/managed-page.spec.ts', '../../comments/public', 'Comments']],
  },
  {
    issue: '#2062',
    reason: 'Pages share Blog editors and routes',
    imports: [
      [
        'content/admin/content/content.spec.ts',
        '@basic/contexts/blog/admin/blog',
        'AdminBlogEditor',
      ],
      [
        'content/admin/page-editor.routes.ts',
        '@basic/contexts/blog/admin/blog',
        'lazy:AdminBlogEditor',
      ],
    ],
  },
  {
    issue: '#2062',
    reason:
      "Content edits posts and taxonomy terms through Blog's API until the content-engine decision",
    imports: [
      [
        'content/admin/content-editor/admin-page-editor/admin-page-editor.spec.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm BlogTaxonomyApi',
      ],
      [
        'content/admin/content-editor/admin-page-editor/admin-page-editor.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm BlogTaxonomyApi',
      ],
      [
        'content/admin/content/content.spec.ts',
        '@basic/contexts/blog/api',
        'AdminBlogPost AdminBlogTermDetail BlogAdminApi BlogTaxonomyApi',
      ],
      [
        'content/admin/content/content.ts',
        '@basic/contexts/blog/api',
        'BlogAdminApi BlogTaxonomyApi',
      ],
      [
        'content/admin/publication/blog-category-choices/blog-category-choices.spec.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm',
      ],
      [
        'content/admin/publication/blog-category-choices/blog-category-choices.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm',
      ],
      [
        'content/admin/publication/blog-tag-input/blog-tag-input.spec.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm',
      ],
      [
        'content/admin/publication/blog-tag-input/blog-tag-input.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm',
      ],
      [
        'content/admin/publication/tag-input-data.spec.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm',
      ],
      ['content/admin/publication/tag-input-data.ts', '@basic/contexts/blog/api', 'AdminBlogTerm'],
      [
        'content/admin/publication/taxonomy-data.spec.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm',
      ],
      [
        'content/admin/publication/taxonomy-data.ts',
        '@basic/contexts/blog/api',
        'AdminBlogTerm BlogTaxonomyKind BlogTermChange',
      ],
    ],
  },
  {
    issue: '#2062',
    reason: 'The editor fake builds a public site response',
    imports: [['content/api/fake/fake-editor-pages.ts', '../../../website/api/site', 'SitePublic']],
  },
  {
    issue: '#2062',
    reason: 'Campaign delivery uses outbox data and mail status helpers',
    imports: [
      [
        'newsletter/admin/campaign-recipients/campaign-recipients.ts',
        '@basic/contexts/email',
        'addressParts failureReason SENDING_TONES',
      ],
      ['newsletter/admin/newsletter-campaign-editor.ts', '@basic/contexts/email', 'failureReason'],
      [
        'newsletter/admin/newsletter-settings/newsletter-settings.ts',
        '@basic/contexts/email',
        'newsletterSignUp',
      ],
      [
        'newsletter/api/campaign-recipients.spec.ts',
        '../../email/api/outbox',
        'HttpOutboxApi OutboxApi',
      ],
      ['newsletter/api/campaign-recipients.ts', '../../email/api/outbox', 'OutboxApi'],
    ],
  },
  {
    issue: '#2062',
    reason: 'Campaign editing embeds the legal Markdown editor',
    imports: [
      [
        'newsletter/admin/newsletter-campaign-editor.ts',
        '@basic/contexts/website/admin/legal',
        'MarkdownEditor',
      ],
    ],
  },
];
