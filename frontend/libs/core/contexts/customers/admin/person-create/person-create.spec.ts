import { TestBed } from '@angular/core/testing';
import { PeopleApi } from '@basic/contexts/customers/api';

import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { button, personTesting, type } from '../person-testing';

import { PersonCreateDialog } from './person-create';

it('ignores hidden company errors when saving a private customer', async () => {
  await personTesting();
  const fixture = TestBed.createComponent(PersonCreateDialog);
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const create = jest.spyOn(TestBed.inject(PeopleApi), 'create');
  const kind = find<HTMLSelectElement>(root, 'select');
  expect(document.activeElement).toBe(kind);
  kind.value = 'company';
  kind.dispatchEvent(new Event('change'));
  await settle(fixture);
  type(root, 'input[name$="companyName"]', 'X'.repeat(101));
  type(root, 'input[name$="vatId"]', 'X'.repeat(31));
  kind.value = 'person';
  kind.dispatchEvent(new Event('change'));
  await settle(fixture);
  type(root, 'input[name$="lastName"]', 'Canary');
  find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(fixture);
  expect(create).toHaveBeenCalledWith({
    kind: 'person',
    mainPerson: { firstName: null, lastName: 'Canary', email: null },
  });
});

it.each([false, true])(
  'creates a company with its own phone and optional contact person (%s)',
  async add => {
    await personTesting();
    const fixture = TestBed.createComponent(PersonCreateDialog);
    fixture.componentRef.setInput('open', true);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const create = jest.spyOn(TestBed.inject(PeopleApi), 'create');
    const submit = async (): Promise<void> => {
      find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await settle(fixture);
    };
    const kind = find<HTMLSelectElement>(root, 'select');
    kind.value = 'company';
    kind.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(root.querySelector('input[type="email"]')).toBeNull();
    expect(root.textContent).not.toMatch(/account|invitation|sign in/i);
    type(root, 'input[name$="companyName"]', 'Office Ltd');
    type(root, 'input[type="tel"]', '+49 2133 000');
    if (add) {
      button(root, 'Add contact person').click();
      await settle(fixture);
      expect(root.textContent).toContain('Enter a last name or an e-mail address.');
      expect(root.textContent).toContain('E-mail address (optional)');
      expect(root.textContent).toContain('Function (optional)');
      expect(
        [...root.querySelectorAll('fieldset input[type="tel"], fieldset h3')].map(
          node => node.tagName,
        ),
      ).toEqual(['INPUT', 'H3']);
      expect(
        find(root, 'select[name$="locale"]').closest('bx-form-field')?.classList.contains('wide'),
      ).toBe(true);
      type(root, 'input[name$="function"]', 'Purchasing');
      await submit();
      expect(create).not.toHaveBeenCalled();
      expect(root.textContent).toContain('Enter a last name or an e-mail address.');
      type(root, 'input[name$="lastName"]', 'Canary');
      type(root, 'input[name$="function"]', 'X'.repeat(101));
      await submit();
      expect(create).not.toHaveBeenCalled();
      expect(find(root, 'input[name$="function"]').getAttribute('aria-invalid')).toBe('true');
      type(root, 'input[name$="function"]', ' Purchasing ');
    }
    await submit();
    const mainPerson = { firstName: null, lastName: 'Canary', email: null, function: 'Purchasing' };
    expect(create).toHaveBeenCalledWith({
      kind: 'company',
      companyName: 'Office Ltd',
      vatId: null,
      contacts: [{ kind: 'phone', value: '+49 2133 000', label: '' }],
      ...(add ? { mainPerson } : {}),
    });
  },
);
