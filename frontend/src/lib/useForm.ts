import { useState, type SyntheticEvent } from 'react';
import { toApiError, type ApiError } from '../api/errors';
import type { Check } from './validation';

type Values = Record<string, string>;
type Errors<T> = Partial<Record<keyof T, string>>;

interface Options<T extends Values> {
  initial: T;
  checks: Partial<Record<keyof T, Check>>;
  submit: (values: T) => Promise<unknown>;
}

export interface FieldProps {
  name: string;
  value: string;
  error: string | undefined;
  onValue: (value: string) => void;
}

/** Field errors of the API use JSON paths. The last part names the form field. */
function fieldOf(path: string): string {
  return (
    path
      .split('.')
      .at(-1)
      ?.replace(/\[\d+\]$/, '') ?? path
  );
}

export function serverFieldErrors<T extends Values>(error: ApiError, values: T): Errors<T> {
  const result: Errors<T> = {};
  for (const item of error.errors) {
    const field = fieldOf(item.path);
    if (field in values) result[field as keyof T] ??= item.message;
  }
  return result;
}

export function useForm<T extends Values>({ initial, checks, submit }: Options<T>) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Errors<T>>({});
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const setValue = (name: keyof T, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  };

  const field = (name: keyof T & string): FieldProps => ({
    name,
    value: values[name] ?? '',
    error: errors[name],
    onValue: (value) => {
      setValue(name, value);
    },
  });

  const onSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const found: Errors<T> = {};
    for (const [name, check] of Object.entries(checks) as [keyof T, Check | undefined][]) {
      const message = check?.(values[name] ?? '');
      if (message) found[name] = message;
    }
    setErrors(found);
    setFailure(null);
    const firstInvalid = Object.keys(values).find((name) => found[name]);
    if (firstInvalid !== undefined) {
      form.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)?.focus();
      return;
    }
    setBusy(true);
    try {
      await submit(values);
    } catch (error) {
      const apiError = toApiError(error);
      const fields = serverFieldErrors(apiError, values);
      setErrors(fields);
      // A message that already sits next to its field is not repeated above the form.
      setFailure(Object.keys(fields).length > 0 ? null : apiError);
    } finally {
      setBusy(false);
    }
  };

  return { values, setValue, field, errors, failure, busy, onSubmit };
}
