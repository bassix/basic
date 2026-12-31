import { TestBed } from '@angular/core/testing';

import { polyfillDialog } from '../../../../testing/dialog';
import { settle } from '../../../../testing/settle';
import { languageTabs, onGermanSite } from '../../../../testing/site-languages';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { RootLabelDialog, rootLabelsModel } from './root-label-dialog';

it('opens the first language of the site in an English administration (issue 3053)', () =>
  onGermanSite(async () => {
    polyfillDialog();
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage('en');
    const fixture = TestBed.createComponent(RootLabelDialog);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('heading', 'Footer');
    fixture.componentRef.setInput('labels', rootLabelsModel());
    await settle(fixture);

    expect(languageTabs(fixture.nativeElement as HTMLElement)).toEqual({
      names: ['Deutsch', 'English'],
      open: 'Deutsch',
    });
  }));
