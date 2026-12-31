// Source errors (R-51-14, R-95-07): only our own fixed messages without host paths appear publicly.
// Foreign errors (file system, processes, runtime) are reduced to their code and a fixed text.

export function sourceError(code, message) {
  return Object.assign(new Error(message), { code, expose: true });
}

const FIXED = {
  ENOENT: "not found",
  EACCES: "permission denied",
  EPERM: "permission denied",
  ENAMETOOLONG: "path too long",
  ELOOP: "too many symlinks",
  EMFILE: "too many open files",
  TIMEOUT: "time limit exceeded",
};

// publicError returns { code, message } without foreign error texts; messages are additionally capped at 300 characters.
export function publicError(error) {
  const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : "ERROR";
  const message = error?.expose ? String(error.message) : `Read failed (${FIXED[code] ?? code})`;
  return { code, message: message.slice(0, 300) };
}
