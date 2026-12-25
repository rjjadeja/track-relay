import { ProblemException } from './problem.js';

const QUOTAS = {
  shipments: { normal: 1000, demo: 300, label: 'shipments' },
  apiKeys: { normal: 20, demo: 5, label: 'active API keys' },
  webhookEndpoints: { normal: 10, demo: 3, label: 'webhook endpoints' },
  members: { normal: 20, demo: 1, label: 'members' },
  runningJourneys: { normal: 50, demo: 30, label: 'running simulated journeys' },
} as const;

export function quotaOf(name: keyof typeof QUOTAS, isDemo: boolean): number {
  return isDemo ? QUOTAS[name].demo : QUOTAS[name].normal;
}

/** Throws when `count` rows after the operation would exceed the quota. */
export function assertQuota(name: keyof typeof QUOTAS, count: number, isDemo: boolean): void {
  const limit = quotaOf(name, isDemo);
  if (count > limit) {
    throw new ProblemException(
      'quota-exceeded',
      `This workspace may have at most ${limit} ${QUOTAS[name].label}.`,
    );
  }
}
