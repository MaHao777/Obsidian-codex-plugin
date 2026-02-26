export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function toYearMonth(iso: string): string {
  return iso.slice(0, 7);
}

export function toReadableTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString();
}

export function sanitizeTitle(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "Untitled Session";
  return trimmed.slice(0, 80);
}

export function squashWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

export function truncate(input: string, maxChars: number): string {
  if (input.length <= maxChars) return input;
  return `${input.slice(0, maxChars)}\n\n...[truncated]`;
}

export function trimBom(content: string): string {
  if (content.charCodeAt(0) === 0xfeff) {
    return content.slice(1);
  }
  return content;
}

export function normalizeSlash(path: string): string {
  return path.replace(/\\/g, "/");
}

export function splitLines(content: string): string[] {
  return content.replace(/\r\n/g, "\n").split("\n");
}

export function formatBackupSuffix(date = new Date()): string {
  const pad = (v: number) => v.toString().padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join("");
}
