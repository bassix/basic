import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { AccordionItem } from './accordion-item';

@Component({
  imports: [AccordionItem],
  template: `<bx-accordion-item heading="What is included?" name="faq" [(open)]="first"
      >Answer one</bx-accordion-item
    >
    <bx-accordion-item heading="How long does it take?" name="faq">Answer two</bx-accordion-item>
    <bx-accordion-item heading="Alone">Answer three</bx-accordion-item>`,
})
class Host {
  public first = false;
}

function render(): { host: Host; details: HTMLDetailsElement[]; update: () => void } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    host: fixture.componentInstance,
    details: Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('details')),
    update: () => fixture.detectChanges(),
  };
}

describe('AccordionItem', () => {
  it('is a native details element with the heading as its summary and the content as the panel', () => {
    const { details } = render();
    const first = details[0];

    expect(first?.tagName).toBe('DETAILS');
    expect(find(first as HTMLElement, 'summary').textContent.trim()).toBe('What is included?');
    expect(find(first as HTMLElement, '.panel').textContent.trim()).toBe('Answer one');
    expect(first?.open).toBe(false);
  });

  it('hides the chevron from screen readers', () => {
    const { details } = render();

    expect(details[0]?.querySelector('summary svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('puts items with the same name into one exclusive group and leaves the others alone', () => {
    const { details } = render();

    expect(details.map(item => item.getAttribute('name'))).toEqual(['faq', 'faq', null]);
  });

  it('opens from the model and reports a toggle by the visitor back to it', () => {
    const { host, details, update } = render();
    const first = details[0];

    if (first === undefined) {
      throw new Error('no details element');
    }

    first.open = true;
    first.dispatchEvent(new Event('toggle'));
    update();

    expect(host.first).toBe(true);

    first.open = false;
    first.dispatchEvent(new Event('toggle'));
    update();

    expect(host.first).toBe(false);
  });

  it('can start open', () => {
    const fixture = TestBed.createComponent(AccordionItem);

    fixture.componentRef.setInput('heading', 'Open');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();

    expect(find<HTMLDetailsElement>(fixture.nativeElement as HTMLElement, 'details').open).toBe(
      true,
    );
  });
});
