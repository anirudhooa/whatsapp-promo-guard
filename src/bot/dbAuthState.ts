import {
  BufferJSON,
  initAuthCreds,
  proto,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataTypeMap,
} from '@whiskeysockets/baileys';
import type { PromoStore } from '../db/store.js';

export async function useDbAuthState(
  store: PromoStore,
  tenantId: string
): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
  const writeData = async (keyId: string, data: unknown): Promise<void> => {
    const serialized = JSON.stringify(data, BufferJSON.replacer);
    await store.setAuthValue(tenantId, keyId, serialized);
  };

  const readData = async <T>(keyId: string): Promise<T | null> => {
    const raw = await store.getAuthValue(tenantId, keyId);
    if (!raw) return null;
    return JSON.parse(raw, BufferJSON.reviver) as T;
  };

  const removeData = async (keyId: string): Promise<void> => {
    await store.deleteAuthValue(tenantId, keyId);
  };

  const creds: AuthenticationCreds =
    (await readData<AuthenticationCreds>('creds')) ?? initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data: { [id: string]: SignalDataTypeMap[typeof type] } = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData<SignalDataTypeMap[typeof type]>(`${type}-${id}`);
              if (type === 'app-state-sync-key' && value) {
                value = proto.Message.AppStateSyncKeyData.fromObject(
                  value as Record<string, unknown>
                ) as unknown as SignalDataTypeMap[typeof type];
              }
              if (value) {
                data[id] = value;
              }
            })
          );
          return data;
        },
        set: async (data) => {
          const tasks: Promise<void>[] = [];
          for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
            const categoryData = data[category];
            if (!categoryData) continue;
            for (const id of Object.keys(categoryData)) {
              const value = categoryData[id];
              const keyId = `${category}-${id}`;
              tasks.push(value ? writeData(keyId, value) : removeData(keyId));
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => {
      await writeData('creds', creds);
    },
  };
}
