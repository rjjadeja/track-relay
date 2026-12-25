const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;

/** Reads a carrier time without offset as India Standard Time. Unreadable text gives an invalid date. */
export function parseIndiaTime(value: string | null | undefined): Date {
  const local = LOCAL_TIME.exec(value?.trim() ?? '');
  return new Date(local ? `${local[1]}T${local[2]}+05:30` : (value ?? ''));
}
