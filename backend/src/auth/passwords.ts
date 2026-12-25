import { hash, verify } from '@node-rs/argon2';

const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

// Hash of a random value that nobody knows. It keeps the response time equal for unknown accounts.
const DUMMY_HASH = hash(crypto.randomUUID(), OPTIONS);

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(storedHash: string | undefined, password: string) {
  const matches = await verify(storedHash ?? (await DUMMY_HASH), password);
  return storedHash !== undefined && matches;
}
