// Number, time and duration formats in de-DE for all views (the texts stay English). Unknown stays "unknown", never 0.
const numberFormat = new Intl.NumberFormat("de-DE");
const compactFormat = new Intl.NumberFormat("de-DE", { notation: "compact", maximumFractionDigits: 1 });

export const formatNumber = (value) => (value === null || value === undefined ? "unknown" : numberFormat.format(value));
export const formatCompact = (value) => (value >= 1000 ? compactFormat.format(value) : numberFormat.format(value));
export const shortSha = (sha) => (typeof sha === "string" && sha ? sha.slice(0, 8) : "–");
export const dayLabel = (day) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;

// formatTime: day, month and time; `year` adds the year (log entries reach back across months).
export function formatTime(iso, year = false) {
  if (!iso) return "time unknown";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "time unknown";
  return date.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", ...(year ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// formatAge: age since last_success_at, never since render time or a failed fetch.
export function formatAge(iso, now = Date.now()) {
  if (!iso) return "never succeeded";
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  return `${Math.round(seconds / 3600)} h ago`;
}

// formatInterval: collection interval from interval_s (null when absent).
export function formatInterval(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const whole = Math.round(seconds);
  if (whole >= 3600 && whole % 3600 === 0) return `every ${whole / 3600} h`;
  if (whole >= 60 && whole % 60 === 0) return `every ${whole / 60} min`;
  return `every ${whole} s`;
}

// formatWhen: date and time plus the age, so an event of yesterday never looks like one of today.
export function formatWhen(iso, now = Date.now()) {
  if (!iso) return { date: "time unknown", age: "" };
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { date: "time unknown", age: "" };
  const minutes = Math.max(0, Math.round((now - date.getTime()) / 60000));
  const age = minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
  return { date: date.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), age };
}

// hoursText: lead times in hours below two days, otherwise in days.
export function hoursText(value) {
  if (value === null || value === undefined) return "unknown";
  return value < 48 ? `${formatNumber(value)} h` : `${formatNumber(Math.round((value / 24) * 10) / 10)} days`;
}

// minutesText: agent time in minutes below two hours, otherwise in hours.
export function minutesText(value) {
  if (value === null || value === undefined) return "unknown";
  return value < 120 ? `${formatNumber(value)} min` : `${formatNumber(Math.round((value / 60) * 10) / 10)} h`;
}
