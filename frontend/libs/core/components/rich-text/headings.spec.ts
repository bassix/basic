import { richTextHeadings } from './headings';

describe('richTextHeadings', () => {
  it('lists the text of every second-level heading in order, an empty one as an empty string', () => {
    expect(
      richTextHeadings(
        '<h1>Title</h1><h2>Provider</h2><p>a</p><h3>Detail</h3><h2> Contact <em>and</em> mail </h2><h2></h2>',
        document,
      ),
    ).toEqual(['Provider', 'Contact and mail', '']);
  });

  it('counts only the headings that bx-rich-text renders: nothing from removed markup', () => {
    expect(
      richTextHeadings(
        '<h2>One</h2><form><h2>Gone</h2></form><script>x</script><h2>Two</h2>',
        document,
      ),
    ).toEqual(['One', 'Two']);
  });

  it('answers an empty list for a text without headings', () => {
    expect(richTextHeadings('<p>Body</p>', document)).toEqual([]);
  });
});
