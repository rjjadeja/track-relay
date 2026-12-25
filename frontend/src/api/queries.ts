import {
  keepPreviousData,
  QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import {
  deliveryInterval,
  IDLE_INTERVAL_MS,
  LIVE_INTERVAL_MS,
  shipmentInterval,
} from '../lib/journey';
import { api, unwrap } from './client';
import { toApiError } from './errors';
import type {
  DeliveryQuery,
  FailedDeliveryQuery,
  MappingQuery,
  ShipmentQuery,
  StuckQuery,
} from './types';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 2_000,
        // Sleeping servers are handled below this layer. Other failures get one more chance.
        retry: (count, error) => count < 1 && toApiError(error).status >= 500,
      },
    },
  });
}

export const queries = {
  publicConfig: () =>
    queryOptions({
      queryKey: ['public-config'],
      queryFn: () => unwrap(api.GET('/public/config')),
      staleTime: 5 * 60_000,
    }),
  publicTracking: (publicId: string) =>
    queryOptions({
      queryKey: ['public-tracking', publicId],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/public/track/{publicId}', { params: { path: { publicId } }, signal })),
      refetchInterval: 15_000,
    }),
  summary: (live: boolean) =>
    queryOptions({
      queryKey: ['summary'],
      queryFn: ({ signal }) => unwrap(api.GET('/insights/summary', { signal })),
      refetchInterval: live ? LIVE_INTERVAL_MS : IDLE_INTERVAL_MS,
    }),
  shipments: (query: ShipmentQuery) =>
    queryOptions({
      queryKey: ['shipments', 'list', query],
      queryFn: ({ signal }) => unwrap(api.GET('/shipments', { params: { query }, signal })),
      placeholderData: keepPreviousData,
      refetchInterval: ({ state }) => shipmentInterval(state.data?.data),
    }),
  shipment: (id: string) =>
    queryOptions({
      queryKey: ['shipments', 'detail', id],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/shipments/{id}', { params: { path: { id } }, signal })),
      refetchInterval: ({ state }) => shipmentInterval(state.data ? [state.data] : undefined),
    }),
  shipmentEvents: (id: string, cursor: string | undefined) =>
    queryOptions({
      queryKey: ['shipments', 'events', id, cursor],
      queryFn: ({ signal }) =>
        unwrap(
          api.GET('/shipments/{id}/events', {
            params: { path: { id }, query: { limit: 50, ...(cursor ? { cursor } : {}) } },
            signal,
          }),
        ),
      placeholderData: keepPreviousData,
    }),
  rawPayload: (id: string, eventId: string) =>
    queryOptions({
      queryKey: ['shipments', 'raw', id, eventId],
      queryFn: ({ signal }) =>
        unwrap(
          api.GET('/shipments/{id}/events/{eventId}/raw', {
            params: { path: { id, eventId } },
            signal,
          }),
        ),
      staleTime: Infinity,
    }),
  stuck: (query: StuckQuery) =>
    queryOptions({
      queryKey: ['insights', 'stuck', query],
      queryFn: ({ signal }) => unwrap(api.GET('/insights/stuck', { params: { query }, signal })),
      placeholderData: keepPreviousData,
      refetchInterval: IDLE_INTERVAL_MS,
    }),
  failedDeliveries: (query: FailedDeliveryQuery) =>
    queryOptions({
      queryKey: ['insights', 'failed', query],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/insights/failed-deliveries', { params: { query }, signal })),
      placeholderData: keepPreviousData,
      refetchInterval: IDLE_INTERVAL_MS,
    }),
  performance: (periodDays: 7 | 30 | 90) =>
    queryOptions({
      queryKey: ['insights', 'performance', periodDays],
      queryFn: ({ signal }) =>
        unwrap(
          api.GET('/insights/carrier-performance', { params: { query: { periodDays } }, signal }),
        ),
      placeholderData: keepPreviousData,
    }),
  carriers: () =>
    queryOptions({
      queryKey: ['carriers'],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/carriers', { params: { query: { limit: 100 } }, signal })),
      staleTime: 30_000,
    }),
  carrierAccounts: (enabled: boolean) =>
    queryOptions({
      queryKey: ['carrier-accounts'],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/carrier-accounts', { params: { query: { limit: 100 } }, signal })),
      enabled,
    }),
  mappings: (query: MappingQuery) =>
    queryOptions({
      queryKey: ['mappings', query],
      queryFn: ({ signal }) => unwrap(api.GET('/status-mappings', { params: { query }, signal })),
      placeholderData: keepPreviousData,
      refetchInterval: IDLE_INTERVAL_MS,
    }),
  endpoints: (cursor?: string) =>
    queryOptions({
      queryKey: ['endpoints', cursor],
      queryFn: ({ signal }) =>
        unwrap(
          api.GET('/webhook-endpoints', {
            params: { query: { limit: 50, ...(cursor ? { cursor } : {}) } },
            signal,
          }),
        ),
    }),
  deliveries: (query: DeliveryQuery) =>
    queryOptions({
      queryKey: ['deliveries', 'list', query],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/webhook-deliveries', { params: { query }, signal })),
      placeholderData: keepPreviousData,
      refetchInterval: ({ state }) => deliveryInterval(state.data?.data),
    }),
  delivery: (id: string) =>
    queryOptions({
      queryKey: ['deliveries', 'detail', id],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/webhook-deliveries/{id}', { params: { path: { id } }, signal })),
      refetchInterval: ({ state }) => deliveryInterval(state.data ? [state.data] : undefined),
    }),
  testReceiver: () =>
    queryOptions({
      queryKey: ['test-receiver', 'settings'],
      queryFn: ({ signal }) => unwrap(api.GET('/test-receiver', { signal })),
    }),
  testMessages: (cursor: string | undefined) =>
    queryOptions({
      queryKey: ['test-receiver', 'messages', cursor],
      queryFn: ({ signal }) =>
        unwrap(
          api.GET('/test-receiver/messages', {
            params: { query: { limit: 10, ...(cursor ? { cursor } : {}) } },
            signal,
          }),
        ),
      placeholderData: keepPreviousData,
      refetchInterval: LIVE_INTERVAL_MS,
    }),
  apiKeys: (cursor: string | undefined) =>
    queryOptions({
      queryKey: ['api-keys', cursor],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/api-keys', { params: { query: cursor ? { cursor } : {} }, signal })),
      placeholderData: keepPreviousData,
    }),
  users: (cursor: string | undefined, enabled: boolean) =>
    queryOptions({
      queryKey: ['users', cursor],
      queryFn: ({ signal }) =>
        unwrap(api.GET('/users', { params: { query: cursor ? { cursor } : {} }, signal })),
      placeholderData: keepPreviousData,
      enabled,
    }),
  scenarios: () =>
    queryOptions({
      queryKey: ['scenarios'],
      queryFn: ({ signal }) => unwrap(api.GET('/simulator/scenarios', { signal })),
      staleTime: Infinity,
    }),
};

/** A mutation that refreshes the named query groups after it succeeded. */
export function useAction<Input, Output>(
  action: (input: Input) => Promise<Output>,
  refreshes: string[],
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: () =>
      Promise.all(refreshes.map((key) => client.invalidateQueries({ queryKey: [key] }))),
  });
}
