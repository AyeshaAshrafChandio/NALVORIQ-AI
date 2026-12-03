import crypto from 'crypto';
import express from 'express';
import { uploadToCloudinary, destroyCloudinaryAsset } from './cloudinary.ts';
import { isCloudinaryConfigured, serverConfig } from './config.ts';
import { requireAuth, type AuthenticatedRequest } from './firebaseAuth.ts';
import { commitWrites, deleteDocument, getDocument } from './firestoreRest.ts';
import { isValidId } from '../src/shared/validation.ts';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
]);

const ALLOWED_PURPOSES = new Set([
  'report_photo',
  'voice_note',
  'evidence_before',
  'evidence_after',
]);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_AUDIO_BYTES = 6 * 1024 * 1024; // 6 MB

export function matchesImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function matchesAudioMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 4) return false;
  if (mimeType === 'audio/webm') {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (mimeType === 'audio/ogg') {
    return buf.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (mimeType === 'audio/wav') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF';
  }
  if (mimeType === 'audio/mpeg') {
    return (
      (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    );
  }
  if (mimeType === 'audio/mp4') {
    return buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  return false;
}

function sanitizeFolder(purpose: string, uid: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  if (purpose === 'voice_note') return `naliwatch/voice/${safeUid}`;
  if (purpose === 'evidence_before' || purpose === 'evidence_after') {
    return `naliwatch/evidence/${safeUid}`;
  }
  return `naliwatch/reports/${safeUid}`;
}

export function createUploadRouter() {
  const router = express.Router();

  router.post(
    '/image',
    requireAuth,
    express.json({ limit: '8mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!isCloudinaryConfigured()) {
          res.status(424).json({
            error:
              'Cloudinary Free Plan upload is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.',
          });
          return;
        }

        const actor = req.user!;
        const { dataBase64, mimeType, purpose, reportId, taskId } = req.body as {
          dataBase64?: unknown;
          mimeType?: unknown;
          purpose?: unknown;
          reportId?: unknown;
          taskId?: unknown;
        };

        const resolvedPurpose =
          typeof purpose === 'string' && ALLOWED_PURPOSES.has(purpose) && purpose !== 'voice_note'
            ? purpose
            : 'report_photo';

        if (
          (resolvedPurpose === 'evidence_before' || resolvedPurpose === 'evidence_after') &&
          actor.role !== 'admin' &&
          actor.role !== 'team_member'
        ) {
          res.status(403).json({
            error: 'Only verified cleanup team members or administrators can upload cleanup evidence.',
          });
          return;
        }

        if (typeof mimeType !== 'string' || !ALLOWED_IMAGE_MIMES.has(mimeType)) {
          res.status(400).json({ error: 'Unsupported image MIME type. Use JPEG, PNG, or WebP.' });
          return;
        }
        if (typeof dataBase64 !== 'string' || dataBase64.length === 0) {
          res.status(400).json({ error: 'Missing base64 image payload.' });
          return;
        }

        const cleanBase64 = dataBase64.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(cleanBase64, 'base64');

        if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
          res.status(400).json({ error: 'Image size must be between 1 byte and 5 MB.' });
          return;
        }

        if (!matchesImageMagicBytes(buffer, mimeType)) {
          res.status(400).json({ error: 'File contents do not match declared image format.' });
          return;
        }

        const assetId = `ast_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const folder = sanitizeFolder(resolvedPurpose, actor.uid);

        const uploaded = await uploadToCloudinary({
          buffer,
          mimeType,
          resourceType: 'image',
          folder,
          publicId: assetId,
        });

        const assetFields: Record<string, unknown> = {
          id: assetId,
          ownerUid: actor.uid,
          purpose: resolvedPurpose,
          cloudinaryUrl: uploaded.secureUrl,
          cloudinaryPublicId: uploaded.publicId,
          resourceType: uploaded.resourceType,
          format: uploaded.format,
          bytes: uploaded.bytes,
        };
        if (typeof reportId === 'string' && isValidId(reportId)) {
          assetFields.reportId = reportId;
        }
        if (typeof taskId === 'string' && isValidId(taskId)) {
          assetFields.taskId = taskId;
        }

        await commitWrites(
          [
            {
              collection: 'media_assets',
              docId: assetId,
              mode: 'create',
              fields: assetFields,
              serverTimestampFields: ['createdAt'],
            },
          ],
          actor.idToken
        );

        res.status(201).json({
          assetId,
          url: uploaded.secureUrl,
          publicId: uploaded.publicId,
          resourceType: uploaded.resourceType,
          format: uploaded.format,
          bytes: uploaded.bytes,
        });
      } catch (err) {
        const status =
          typeof (err as { statusCode?: number }).statusCode === 'number'
            ? (err as { statusCode: number }).statusCode
            : 500;
        const msg = err instanceof Error ? err.message : 'Cloudinary image upload failed';
        res.status(status).json({ error: msg });
      }
    }
  );

  router.post(
    '/audio',
    requireAuth,
    express.json({ limit: '9mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!isCloudinaryConfigured()) {
          res.status(424).json({
            error:
              'Cloudinary Free Plan upload is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.',
          });
          return;
        }

        const actor = req.user!;
        const { dataBase64, mimeType, reportId } = req.body as {
          dataBase64?: unknown;
          mimeType?: unknown;
          reportId?: unknown;
        };

        const normalizedMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim() : '';
        if (!normalizedMime || !ALLOWED_AUDIO_MIMES.has(normalizedMime)) {
          res.status(400).json({ error: 'Unsupported audio MIME type.' });
          return;
        }
        if (typeof dataBase64 !== 'string' || dataBase64.length === 0) {
          res.status(400).json({ error: 'Missing base64 audio payload.' });
          return;
        }

        const cleanBase64 = dataBase64.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(cleanBase64, 'base64');

        if (buffer.length === 0 || buffer.length > MAX_AUDIO_BYTES) {
          res.status(400).json({ error: 'Audio clip must be under 6 MB.' });
          return;
        }

        if (!matchesAudioMagicBytes(buffer, normalizedMime)) {
          res.status(400).json({ error: 'File contents do not match declared audio format.' });
          return;
        }

        const assetId = `ast_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const folder = sanitizeFolder('voice_note', actor.uid);

        const uploaded = await uploadToCloudinary({
          buffer,
          mimeType: normalizedMime,
          resourceType: 'video',
          folder,
          publicId: assetId,
        });

        const assetFields: Record<string, unknown> = {
          id: assetId,
          ownerUid: actor.uid,
          purpose: 'voice_note',
          cloudinaryUrl: uploaded.secureUrl,
          cloudinaryPublicId: uploaded.publicId,
          resourceType: uploaded.resourceType,
          format: uploaded.format,
          bytes: uploaded.bytes,
        };
        if (typeof reportId === 'string' && isValidId(reportId)) {
          assetFields.reportId = reportId;
        }

        await commitWrites(
          [
            {
              collection: 'media_assets',
              docId: assetId,
              mode: 'create',
              fields: assetFields,
              serverTimestampFields: ['createdAt'],
            },
          ],
          actor.idToken
        );

        res.status(201).json({
          assetId,
          url: uploaded.secureUrl,
          publicId: uploaded.publicId,
          resourceType: uploaded.resourceType,
          format: uploaded.format,
          bytes: uploaded.bytes,
        });
      } catch (err) {
        const status =
          typeof (err as { statusCode?: number }).statusCode === 'number'
            ? (err as { statusCode: number }).statusCode
            : 500;
        const msg = err instanceof Error ? err.message : 'Cloudinary audio upload failed';
        res.status(status).json({ error: msg });
      }
    }
  );

  router.delete('/:assetId', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const actor = req.user!;
      const assetId = req.params.assetId;
      if (!isValidId(assetId)) {
        res.status(400).json({ error: 'Invalid assetId.' });
        return;
      }

      const asset = await getDocument('media_assets', assetId, actor.idToken);
      if (!asset) {
        res.status(404).json({ error: 'Media asset not found.' });
        return;
      }
      if (asset.ownerUid !== actor.uid && actor.role !== 'admin') {
        res.status(403).json({ error: 'Not authorized to delete this media asset.' });
        return;
      }

      const publicId = typeof asset.cloudinaryPublicId === 'string' ? asset.cloudinaryPublicId : '';
      const resourceType =
        asset.resourceType === 'video' || asset.resourceType === 'raw' ? asset.resourceType : 'image';

      if (publicId) {
        await destroyCloudinaryAsset({ publicId, resourceType });
      }
      await deleteDocument('media_assets', assetId, actor.idToken);

      res.json({ deleted: true, assetId });
    } catch (err) {
      const status =
        typeof (err as { statusCode?: number }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Delete failed' });
    }
  });

  return router;
}

export function validateCloudinaryMediaUrl(mediaUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(mediaUrl);
  } catch {
    throw new Error('Invalid media URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS Cloudinary media URLs are permitted.');
  }

  if (parsed.hostname !== 'res.cloudinary.com') {
    throw new Error(`Untrusted media host "${parsed.hostname}". Only res.cloudinary.com URLs are permitted.`);
  }

  if (
    serverConfig.cloudinaryCloudName &&
    !parsed.pathname.startsWith(`/${serverConfig.cloudinaryCloudName}/`)
  ) {
    throw new Error('Media URL does not belong to the configured Cloudinary cloud.');
  }

  return parsed;
}

export async function loadMediaAsBase64(
  mediaUrl: string
): Promise<{ data: string; mimeType: string }> {
  const parsed = validateCloudinaryMediaUrl(mediaUrl);

  const resp = await fetch(parsed.toString());
  if (!resp.ok) {
    throw new Error(`Failed to fetch Cloudinary media (${resp.status})`);
  }
  const arrayBuf = await resp.arrayBuffer();
  const contentType = resp.headers.get('content-type')?.split(';')[0] || 'image/jpeg';
  return {
    data: Buffer.from(arrayBuf).toString('base64'),
    mimeType: contentType,
  };
}
