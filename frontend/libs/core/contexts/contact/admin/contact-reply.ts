import { type ContactRequestSummary } from '../api';

export interface ReplyBlock {
  readonly quoted: boolean;
  readonly text: string;
}

/** Consecutive quote lines share one block; every other character and line break remains text. */
export function replyBlocks(message: string): readonly ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  for (const line of message.split(/\r\n|\r|\n/)) {
    const quoted = line.startsWith('>');
    const text = quoted ? line.replace(/^> ?/, '') : line;
    const last = blocks.at(-1);
    if (last?.quoted === quoted)
      blocks[blocks.length - 1] = { quoted, text: `${last.text}\n${text}` };
    else blocks.push({ quoted, text });
  }
  return blocks;
}

/** Match the server's bounded subject before a manual preview is requested. */
export function replySubject(request: Pick<ContactRequestSummary, 'subject' | 'message'>): string {
  const subject = request.subject?.replace(/[\r\n]/g, ' ').trim() ?? '';
  const topic =
    subject === '' ? request.message.trim().split(/\s+/).slice(0, 8).join(' ') : subject;
  return `Re: ${Array.from(topic).slice(0, 150).join('')}`;
}
