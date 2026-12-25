const EMPTY_LOCATIONS = new Set(['NA', 'N A', 'NULL', 'NONE', 'UNKNOWN']);

export function normText(value: string): string {
  return value
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function normLocation(value: string | null | undefined): string {
  const text = normText(value ?? '');
  return EMPTY_LOCATIONS.has(text) ? '' : text;
}

/** The key under which a phrase is mapped. Long numbers, such as references, do not matter. */
export function phraseKey(value: string): string {
  return cut(normText(value).replace(/\d{4,}/g, '#'), 255);
}

/** Cuts by characters and not by UTF-16 units, because PostgreSQL counts characters. */
export function cut(value: string, length: number): string {
  return value.length <= length ? value : [...value].slice(0, length).join('');
}
