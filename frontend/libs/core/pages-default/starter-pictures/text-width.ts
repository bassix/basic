/**
 * Text in an SVG does not wrap by itself, and the server has no canvas to measure it. These tables hold the advance
 * widths of the website typeface (Jost, `docs/fonts.md`) in hundredths of the text size, grouped by width. Kerning is
 * left out: it only makes a line shorter.
 */
type Widths = Readonly<Record<number, string>>;

const REGULAR: Widths = {
  21: '-',
  23: 'lł',
  24: 'Jt',
  25: 'IjÌÍÎÏ',
  26: 'iìíîï',
  27: '|',
  28: '’',
  29: "'f",
  30: ' !.:[]¡',
  31: '(),{}',
  33: ';',
  34: 'r',
  38: '`',
  40: 'sś',
  42: 'x',
  44: 'kvyýÿ',
  45: '1LŁ',
  46: 'zźż',
  47: '"T',
  48: 'acçć“”„',
  49: 'àáâãäåą',
  50: 'F_',
  51: '^«»',
  52: '/\\eèéêëę',
  53: '7hnuñùúûüń',
  55: '38EPSZoÈÉÊËÞòóôõöøĘŚŹŻ',
  56: '5?BRXYÝ¿',
  57: '2Kbdgpqßþ',
  58: '$469~ð',
  59: '*',
  60: '0×',
  61: '#',
  62: '+=÷',
  63: 'UÙÚÛÜ',
  64: '<>',
  66: 'AVÀÁÂÃÄÅĄ',
  68: '&DwÐ',
  69: 'CÇĆ',
  72: 'H',
  75: '%',
  77: '@',
  78: 'GNmÑŃ',
  79: 'OQÒÓÔÕÖØ',
  81: 'M',
  83: 'æ',
  90: 'œ…',
  96: 'Æ',
  99: 'WŒ',
};

const SEMIBOLD: Widths = {
  22: '-',
  26: 'lł',
  27: 'ijìíîï',
  29: 't',
  30: " 'IJÌÍÎÏ",
  31: '’',
  32: ',.:',
  33: '!()f|¡',
  34: '[]',
  37: ';{}',
  38: '`',
  39: 'r',
  44: 'sś',
  49: '1cçć',
  50: '"Lvxyzýÿźż',
  51: '^Ł',
  52: '_a',
  53: 'Tkàáâãäåą«»',
  54: 'F\\“”„',
  55: 'ø',
  56: 'ehnuèéêëñùúûüęń',
  58: '/7o~òóôõö',
  59: '*EÈÉÊËÞßĘ',
  60: '38PSZbdgpq×þŚŹŻ',
  61: '$?ð¿',
  62: '5=R',
  63: '2BYÝ÷',
  64: '069<>',
  65: '#X',
  66: '+4K',
  68: 'UÙÚÛÜ',
  70: 'CÇĆ',
  71: 'AVÀÁÂÃÄÅĄ',
  72: 'DÐ',
  73: '&',
  74: 'w',
  76: 'H',
  77: '@',
  79: 'NÑØŃ',
  80: 'G',
  81: 'OmÒÓÔÕÖ',
  84: 'Q',
  87: '%Mæ',
  90: 'œ',
  92: '…',
  99: 'Œ',
  104: 'W',
  105: 'Æ',
};

const table = (widths: Widths): ReadonlyMap<string, number> =>
  new Map(
    Object.entries(widths).flatMap(([width, letters]) =>
      Array.from(letters, letter => [letter, Number(width)] as const),
    ),
  );

const TABLES = { regular: table(REGULAR), semibold: table(SEMIBOLD) };

/** A letter outside the tables counts as a wide one, so an estimate is never too short. */
const UNKNOWN = 100;

export type Weight = keyof typeof TABLES;

export function textWidth(text: string, size: number, weight: Weight): number {
  const widths = TABLES[weight];
  return (
    Array.from(text).reduce((sum, letter) => sum + (widths.get(letter) ?? UNKNOWN), 0) *
    (size / 100)
  );
}

/** Breaks a text at its spaces. A word that is wider than the line stays whole; the spec of the scenes finds it. */
export function wrap(text: string, width: number, size: number, weight: Weight): readonly string[] {
  const lines: string[] = [];
  let line = '';

  for (const word of text.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (line && textWidth(longer, size, weight) > width) {
      lines.push(line);
      line = word;
    } else {
      line = longer;
    }
  }

  return [...lines, line];
}
