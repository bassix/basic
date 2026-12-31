import { ChangeDetectionStrategy, Component } from '@angular/core';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  FormFieldWrapper,
  Input,
  ProfileSaveBar,
  Select,
} from '@basic/components';
import { Comment } from '@basic/contexts/comments';
import { CustomerAddress } from '@basic/contexts/customers';
import { LANGUAGE_NAMES, SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideSection } from '../section/styleguide-section';
import { ThemeStage } from '../themes/theme-stage';

import { AdminSaveDemo } from './admin-save-demo/admin-save-demo';
import {
  CampaignRecipientsDemo,
  RECIPIENT_STAGES,
} from './campaign-recipients-demo/campaign-recipients-demo';
import { COMMENT_SAMPLE, CommentsDemo } from './comments-demo/comments-demo';
import { CONTENT_STAGES, ContentEditorDemo } from './content-editor-demo/content-editor-demo';
import { MediaUploadDemo } from './media-upload-demo';
import { PublishDialogDemo } from './publish-dialog-demo';

/** The features of the starter: the key of its texts, its folder under libs/core and its application. */
export const FEATURES = [
  { id: 'contact', name: 'contact', folder: 'contexts/contact/public', app: 'website' },
  { id: 'comments', name: 'comments', folder: 'contexts/comments/public', app: 'website' },
  { id: 'greeting', folder: 'features/greeting', app: 'website' },
  { id: 'signIn', name: 'admin-auth', folder: 'contexts/accounts/admin/auth', app: 'admin' },
  { id: 'profile', name: 'admin-profile', folder: 'contexts/accounts/admin/profile', app: 'admin' },
  { id: 'dashboard', folder: 'features/admin-dashboard', app: 'admin' },
  { id: 'contactRequests', name: 'admin-contact', folder: 'contexts/contact/admin', app: 'admin' },
  {
    id: 'commentModeration',
    name: 'admin-comments',
    folder: 'contexts/comments/admin',
    app: 'admin',
  },
  {
    id: 'operator',
    name: 'admin-operator',
    folder: 'contexts/website/admin/operator',
    app: 'admin',
  },
  {
    id: 'settings',
    name: 'admin-settings',
    folder: 'contexts/website/admin/settings',
    app: 'admin',
  },
  { id: 'media', name: 'admin-media', folder: 'contexts/media/admin/media', app: 'admin' },
  { id: 'users', name: 'admin-users', folder: 'contexts/accounts/admin/users', app: 'admin' },
  { id: 'customers', name: 'admin-customers', folder: 'contexts/customers/admin', app: 'admin' },
] as const;

/** Features: the domain units of the starter with their application and their e-mails. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CustomerAddress,
    EmptyState,
    Alert,
    Badge,
    Button,
    FormFieldWrapper,
    Input,
    ProfileSaveBar,
    Select,
    AdminSaveDemo,
    CampaignRecipientsDemo,
    Comment,
    CommentsDemo,
    ContentEditorDemo,
    MediaUploadDemo,
    PublishDialogDemo,
    ThemeStage,
    StyleguideSection,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-features',
  styleUrls: ['../styleguide-table.scss', './styleguide-features.scss'],
  templateUrl: './styleguide-features.html',
})
export class StyleguideFeatures {
  protected readonly addressCode = '<bx-customer-address [address]="address" />';
  protected readonly address = {
    id: 'sample',
    name: 'Alexandra Żurawska '.repeat(4) + 'Müller',
    company: 'Example Studio',
    street: 'Aleja Przykładowa 123',
    line2: 'Apartament 402',
    postalCode: '00-001',
    city: 'Warszawa',
    region: 'Mazowieckie',
    country: 'PL',
    phone: '+48 (22) 000 00 00',
    isDefault: true,
  };
  protected readonly profileCode = '<bx-account-details />';
  protected readonly languages = SUPPORTED_LOCALES.map(value => ({
    value,
    label: LANGUAGE_NAMES[value],
  }));
  protected readonly commentSample = COMMENT_SAMPLE;
  protected readonly commentStages = [
    'open',
    'empty',
    'closed',
    'customers',
    'customer',
    'unnamed',
    'error',
    'beyond',
  ] as const;
  protected readonly saveCode = '<bx-admin-save-recovery [failure]="saveFailure" />';
  protected readonly recipientStages = RECIPIENT_STAGES;
  protected readonly contentStages = CONTENT_STAGES;
  protected readonly contentSectionCode =
    '<bx-page-content-section [row]="workingContent" [locale]="locale" [types]="types" (changed)="replace($event)" />';
  protected readonly contentPickerCode =
    '<bx-content-picker [(open)]="open" [locale]="locale" [selectedIds]="ids" (chosen)="attach($event)" />';
  protected readonly features = FEATURES.map(feature => ({
    ...feature,
    name: 'name' in feature ? feature.name : feature.folder.slice('features/'.length),
  }));
  protected readonly schemes = ['light', 'dark'] as const;
  protected readonly variants = ['ready', 'needsFix', 'forbidden', 'page'] as const;
  protected readonly publishCode =
    '<bx-publish-dialog [contentId]="id" [title]="title" [permissions]="permissions" [submit]="publish" />\n<bx-language-strip entity="page" [contentId]="id" [pageTitle]="title" [pageVersion]="version" [pageContents]="contents" [initialStates]="languages" />';
  protected readonly code = `libs/core/contexts/contact/
  api/               // typed contact clients
  admin/             // admin-contact: requests and detail
  public/            // contact: form and pages
  module.ts          // routes
  descriptor.ts      // admin navigation
  index.ts           // public imports

// a build-out adds its own under libs/project/features/<name>/`;
}
