import type { Tenant, User } from '../generated/prisma/client.js';

export function toUserView(user: User) {
  const { id, email, name, role, createdAt } = user;
  return { id, email, name, role, createdAt };
}

export function toTenantView(tenant: Tenant) {
  const { id, name, isDemo, createdAt } = tenant;
  return { id, name, isDemo, createdAt };
}
