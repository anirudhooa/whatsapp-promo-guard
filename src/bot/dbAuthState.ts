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
  // Load all auth keys in one round-trip and serve reads from RAM
  const cache = await store.getAllAuthValues(tenantId);

  const parseValue = <T>(raw: string | undefined): T | null => {
    if (!raw) return null;
    return JSON.parse(raw, BufferJSON.reviver) as T;
  };

  const creds: AuthenticationCreds =
    parseValue<AuthenticationCreds>(cache.get('creds')) ?? initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data: { [id: string]: SignalDataTypeMap[typeof type] } = {};
          for (const id of ids) {
            let value = parseValue<SignalDataTypeMap[typeof type]>(cache.get(`${type}-${id}`));
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(
                value as Record<string, unknown>
              ) as unknown as SignalDataTypeMap[typeof type];
            }
            if (value) {
              data[id] = value;
            }
          }
          return data;
        },
        set: async (data) => {
          const upserts: Array<{ keyId: string; valueJson: string }> = [];
          const deletes: string[] = [];

          for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
            const categoryData = data[category];
            if (!categoryData) continue;
            for (const id of Object.keys(categoryData)) {
              const value = categoryData[id];
              const keyId = `${category}-${id}`;
              if (value) {
                const valueJson = JSON.stringify(value, BufferJSON.replacer);
                cache.set(keyId, valueJson);
                upserts.push({ keyId, valueJson });
              } else {
                cache.delete(keyId);
                deletes.push(keyId);
              }
            }
          }

          await store.batchAuthUpdates(tenantId, upserts, deletes);
        },
      },
    },
    saveCreds: async () => {
      const valueJson = JSON.stringify(creds, BufferJSON.replacer);
      cache.set('creds', valueJson);
      await store.setAuthValue(tenantId, 'creds', valueJson);
    },
  };
}
