import { replyBlocks, replySubject } from './contact-reply';

describe('reply blocks', () => {
  it('uses the same subjectless topic and header bounds as the server', () => {
    expect(
      replySubject({ subject: null, message: 'one two three four five six seven eight nine' }),
    ).toBe('Re: one two three four five six seven eight');
    expect(replySubject({ subject: '  Topic\r\nBcc: canary  ', message: '' })).toBe(
      'Re: Topic  Bcc: canary',
    );
    expect(replySubject({ subject: '😀'.repeat(151), message: '' })).toBe(
      'Re: ' + '😀'.repeat(150),
    );
  });

  it('groups consecutive quoted lines while preserving other whitespace and rendering canaries as text', () => {
    expect(replyBlocks('Answer\nLine two\n\n> first\n> <script>canary</script>\nAfter')).toEqual([
      { quoted: false, text: 'Answer\nLine two\n' },
      { quoted: true, text: 'first\n<script>canary</script>' },
      { quoted: false, text: 'After' },
    ]);
  });

  it.each(['\n', '\r\n', '\r'])(
    'normalizes %p line endings and strips only one quote level',
    sep => {
      const message = ['Answer', '> first', '>  indented', '>> nested', 'After', ''].join(sep);
      expect(replyBlocks(message)).toEqual([
        { quoted: false, text: 'Answer' },
        { quoted: true, text: 'first\n indented\n> nested' },
        { quoted: false, text: 'After\n' },
      ]);
    },
  );

  it('keeps indented quote markers as ordinary text', () => {
    expect(replyBlocks('  > literal\n\t> literal\n> quote')).toEqual([
      { quoted: false, text: '  > literal\n\t> literal' },
      { quoted: true, text: 'quote' },
    ]);
  });

  it('groups consecutive empty quoted lines', () => {
    expect(replyBlocks('>\n> \nEnd')).toEqual([
      { quoted: true, text: '\n' },
      { quoted: false, text: 'End' },
    ]);
  });
});
