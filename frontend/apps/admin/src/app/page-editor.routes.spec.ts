import { Component, computed, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BlockRegistry, Blocks, type PublicBlock, provideBlockComponents } from '@basic/components';

import { provideCoreTexts, useLanguage } from '../../../../libs/core/testing/texts';

interface PreviewCard {
  title: string;
}

@Component({
  selector: 'bx-demo-block',
  template: `<h2>{{ block().fields['heading'] }}</h2>
    @for (card of cards(); track $index) {
      <h3>{{ card.title }}</h3>
    }`,
})
class TestProjectBlock {
  public readonly block = input.required<PublicBlock>();
  protected readonly cards = computed(() => this.block().fields['cards'] as readonly PreviewCard[]);
}

jest.mock('@project/blocks', () => ({
  projectBlockProviders: [
    provideBlockComponents({ 'x-demo': () => Promise.resolve(TestProjectBlock) }),
  ],
}));

@Component({ imports: [Blocks], template: `<bx-blocks [blocks]="blocks" />` })
class Preview {
  public readonly blocks: readonly PublicBlock[] = [
    { id: 'a', type: 'text', fields: { body: { html: '<p>Core text</p>' } } },
    {
      id: 'b',
      type: 'x-demo',
      variant: 'light',
      fields: { heading: 'Project heading', cards: [{ title: 'Card', href: null, photo: null }] },
    },
  ];
}

describe('the editor routes of a Page', () => {
  // The preview of the block editor renders inside this route; the registry must see the project components that the
  // route provides, otherwise the preview silently drops every `x-` type (review of R-32-53).
  it('render a project block in the preview like a core block', async () => {
    const { PAGE_EDITOR_ROUTES } = await import('./page-editor.routes');
    const [editor] = PAGE_EDITOR_ROUTES;
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([
          { ...editor, path: 'content', children: [{ path: ':id', component: Preview }] },
        ]),
      ],
    });
    await useLanguage();
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/content/42', Preview);
    await harness.fixture.whenStable();
    harness.detectChanges();
    const root = harness.routeNativeElement;

    expect(page).toBeInstanceOf(Preview);
    expect(harness.routeDebugElement?.injector.get(BlockRegistry)).not.toBe(
      TestBed.inject(BlockRegistry),
    );
    expect(await TestBed.inject(BlockRegistry).resolve('x-demo')).toBeNull();
    expect(root?.querySelector('bx-text-block')?.textContent).toContain('Core text');
    expect(root?.querySelector('bx-demo-block h2')?.textContent?.trim()).toBe('Project heading');
    expect(root?.querySelector('bx-demo-block h3')?.textContent?.trim()).toBe('Card');
  });
});
