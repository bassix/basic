import { BUILD_OUT_SECTIONS } from './build-outs/build-out-sections';

/** A section of a style guide page: its id (the anchor) and the key of its heading. */
export interface TocSection {
  readonly anchor: string;
  readonly titleKey: string;
  /** Shared catalogue descriptions may live outside the style guide translation scope. */
  readonly whenKey?: string;
}

/**
 * A page of the style guide: its path below `/<lang>/styleguide` (empty for the overview), the key of its texts
 * (`styleguide.pages.<key>.title` and `.lead`), the page it belongs to in the navigation (the component groups belong
 * to Components) and its sections in the order of the page.
 */
export interface StyleguidePageEntry {
  readonly path: string;
  readonly key: string;
  readonly parent?: string;
  readonly sections: readonly TocSection[];
}

const section = (anchor: string, titleKey: string): TocSection => ({
  anchor,
  titleKey: `styleguide.${titleKey}.title`,
});
const basics = (anchor: string, key: string): TocSection => section(anchor, `sections.${key}`);
const admin = (key: string): TocSection => section(`admin-${key}`, `admin.${key}`);

/** Feature order shared by the content examples and their table of contents. */
export const CONTENT_FORMATTING_FEATURES = [
  'headings',
  'paragraphs',
  'emphasis',
  'links',
  'image',
  'unordered',
  'ordered',
  'tasks',
  'quote',
  'code',
  'table',
  'rule',
  'escaping',
] as const;

/**
 * The pages of the style guide, one per layer of plan/90-reference/93-design-system.md, one per component group and
 * Forms (a page of its own next to Components, because it is large), in the order of the navigation. Section ids are
 * unique across all pages: an address of the former one-page style guide (`/<lang>/styleguide#<id>`) leads to the
 * page that has the section now.
 */
