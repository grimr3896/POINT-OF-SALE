import { MemoryDataStore } from './memoryStore.ts';
import { PostgresDataStore } from './postgresStore.ts';
import type { DataStore } from './storeTypes.ts';

let storeInstance: DataStore | null = null;

export function getStore(): DataStore {
  if (!storeInstance) {
    const databaseUrl = (process.env.DATABASE_URL || '').trim();
    if (databaseUrl) {
      storeInstance = new PostgresDataStore(databaseUrl);
    } else {
      storeInstance = new MemoryDataStore();
    }
  }
  return storeInstance;
}

export async function initDatabase(): Promise<DataStore> {
  const store = getStore();
  await store.init();
  return store;
}
