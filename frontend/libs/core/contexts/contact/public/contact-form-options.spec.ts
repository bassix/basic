import { type ContactFormField, prefillContactValues } from './contact-form-fields';
import { resolveContactFormOrder } from './contact-form-options';

describe('contact form presentation', () => {
  const fields: ContactFormField[] = [{ name: 'company', labelKey: 'company' }];

  it.each(['auto', 'column', 'row'] as const)(
    'keeps ordering independent of %s radio layout',
    radioLayout => {
      expect(resolveContactFormOrder(fields, { radioLayout }, true)).toEqual([
        'name',
        'email',
        'subject',
        'message',
        'extra.company',
        'attachments',
      ]);
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      expect(
        resolveContactFormOrder(
          fields,
          {
            subject: false,
            radioLayout,
            order: ['extra.company', 'email', 'email', 'extra.unknown', 'attachments', 'subject'],
          },
          false,
        ),
      ).toEqual(['extra.company', 'email', 'name', 'message']);
      expect(warn).toHaveBeenCalledTimes(4);
      expect(warn.mock.calls[0]?.[0]).toContain('email');
      warn.mockRestore();
    },
  );

  it.each(['select', 'radio'] as const)(
    'starts %s with a valid initial choice, then prefers valid prefill',
    type => {
      const field: ContactFormField = {
        name: 'choice',
        labelKey: 'choice',
        type,
        initial: 'one',
        prefill: true,
        options: [
          { value: 'one', labelKey: 'one' },
          { value: 'two', labelKey: 'two' },
        ],
      };
      expect(prefillContactValues([field], { get: () => null })).toEqual({ choice: 'one' });
      expect(prefillContactValues([field], { get: () => 'two' })).toEqual({ choice: 'two' });
      expect(prefillContactValues([field], { get: () => 'unknown' })).toEqual({ choice: 'one' });
      expect(prefillContactValues([{ ...field, initial: 'unknown' }], { get: () => null })).toEqual(
        {},
      );
      expect(prefillContactValues([{ ...field, type: 'text' }], { get: () => null })).toEqual({});
      expect(prefillContactValues([{ ...field, initial: undefined }], { get: () => null })).toEqual(
        {},
      );
    },
  );
});
