import { type ComponentFixture } from '@angular/core/testing';

/**
 * Renders a fixture until it is quiet: change detection, pending tasks and the macrotask in which Transloco hands over
 * a catalogue that was loaded through `import()`, then change detection again so the texts are in the DOM.
 */
export async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise(resolve => setTimeout(resolve));
  fixture.detectChanges();
}
