import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { readApiJson } from './apiClient';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export async function testFirestoreConnection(): Promise<{ ok: boolean; message?: string }> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true };
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: client is offline.');
      return { ok: false, message: 'Firestore client appears offline. Verify Firebase configuration.' };
    }
    return { ok: true };
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Failed to read file bytes.'));
    reader.readAsDataURL(blob);
  });
}

export interface UploadedMediaResult {
  assetId: string;
  url: string;
  publicId: string;
  resourceType: 'image' | 'video' | 'raw';
  format: string;
  bytes: number;
}

export async function uploadMediaFile(
  file: File | Blob,
  kind: 'image' | 'audio',
  idToken: string,
  purpose: 'report_photo' | 'voice_note' | 'evidence_before' | 'evidence_after' = 'report_photo'
): Promise<UploadedMediaResult> {
  const dataBase64 = await blobToBase64(file);
  const endpoint = kind === 'image' ? '/api/uploads/image' : '/api/uploads/audio';
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      dataBase64,
      mimeType: file.type || (kind === 'image' ? 'image/jpeg' : 'audio/webm'),
      purpose,
    }),
  });

  const data = await readApiJson<Partial<UploadedMediaResult> & { error?: string }>(resp);
  if (!data.url || !data.publicId || !data.assetId) {
    throw new Error(data.error || 'Cloudinary media upload failed.');
  }

  return {
    assetId: data.assetId,
    url: data.url,
    publicId: data.publicId,
    resourceType: data.resourceType || (kind === 'image' ? 'image' : 'video'),
    format: data.format || 'bin',
    bytes: typeof data.bytes === 'number' ? data.bytes : file.size,
  };
}
