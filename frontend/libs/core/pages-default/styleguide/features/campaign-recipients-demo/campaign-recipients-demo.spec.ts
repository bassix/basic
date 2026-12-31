import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { firstValueFrom, of } from 'rxjs';

import { CampaignRecipientsApi } from '../../../../contexts/newsletter/api/campaign-recipients';
import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { CampaignRecipientsDemo, type RecipientStage } from './campaign-recipients-demo';

async function render(
  variant: RecipientStage,
  locale: Locale = 'en',
): Promise<ComponentFixture<CampaignRecipientsDemo>> {
  TestBed.configureTestingModule({
    errorOnUnknownElements: true,
    errorOnUnknownProperties: true,
    providers: [provideCoreTexts(), provideRouter([])],
  });
  await useLanguage(locale);
  const fixture = TestBed.createComponent(CampaignRecipientsDemo);
  fixture.componentRef.setInput('variant', variant);
  await settle(fixture);
  await settle(fixture);
  return fixture;
}

describe('CampaignRecipientsDemo', () => {
  afterEach(() => jest.restoreAllMocks());
  it.each(SUPPORTED_LOCALES)(
    'renders real recipient, reason and demo labels in %s',
    async locale => {
      const fixture = await render('outbox', locale);
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('bx-table')).not.toBeNull();
      expect(root.querySelector('.name')?.textContent).toBe('Maya Martin');
      expect(root.textContent).not.toMatch(/(?:styleguide|mail|admin|dialog)\.[a-z]/);
    },
  );

  it('exports stored names with formula protection and an address fallback through the shared demo adopter', async () => {
    const fixture = await render('outbox');
    const api = fixture.debugElement.injector.get(CampaignRecipientsApi);
    const names = ['=Formula', '+Plus', '-Minus', '@At', 'Zoë, "Example" می‌نا', undefined];
    jest.spyOn(api, 'list').mockReturnValue(
      of({
        total: names.length,
        retryAvailable: false,
        items: names.map((name, index) => ({
          id: String(index),
          identity: 'subscriber' as const,
          name,
          address: `reader${index}@example.org`,
          sending: 'sent' as const,
        })),
      }),
    );
    const blob = await firstValueFrom(
      api.exportCsv({
        entry: 'outbox',
        campaignId: 'outbox',
        page: 1,
        size: 25,
        sending: '',
        report: '',
      }),
    );
    const csv = await new Promise<string>(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.readAsText(blob);
    });
    for (const [index, name] of names.entries()) {
      const display = index < 4 ? `'${name}` : (name ?? `reader${index}@example.org`);
      expect(csv).toContain(`"reader${index}@example.org","${display.replace(/"/g, '""')}"`);
    }
  });

  it('omits search and addresses from the anonymous specimen', async () => {
    const fixture = await render('anonymous');
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-table')).not.toBeNull();
    expect(root.querySelector('bx-search-field')).toBeNull();
    expect(root.textContent).not.toContain('@example.org');
    expect(root.querySelector('dialog')).toBeNull();
  });

  it('shows loading skeletons without a lone recipient-count hint', async () => {
    const fixture = await render('loading');
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.inspection bx-skeleton')).not.toBeNull();
    expect(root.querySelector('.summary')?.textContent?.trim()).toBe('');
    expect(root.querySelector('.summary bx-admin-hint')).toBeNull();
  });

  it.each<readonly [RecipientStage, string]>([
    ['long', 'Alexandra Maximiliana'],
    ['confirmation', 'Community news'],
  ])('renders the %s specimen without a modal', async (variant, text) => {
    const fixture = await render(variant);
    const root = fixture.nativeElement as HTMLElement;
    const content = variant === 'confirmation' ? root.querySelector('.confirmation') : root;
    expect(content?.textContent).toContain(text);
    expect(root.querySelector('dialog')).toBeNull();
  });

  it('recovers the demo load error locally without an authenticated session', async () => {
    const fixture = await render('error');
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-error-state')).not.toBeNull();
    find<HTMLButtonElement>(root, 'bx-error-state bx-button button').click();
    await settle(fixture);
    expect(root.querySelector('bx-error-state')).toBeNull();
    expect(root.textContent).toContain('Maya Martin');
  });
});
