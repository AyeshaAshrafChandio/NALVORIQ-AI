import { firebaseConfig } from './config.ts';

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

function getBaseUrl(): string {
  if (!firebaseConfig) {
    throw new Error('Firebase configuration is missing.');
  }
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents`;
}

function getDocResourceName(collection: string, docId: string): string {
  if (!firebaseConfig) {
    throw new Error('Firebase configuration is missing.');
  }
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${collection}/${docId}`;
}

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(val: FirestoreValue): unknown {
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => fromFirestoreValue(v));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function decodeDocument(doc: FirestoreDocument): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (doc.fields) {
    for (const [k, v] of Object.entries(doc.fields)) {
      out[k] = fromFirestoreValue(v);
    }
  }
  if (!out.id && doc.name) {
    const parts = doc.name.split('/');
    out.id = parts[parts.length - 1];
  }
  return out;
}

export async function getDocument(
  collection: string,
  docId: string,
  idToken?: string
): Promise<Record<string, unknown> | null> {
  const url = `${getBaseUrl()}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  const headers: Record<string, string> = {};
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const resp = await fetch(url, { headers });
  if (resp.status === 404) {
    return null;
  }
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Firestore GET ${collection}/${docId} failed (${resp.status}): ${errText}`);
  }
  const doc = (await resp.json()) as FirestoreDocument;
  return decodeDocument(doc);
}

export async function deleteDocument(
  collection: string,
  docId: string,
  idToken: string
): Promise<void> {
  const url = `${getBaseUrl()}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  const resp = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!resp.ok && resp.status !== 404) {
    const errText = await resp.text();
    throw new Error(`Firestore DELETE ${collection}/${docId} failed (${resp.status}): ${errText}`);
  }
}

export async function listCollection(
  collection: string,
  idToken?: string,
  pageSize = 100
): Promise<Record<string, unknown>[]> {
  const url = `${getBaseUrl()}/${encodeURIComponent(collection)}?pageSize=${pageSize}`;
  const headers: Record<string, string> = {};
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const resp = await fetch(url, { headers });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Firestore LIST ${collection} failed (${resp.status}): ${errText}`);
  }
  const body = (await resp.json()) as { documents?: FirestoreDocument[] };
  return (body.documents || []).map(decodeDocument);
}

export async function runVisibilityQuery(
  collection: string,
  fieldPath: string,
  value: string,
  idToken?: string,
  limit = 100
): Promise<Record<string, unknown>[]> {
  const url = `${getBaseUrl()}:runQuery`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: 'EQUAL',
            value: { stringValue: value },
          },
        },
        limit,
      },
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Firestore QUERY ${collection} failed (${resp.status}): ${errText}`);
  }
  const rows = (await resp.json()) as Array<{ document?: FirestoreDocument }>;
  return rows.filter((r) => Boolean(r.document)).map((r) => decodeDocument(r.document!));
}

export interface CommitWriteSpec {
  collection: string;
  docId: string;
  mode: 'create' | 'update';
  fields: Record<string, unknown>;
  serverTimestampFields?: ('createdAt' | 'updatedAt' | 'claimedAt')[];
}

export async function commitWrites(
  writes: CommitWriteSpec[],
  idToken: string
): Promise<void> {
  const url = `${getBaseUrl()}:commit`;
  const formattedWrites = writes.map((w) => {
    const firestoreFields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(w.fields)) {
      if (v !== undefined) {
        firestoreFields[k] = toFirestoreValue(v);
      }
    }

    const fieldPaths = Object.keys(firestoreFields);
    const updateTransforms = (w.serverTimestampFields || []).map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));

    const writeObj: Record<string, unknown> = {
      update: {
        name: getDocResourceName(w.collection, w.docId),
        fields: firestoreFields,
      },
      currentDocument: { exists: w.mode === 'update' },
    };

    if (w.mode === 'update') {
      writeObj.updateMask = { fieldPaths };
    }

    if (updateTransforms.length > 0) {
      writeObj.updateTransforms = updateTransforms;
    }

    return writeObj;
  });

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ writes: formattedWrites }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Firestore COMMIT failed (${resp.status}): ${errText}`);
  }
}
