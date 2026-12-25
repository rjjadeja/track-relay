import type { ShipmentCreate } from '../api/types';

export type Check = (value: string) => string | null;

export const required =
  (label: string): Check =>
  (value) =>
    value.trim() === '' ? `${label} is required.` : null;

export const lengthBetween =
  (label: string, min: number, max: number): Check =>
  (value) => {
    const length = value.trim().length;
    if (length < min) return `${label} needs at least ${min} characters.`;
    return length > max ? `${label} can have at most ${max} characters.` : null;
  };

export const email: Check = (value) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? null : 'Enter a valid email address.';

export const password: Check = (value) => {
  if (value.length < 10) return 'Use at least 10 characters.';
  return value.length > 128 ? 'Use at most 128 characters.' : null;
};

export const normaliseTrackingNumber = (value: string): string =>
  value.replace(/\s+/g, '').toUpperCase();

export const trackingNumber: Check = (value) => {
  const normalised = normaliseTrackingNumber(value);
  if (normalised === '') return 'Enter a tracking number.';
  if (normalised.length < 4 || normalised.length > 64)
    return 'A tracking number has 4 to 64 characters.';
  return /^[A-Z0-9][A-Z0-9-]*$/.test(normalised) ? null : 'Use only letters, digits and hyphens.';
};

export const httpsUrl: Check = (value) => {
  if (!URL.canParse(value.trim())) return 'Enter a full URL, for example https://example.com/hook.';
  return new URL(value.trim()).protocol === 'https:' ? null : 'The URL must start with https://.';
};

export const MAX_BATCH = 100;

export interface BatchParse {
  shipments: ShipmentCreate[];
  errors: { line: number; message: string }[];
}

/** One shipment per line: the tracking number, then an optional reference after a comma. */
export function parseBatch(text: string, carrier: string): BatchParse {
  const shipments: ShipmentCreate[] = [];
  const errors: BatchParse['errors'] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    if (raw.trim() === '') return;
    const [number = '', ...rest] = raw.split(/[,;\t]/);
    const reference = rest.join(',').trim();
    const message =
      trackingNumber(number) ??
      (reference.length > 100 ? 'A reference has at most 100 characters.' : null);
    if (message !== null) {
      errors.push({ line: index + 1, message });
      return;
    }
    shipments.push({
      trackingNumber: normaliseTrackingNumber(number),
      ...(reference === '' ? {} : { reference }),
      ...(carrier === '' ? {} : { carrier }),
    });
  });
  if (shipments.length > MAX_BATCH) {
    errors.push({ line: 0, message: `Register at most ${MAX_BATCH} numbers at a time.` });
  }
  return { shipments, errors };
}
