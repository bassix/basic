import { ChangeDetectionStrategy, Component, computed, inject, type Signal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { LegalAdminApi, MailAccountApi, ModulesAdminApi, SettingsAdminApi } from '@basic/api';
import {
  Badge,
  Button,
  Icon,
  Table,
  type TableColumn,
  type TableEntryRow,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  MODULE_SETTINGS,
  PROJECT_ADMIN_HOMES,
  STARTER_ADMIN_MODULES,
} from '@basic/features/admin-layout/admin-modules';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, type Observable, of } from 'rxjs';

import { moduleHome, moduleName } from '../../../../features/admin-modules/modules-data';

function summary<T>(source: Observable<T>): Signal<T | undefined> {
  return toSignal(source.pipe(catchError(() => of(undefined))));
}

const permissions: Record<string, string> = {
  ...Object.fromEntries(Object.entries(MODULE_SETTINGS).map(([id, page]) => [id, page.permission])),
};
const targets: Record<string, string> = {
  ...Object.fromEntries(Object.entries(MODULE_SETTINGS).map(([id, page]) => [id, '/' + page.path])),
};

@Component({
  selector: 'bx-settings-index',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Badge, Button, Icon, Table, TranslocoPipe],
  templateUrl: './settings-index.html',
  styleUrl: './settings-index.scss',
})
export class SettingsIndex {
  protected readonly session = inject(AdminSession);
  private readonly api = inject(SettingsAdminApi);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.langChanges$);
  private readonly homes = [...STARTER_ADMIN_MODULES, ...inject(PROJECT_ADMIN_HOMES)];
  private readonly identity = this.session.can('settings.identity.read')
    ? summary(this.api.get('identity'))
    : undefined;
  private readonly security = this.session.can('settings.security.read')
    ? summary(this.api.get('security'))
    : undefined;
  private readonly legal = this.session.can('legal.read')
    ? summary(inject(LegalAdminApi).documents())
    : undefined;
  protected readonly mail = this.session.can('mail.accounts.read')
    ? summary(inject(MailAccountApi).get('status'))
    : undefined;
  private readonly apiModules = inject(ModulesAdminApi);
  protected readonly modules = rxResource({
    params: () => (this.session.can('modules.read') ? true : undefined),
    stream: () => this.apiModules.list(),
  });
  protected readonly tiles = computed(() => {
    this.lang();
    const site = this.identity?.();
    const security = this.security?.();
    const docs = this.legal?.();
    const review = docs?.filter(doc => doc.draft?.outdated).length ?? 0;
    const t = (key: string): string => this.text.translate(key);
    return [
      {
        id: 'website',
        icon: 'language',
        show: this.session.can('settings.identity.read') || this.session.can('operator.read'),
        state: site
          ? site.siteName +
            ' · ' +
            this.text.translate('admin.settings.languages', { count: site.locales.length })
          : t('admin.nav.operator'),
      },
      {
        id: 'design',
        icon: 'palette',
        show: this.session.can('settings.identity.read'),
        state: site
          ? t('admin.settings.font.' + (site.theme.fontPreset ?? 'project')) +
            ' · ' +
            t('admin.settings.schemes')
          : '',
      },
      {
        id: 'legal',
        icon: 'gavel',
        show: this.session.can('legal.read') || this.session.can('settings.content.read'),
        state: docs
          ? t('admin.nav.legal') +
            ' · ' +
            this.text.translate('admin.settings.languages', {
              count: new Set(docs.map(doc => doc.locale)).size,
            })
          : t('consent.title'),
        review,
      },
      {
        id: 'protection',
        icon: 'shield',
        show: this.session.can('settings.security.read'),
        state: security
          ? t('admin.settings.security.challengeLabel') +
            ' · ' +
            t('admin.settings.security.challenge.' + security.antispam.challenge)
          : '',
      },
      {
        id: 'security',
        icon: 'lock',
        show: this.session.can('settings.security.read'),
        state: security ? t('admin.devices.days') + ' · ' + security.rememberDays : '',
      },
    ].filter(tile => tile.show);
  });
  protected readonly columns = computed((): TableColumn[] => {
    this.lang();
    return [
      { key: 'name', label: this.text.translate('admin.settings.module') },
      {
        key: 'state',
        type: 'badge',
        toneKey: 'tone',
        label: this.text.translate('admin.settings.state'),
      },
      { key: 'path', label: this.text.translate('admin.nav.settings'), wide: true },
      {
        key: 'action',
        type: 'action',
        label: this.text.translate('admin.settings.open'),
        cardLabel: () => '',
      },
    ];
  });
  protected readonly rows = computed((): readonly TableEntryRow[] => {
    this.lang();
    const optional = this.modules.hasValue()
      ? this.modules
          .value()
          .filter(m => m.available && !m.core)
          .map(m => ({ id: m.id, on: m.active }))
      : [];
    const fixed = this.homes.filter(
      ({ fixedSettings, settings }) =>
        fixedSettings &&
        [fixedSettings.permission, ...(settings?.alternativePermissions ?? [])].some(permission =>
          this.session.can(permission),
        ),
    );
    return [
      ...optional.sort((a, b) => Number(b.on) - Number(a.on)),
      ...fixed.map(({ id }) => ({ id, on: true })),
    ].map(({ id, on }) => {
      const home = moduleHome(this.homes, id);
      const descriptor = this.homes.find(
        d => d.id === id || d.module === id || d.nested?.id === id,
      );
      const always = fixed.find(d => d.id === id);
      const name = this.text.translate<string>(
        moduleName(always?.manifestId ?? id, key => this.text.translate(key) !== key),
      );
      const path = always?.fixedSettings?.path ?? targets[id] ?? home?.href ?? '/modules';
      const allowed = !on || !!always || this.session.can(permissions[id] ?? home?.permission);
      const icon = descriptor?.icon ?? 'grid_view';
      const [url, fragment] = path.split('#');
      const title =
        always?.fixedSettings?.title ?? (id in MODULE_SETTINGS ? 'admin.nav.settings' : undefined);
      const label = title ? name + ' › ' + this.text.translate(title) : name;
      return {
        id,
        selectionId: id,
        delivery: Number(!!always?.fixedSettings?.delivery),
        name,
        icon,
        allowed: Number(allowed),
        on: Number(on),
        state: this.text.translate<string>(
          always ? 'admin.settings.always' : 'admin.modules.state.' + (on ? 'on' : 'off'),
        ),
        tone: on && !always ? 'success' : 'neutral',
        url: on ? (url ?? '/modules') : '/modules',
        fragment: on ? (fragment ?? '') : 'm-' + id,
        path: on ? label : this.text.translate<string>('admin.settings.off'),
        action: this.text.translate<string>(on ? 'admin.settings.open' : 'admin.nav.modules'),
      };
    });
  });
}
