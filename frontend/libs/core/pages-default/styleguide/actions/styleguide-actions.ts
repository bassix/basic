import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  PendingTasks,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActionBar,
  ActionBarLink,
  Button,
  ButtonGroup,
  type ButtonVariant,
  DragHandle,
  FormFieldWrapper,
  Icon,
  IconButton,
  Link,
  MenuButton,
  PageAnchor,
  SearchField,
  Select,
  Switch,
  ThemeService,
} from '@basic/components';
import { provideTranslocoScope, TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { ADMIN } from '../../../features/admin-language/admin-translation-loader';
import { ListSelectAll } from '../../../features/admin-layout/list-toolbar/list-select-all/list-select-all';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../../features/admin-layout/list-toolbar/list-toolbar';
import { AdminHintDemo } from '../admin/admin-hint-demo';
import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';
import { SCHEMES } from '../styleguide-data';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';
import { ThemeStage } from '../themes/theme-stage';

const ADMIN_SCOPE = { scope: 'admin', loader: ADMIN };

/** Components: buttons and links (R-22-02, R-22-07). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ActionBar,
    ActionBarLink,
    AdminHintDemo,
    Button,
    ButtonGroup,
    FormFieldWrapper,
    DragHandle,
    Icon,
    IconButton,
    Link,
    ListSelectAll,
    ListToolbar,
    MenuButton,
    SearchField,
    Select,
    Switch,
    StyleguideNotes,
    StyleguideSection,
    TranslocoPipe,
    ThemeStage,
  ],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE, ADMIN_SCOPE)],
  selector: 'bx-styleguide-actions',
  styleUrls: ['../styleguide-table.scss', './styleguide-actions.scss'],
  templateUrl: './styleguide-actions.html',
})
export class StyleguideActions {
  protected readonly anchors = inject(PageAnchor);
  protected readonly theme = inject(ThemeService).theme;
  protected readonly schemes = SCHEMES;
  protected readonly handleStates = ['normal', 'hover', 'dragging', 'disabled'] as const;
  protected readonly rowStates = [
    'normal',
    'selected',
    'drop-target',
    'disabled',
    'spacer',
    'long',
    'deep',
  ] as const;
  protected readonly handleCode =
    `<bx-drag-handle cdkDragHandle [label]="dragLabel" [disabled]="busy" />
<!-- data-row-state="selected" / "drop-target" supplies the resting row foreground. -->
<!-- Reserve the same w-11 lg:w-8 column for a non-draggable root row. -->
<bx-menu-button icon="more_vert" align="end" placement="auto" touch
  [label]="actionsLabel" [triggerTabIndex]="activeRow ? 0 : -1">
  <button type="button" role="menuitem" tabindex="-1">Rename</button>
</bx-menu-button>`;
  private readonly texts = inject(TranslocoService);
  private readonly textEvents = toSignal(this.texts.events$);
  /** Nothing selected, and a part of the page: the row keeps its height and what follows its place. */
  protected readonly selections = [0, 3].map(start => {
    const count = signal(start);
    return { count, actions: computed(() => this.bulkActions(count())) };
  });
  private bulkActions(count: number): readonly ListAction[] {
    this.textEvents();
    const text = (key: string, params = {}): string =>
      this.texts.translate<string>('media.' + key, params);
    return [
      ...(count < 300
        ? [
            {
              id: 'matching',
              label: text('bulk.selectAllMatching', { count: 300 }),
              kind: 'select' as const,
            },
          ]
        : []),
      { id: 'release', label: text('bulk.release') },
      { id: 'move', label: text('move') },
      { id: 'delete', label: text('deleteMany'), ...REMOVES },
    ];
  }
  /** Each variant with the key of its demo label ("Send" for the primary action, and so on). */
  protected readonly variants: readonly { id: ButtonVariant; label: string }[] = [
    { id: 'primary', label: 'send' },
    { id: 'secondary', label: 'save' },
    { id: 'tertiary', label: 'skip' },
    { id: 'danger', label: 'delete' },
  ];
  protected readonly states = [
    'normal',
    'hover',
    'focus',
    'active',
    'disabled',
    'loading',
  ] as const;
  protected readonly linkStates = ['normal', 'hover', 'focus', 'active', 'visited'] as const;
  protected readonly buttonNotes = [
    'tab',
    'disabled',
    'loading',
    'pressed',
    'iconOnly',
    'group',
  ].map(key => `styleguide.actions.notes.button.${key}`);
  protected readonly linkNotes = ['tab', 'external', 'current', 'underline'].map(
    key => `styleguide.actions.notes.link.${key}`,
  );
  /** Counts the presses of the "Try it" button, so a keyboard test can see that Enter and Space press it. */
  protected readonly presses = signal(0);
  /** Puts the "Try it" button into the loading state, which ignores presses. */
  protected readonly busy = signal(false);
  protected readonly buttonCode = `<bx-button>Send</bx-button>
<bx-button [needsJavaScript]="true" (click)="nextExample()">Next example</bx-button>
<bx-button variant="secondary" size="sm" icon="send">Save</bx-button>
<bx-button variant="danger" [disabled]="locked()">Delete</bx-button>
<bx-button type="submit" [loading]="sending()">Send</bx-button>
<bx-button variant="secondary" [expanded]="detailsOpen()">Show details</bx-button>

<bx-icon-button icon="delete" label="Delete item" />
<bx-icon-button onImage size="lg" icon="open_in_full" label="Open image viewer" />

<bx-button-group label="Message actions">
  <bx-button>Send</bx-button>
  <bx-button variant="secondary">Save</bx-button>
</bx-button-group>`;
  protected readonly barCode = `<bx-action-bar>
  <bx-form-field label="Search">
    <bx-search-field label="Search" [(value)]="query" />
  </bx-form-field>
  <bx-form-field label="Status">
    <bx-select [options]="statuses" [(value)]="status" />
  </bx-form-field>
  <p bar-status>12 entries</p>
  <div bar-actions>
    <bx-button icon="add">New entry</bx-button>
  </div>
</bx-action-bar>

<bx-action-bar layout="grouped">
  <bx-form-field label="Search">
    <bx-search-field label="Search" />
  </bx-form-field>
  <a bx-action-bar-link variant="secondary" routerLink="/admin/content">Content library</a>
  <bx-button icon="add">Add entry</bx-button>
</bx-action-bar>
<!-- Above a list with bulk actions: the bar replaces the filters in the same place, the list never moves. -->
<bx-list-toolbar [selected]="count()" [actions]="bulkActions()" [busy]="busy()"
  (acted)="run($event)" (cleared)="clear()">
  <bx-action-bar><!-- search, filters --></bx-action-bar>
</bx-list-toolbar>
<bx-action-bar layout="stacked">
  <bx-button>New entry</bx-button>
  <ng-container bar-summary>
    <p>{{ count() }} entries</p>
    <bx-admin-hint compact hintId="newsletter.lists" [label]="about">Explanation</bx-admin-hint>
  </ng-container>
</bx-action-bar>`;
  protected readonly linkCode = `<bx-link href="/en/privacy">Privacy notice</bx-link>
<bx-link href="https://example.org/" [external]="true">Documentation</bx-link>
<bx-link href="/en/about" [current]="true">About us</bx-link>`;

  constructor() {
    // Every pipe waits for both scopes. The layout already tracks styleguide; track admin too so SSR
    // cannot serialize empty action labels or the counter while that lazy catalogue is still loading.
    const texts = this.texts;
    void inject(PendingTasks).run(async () => {
      await firstValueFrom(texts.load(texts.getActiveLang()));
      await firstValueFrom(texts.selectTranslate('navigation.add', {}, ADMIN_SCOPE));
    });
  }

  protected press(): void {
    this.presses.update(count => count + 1);
  }
}
