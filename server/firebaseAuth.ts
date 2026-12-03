import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { NextFunction, Request, Response } from 'express';
import { firebaseConfig } from './config.ts';
import { getDocument } from './firestoreRest.ts';
import type { UserRole } from '../src/shared/types.ts';

function ensureAdminApp() {
  if (!firebaseConfig) {
    throw new Error('Firebase configuration is missing.');
  }
  return getApps().length ? getApp() : initializeApp({ projectId: firebaseConfig.projectId });
}

export interface AuthenticatedRequest extends Request {
  user?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    name: string;
    role: UserRole;
    teamId?: string;
    idToken: string;
  };
}

export async function resolveUserRole(
  uid: string,
  idToken: string
): Promise<{ role: UserRole; teamId?: string; name?: string }> {
  try {
    const adminDoc = await getDocument('admins', uid, idToken);
    if (adminDoc) {
      return { role: 'admin' };
    }
  } catch {
    // Not in admins registry
  }

  try {
    const userDoc = await getDocument('users', uid, idToken);
    if (userDoc) {
      const role =
        userDoc.role === 'admin' || userDoc.role === 'team_member' || userDoc.role === 'resident'
          ? (userDoc.role as UserRole)
          : 'resident';
      const teamId = typeof userDoc.teamId === 'string' ? userDoc.teamId : undefined;
      const name = typeof userDoc.displayName === 'string' ? userDoc.displayName : undefined;
      return { role, teamId, name };
    }
  } catch {
    // User profile may not be created yet
  }

  return { role: 'resident' };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Authentication required. Empty token.' });
      return;
    }

    const app = ensureAdminApp();
    const decoded = await getAuth(app).verifyIdToken(idToken);
    const email = (decoded.email || '').toLowerCase();
    const emailVerified = Boolean(decoded.email_verified);
    const resolved = await resolveUserRole(decoded.uid, idToken);

    req.user = {
      uid: decoded.uid,
      email,
      emailVerified,
      name: resolved.name || decoded.name || email.split('@')[0] || 'Citizen',
      role: resolved.role,
      teamId: resolved.teamId,
      idToken,
    };
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid authentication token';
    res.status(401).json({ error: `Unauthorized: ${message}` });
  }
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required for this operation.' });
    return;
  }
  next();
}
