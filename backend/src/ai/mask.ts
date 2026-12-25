import { cut } from '../normalisation/text.js';

const MAX_LENGTH = 300;

/** Removes what could identify a person before text leaves the service. */
export function maskText(text: string): string {
  const masked = text
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/\S+@\S+/g, '')
    .replace(/\d{4,}/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
  return cut(masked, MAX_LENGTH);
}
