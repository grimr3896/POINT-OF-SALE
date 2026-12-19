import { MemoryDataStore } from './memoryStore.ts';
import { PostgresDataStore } from './postgresStore.ts';
import type { DataStore } from './storeTypes.ts';

let storeInstance: DataStore | null = null;

export function getStore(): DataStore {
  if (!storeInstance) {
    const databaseUrl = (process.env.DATABASE_URL || '').trim();

    // Production must never silently fall back to in-memory storage.
    // That would make POS transactions disappear on process restart.
    if (!databaseUrl && process.env.NODE_ENV === 'production') {
      throw new Error(
        'DATABASE_URL is required in production. Configure it in the deployment environment before starting GALAXY INN POS.',
      );
    }

    storeInstance = databaseUrl
      ? new PostgresDataStore(databaseUrl)
      : new MemoryDataStore();
  }
  return storeInstance;
}

export async function initDatabase(): Promise<DataStore> {
  const store = getStore();
  await store.init();
  return store;
}
