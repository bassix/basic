// Output of an agent run (R-54-07): private key blocks are removed line by line while the output streams, before it is
// cut, so a block whose BEGIN marker left the kept tail never shows its body; the tail always starts at a line
// boundary, so no token is cut into an unrecognizable rest. Every stream (stdout, stderr) has its own line buffer and
// block state, so interleaved output cannot split a marker. Further redaction happens on delivery (redact.mjs).
const BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const END = /-----END [A-Z ]*PRIVATE KEY-----/;
const MAX_LINE = 64 * 1024;
// Characters kept of an overlong line: enough for a marker that starts in the cut part.
const CARRY = 128;

export function createOutputTail(tailBytes) {
  let tail = "";
  const streams = new Map();

  const keep = (line) => {
    tail += line;
    if (tail.length > tailBytes) {
      const cut = tail.slice(tail.length - tailBytes);
      const start = cut.indexOf("\n");
      tail = start < 0 ? "" : cut.slice(start + 1);
    }
  };

  // filter decides per complete line: inside a key block nothing passes, the block becomes one marker line.
  const filter = (state, line) => {
    if (state.inBlock) {
      if (END.test(line)) {
        state.inBlock = false;
        keep("[REDACTED PRIVATE KEY]\n");
      }
      return;
    }
    if (BEGIN.test(line)) {
      if (END.test(line)) keep("[REDACTED PRIVATE KEY]\n");
      else state.inBlock = true;
      return;
    }
    keep(line);
  };

  const stateOf = (stream) => {
    if (!streams.has(stream)) streams.set(stream, { pending: "", inBlock: false, cut: false });
    return streams.get(stream);
  };

  // scan only tracks markers in a cut line, nothing of it is kept: a block opens on a BEGIN without a later END and
  // closes on an END.
  const scan = (state, text) => {
    if (!state.inBlock) {
      const begin = text.search(BEGIN);
      if (begin >= 0 && !END.test(text.slice(begin))) state.inBlock = true;
    } else if (END.test(text)) {
      state.inBlock = false;
      keep("[REDACTED PRIVATE KEY]\n");
    }
  };

  return {
    push(chunk, stream = "stdout") {
      const state = stateOf(stream);
      state.pending += chunk;
      let newline;
      while ((newline = state.pending.indexOf("\n")) >= 0) {
        const line = state.pending.slice(0, newline + 1);
        state.pending = state.pending.slice(newline + 1);
        if (state.cut) scan(state, line);
        else filter(state, line);
        state.cut = false;
      }
      // An overlong line is dropped up to its newline; its last characters stay only to recognize a marker that the
      // cut splits, they are never shown.
      if (state.pending.length > MAX_LINE) {
        scan(state, state.pending);
        if (!state.inBlock && !state.cut) keep("[line longer than 64 KiB cut]\n");
        state.cut = true;
        state.pending = state.pending.slice(-CARRY);
      }
    },
    // end passes the last line of every stream without a newline; an unclosed key block stays hidden.
    end() {
      for (const state of streams.values()) {
        if (state.pending && state.cut) scan(state, state.pending);
        else if (state.pending) filter(state, state.pending);
        if (state.inBlock) keep("[REDACTED PRIVATE KEY]\n");
        Object.assign(state, { pending: "", inBlock: false, cut: false });
      }
    },
    text: () => tail,
  };
}
