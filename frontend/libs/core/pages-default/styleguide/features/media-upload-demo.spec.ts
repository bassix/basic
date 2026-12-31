import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';

import { MediaUploadDock } from '../../../contexts/media/admin/media/media-upload-dock';
import { MediaUploadQueue } from '../../../contexts/media/admin/media/media-upload-queue';
import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { StyleguideAdmin } from '../admin/styleguide-admin';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { CampaignRecipientsDemo } from './campaign-recipients-demo/campaign-recipients-demo';
import { StyleguideFeatures } from './styleguide-features';

/** Recipient rendering belongs to its own demo spec, independent of media queue ownership. */
@Component({ selector: 'bx-campaign-recipients-demo', template: '' })
class RecipientDemoStub {
  public readonly variant = input('outbox');
}

@Component({
  imports: [StyleguideAdmin, StyleguideFeatures],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-admin [variants]="[]" layout /><bx-styleguide-features />',
})
class Host {}

describe('MediaUploadDemo isolation', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps docks in the media-uploads specimen and each queue independent of the root and other specimens', async () => {
    const warnings = jest.spyOn(console, 'warn');
    TestBed.overrideComponent(StyleguideFeatures, {
      remove: { imports: [CampaignRecipientsDemo] },
      add: { imports: [RecipientDemoStub] },
    });
    TestBed.configureTestingModule({
      errorOnUnknownElements: true,
      errorOnUnknownProperties: true,
      providers: [provideCoreTexts(), provideRouter([])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const layout = find(root, '#admin-layout');
    const uploads = find(root, '#media-uploads');
    const docks = fixture.debugElement.queryAll(By.directive(MediaUploadDock));

    expect(layout.querySelector('bx-media-upload-dock')).toBeNull();
    expect(layout.textContent).not.toContain('annual-report-with-a-long-filename-2026.png');
    expect(docks).toHaveLength(2);
    expect(uploads.querySelectorAll('bx-media-upload-dock aside')).toHaveLength(2);
    expect(
      [...uploads.querySelectorAll('.queue-summary')].map(summary => summary.textContent?.trim()),
    ).toEqual(['0 of 1 finished', '0 of 1 finished']);

    const queues = docks.map(dock => dock.injector.get(MediaUploadQueue));
    const globalQueue = TestBed.inject(MediaUploadQueue);
    expect(globalQueue.items()).toEqual([]);
    expect(queues[0]).not.toBe(globalQueue);
    expect(queues[1]).not.toBe(globalQueue);
    expect(queues[0]).not.toBe(queues[1]);

    for (const queue of queues) {
      expect(queue.items().map(item => item.file.name)).toEqual([
        'annual-report-with-a-long-filename-2026.png',
      ]);
    }

    queues[0]?.cancel(1);
    await settle(fixture);

    expect(uploads.querySelectorAll('bx-media-upload-dock aside')).toHaveLength(1);
    expect(queues[1]?.items()).toHaveLength(1);
    expect(globalQueue.items()).toEqual([]);
    expect(layout.querySelector('bx-media-upload-dock')).toBeNull();
    expect(
      warnings.mock.calls.filter(([message]) =>
        /(?:mail\.|admin\.campaign\.failures\.)/.test(String(message)),
      ),
    ).toEqual([]);
  });
});
