import { safeStorage } from 'electron';
import Store from 'electron-store';
import type {
  AccountProfile,
  AccountProvider,
  AccountsState,
  PublicAccountProfile
} from '@shared/types';
import { logLauncher } from '../utils/logger';

interface StoredAccountRecord {
  id: string;
  provider: AccountProvider;
  username: string;
  uuid: string;
  accessToken: string;
  refreshToken: string;
  encrypted: boolean;
  expiresAt: number;
}

interface AccountsStoreSchema {
  accounts: StoredAccountRecord[];
  activeAccountId: string | null;
}

let accountsStoreInstance: Store<AccountsStoreSchema> | null = null;

export function getAccountId(provider: AccountProvider, uuid: string): string {
  return `${provider}:${uuid}`;
}

function getAccountsStore(): Store<AccountsStoreSchema> {
  if (!accountsStoreInstance) {
    accountsStoreInstance = new Store<AccountsStoreSchema>({
      name: 'launcher-accounts',
      defaults: {
        accounts: [],
        activeAccountId: null
      }
    });
  }
  return accountsStoreInstance;
}

function canUseSafeStorage(): boolean {
  try {
    if (!safeStorage.isEncryptionAvailable()) {
      return false;
    }
    if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function') {
      const backend = safeStorage.getSelectedStorageBackend();
      if (backend === 'basic_text' || backend === 'unknown') {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function tryEncryptSecrets(
  accessToken: string,
  refreshToken: string
): { accessToken: string; refreshToken: string; encrypted: boolean } {
  if (!canUseSafeStorage()) {
    if (process.platform === 'linux') {
      const backend =
        typeof safeStorage.getSelectedStorageBackend === 'function'
          ? safeStorage.getSelectedStorageBackend()
          : 'unavailable';
      logLauncher(
        `На Linux системное хранилище ключей недоступно (backend: ${backend}). Сессия будет сохранена без системного шифрования.`,
        'warn'
      );
    }
    return {
      accessToken,
      refreshToken,
      encrypted: false
    };
  }

  try {
    return {
      accessToken: accessToken ? safeStorage.encryptString(accessToken).toString('base64') : '',
      refreshToken: refreshToken ? safeStorage.encryptString(refreshToken).toString('base64') : '',
      encrypted: true
    };
  } catch (error) {
    logLauncher(
      `Не удалось зашифровать токен через системное хранилище (${error instanceof Error ? error.message : String(error)}). Используется резервное сохранение сессии.`,
      'warn'
    );
    return {
      accessToken,
      refreshToken,
      encrypted: false
    };
  }
}

function decryptSecret(storedText: string, encrypted: boolean): string {
  if (!storedText) return '';
  if (!encrypted) return storedText;

  try {
    return safeStorage.decryptString(Buffer.from(storedText, 'base64'));
  } catch (error) {
    logLauncher(
      `Не удалось расшифровать сохранённый токен аккаунта: ${error instanceof Error ? error.message : String(error)}`,
      'warn'
    );
    return '';
  }
}

function isValidStoredRecord(item: unknown): item is StoredAccountRecord {
  if (!item || typeof item !== 'object') return false;
  const r = item as Partial<StoredAccountRecord>;
  return (
    (r.provider === 'microsoft' || r.provider === 'elyby') &&
    typeof r.username === 'string' &&
    r.username.trim().length > 0 &&
    typeof r.uuid === 'string' &&
    r.uuid.trim().length > 0 &&
    typeof r.accessToken === 'string' &&
    typeof r.refreshToken === 'string' &&
    typeof r.expiresAt === 'number'
  );
}

function readStoredRecords(): { accounts: StoredAccountRecord[]; activeAccountId: string | null } {
  const store = getAccountsStore();
  const rawAccounts = store.get('accounts');
  const validRecords = Array.isArray(rawAccounts) ? rawAccounts.filter(isValidStoredRecord) : [];

  const normalizedRecords = validRecords.map((record) => ({
    ...record,
    id: getAccountId(record.provider, record.uuid)
  }));

  const rawActiveId = store.get('activeAccountId');
  const activeExists =
    typeof rawActiveId === 'string' && normalizedRecords.some((acc) => acc.id === rawActiveId);
  const activeAccountId = activeExists
    ? rawActiveId
    : normalizedRecords.length > 0
      ? normalizedRecords[0].id
      : null;

  return {
    accounts: normalizedRecords,
    activeAccountId
  };
}

function toPublicProfile(record: StoredAccountRecord): PublicAccountProfile {
  return {
    id: record.id,
    provider: record.provider,
    username: record.username,
    uuid: record.uuid,
    expiresAt: record.expiresAt
  };
}

function toFullProfile(record: StoredAccountRecord): AccountProfile {
  return {
    provider: record.provider,
    username: record.username,
    uuid: record.uuid,
    accessToken: decryptSecret(record.accessToken, Boolean(record.encrypted)),
    refreshToken: decryptSecret(record.refreshToken, Boolean(record.encrypted)),
    expiresAt: record.expiresAt
  };
}

export function getAccountsState(): AccountsState {
  const { accounts, activeAccountId } = readStoredRecords();
  return {
    accounts: accounts.map(toPublicProfile),
    activeAccountId
  };
}

export function getActiveAccountProfile(): AccountProfile | null {
  const { accounts, activeAccountId } = readStoredRecords();
  if (!activeAccountId) return null;
  const match = accounts.find((acc) => acc.id === activeAccountId);
  return match ? toFullProfile(match) : null;
}

export function getAccountProfileById(accountId: string): AccountProfile | null {
  const { accounts } = readStoredRecords();
  const match = accounts.find((acc) => acc.id === accountId);
  return match ? toFullProfile(match) : null;
}

export function upsertAccountProfile(
  profile: AccountProfile,
  setActive = true
): { state: AccountsState; account: PublicAccountProfile } {
  const store = getAccountsStore();
  const { accounts, activeAccountId } = readStoredRecords();

  const { accessToken, refreshToken, encrypted } = tryEncryptSecrets(
    profile.accessToken,
    profile.refreshToken
  );
  const id = getAccountId(profile.provider, profile.uuid);
  const nextRecord: StoredAccountRecord = {
    id,
    provider: profile.provider,
    username: profile.username,
    uuid: profile.uuid,
    accessToken,
    refreshToken,
    encrypted,
    expiresAt: profile.expiresAt
  };

  const existingIndex = accounts.findIndex((acc) => acc.id === id);
  const nextAccounts = [...accounts];
  if (existingIndex >= 0) {
    nextAccounts[existingIndex] = nextRecord;
  } else {
    nextAccounts.push(nextRecord);
  }

  const nextActiveId = setActive || !activeAccountId ? id : activeAccountId;
  store.set('accounts', nextAccounts);
  store.set('activeAccountId', nextActiveId);

  return {
    state: {
      accounts: nextAccounts.map(toPublicProfile),
      activeAccountId: nextActiveId
    },
    account: toPublicProfile(nextRecord)
  };
}

export function setActiveAccount(accountId: string): AccountsState {
  const store = getAccountsStore();
  const { accounts } = readStoredRecords();
  const target = accounts.find((acc) => acc.id === accountId);
  if (!target) {
    throw new Error('Выбранный аккаунт не найден.');
  }

  store.set('activeAccountId', target.id);
  logLauncher(
    `Активный аккаунт переключён: ${target.username} (${target.provider === 'microsoft' ? 'Microsoft' : 'Ely.by'})`
  );

  return {
    accounts: accounts.map(toPublicProfile),
    activeAccountId: target.id
  };
}

export function removeAccount(accountId: string): AccountsState {
  const store = getAccountsStore();
  const { accounts, activeAccountId } = readStoredRecords();
  const removedTarget = accounts.find((acc) => acc.id === accountId);
  const remaining = accounts.filter((acc) => acc.id !== accountId);

  const nextActiveId =
    activeAccountId === accountId
      ? remaining.length > 0
        ? remaining[0].id
        : null
      : activeAccountId;

  store.set('accounts', remaining);
  store.set('activeAccountId', nextActiveId);

  if (removedTarget) {
    logLauncher(
      `Аккаунт удалён из лаунчера: ${removedTarget.username} (${removedTarget.provider === 'microsoft' ? 'Microsoft' : 'Ely.by'})`
    );
  }

  return {
    accounts: remaining.map(toPublicProfile),
    activeAccountId: nextActiveId
  };
}
