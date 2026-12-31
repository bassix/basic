import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { find, frame } from '../../testing/dom';

import { ToastClearance, clearanceOf } from './toast-clearance';
import { ToastService } from './toast-service';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ToastClearance],
  template: `@if (shown()) {
    <div class="bar" bxToastClearance>Save</div>
    }`,
})
class Host {
  public readonly shown = signal(true);
}

/** The top edge every element reports, as the browser would after layout (jsdom has no layout). */
let top = 0;

async function render(): Promise<{ fixture: ComponentFixture<Host>; service: ToastService }> {
  top = window.innerHeight - 72;
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();
  find(fixture.nativeElement as HTMLElement, '.bar');
  await fixture.whenStable();

  return { fixture, service: TestBed.inject(ToastService) };
}

beforeEach(() => {
  jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(() => DOMRect.fromRect({ x: 0, y: top, width: 400, height: 72 }));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('clearanceOf', () => {
  it('keeps the space from the top edge of a bar in the lower half of the viewport down', () => {
    expect(clearanceOf(928, 1000)).toBe(72);
    expect(clearanceOf(500, 1000)).toBe(500);
  });

  it('keeps nothing for a bar in the upper half or below the viewport', () => {
    expect(clearanceOf(499, 1000)).toBe(0);
    expect(clearanceOf(-40, 1000)).toBe(0);
    expect(clearanceOf(1000, 1000)).toBe(0);
  });
});

describe('ToastClearance', () => {
  it('keeps the space of a sticky bar at the bottom free for the toasts', async () => {
    const { service } = await render();

    expect(service.clearance()).toBe(72);
  });

  it('measures again when the page scrolls or the viewport changes', async () => {
    const { service } = await render();

    top = window.innerHeight - 104;
    window.dispatchEvent(new Event('scroll'));
    await frame();
    expect(service.clearance()).toBe(104);

    top = 10;
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(service.clearance()).toBe(0);
  });

  it('gives the space back when the bar leaves the page', async () => {
    const { fixture, service } = await render();

    fixture.componentInstance.shown.set(false);
    fixture.detectChanges();

    expect(service.clearance()).toBe(0);
  });
});
