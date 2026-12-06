import type { BackupTable } from '../models/types';

// Device-specific scan caches, browser settings, file handles and audit logs stay local.
export const syncTables = [
  'books',
  'editions',
  'files',
  'locations',
  'categories',
  'devices',
  'readingLists',
] as const satisfies readonly BackupTable[];
export type SyncTable = (typeof syncTables)[number];
export const ABSENT = '!absent';

export interface RemoteRecord {
  key: string;
  table: SyncTable;
  id: string;
  record: Record<string, unknown> | null;
  hash: string;
  updatedAtMs: number;
}
export interface SyncConflict {
  key: string;
  table: SyncTable;
  id: string;
  local: Record<string, unknown> | null;
  remote: Record<string, unknown> | null;
  localHash: string;
  remoteHash: string;
}
export interface SyncResolution {
  choice: 'local' | 'remote';
  localHash: string;
  remoteHash: string;
}
export interface SyncAction {
  key: string;
  table: SyncTable;
  id: string;
  record: Record<string, unknown> | null;
  hash: string;
  expectedRemoteHash: string;
}
export interface SyncPlan {
  pulls: SyncAction[];
  pushes: SyncAction[];
  conflicts: SyncConflict[];
  acknowledged: Record<string, string>;
}

export function recordKey(table: SyncTable, id: string) {
  return `${table}~${id}`;
}
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, sorted(item)]),
    );
  return value;
}
export async function recordHash(record: Record<string, unknown> | null): Promise<string> {
  if (!record) return ABSENT;
  const bytes = new TextEncoder().encode(JSON.stringify(sorted(record)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function planSync(
  local: Partial<Record<SyncTable, Record<string, unknown>[]>>,
  remoteChanges: RemoteRecord[],
  baseline: Record<string, string>,
  resolutions: Record<string, SyncResolution> = {},
): Promise<SyncPlan> {
  const localMap = new Map<
    string,
    { table: SyncTable; id: string; record: Record<string, unknown> }
  >();
  for (const table of syncTables)
    for (const record of local[table] || []) {
      const id = String(record.id);
      localMap.set(recordKey(table, id), { table, id, record });
    }
  const remoteMap = new Map(remoteChanges.map((record) => [record.key, record]));
  const pulls: SyncAction[] = [],
    pushes: SyncAction[] = [],
    conflicts: SyncConflict[] = [],
    acknowledged: Record<string, string> = {};
  const keys = new Set([...Object.keys(baseline), ...localMap.keys(), ...remoteMap.keys()]);
  for (const key of keys) {
    const localRow = localMap.get(key);
    const remoteRow = remoteMap.get(key);
    const table =
      localRow?.table || remoteRow?.table || syncTables.find((name) => key.startsWith(`${name}~`));
    const id = localRow?.id || remoteRow?.id || (table ? key.slice(table.length + 1) : '');
    if (!table || !id) continue;
    const localRecord = localRow?.record || null;
    const localHash = await recordHash(localRecord);
    const prior = baseline[key] || ABSENT;
    const remoteHash = remoteRow?.hash || prior;
    const remoteRecord = remoteRow?.record || null;
    if (localHash === remoteHash) {
      if (localHash !== ABSENT) acknowledged[key] = localHash;
      else if (key in baseline) acknowledged[key] = ABSENT;
      continue;
    }
    const localChanged = localHash !== prior;
    const remoteChanged = remoteHash !== prior;
    const resolution = resolutions[key];
    const validResolution =
      resolution?.localHash === localHash && resolution.remoteHash === remoteHash;
    const unseenCloudTombstone =
      !!remoteRow && !remoteRow.record && !(key in baseline) && !!localRecord;
    if (localChanged && (remoteChanged || unseenCloudTombstone) && !validResolution) {
      conflicts.push({
        key,
        table,
        id,
        local: localRecord,
        remote: remoteRecord,
        localHash,
        remoteHash,
      });
      continue;
    }
    if (validResolution ? resolution.choice === 'local' : localChanged && !remoteChanged)
      pushes.push({
        key,
        table,
        id,
        record: localRecord,
        hash: localHash,
        expectedRemoteHash: remoteHash,
      });
    else if (validResolution ? resolution.choice === 'remote' : remoteChanged && !localChanged) {
      pulls.push({
        key,
        table,
        id,
        record: remoteRecord,
        hash: remoteHash,
        expectedRemoteHash: remoteHash,
      });
      acknowledged[key] = remoteHash;
    }
  }
  const createOrder: SyncTable[] = [
    'devices',
    'categories',
    'books',
    'editions',
    'files',
    'locations',
    'readingLists',
  ];
  pushes.sort((left, right) => {
    const leftOrder = createOrder.indexOf(left.table);
    const rightOrder = createOrder.indexOf(right.table);
    return left.record && right.record
      ? leftOrder - rightOrder
      : !left.record && !right.record
        ? rightOrder - leftOrder
        : left.record
          ? -1
          : 1;
  });
  return { pulls, pushes, conflicts, acknowledged };
}
