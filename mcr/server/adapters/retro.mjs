// Reader for retrospectives and lessons learned (R-51-08, catalog Q-RETRO, K-41, K-42).
import { publicError } from "../errors.mjs";
import { listMarkdown, readLimited } from "./files.mjs";
import { tableAfter } from "./plan.mjs";

const MAX_BYTES = 128 * 1024;
const MAX_FILES = 500;

// openFields counts lines whose field value is still `OPEN`; the template's explanatory header text does not count.
export function openFields(markdown) {
  return markdown.split("\n").filter((line) => /^(- [^:]+: |)OPEN\b/.test(line.trim())).length;
}

export function createRetroAdapter({ root }) {
  return {
    id: "retro",
    async run() {
      const names = listMarkdown(root, "docs/retro") ?? [];
      const notes = [];
      const retros = [];
      const candidates = names.filter((n) => /^\d+\.md$/.test(n));
      if (candidates.length > MAX_FILES) notes.push(`Retrospective inventory limited to ${MAX_FILES} of ${candidates.length} files`);
      for (const name of candidates.slice(0, MAX_FILES)) {
        try {
          const text = readLimited(root, `docs/retro/${name}`, MAX_BYTES);
          retros.push({ issue: Number(name.replace(".md", "")), file: `docs/retro/${name}`, open_fields: openFields(text) });
        } catch (error) {
          notes.push(`docs/retro/${name}: ${publicError(error).message}`);
        }
      }
      let lessons = null;
      try {
        const text = readLimited(root, "plan/01-lessons.md", 512 * 1024);
        const table = text && tableAfter(text, "From this project");
        lessons = table ? table.rows.map(([date, source]) => ({ date, source })) : null;
        if (!table) notes.push("Section \"From this project\" in plan/01-lessons.md missing");
      } catch (error) {
        notes.push(`plan/01-lessons.md: ${publicError(error).message}`);
      }
      retros.sort((a, b) => a.issue - b.issue);
      return { data: { retros, lessons }, partial: notes.length > 0, notes };
    },
  };
}