export const STYLEGUIDE_PAGES: readonly StyleguidePageEntry[] = [
  { path: '', key: 'overview', sections: [] },
  {
    path: 'principles',
    key: 'principles',
    sections: [
      section('principles', 'principles.rules'),
      section('principles-checklist', 'principles.checklist'),
    ],
  },
  {
    path: 'basics',
    key: 'basics',
    sections: [
      basics('basics-color-roles', 'colorRoles'),
      basics('basics-color-palettes', 'colorPalettes'),
      basics('themes', 'themes'),
      section('brand', 'brand'),
      basics('basics-type-scale', 'typeScale'),
      basics('basics-typography', 'typography'),
      basics('basics-lists', 'lists'),
      basics('basics-spacing', 'spacing'),
      basics('basics-radius', 'radius'),
      basics('basics-elevation', 'elevation'),
      basics('basics-texture-glass', 'textureGlass'),
      basics('basics-focus-ring', 'focusRing'),
      basics('basics-motion', 'motion'),
      basics('basics-breakpoints', 'breakpoints'),
      section('actions-icons', 'actions.icons'),
      basics('basics-layers', 'layers'),
      basics('basics-quotes', 'quotes'),
    ],
  },
  {
    path: 'components',
    key: 'components',
    sections: [
      section('components-library', 'library'),
      basics('basics-own-component', 'ownComponent'),
    ],
  },
  {
    path: 'components/actions',
    key: 'actions',
    parent: 'components',
    sections: [
      section('actions-drag-handle', 'actions.handles'),
      section('actions', 'actions.buttons'),
      section('actions-links', 'actions.links'),
      section('actions-bar', 'actions.bar'),
    ],
  },
  {
    path: 'components/navigation',
    key: 'navigation',
    parent: 'components',
    sections: [
      section('navigation', 'navigation.site'),
      section('navigation-breadcrumbs', 'navigation.breadcrumbs'),
      section('navigation-pagination', 'navigation.pagination'),
      section('navigation-tabs', 'navigation.tabs'),
      section('navigation-accordion', 'navigation.accordion'),
      section('navigation-language', 'navigation.language'),
      section('navigation-header-menus', 'navigation.headerMenus'),
      section('navigation-skip', 'navigation.skip'),
      section('navigation-breadcrumbs-muted', 'navigation.breadcrumbsMuted'),
    ],
  },
  {
    path: 'components/feedback',
    key: 'feedback',
    parent: 'components',
    sections: [
      section('feedback', 'feedback.alerts'),
      section('feedback-loading', 'feedback.loading'),
      section('feedback-states', 'feedback.states'),
      section('overlays-toast', 'overlays.toast'),
      section('feedback-snackbar', 'overlays.snackbar'),
    ],
  },
  {
    path: 'components/overlays',
    key: 'overlays',
    parent: 'components',
    sections: [
      { anchor: 'overlays-cookie-notice', titleKey: 'consent.title', whenKey: 'consent.text' },
      section('overlays', 'overlays.dialog'),
      section('overlays-dialog-form', 'overlays.dialogForm'),
      section('overlays-drawer', 'overlays.drawer'),
      section('overlays-lightbox', 'overlays.lightbox'),
      section('overlays-tooltip', 'overlays.tooltip'),
      section('navigation-menu', 'navigation.menu'),
    ],
  },
  {
    path: 'components/media',
    key: 'media',
    parent: 'components',
    sections: [section('image-carousel', 'imageCarousel'), section('motion', 'motionScenes')],
  },
  {
    path: 'components/data',
    key: 'data',
    parent: 'components',
    sections: [
      section('display', 'display.cards'),
      section('display-post-cards', 'display.postCards'),
      section('display-table', 'display.table'),
      section('display-status', 'display.status'),
      section('display-format', 'display.format'),
      section('display-trend', 'display.trend'),
      section('display-rank', 'display.rank'),
      section('rich-text', 'richText'),
      section('content-page', 'contentPage'),
      section('content-page-cards-compact', 'contentPage.compactCards'),
      section('contact', 'contact'),
      section('content-page-compact', 'contentPage.compactHead'),
    ],
  },
  {
    path: 'content-formatting',
    key: 'formatting',
    sections: [
      section('content-formatting', 'formatting'),
      ...CONTENT_FORMATTING_FEATURES.map(id => ({
        anchor: 'content-formatting-' + id,
        titleKey: 'styleguide.formatting.examples.' + id,
      })),
    ],
  },
  {
    path: 'components/cms',
    key: 'cms',
    parent: 'components',
    sections: [
      ...['text', 'image', 'gallery', 'textImage', 'quote', 'cta', 'embed', 'x-demo'].map(type => ({
        anchor: type === 'text' ? 'blocks' : `blocks-${type}`,
        titleKey: type === 'x-demo' ? 'blockExamples.projectType' : `admin.blocks.types.${type}`,
        whenKey: `blockExamples.descriptions.${type}`,
      })),
      {
        anchor: 'blocks-width',
        titleKey: 'styleguide.blocks.width.title',
        whenKey: 'styleguide.blocks.width.when',
      },
    ],
  },
  {
    path: 'forms',
    key: 'forms',
    sections: [
      section('forms', 'forms.fields'),
      section('forms-choices', 'forms.choices'),
      section('forms-search', 'forms.search'),
      section('forms-contact', 'forms.examples.contact'),
      section('forms-sign-in', 'forms.examples.signIn'),
      section('forms-operator', 'forms.examples.operator'),
      section('forms-upload', 'forms.upload'),
      section('forms-radio-layout', 'forms.radioLayout'),
    ],
  },
  {
    path: 'templates',
    key: 'templates',
    sections: [
      section('templates-frame', 'pageFrame'),
      section('site-header', 'site.header'),
      section('site-footer', 'site.footer'),
      section('site-contact-card', 'site.contactCard'),
      section('templates', 'templates.hero'),
      section('templates-content', 'templates.content'),
      section('templates-tiles', 'templates.tiles'),
      {
        anchor: 'account-layout',
        titleKey: 'account.area.title',
        whenKey: 'account.area.styleguideWhen',
      },
      admin('layout'),
      admin('sidebarEntry'),
      admin('forbidden'),
      section('shells-auth', 'shells.auth'),
      section('site-header-phone', 'site.phoneHeader'),
      section('site-footer-options', 'site.footerOptions'),
      section('site-header-compact-phone', 'site.phoneHeader'),
      admin('palette'),
      { anchor: 'starter-topics', titleKey: 'topics.explore', whenKey: 'topics.when' },
      section('starter-pictures', 'templates.starterPictures'),
    ],
  },
  {
    path: 'features',
    key: 'features',
    sections: [
      section('features', 'features.list'),
      section('comment', 'features.comment'),
      section('comments', 'features.comments'),
      section('campaign-recipients', 'features.campaignRecipients'),
      section('publish-dialog', 'features.publishDialog'),
      section('media-uploads', 'features.mediaUploads'),
      section('page-content-section', 'features.contentSection'),
      section('content-picker', 'features.contentPicker'),
      section('admin-save-recovery', 'features.saveRecovery'),
      {
        anchor: 'account-profile',
        titleKey: 'account.area.nav.profile',
        whenKey: 'account.area.profileWhen',
      },
      {
        anchor: 'customer-address',
        titleKey: 'account.area.nav.addresses',
        whenKey: 'addresses.hint',
      },
      admin('tableHeader'),
      admin('formRow'),
      admin('states'),
      admin('profiles'),
      admin('blocked'),
      admin('hint'),
      admin('media-detail'),
      admin('visibility-period'),
      section('features-newsletter', 'features.newsletter'),
      section('block-examples', 'blockExamples'),
      section('page-list', 'features.pageList'),
      section('contents-workspace', 'features.contentsWorkspace'),
    ],
  },
  {
    path: 'build-outs',
    key: 'buildOuts',
    sections: BUILD_OUT_SECTIONS.map(item => ({
      anchor: item.anchor,
      titleKey: 'styleguide.buildOuts.' + item.id + '.title',
    })),
  },
  {
    path: 'email',
    key: 'email',
    sections: [section('shells-email', 'shellsEmail')],
  },
  { path: 'applications', key: 'applications', sections: [] },
];

/** Ids of the former one-page style guide whose section is gone, and the section that took its place. */
const REPLACED: Readonly<Record<string, string>> = {
  'shells-admin': 'admin-layout',
  'mails-contact': 'shells-email',
  'mails-sign-in': 'shells-email',
};

/**
 * The page and section for an id of the former one-page style guide (`/<lang>/styleguide#<id>`), or null when no page
 * has it.
 */
export function pageOfSection(id: string): { page: StyleguidePageEntry; anchor: string } | null {
  const anchor = REPLACED[id] ?? id;
  const page = STYLEGUIDE_PAGES.find(entry => entry.sections.some(item => item.anchor === anchor));

  return page === undefined ? null : { page, anchor };
}
