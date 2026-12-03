import crypto from 'crypto';
import { isCloudinaryConfigured, serverConfig } from './config.ts';

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  resourceType: 'image' | 'video' | 'raw';
  format: string;
  bytes: number;
}

export function buildCloudinarySignature(
  params: Record<string, string | number>,
  apiSecret: string
): string {
  const canonical = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto
    .createHash('sha1')
    .update(`${canonical}${apiSecret}`)
    .digest('hex');
}

export async function uploadToCloudinary(params: {
  buffer: Buffer;
  mimeType: string;
  resourceType: 'image' | 'video';
  folder: string;
  publicId: string;
}): Promise<CloudinaryUploadResult> {
  if (!isCloudinaryConfigured()) {
    throw Object.assign(
      new Error(
        'Cloudinary is not configured on the server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
      ),
      { statusCode: 503 }
    );
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signParams: Record<string, string | number> = {
    folder: params.folder,
    public_id: params.publicId,
    timestamp,
  };
  const signature = buildCloudinarySignature(signParams, serverConfig.cloudinaryApiSecret);

  const formData = new FormData();
  const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
  formData.append('file', blob, `${params.publicId}`);
  formData.append('api_key', serverConfig.cloudinaryApiKey);
  formData.append('timestamp', String(timestamp));
  formData.append('folder', params.folder);
  formData.append('public_id', params.publicId);
  formData.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    serverConfig.cloudinaryCloudName
  )}/${params.resourceType}/upload`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    body: formData,
  });

  const data = (await resp.json().catch(() => ({}))) as {
    secure_url?: string;
    public_id?: string;
    resource_type?: 'image' | 'video' | 'raw';
    format?: string;
    bytes?: number;
    error?: { message?: string };
  };

  if (!resp.ok || !data.secure_url || !data.public_id) {
    const errMessage = data.error?.message || `Cloudinary upload failed (${resp.status}).`;
    throw Object.assign(new Error(errMessage), { statusCode: 502 });
  }

  return {
    secureUrl: data.secure_url,
    publicId: data.public_id,
    resourceType: data.resource_type || params.resourceType,
    format: data.format || 'bin',
    bytes: typeof data.bytes === 'number' ? data.bytes : params.buffer.length,
  };
}

export async function destroyCloudinaryAsset(params: {
  publicId: string;
  resourceType: 'image' | 'video' | 'raw';
}): Promise<void> {
  if (!isCloudinaryConfigured()) {
    throw Object.assign(new Error('Cloudinary is not configured on the server.'), {
      statusCode: 503,
    });
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = buildCloudinarySignature(
    { public_id: params.publicId, timestamp },
    serverConfig.cloudinaryApiSecret
  );

  const formData = new FormData();
  formData.append('public_id', params.publicId);
  formData.append('api_key', serverConfig.cloudinaryApiKey);
  formData.append('timestamp', String(timestamp));
  formData.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    serverConfig.cloudinaryCloudName
  )}/${params.resourceType}/destroy`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    body: formData,
  });

  if (!resp.ok) {
    const bodyText = await resp.text();
    throw Object.assign(
      new Error(`Cloudinary delete failed (${resp.status}): ${bodyText}`),
      { statusCode: 502 }
    );
  }
}
