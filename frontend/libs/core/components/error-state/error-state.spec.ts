import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { ErrorState, type ProblemDetails } from './error-state';

const PROBLEM: ProblemDetails = {
  type: 'https://example.org/problems/service-unavailable',
  title: 'The service is not available',
  status: 503,
  detail: 'The order service does not answer.',
  instance: '/orders/4711',
};

@Component({
  imports: [ErrorState],
  template: `<bx-error-state [problem]="problem()" [level]="4">
    <button actions type="button">Try again</button>
  </bx-error-state>`,
})
class Host {
  public readonly problem = signal<ProblemDetails>(PROBLEM);
}

async function render(): Promise<{ host: Host; root: HTMLElement; update: () => Promise<void> }> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    host: fixture.componentInstance,
    root: fixture.nativeElement as HTMLElement,
    update: async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    },
  };
}

describe('ErrorState', () => {
  it('is one alert: assertive live region with the title as heading and the detail as message', async () => {
    const { root } = await render();

    expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect(find(root, '.heading').textContent).toBe('The service is not available');
    expect(find(root, '.heading').getAttribute('aria-level')).toBe('4');
    expect(find(root, '.detail').textContent).toBe('The order service does not answer.');
  });

  it('lists status, type and instance of the problem as terms and values', async () => {
    const { root } = await render();
    const terms = Array.from(root.querySelectorAll('dt')).map(term => term.textContent);
    const values = Array.from(root.querySelectorAll('dd')).map(value => value.textContent?.trim());

    expect(terms).toEqual(['Status', 'Type', 'Instance']);
    expect(values).toEqual([
      '503',
      'https://example.org/problems/service-unavailable',
      '/orders/4711',
    ]);
  });

  it('leaves out what the problem does not have: a title alone is enough', async () => {
    const { host, root, update } = await render();

    host.problem.set({ title: 'Something went wrong' });
    await update();

    expect(find(root, '.heading').textContent).toBe('Something went wrong');
    expect(root.querySelector('.detail')).toBeNull();
    expect(root.querySelector('dl')).toBeNull();
  });

  it('shows only the facts that are there and in the order of the RFC', async () => {
    const { host, root, update } = await render();

    host.problem.set({ title: 'Not found', status: 404, instance: '/pages/missing' });
    await update();

    expect(Array.from(root.querySelectorAll('dt')).map(term => term.textContent)).toEqual([
      'Status',
      'Instance',
    ]);
  });

  it('takes the way out in the actions slot', async () => {
    const { root } = await render();

    expect(find(root, '.actions button').textContent).toBe('Try again');
  });

  it('has a decorative icon', async () => {
    const { root } = await render();

    expect(find(root, 'svg').getAttribute('aria-hidden')).toBe('true');
  });
});
