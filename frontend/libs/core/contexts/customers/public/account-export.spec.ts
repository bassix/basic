import { accountExport } from './account-export';

it('preserves owned comment text and publication booleans in the downloaded JSON', async () => {
  const comments = [
    {
      post: 'An article',
      language: 'en',
      text: 'My unpublished comment',
      created: '2031-03-01T10:00:00+00:00',
      published: false,
    },
  ];
  const content = await accountExport({ language: 'en', messages: [], comments });
  const parsed = JSON.parse(content) as { comments: unknown[] };
  expect(parsed.comments).toEqual(comments);
});

it.each([
  ['en', 'Account confirmation'],
  ['de', 'Kontobestätigung'],
  ['pl', 'Potwierdzenie konta'],
  ['fr', 'Confirmation du compte'],
  ['es', 'Confirmación de cuenta'],
  ['nl', 'Accountbevestiging'],
  ['it', 'Conferma dell’account'],
])('downloads mail display names in the %s account language', async (language, kind) => {
  const content = await accountExport({
    language,
    messages: [{ kind: 'account-confirm', sentAt: '2031-03-01T10:00:00+00:00' }],
  });
  expect(JSON.parse(content)).toEqual({
    language,
    messages: [{ kind, sentAt: '2031-03-01T10:00:00+00:00' }],
  });
  expect(content).not.toContain('account-confirm');
});

it('indents and orders object keys consistently while preserving list order and readable Unicode', async () => {
  const first = {
    name: 'Łucja',
    messages: [
      { sentAt: '2031-03-01T10:00:00+00:00', kind: 'password-changed' },
      { kind: 'account-confirm', sentAt: '2031-03-02T10:00:00+00:00' },
    ],
    language: 'pl',
  };
  const reordered = {
    language: first.language,
    messages: first.messages.map(({ kind, sentAt }) => ({ kind, sentAt })),
    name: first.name,
  };
  const content = await accountExport(first);
  expect(content).toBe(await accountExport(reordered));
  expect(content).toContain('\n  "language": "pl",\n  "messages": [\n    {\n      "kind":');
  expect(content).toContain('"name": "Łucja"');
  expect(content.endsWith('\n')).toBe(true);
  const parsed = JSON.parse(content) as { messages: { sentAt: string }[] };
  expect(parsed.messages.map(message => message.sentAt)).toEqual(
    first.messages.map(message => message.sentAt),
  );
});

it('uses the localized fallback for a new mail kind without exposing its internal name', async () => {
  const content = await accountExport({
    language: 'en',
    messages: [{ kind: 'future-internal-kind', sentAt: '2031-03-01T10:00:00+00:00' }],
  });
  const parsed = JSON.parse(content) as { messages: { kind: string }[] };
  expect(parsed.messages[0]?.kind).toBe('Other mail');
  expect(content).not.toContain('future-internal-kind');
});
