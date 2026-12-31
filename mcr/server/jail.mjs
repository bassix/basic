// The service's only write path into its storage mcr/var (R-51-15, pre-reviews for round 5 of PR #14).
// Storage (store.mjs) and working directory (Git copy, statistics) write exclusively through createJail; a test
// proves that their modules contain no direct fs write calls. Every access checks immediately beforehand:
// the root is a real directory with an unchanged real path, every directory component up to the parent is a
// real directory (no link); new files are created exclusively with O_NOFOLLOW, appending likewise with O_NOFOLLOW.
//
// Trust boundary: Node has no openat. A window of one system call remains between check and access;
// exploiting it requires write permission on mcr/var as the service's user, that is, an attacker
// who can already do everything the service can.
import { chmodSync, closeSync, constants, lstatSync, mkdirSync, mkdtempSync, openSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, isAbsolute, join, normalize, sep } from "node:path";
import { sourceError } from "./errors.mjs";

const NEW_FILE = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
const APPEND = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW;

// createJail(root, fail): fail(kind) returns the caller's error for MISSING, SYMLINK, NOT_DIR, REPLACED, PATH.
export function createJail(root, fail) {
  let expected = null;

  function kindOf(path) {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return "MISSING";
    if (info.isSymbolicLink()) return "SYMLINK";
    return info.isDirectory() ? "DIR" : "OTHER";
  }

  // check verifies the root and returns its real path; the first successful call fixes it.
  function check() {
    if (typeof root !== "string" || !isAbsolute(root)) throw fail("PATH");
    const kind = kindOf(root);
    if (kind !== "DIR") throw fail(kind === "OTHER" ? "NOT_DIR" : kind);
    const real = realpathSync(root);
    expected ??= real;
    if (real !== expected) throw fail("REPLACED");
    return real;
  }

  function segments(rel) {
    const normalized = typeof rel === "string" ? normalize(rel) : "";
    const parts = normalized.split(sep);
    if (!normalized || isAbsolute(normalized) || parts.some((part) => part === ".." || part === "." || part === "") || normalized.includes("\0")) throw fail("PATH");
    return parts;
  }

  // resolve verifies the root and every directory component up to the parent and returns the path under the real root.
  function resolve(rel) {
    const parts = segments(rel);
    let current = check();
    for (const part of parts.slice(0, -1)) {
      current = join(current, part);
      const kind = kindOf(current);
      if (kind !== "DIR") throw fail(kind === "OTHER" ? "NOT_DIR" : kind);
    }
    return join(current, parts.at(-1));
  }

  // A link at the target makes open fail with ELOOP or EEXIST; it is reported as SYMLINK.
  function linkError(path, error) {
    if ((error.code === "ELOOP" || error.code === "EEXIST") && kindOf(path) === "SYMLINK") return fail("SYMLINK");
    return error;
  }

  function openChecked(rel, flags, mode) {
    const path = resolve(rel);
    try {
      return openSync(path, flags, mode);
    } catch (error) {
      throw linkError(path, error);
    }
  }

  const jail = {
    root,
    check,
    // path returns a checked path for reading.
    path: (rel) => resolve(rel),
    // ensureRoot creates the root if it is missing; a link in its place is rejected.
    ensureRoot(mode = 0o700) {
      const kind = kindOf(root);
      if (kind === "MISSING") mkdirSync(root, { recursive: true, mode });
      return check();
    },
    mkdir(rel, mode = 0o700) {
      const path = resolve(rel);
      try {
        mkdirSync(path, { mode });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const kind = kindOf(path);
        if (kind !== "DIR") throw fail(kind === "OTHER" ? "NOT_DIR" : kind);
      }
    },
    // mkdirs creates each component individually and checks it while doing so.
    mkdirs(rel, mode = 0o700) {
      const parts = segments(rel);
      for (let i = 1; i <= parts.length; i++) jail.mkdir(parts.slice(0, i).join(sep), mode);
    },
    mkdtemp(prefix) {
      if (prefix.includes(sep)) throw fail("PATH");
      return basename(mkdtempSync(join(check(), prefix)));
    },
    writeNew(rel, data, mode = 0o600) {
      const fd = openChecked(rel, NEW_FILE, mode);
      try {
        writeFileSync(fd, data);
      } finally {
        closeSync(fd);
      }
    },
    append(rel, data) {
      const fd = openChecked(rel, APPEND, 0o600);
      try {
        writeFileSync(fd, data);
      } finally {
        closeSync(fd);
      }
    },
    // replace writes an exclusively created intermediate file and renames it; rename follows no link.
    replace(rel, data, mode = 0o600) {
      const temporary = `${rel}.${process.pid}.tmp`;
      jail.remove(temporary);
      jail.writeNew(temporary, data, mode);
      renameSync(resolve(temporary), resolve(rel));
    },
    chmod(rel, mode) {
      const path = resolve(rel), info = lstatSync(path);
      if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1) throw fail("SYMLINK");
      chmodSync(path, mode);
    },
    move(from, to) { renameSync(resolve(from), resolve(to)); },
    // remove deletes only within the checked root; a link as the last component is itself removed, never followed.
    remove(rel) {
      rmSync(resolve(rel), { recursive: true, force: true });
    },
    // openNew returns a FileHandle for an exclusively created file (for bounded data streams).
    async openNew(rel, mode = 0o600) {
      const path = resolve(rel);
      try {
        return await open(path, NEW_FILE, mode);
      } catch (error) {
        throw linkError(path, error);
      }
    },
  };
  return jail;
}

// createWorkJail: write path into mcr/var/tmp for the Git copy and statistics; every violation is a source error WORKDIR.
// The real path is recorded on creation (the service loads storage before the adapters).
export function createWorkJail(tmpDir) {
  const jail = createJail(tmpDir, () => sourceError("WORKDIR", "Working directory is not a real directory or was replaced"));
  try {
    jail.check();
  } catch {
    // If it is still missing, the first access fixes the path or reports the error.
  }
  return jail;
}
