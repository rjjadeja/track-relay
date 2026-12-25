import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import type { FieldProps } from '../lib/useForm';

interface Frame {
  label: string;
  hint?: ReactNode;
  optional?: boolean;
}

function FieldFrame({
  id,
  label,
  hint,
  optional,
  error,
  children,
}: Frame & { id: string; error: string | undefined; children: ReactNode }) {
  return (
    <div className={error ? 'field invalid' : 'field'}>
      <label htmlFor={id}>
        {label}
        {optional && <span className="optional"> optional</span>}
      </label>
      {children}
      {error ? (
        <p className="field-error" id={`${id}-note`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="hint" id={`${id}-note`}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

const describe = (id: string, error: string | undefined, hint: ReactNode) => ({
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error || hint ? `${id}-note` : undefined,
});

type InputProps = Frame &
  FieldProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'name'>;

export function TextField({ label, hint, optional, error, onValue, ...input }: InputProps) {
  const id = useId();
  return (
    <FieldFrame {...{ id, label, hint, error }} optional={optional ?? false}>
      <input
        {...input}
        {...describe(id, error, hint)}
        id={id}
        onChange={(event) => {
          onValue(event.target.value);
        }}
      />
    </FieldFrame>
  );
}

export function TextArea({
  label,
  hint,
  optional,
  error,
  onValue,
  name,
  value,
  rows = 7,
  placeholder,
}: Frame & FieldProps & { rows?: number; placeholder?: string }) {
  const id = useId();
  return (
    <FieldFrame {...{ id, label, hint, error }} optional={optional ?? false}>
      <textarea
        {...{ id, name, value, rows, placeholder }}
        {...describe(id, error, hint)}
        className="mono"
        spellCheck={false}
        onChange={(event) => {
          onValue(event.target.value);
        }}
      />
    </FieldFrame>
  );
}

type SelectProps = Frame &
  FieldProps &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value' | 'name'>;

export function SelectField({
  label,
  hint,
  optional,
  error,
  onValue,
  children,
  ...select
}: SelectProps) {
  const id = useId();
  return (
    <FieldFrame {...{ id, label, hint, error }} optional={optional ?? false}>
      <select
        {...select}
        {...describe(id, error, hint)}
        id={id}
        onChange={(event) => {
          onValue(event.target.value);
        }}
      >
        {children}
      </select>
    </FieldFrame>
  );
}

/** A compact select for filter bars. The label is read out and shown as the first option. */
export function FilterSelect<T extends string>({
  label,
  value,
  options,
  onValue,
}: {
  label: string;
  value: T | '';
  options: readonly (readonly [T, string])[];
  onValue: (value: T | '') => void;
}) {
  return (
    <select
      className={value === '' ? 'filter' : 'filter on'}
      aria-label={label}
      value={value}
      onChange={(event) => {
        onValue(event.target.value as T | '');
      }}
    >
      <option value="">{label}: any</option>
      {options.map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  );
}

export function Choice<T extends string>({
  legend,
  name,
  value,
  options,
  onValue,
}: {
  legend: string;
  name: string;
  value: T;
  options: readonly { value: T; label: string; help?: string }[];
  onValue: (value: T) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className={option.value === value ? 'on' : ''}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => {
              onValue(option.value);
            }}
          />
          <span>
            <strong>{option.label}</strong>
            {option.help && <small>{option.help}</small>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
