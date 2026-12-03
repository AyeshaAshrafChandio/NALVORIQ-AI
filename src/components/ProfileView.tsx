import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, LogOut, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { updateUserProfileDetails } from '../lib/firestoreService';

interface BootstrapStatus {
  claimed: boolean;
  requiresSecret: boolean;
  restrictedEmail: boolean;
  currentUserRole: string;
}

export function ProfileView() {
  const { user, profile, idToken, refreshProfile, sendPasswordReset, logout } = useAuth();
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [neighborhood, setNeighborhood] = useState(profile?.neighborhood || '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus | null>(null);
  const [setupSecret, setSetupSecret] = useState('');
  const [claimingAdmin, setClaimingAdmin] = useState(false);

  useEffect(() => {
    if (!idToken || !profile || profile.role === 'admin') {
      setBootstrapStatus(null);
      return;
    }
    fetch('/api/auth/bootstrap-status', {
      headers: { Authorization: `Bearer ${idToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: BootstrapStatus | null) => {
        if (data) setBootstrapStatus(data);
      })
      .catch(() => null);
  }, [idToken, profile]);

  if (!user || !profile) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await updateUserProfileDetails(user.uid, { displayName, phone, neighborhood });
      await refreshProfile();
      setMessage('Profile updated successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setMessage(null);
    setError(null);
    try {
      await sendPasswordReset(profile.email);
      setMessage(`Password reset email sent to ${profile.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reset email.');
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken) return;
    setClaimingAdmin(true);
    setMessage(null);
    setError(null);
    try {
      const resp = await fetch('/api/auth/bootstrap-admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          setupSecret: setupSecret.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as { claimed?: boolean; error?: string };
      if (!resp.ok || !data.claimed) {
        throw new Error(data.error || 'Failed to claim administrator bootstrap.');
      }
      await refreshProfile();
      setMessage('Initial Administrator bootstrap claimed. Admin Console is now unlocked.');
      setBootstrapStatus({
        claimed: true,
        requiresSecret: false,
        restrictedEmail: false,
        currentUserRole: 'admin',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Administrator bootstrap failed.');
    } finally {
      setClaimingAdmin(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Account & Profile</h1>
        <p className="text-sm text-slate-600 mt-1">
          Manage your profile details, role status, and authentication security.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-800">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">{profile.displayName}</p>
              <p className="text-xs text-slate-500 font-mono">{profile.email}</p>
            </div>
          </div>

          <div className="text-xs text-right">
            <span className="font-semibold text-slate-900 capitalize">
              Role: {profile.role.replace('_', ' ')}
            </span>
            {profile.teamId && (
              <p className="text-slate-500 font-mono">Team ID: {profile.teamId}</p>
            )}
          </div>
        </div>

        {message && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{message}</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div>
            <label htmlFor="prof-name" className="block font-semibold text-slate-700 mb-1">
              Display Name
            </label>
            <input
              id="prof-name"
              type="text"
              required
              minLength={1}
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="prof-phone" className="block font-semibold text-slate-700 mb-1">
                Phone Number (optional)
              </label>
              <input
                id="prof-phone"
                type="text"
                maxLength={30}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+92 300 0000000"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="prof-hood" className="block font-semibold text-slate-700 mb-1">
                Neighborhood / Ward (optional)
              </label>
              <input
                id="prof-hood"
                type="text"
                maxLength={120}
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                placeholder="Gulshan-e-Iqbal Block 13"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Profile'}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Send Password Reset
              </button>
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Secure First-Run Administrator Bootstrap */}
      {profile.role !== 'admin' && bootstrapStatus && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">Administrator Setup</h2>
          </div>

          {!bootstrapStatus.claimed ? (
            <form onSubmit={handleClaimAdmin} className="space-y-3">
              <p className="text-slate-600 leading-relaxed">
                No system administrator has been registered yet. You can perform the one-time
                first-run Administrator bootstrap claim for this project. Once claimed, this lock is
                permanently sealed by Firestore security rules.
              </p>

              {bootstrapStatus.requiresSecret && (
                <div>
                  <label
                    htmlFor="admin-setup-secret"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Administrator Setup Secret
                  </label>
                  <input
                    id="admin-setup-secret"
                    type="password"
                    required
                    value={setupSecret}
                    onChange={(e) => setSetupSecret(e.target.value)}
                    placeholder="Enter ADMIN_SETUP_SECRET configured on server"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              {bootstrapStatus.restrictedEmail && !bootstrapStatus.requiresSecret && (
                <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                  Server requires your verified email to match the configured ADMIN_BOOTSTRAP_EMAIL.
                </p>
              )}

              <button
                type="submit"
                disabled={claimingAdmin}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
              >
                {claimingAdmin ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                {claimingAdmin ? 'Claiming Admin Role...' : 'Claim Initial Administrator Role'}
              </button>
            </form>
          ) : (
            <p className="text-slate-600">
              An initial administrator has already claimed this deployment. Additional administrators
              or cleanup team members must be assigned by an existing administrator in the Admin
              Console.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
