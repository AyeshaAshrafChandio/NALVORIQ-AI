import crypto from 'crypto';
import express from 'express';
import { serverConfig } from './config.ts';
import { requireAuth, type AuthenticatedRequest } from './firebaseAuth.ts';
import { commitWrites, getDocument } from './firestoreRest.ts';

function timingSafeSecretEquals(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

export function createAuthRouter() {
  const router = express.Router();

  router.get('/bootstrap-status', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const actor = req.user!;
      const bootstrapDoc = await getDocument('system', 'admin_bootstrap', actor.idToken);
      res.json({
        claimed: Boolean(bootstrapDoc),
        requiresSecret: Boolean(serverConfig.adminSetupSecret),
        restrictedEmail: Boolean(serverConfig.adminBootstrapEmail),
        currentUserRole: actor.role,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect bootstrap status.',
      });
    }
  });

  router.post(
    '/bootstrap-admin',
    requireAuth,
    express.json({ limit: '16kb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.user!;
        const existingLock = await getDocument('system', 'admin_bootstrap', actor.idToken);
        if (existingLock) {
          res.status(409).json({
            error:
              'Initial administrator bootstrap has already been claimed. An existing administrator must grant additional admin roles.',
          });
          return;
        }

        const { setupSecret } = (req.body || {}) as { setupSecret?: unknown };

        if (serverConfig.adminSetupSecret) {
          if (
            typeof setupSecret !== 'string' ||
            !setupSecret.trim() ||
            !timingSafeSecretEquals(setupSecret.trim(), serverConfig.adminSetupSecret)
          ) {
            res.status(403).json({ error: 'Invalid administrator setup secret.' });
            return;
          }
        } else if (serverConfig.adminBootstrapEmail) {
          if (!actor.emailVerified || actor.email !== serverConfig.adminBootstrapEmail) {
            res.status(403).json({
              error:
                'This account is not authorized for initial administrator bootstrap (verified ADMIN_BOOTSTRAP_EMAIL mismatch).',
            });
            return;
          }
        }

        const existingUserDoc = await getDocument('users', actor.uid, actor.idToken);
        const logId = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

        const writes = [
          {
            collection: 'system',
            docId: 'admin_bootstrap',
            mode: 'create' as const,
            fields: {
              claimedByUid: actor.uid,
            },
            serverTimestampFields: ['claimedAt' as const],
          },
          {
            collection: 'admins',
            docId: actor.uid,
            mode: 'create' as const,
            fields: {
              uid: actor.uid,
              email: actor.email || 'unknown@example.com',
              grantedByUid: actor.uid,
            },
            serverTimestampFields: ['createdAt' as const],
          },
          existingUserDoc
            ? {
                collection: 'users',
                docId: actor.uid,
                mode: 'update' as const,
                fields: {
                  role: 'admin',
                },
                serverTimestampFields: ['updatedAt' as const],
              }
            : {
                collection: 'users',
                docId: actor.uid,
                mode: 'create' as const,
                fields: {
                  uid: actor.uid,
                  displayName: actor.name.slice(0, 100),
                  email: (actor.email || 'unknown@example.com').slice(0, 160),
                  role: 'admin',
                },
                serverTimestampFields: ['createdAt' as const, 'updatedAt' as const],
              },
          {
            collection: 'activity_logs',
            docId: logId,
            mode: 'create' as const,
            fields: {
              id: logId,
              actorUid: actor.uid,
              actorName: actor.name.slice(0, 100),
              actorRole: 'admin',
              action: 'Claimed initial administrator bootstrap',
              entityType: 'user',
              entityId: actor.uid,
              details: 'One-time system admin bootstrap lock created.',
            },
            serverTimestampFields: ['createdAt' as const],
          },
        ];

        await commitWrites(writes, actor.idToken);
        res.status(201).json({
          claimed: true,
          role: 'admin',
          uid: actor.uid,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Admin bootstrap failed';
        const status = msg.includes('ALREADY_EXISTS') || msg.includes('409') ? 409 : 403;
        res.status(status).json({ error: msg });
      }
    }
  );

  return router;
}
