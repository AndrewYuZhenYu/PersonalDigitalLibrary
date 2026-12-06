import { initializeApp, deleteApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  documentId,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  where,
  getFirestore,
  type DocumentSnapshot,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  ABSENT,
  recordHash,
  recordKey,
  syncTables,
  type RemoteRecord,
  type SyncAction,
  type SyncTable,
} from './sync-core';
import { defaultFirebaseConfig } from './firebase-default';

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}
const CONFIG_KEY = 'pdl-firebase-config';
export function savedFirebaseConfig(): FirebaseConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return raw ? validateFirebaseConfig(JSON.parse(raw)) : defaultFirebaseConfig;
  } catch {
    return defaultFirebaseConfig;
  }
}
export function validateFirebaseConfig(input: unknown): FirebaseConfig {
  const value = input as FirebaseConfig;
  if (
    !value ||
    !/^AIza[\w-]{20,}$/.test(value.apiKey?.trim() || '') ||
    !/^[a-zA-Z0-9.-]+$/.test(value.authDomain?.trim() || '') ||
    !/^[a-zA-Z0-9-]+$/.test(value.projectId?.trim() || '') ||
    !/^1:\d+:web:[a-fA-F0-9]+$/.test(value.appId?.trim() || '')
  )
    throw new Error('Firebase Web 配置不完整：请核对 apiKey、authDomain、projectId、appId');
  return {
    apiKey: value.apiKey.trim(),
    authDomain: value.authDomain.trim(),
    projectId: value.projectId.trim(),
    appId: value.appId.trim(),
  };
}
export function saveFirebaseConfig(value: FirebaseConfig) {
  const config = validateFirebaseConfig(value);
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  return config;
}

export class CloudChangedError extends Error {
  constructor() {
    super('云端记录在同步期间发生变化，请重新同步并处理冲突');
  }
}

export class FirebaseClient {
  readonly auth: Auth;
  readonly firestore: Firestore;
  private app: FirebaseApp;
  constructor(readonly config: FirebaseConfig) {
    const options: FirebaseOptions = config;
    this.app = initializeApp(options, `pdl-${config.projectId}`);
    this.auth = getAuth(this.app);
    this.firestore = getFirestore(this.app);
  }
  onAuth(callback: (user: User | null) => void): Unsubscribe {
    return onAuthStateChanged(this.auth, callback);
  }
  async register(email: string, password: string) {
    return createUserWithEmailAndPassword(this.auth, email, password);
  }
  async login(email: string, password: string) {
    return signInWithEmailAndPassword(this.auth, email, password);
  }
  async resetPassword(email: string) {
    await sendPasswordResetEmail(this.auth, email);
  }
  async logout() {
    await signOut(this.auth);
  }
  async dispose() {
    await deleteApp(this.app);
  }
  private records(uid: string) {
    return collection(this.firestore, 'users', uid, 'library');
  }
  private recordRef(uid: string, key: string) {
    return doc(this.firestore, 'users', uid, 'library', key);
  }
  private signalRef(uid: string) {
    return doc(this.firestore, 'users', uid, 'meta', 'sync');
  }
  listen(uid: string, changed: () => void): Unsubscribe {
    return onSnapshot(
      this.signalRef(uid),
      (snapshot) => {
        if (snapshot.exists() && !snapshot.metadata.hasPendingWrites) changed();
      },
      () => changed(),
    );
  }
  async readChanges(
    uid: string,
    cursorMs: number,
  ): Promise<{ records: RemoteRecord[]; cursorMs: number }> {
    const records: RemoteRecord[] = [];
    let last: DocumentSnapshot | undefined;
    let maxMs = cursorMs;
    for (;;) {
      const clauses = [
        ...(cursorMs ? [where('serverUpdatedAt', '>=', Timestamp.fromMillis(cursorMs))] : []),
        orderBy('serverUpdatedAt'),
        ...(last ? [startAfter(last)] : []),
        limit(250),
      ];
      const page = await getDocsFromServer(query(this.records(uid), ...clauses));
      for (const snapshot of page.docs) {
        const data = snapshot.data();
        const table = data.table as SyncTable;
        const id = data.entityId as string;
        if (
          !syncTables.includes(table) ||
          typeof id !== 'string' ||
          recordKey(table, id) !== snapshot.id ||
          data.schemaVersion !== 1 ||
          !(data.serverUpdatedAt instanceof Timestamp) ||
          (data.record !== null && (!data.record || data.record.id !== id))
        )
          throw new Error(`云端同步记录格式无效：${snapshot.id}`);
        const record = data.record as Record<string, unknown> | null;
        const hash = await recordHash(record);
        if (hash !== data.hash) throw new Error(`云端同步记录校验失败：${snapshot.id}`);
        const updatedAtMs = data.serverUpdatedAt.toMillis();
        maxMs = Math.max(maxMs, updatedAtMs);
        records.push({ key: snapshot.id, table, id, record, hash, updatedAtMs });
      }
      if (page.docs.length < 250) break;
      last = page.docs.at(-1);
    }
    return { records, cursorMs: maxMs };
  }
  async push(
    uid: string,
    actions: SyncAction[],
    progress?: (done: number, total: number) => Promise<void>,
  ) {
    for (let offset = 0; offset < actions.length; offset += 40) {
      const batch = actions.slice(offset, offset + 40);
      await runTransaction(this.firestore, async (transaction) => {
        const refs = batch.map((action) => this.recordRef(uid, action.key));
        const existing = await Promise.all(refs.map((ref) => transaction.get(ref)));
        for (let index = 0; index < batch.length; index++) {
          const actual = existing[index].exists() ? existing[index].data()?.hash : ABSENT;
          if (actual !== batch[index].expectedRemoteHash) throw new CloudChangedError();
        }
        for (let index = 0; index < batch.length; index++) {
          const action = batch[index];
          if (
            action.record &&
            new TextEncoder().encode(JSON.stringify(action.record)).length > 700_000
          )
            throw new Error(`${action.table} ${action.id} 超过云端单记录大小限制`);
          transaction.set(refs[index], {
            table: action.table,
            entityId: action.id,
            record: action.record ? JSON.parse(JSON.stringify(action.record)) : null,
            hash: action.hash,
            schemaVersion: 1,
            serverUpdatedAt: serverTimestamp(),
          });
        }
      });
      await progress?.(Math.min(offset + batch.length, actions.length), actions.length);
    }
    if (actions.length) await setDoc(this.signalRef(uid), { serverUpdatedAt: serverTimestamp() });
  }
  async readCovers(uid: string, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const covers = collection(this.firestore, 'users', uid, 'covers');
    const result = await getDocsFromServer(query(covers, where(documentId(), 'in', ids)));
    return new Map(result.docs.map((item) => [item.id, String(item.data().dataUrl || '')]));
  }
  async writeCover(uid: string, id: string, dataUrl: string) {
    if (dataUrl.length >= 750_000) throw new Error('封面缩略图超过云端大小限制');
    await setDoc(doc(this.firestore, 'users', uid, 'covers', id), {
      dataUrl,
      schemaVersion: 1,
      serverUpdatedAt: serverTimestamp(),
    });
  }
  async announce(uid: string) {
    await setDoc(this.signalRef(uid), { serverUpdatedAt: serverTimestamp() });
  }
}
