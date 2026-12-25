import type { Tx } from '../database/prisma.service.js';

/**
 * Serialises operations that count rows of a workspace before they insert or remove one. The lock
 * does not block inserts that only refer to the workspace.
 */
export async function lockTenant(tx: Tx, tenantId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM tenant WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
}
