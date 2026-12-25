import { useSearchParams } from 'react-router';

/** Filters live in the address, so a filtered list can be shared and survives a reload. */
export function useFilters<Name extends string>(names: readonly Name[]) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(names.map((name) => [name, params.get(name) ?? ''])) as Record<
    Name,
    string
  >;
  const set = (name: Name, value: string) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === '') next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: true },
    );
  };
  const clear = () => {
    setParams({}, { replace: true });
  };
  return {
    values,
    set,
    clear,
    active: names.some((name) => values[name] !== ''),
    key: params.toString(),
  };
}

/** Ignores values that someone typed into the address by hand. */
export function oneOf<T extends string>(value: string, allowed: readonly T[]): T | undefined {
  return allowed.find((item) => item === value);
}
