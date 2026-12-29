import { DEFAULT_ASIDE_INSTRUCTION } from './protocol';
import type {
  ChatStorageEntry,
  ExtensionSettings,
  HealthStatus,
  InlineThreadRecord,
  StorageSchema,
} from './types';

const STORAGE_KEY_SETTINGS = 'settings';
const STORAGE_KEY_CHATS = 'chats';
const STORAGE_KEY_HEALTH = 'aside_last_health';

const MAX_STORED_CHATS = 500;
const MAX_CHAT_AGE_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  revealHiddenTurns: false,
  asideInstruction: DEFAULT_ASIDE_INSTRUCTION,
  selectorOverrides: {},
  fontSize: 'medium',
  theme: 'auto',
  cardWidth: 'compact',
  customSize: null,
};

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome.storage) &&
    Boolean(chrome.storage.local)
  );
}

async function storageGet<T extends Record<string, unknown>>(
  keys: string[],
): Promise<Partial<T>> {
  if (!hasChromeStorage()) {
    return {};
  }
  return (await chrome.storage.local.get(keys)) as Partial<T>;
}

async function storageSet(items: Record<string, unknown>): Promise<void> {
  if (!hasChromeStorage()) {
    return;
  }
  await chrome.storage.local.set(items);
}

export async function getSettings(): Promise<ExtensionSettings> {
  const data = await storageGet<Pick<StorageSchema, 'settings'>>([
    STORAGE_KEY_SETTINGS,
  ]);
  const stored = data.settings;
  return {
    ...DEFAULT_SETTINGS,
    ...(stored ?? {}),
    selectorOverrides: {
      ...(stored?.selectorOverrides ?? {}),
    },
  };
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await getSettings();
  const next: ExtensionSettings = {
    ...current,
    ...partial,
    selectorOverrides:
      partial.selectorOverrides !== undefined
        ? partial.selectorOverrides
        : current.selectorOverrides,
  };
  await storageSet({ [STORAGE_KEY_SETTINGS]: next });
  return next;
}

export async function getAllChats(): Promise<Record<string, ChatStorageEntry>> {
  const data = await storageGet<Pick<StorageSchema, 'chats'>>([
    STORAGE_KEY_CHATS,
  ]);
  return data.chats ?? {};
}

export function pruneChatsMap(
  chats: Record<string, ChatStorageEntry>,
  now = Date.now(),
  maxAgeMs = MAX_CHAT_AGE_MS,
  maxChats = MAX_STORED_CHATS,
): Record<string, ChatStorageEntry> {
  const entries = Object.entries(chats).filter(
    ([, entry]) =>
      entry &&
      typeof entry.updatedAt === 'number' &&
      now - entry.updatedAt <= maxAgeMs &&
      (Object.keys(entry.threads ?? {}).length > 0 ||
        (entry.deleted?.length ?? 0) > 0),
  );

  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const kept = entries.slice(0, maxChats);
  return Object.fromEntries(kept);
}

export async function getChatThreads(
  chatId: string,
): Promise<Record<string, InlineThreadRecord>> {
  const chats = await getAllChats();
  return chats[chatId]?.threads ?? {};
}

export async function saveThreadRecord(
  chatId: string,
  record: InlineThreadRecord,
): Promise<void> {
  const chats = await getAllChats();
  const existing = chats[chatId] ?? { updatedAt: Date.now(), threads: {} };
  existing.threads[record.id] = record;
  existing.updatedAt = Date.now();
  chats[chatId] = existing;

  const pruned = pruneChatsMap(chats);
  await storageSet({ [STORAGE_KEY_CHATS]: pruned });
}

export async function getDeletedThreadIds(chatId: string): Promise<Set<string>> {
  const chats = await getAllChats();
  return new Set(chats[chatId]?.deleted ?? []);
}

/** Remove a thread's record and tombstone its ID so hydration won't resurrect it. */
export async function markThreadDeleted(
  chatId: string,
  threadId: string,
): Promise<void> {
  const chats = await getAllChats();
  const entry = chats[chatId] ?? { updatedAt: Date.now(), threads: {} };
  delete entry.threads[threadId];
  entry.deleted = [...new Set([...(entry.deleted ?? []), threadId])];
  entry.updatedAt = Date.now();
  chats[chatId] = entry;
  await storageSet({ [STORAGE_KEY_CHATS]: pruneChatsMap(chats) });
}

export async function migrateChatThreads(
  targetChatId: string,
  records: Record<string, InlineThreadRecord>,
): Promise<void> {
  if (Object.keys(records).length === 0) return;
  const chats = await getAllChats();
  const existing = chats[targetChatId] ?? { updatedAt: Date.now(), threads: {} };
  for (const [id, rec] of Object.entries(records)) {
    existing.threads[id] = rec;
  }
  existing.updatedAt = Date.now();
  chats[targetChatId] = existing;
  await storageSet({ [STORAGE_KEY_CHATS]: pruneChatsMap(chats) });
}

export async function saveHealthStatus(health: HealthStatus): Promise<void> {
  await storageSet({ [STORAGE_KEY_HEALTH]: health });
}

export async function getLastHealthStatus(): Promise<HealthStatus | null> {
  const data = await storageGet<{ [STORAGE_KEY_HEALTH]?: HealthStatus }>([
    STORAGE_KEY_HEALTH,
  ]);
  return data[STORAGE_KEY_HEALTH] ?? null;
}

export function onSettingsChanged(
  callback: (settings: ExtensionSettings) => void,
): () => void {
  if (!hasChromeStorage() || !chrome.storage.onChanged) {
    return () => {};
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_KEY_SETTINGS]) {
      const next = {
        ...DEFAULT_SETTINGS,
        ...(changes[STORAGE_KEY_SETTINGS].newValue as Partial<ExtensionSettings>),
      };
      callback(next);
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
