import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MediaAdminApi } from '@basic/api';
import { Input } from '@basic/components';

import { settle } from '../../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../../testing/texts';

import { ContentBody } from './content-body';

it('keeps the controlled name unchanged and emits no write from a disabled body', async () => {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideHttpClient(), { provide: MediaAdminApi, useValue: {} }],
  });
  await useLanguage('en');
  const fixture = TestBed.createComponent(ContentBody);
  for (const [key, value] of Object.entries({
    name: 'Existing',
    blocks: [],
    types: [],
    locale: 'de',
    disabled: true,
  }))
    fixture.componentRef.setInput(key, value);
  const changed = jest.fn();
  fixture.componentInstance.nameChange.subscribe(changed);
  await settle(fixture);
  const field = fixture.debugElement.query(By.directive(Input)).componentInstance as Input;
  field.value.set('Refused');
  await settle(fixture);
  expect(changed).not.toHaveBeenCalled();
  fixture.componentRef.setInput('disabled', false);
  await settle(fixture);
  field.value.set('Accepted');
  await settle(fixture);
  expect(changed).toHaveBeenCalledWith('Accepted');
  expect(fixture.componentInstance.name()).toBe('Existing');
});
