import { type ContactFieldOption, type ContactFormField } from '@basic/contexts/contact';

const option = (group: string, value: string): ContactFieldOption => ({
  value,
  labelKey: `projectContact.${group}.${value}`,
});

export const contactFields: readonly ContactFormField[] = [
  {
    name: 'inquiryType',
    labelKey: 'projectContact.inquiryType.label',
    type: 'radio',
    prefill: true,
    options: [option('inquiryType', 'quote'), option('inquiryType', 'info')],
  },
  { name: 'company', labelKey: 'projectContact.company', autocomplete: 'organization' },
  { name: 'location', labelKey: 'projectContact.location' },
  {
    name: 'phone',
    labelKey: 'projectContact.phone',
    type: 'tel',
    autocomplete: 'tel',
  },
  {
    name: 'projectType',
    labelKey: 'projectContact.projectType.label',
    type: 'select',
    prefill: true,
    options: ['newBuild', 'renovation', 'extension', 'interior', 'other'].map(value =>
      option('projectType', value),
    ),
  },
  {
    name: 'budget',
    labelKey: 'projectContact.budget.label',
    type: 'select',
    prefill: true,
    options: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'].map(value => option('budget', value)),
  },
];
