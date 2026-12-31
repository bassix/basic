import { decodeParts, maskContact } from './masked-contact';

/** The server side of the masking, as in docs/security.md: chunks of four, each reversed, Base64. */
function mask(value: string): string[] {
  return (value.match(/.{1,4}/gu) ?? []).map(chunk =>
    Buffer.from(Array.from(chunk).reverse().join(''), 'utf8').toString('base64'),
  );
}

describe('decodeParts', () => {
  it('decodes every part, reverses its characters and joins the parts', () => {
    // "info" reversed is "ofni", "@exa" is "axe@", "mple" is "elpm", ".com" is "moc."
    expect(decodeParts(['b2ZuaQ==', 'YXhlQA==', 'ZWxwbQ==', 'bW9jLg=='])).toBe('info@example.com');
  });

  it.each(['info@example.com', '+49 221 4710567', '', 'a', 'sales@exämple.test'])(
    'restores %p from the masking of the server',
    value => {
      expect(decodeParts(mask(value))).toBe(value);
    },
  );

  it('keeps the order of the parts', () => {
    expect(decodeParts(['MjE=', 'NDM='])).toBe('1234');
  });
});

describe('maskContact', () => {
  it.each(['info@example.com', '+00 000 000 0002', 'sales@exämple.test'])(
    'masks %p exactly as the server does',
    value => {
      expect(maskContact('email', value)).toEqual({ kind: 'email', parts: mask(value) });
      expect(decodeParts(maskContact('phone', value).parts)).toBe(value);
    },
  );
});
