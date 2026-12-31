import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type ProblemDetails } from '@basic/components';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';

import { AdminKpiTile } from './admin-kpi-tile';
import { type KpiGroup, mailGroups } from './kpi-data';

describe('AdminKpiTile render contracts', () => {
  let fixture: ComponentFixture<AdminKpiTile>;
  let root: HTMLElement;

  async function update(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).follow('en');
    fixture = TestBed.createComponent(AdminKpiTile);
    fixture.componentRef.setInput('heading', 'Fixture KPI');
    root = fixture.nativeElement as HTMLElement;
  });

  it('reserves the same translated stat rows during chunk and data loading without active links', async () => {
    const labels = ['new', 'read', 'week'].map(key => 'admin.dashboard.kpi.contact.' + key);
    fixture.componentRef.setInput('loading', true);
    fixture.componentRef.setInput('loadingLabels', labels);
    await update();
    const texts = () =>
      [...root.querySelectorAll('.stat .label')].map(node => node.textContent?.trim());
    const expected = texts();
    expect(expected).toHaveLength(3);
    fixture.componentRef.setInput('groups', [
      {
        id: 'contact',
        stats: labels.map(label => ({
          id: label,
          label,
          value: 3,
          link: { commands: ['/contact/inbox'] },
        })),
      },
    ]);
    await update();
    expect(texts()).toEqual(expected);
    expect(root.querySelector('.measure[inert][aria-hidden="true"]')).not.toBeNull();
    expect(root.querySelector('a')).toBeNull();
    fixture.componentRef.setInput('loading', false);
    await update();
    expect(texts()).toEqual(expected);
    expect(root.querySelectorAll('a')).toHaveLength(3);
  });

  it('measures all mail states without exposing alternative labels', async () => {
    fixture.componentRef.setInput('groups', mailGroups(undefined, null));
    fixture.componentRef.setInput('loading', true);
    await update();
    expect(root.querySelectorAll('.measure .link')).toHaveLength(3);
    const alternatives = '.state-slot .alternative[inert][aria-hidden="true"]';
    expect(root.querySelectorAll(alternatives)).toHaveLength(9);
    fixture.componentRef.setInput('loading', false);
    await update();
    expect(root.querySelectorAll(alternatives)).toHaveLength(9);
    expect(root.querySelectorAll('a .state-slot bx-badge:not(.alternative)')).toHaveLength(3);
  });

  it('prioritizes loading over errors and errors over data and the note, and emits retry once', async () => {
    const group: KpiGroup = {
      id: 'fixture',
      stats: [{ id: 'count', label: 'admin.dashboard.kpi.content.pages', value: 7 }],
    };
    const problem: ProblemDetails = {
      title: 'Fixture failure',
      detail: 'Fixture detail',
      status: 500,
    };
    fixture.componentRef.setInput('groups', [group]);
    fixture.componentRef.setInput('problem', problem);
    fixture.componentRef.setInput('note', 'admin.dashboard.kpi.content.truncated');
    fixture.componentRef.setInput('loading', true);
    await update();

    expect(root.textContent).toContain('Fixture KPI');
    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    expect(root.querySelector('bx-error-state, .groups, .note')).toBeNull();

    fixture.componentRef.setInput('loading', false);
    await update();

    const error = find(root, 'bx-error-state');
    expect(find(error, '[role="heading"]').textContent?.trim()).toBe('Fixture failure');
    expect(find(error, '.detail').textContent?.trim()).toBe('Fixture detail');
    expect(root.querySelector('bx-skeleton, .groups, .note')).toBeNull();

    const retry = jest.fn();
    const subscription = fixture.componentInstance.retry.subscribe(retry);
    try {
      find<HTMLButtonElement>(error, 'button').click();
      await update();
      expect(retry).toHaveBeenCalledTimes(1);

      fixture.componentRef.setInput('problem', null);
      await update();

      expect(find(root, '.groups .number').textContent?.trim()).toBe('7');
      expect(find(root, '.note').textContent?.trim()).toBe(
        'The counts cover the newest content only.',
      );
      expect(root.querySelector('bx-skeleton, bx-error-state')).toBeNull();

      fixture.componentRef.setInput('loading', true);
      await update();

      expect(root.querySelector('bx-skeleton')).not.toBeNull();
      expect(root.querySelector('.groups, .note, bx-error-state, button')).toBeNull();
    } finally {
      subscription.unsubscribe();
    }
  });

  it.each([true, false])(
    'updates formatted numbers and zero fallbacks without mutating its input (linked: %s)',
    async linked => {
      const stat = {
        id: 'count',
        label: 'admin.dashboard.kpi.content.pages',
        ...(linked ? { link: { commands: ['/fixture'] } } : {}),
      };
      const format = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
      const groups: KpiGroup[] = [{ id: 'fixture', stats: [{ ...stat, value: 1234.5, format }] }];
      const original = JSON.stringify(groups);

      function expectNumber(expected: string): void {
        const rendered = find(root, '.stat');
        expect(find(rendered, '.number').textContent?.trim()).toBe(expected);
        expect(rendered.querySelector('bx-badge')).toBeNull();
        if (linked) {
          expect(rendered.querySelectorAll('a')).toHaveLength(1);
          expect(find(rendered, 'a').getAttribute('href')).toBe('/fixture');
        } else {
          expect(rendered.querySelector('a')).toBeNull();
        }
        expect(JSON.stringify(groups)).toBe(original);
      }

      fixture.componentRef.setInput('groups', groups);
      await update();
      expectNumber('1,234.50');

      for (const [nextStat, expected] of [
        [{ ...stat, value: 0, format }, '0.00'],
        [{ ...stat, format }, '0.00'],
        [stat, '0'],
      ] as const) {
        fixture.componentRef.setInput('groups', [{ id: 'fixture', stats: [nextStat] }]);
        await update();
        expectNumber(expected);
      }
    },
  );

  it('updates a linked alert from a warning badge to a number and back with a zero fallback', async () => {
    const stat = {
      id: 'count',
      label: 'admin.dashboard.kpi.content.pages',
      format: { minimumFractionDigits: 2, maximumFractionDigits: 2 },
      link: { commands: ['/fixture'] },
    };

    for (const [nextStat, expected] of [
      [{ ...stat, value: 2.5, alert: true }, '2.50'],
      [{ ...stat, value: 2.5, alert: false }, '2.50'],
      [{ ...stat, alert: true }, '0.00'],
    ] as const) {
      fixture.componentRef.setInput('groups', [{ id: 'fixture', stats: [nextStat] }]);
      await update();

      fixture.componentRef.setInput('loading', true);
      await update();
      expect(root.querySelector('.measure .alert-slot')).not.toBeNull();
      fixture.componentRef.setInput('loading', false);
      await update();
      const rendered = find(root, '.stat');
      const link = find(rendered, 'a');
      expect(link.classList.contains('alert-slot')).toBe(true);
      expect(link.getAttribute('href')).toBe('/fixture');
      if (nextStat.alert) {
        expect(rendered.querySelectorAll('bx-badge')).toHaveLength(1);
        const badge = find(link, 'bx-badge');
        expect(badge.getAttribute('data-tone')).toBe('warning');
        expect(badge.textContent?.trim()).toBe(expected);
        expect(rendered.querySelector('.number')).toBeNull();
      } else {
        expect(find(link, '.number').textContent?.trim()).toBe(expected);
        expect(rendered.querySelector('bx-badge')).toBeNull();
      }
    }
  });

  it.each([true, false])(
    'prioritizes the state badge over numeric and alert values and resolves its labels (linked: %s)',
    async linked => {
      const group: KpiGroup = {
        id: 'fixture',
        stats: [
          {
            id: 'state',
            label: 'admin.dashboard.kpi.content.pages',
            state: { text: 'admin.dashboard.kpi.content.published', tone: 'success' },
            value: 987,
            alert: true,
            ...(linked ? { link: { commands: ['/fixture'] } } : {}),
          },
        ],
      };
      fixture.componentRef.setInput('groups', [group]);
      await update();

      const stat = find(root, '.stat');
      expect(stat.querySelectorAll('bx-badge')).toHaveLength(1);
      const badge = find(stat, 'bx-badge');
      expect(badge.textContent?.trim()).toBe('Published');
      expect(badge.getAttribute('data-tone')).toBe('success');
      expect(stat.querySelector('.number')).toBeNull();
      expect(stat.textContent).not.toContain('987');

      const labelId = 'bx-kpi-fixture-state';
      const valueId = 'bx-kpi-fixture-state-value';
      const label = find(root, `#${labelId}`);
      const value = find(root, `#${valueId}`);
      expect(label.textContent?.trim()).toBe('Pages');

      const labelledElement = find(stat, linked ? 'a' : 'dd');
      expect(labelledElement.getAttribute('aria-labelledby')).toBe(`${labelId} ${valueId}`);
      expect(value).toBe(linked ? labelledElement : badge);
      expect(value.textContent?.trim()).toBe('Published');

      const references = (labelledElement.getAttribute('aria-labelledby') ?? '').split(' ');
      expect(references.map(id => find(root, `#${id}`))).toEqual([label, value]);
      for (const id of references) {
        expect(root.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      }
    },
  );
});
