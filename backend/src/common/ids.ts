import { v7, validate } from 'uuid';

export function newId(): string {
  return v7();
}

export function isUuid(value: string): boolean {
  return validate(value);
}
