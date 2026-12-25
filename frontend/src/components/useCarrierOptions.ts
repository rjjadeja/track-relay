import { useQuery } from '@tanstack/react-query';
import { queries } from '../api/queries';

/** Carrier code and name pairs for filters and forms. Empty until the list has arrived. */
export function useCarrierOptions(onlyConfigured = false): [string, string][] {
  const carriers = useQuery(queries.carriers());
  return (carriers.data?.data ?? [])
    .filter((carrier) => !onlyConfigured || carrier.configured)
    .map((carrier) => [carrier.code, carrier.name]);
}
