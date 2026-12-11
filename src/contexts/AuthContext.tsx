import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onIdTokenChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { deleteField, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, authPersistenceReady, db, isFirebaseConfigured } from '../lib/firebase';
import {
  acceptPendingFarmInvite,
  createFarmWithOwner,
  fetchPendingInvitesForEmail,
  fetchUserFarmMemberships,
  type RegisterFarmInput,
} from '../services/tenantService';
import {
  buildActiveTenantStorageKey,
  setActiveTenantContext,
  tenantDoc,
} from '../services/tenantPaths';
import type { FarmInvite, FarmMembership, UserProfile, UserRole } from '../types/farm';
import { ALL_PERMISSIONS_TRUE, type PermissionKey, type PermissionMap } from '../types/permissions';
import { isUnitInScope } from '../utils/assignmentScope';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  activeTenantId: string | null;
  activeFarm: FarmMembership | null;
  memberships: FarmMembership[];
  pendingInvites: FarmInvite[];
  needsFarmOnboarding: boolean;
  needsFarmSelection: boolean;
  deactivatedOnly: boolean;
  loading: boolean;
  signingIn: boolean;
  isOnline: boolean;
  signIn: (identifier: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, displayName?: string) => Promise<void>;
  sendVerificationEmail: () => Promise<void>;
  refreshEmailVerification: () => Promise<boolean>;
  refreshMemberships: (preferredTenantId?: string | null) => Promise<void>;
  selectFarm: (tenantId: string) => void;
  createFarm: (input: RegisterFarmInput) => Promise<string>;
  acceptInvite: (invite: FarmInvite) => Promise<string>;
  logout: () => Promise<void>;
  hasRole: (roles: UserRole[]) => boolean;
  hasPerm: (perm: PermissionKey) => boolean;
  hasUnitAccess: (unitIdOrName: string | undefined | null) => boolean;
  isAdmin: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isMembershipActive(m: FarmMembership): boolean {
  return m.active !== false && m.inviteStatus !== 'revoked' && m.farmStatus !== 'suspended';
}

function buildProfileFromMembership(fbUser: User, membership: FarmMembership): UserProfile {
  const resolvedRole: UserRole = membership.role || 'staff';
  const fullAccess = resolvedRole === 'owner' || resolvedRole === 'admin';
  const permissions: PermissionMap = fullAccess
    ? { ...ALL_PERMISSIONS_TRUE }
    : (membership.permissions ?? {});
  const hasAllUnitsAccess = fullAccess || Boolean(membership.hasAllUnitsAccess);
  return {
    uid: fbUser.uid,
    tenantId: membership.tenantId,
    email: fbUser.email || membership.email || '',
    lastSeenAt: membership.lastSeenAt,
    username: membership.username,
    staffId: membership.staffId ?? null,
    staffProfileId: membership.staffProfileId,
    displayName: membership.displayName || fbUser.displayName || fbUser.email || 'Farm User',
    role: resolvedRole,
    active: membership.active ?? true,
    inviteStatus: membership.inviteStatus,
    emailChangeRequest: membership.emailChangeRequest,
    permissions,
    assignedUnitIds: membership.assignedUnitIds ?? [],
    authorizedUnits: hasAllUnitsAccess ? ['*'] : (membership.authorizedUnits ?? []),
    hasAllUnitsAccess,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [activeTenantId, setActiveTenantId] = useState<string | null>(null);
  const [memberships, setMemberships] = useState<FarmMembership[]>([]);
  const [pendingInvites, setPendingInvites] = useState<FarmInvite[]>([]);
  const [deactivatedOnly, setDeactivatedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const signInValidationInProgress = useRef(false);
  const syncGenerationRef = useRef(0);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const applyResolvedMembership = useCallback((fbUser: User, membership: FarmMembership | null) => {
    if (!membership) {
      setActiveTenantContext(null);
      setActiveTenantId(null);
      setProfile(null);
      return;
    }
    setActiveTenantContext(membership.tenantId);
    setActiveTenantId(membership.tenantId);
    try {
      localStorage.setItem(buildActiveTenantStorageKey(fbUser.uid), membership.tenantId);
    } catch {
      // Ignore storage quota errors
    }
    setProfile(buildProfileFromMembership(fbUser, membership));
  }, []);

  const syncUserSessionState = useCallback(
    async (fbUser: User, preferredTenantId?: string | null) => {
      const gen = ++syncGenerationRef.current;
      const rawMemberships = await fetchUserFarmMemberships(fbUser.uid);
      if (gen !== syncGenerationRef.current) return;

      const emailLower = (fbUser.email || '').trim().toLowerCase();

      // Reconcile verified email invites & pending admin-requested email changes on memberships
      for (const m of rawMemberships) {
        if (fbUser.emailVerified && m.inviteStatus === 'pending' && m.active !== false) {
          const acceptedAt = serverTimestamp();
          await setDoc(
            tenantDoc('members', fbUser.uid, m.tenantId),
            { inviteStatus: 'accepted', acceptedAt, tenantId: m.tenantId },
            { merge: true }
          ).catch(() => {});
          const staffProfileId = m.staffProfileId || (typeof m.staffId === 'number' ? String(m.staffId) : '');
          if (staffProfileId) {
            await setDoc(
              tenantDoc('staff', staffProfileId, m.tenantId),
              { inviteStatus: 'accepted', acceptedAt, tenantId: m.tenantId },
              { merge: true }
            ).catch(() => {});
          }
          m.inviteStatus = 'accepted';
        }

        if (
          fbUser.emailVerified &&
          emailLower &&
          m.emailChangeRequest?.requestedEmail?.toLowerCase() === emailLower
        ) {
          try {
            await updateDoc(tenantDoc('members', fbUser.uid, m.tenantId), {
              email: emailLower,
              emailChangeRequest: deleteField(),
              tenantId: m.tenantId,
            });
            const staffProfileId = m.staffProfileId || (typeof m.staffId === 'number' ? String(m.staffId) : '');
            if (staffProfileId) {
              await updateDoc(tenantDoc('staff', staffProfileId, m.tenantId), {
                email: emailLower,
                emailChangeRequest: deleteField(),
                tenantId: m.tenantId,
              });
            }
            if (m.username) {
              await updateDoc(doc(db, 'usernames', m.username.toLowerCase()), {
                email: emailLower,
              }).catch(() => {});
            }
            await setDoc(
              doc(db, 'users', fbUser.uid),
              { email: emailLower, emailChangeRequest: deleteField() },
              { merge: true }
            ).catch(() => {});
            m.email = emailLower;
            delete m.emailChangeRequest;
          } catch (error) {
            console.warn('[Auth] Email verified; Farm Book login details will sync on the next sign-in.', error);
          }
        }
      }

      const activeList = rawMemberships.filter(isMembershipActive);
      const invites = fbUser.emailVerified && emailLower ? await fetchPendingInvitesForEmail(emailLower) : [];
      if (gen !== syncGenerationRef.current) return;

      if (fbUser.emailVerified && emailLower) {
        await setDoc(
          doc(db, 'users', fbUser.uid),
          {
            uid: fbUser.uid,
            email: emailLower,
            displayName: fbUser.displayName || activeList[0]?.displayName || emailLower,
          },
          { merge: true }
        ).catch(() => {});
      }

      setMemberships(rawMemberships);
      setPendingInvites(invites);
      setDeactivatedOnly(rawMemberships.length > 0 && activeList.length === 0 && invites.length === 0);

      if (!fbUser.emailVerified || activeList.length === 0) {
        applyResolvedMembership(fbUser, null);
        return;
      }

      let storedTenantId: string | null = null;
      try {
        storedTenantId = localStorage.getItem(buildActiveTenantStorageKey(fbUser.uid));
      } catch {
        storedTenantId = null;
      }

      const candidateId = preferredTenantId || storedTenantId;
      const matched = candidateId ? activeList.find((m) => m.tenantId === candidateId) : undefined;
      if (matched) {
        applyResolvedMembership(fbUser, matched);
      } else if (activeList.length === 1 && invites.length === 0) {
        applyResolvedMembership(fbUser, activeList[0]);
      } else {
        applyResolvedMembership(fbUser, null);
      }
    },
    [applyResolvedMembership]
  );

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void authPersistenceReady.then(() => {
      if (!active) return;
      unsubscribe = onIdTokenChanged(auth, async (fbUser) => {
        setUser(fbUser);
        if (fbUser) {
          try {
            await syncUserSessionState(fbUser);
          } catch (error) {
            console.warn('[Auth] Failed resolving farm memberships.', error);
            setActiveTenantContext(null);
            setActiveTenantId(null);
            setProfile(null);
            setMemberships([]);
            setPendingInvites([]);
          }
        } else {
          syncGenerationRef.current += 1;
          setActiveTenantContext(null);
          setActiveTenantId(null);
          setProfile(null);
          setMemberships([]);
          setPendingInvites([]);
          setDeactivatedOnly(false);
        }
        if (!signInValidationInProgress.current) setLoading(false);
      });
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [syncUserSessionState]);

  useEffect(() => {
    if (!user || !profile || !activeTenantId || user.uid !== profile.uid || profile.tenantId !== activeTenantId) {
      return;
    }

    const updateLastSeen = () => {
      void setDoc(
        tenantDoc('members', user.uid, activeTenantId),
        { lastSeenAt: serverTimestamp(), tenantId: activeTenantId },
        { merge: true }
      ).catch((error) => {
        console.warn('[Auth] Could not update membership last-seen timestamp.', error);
      });
    };

    updateLastSeen();
    const heartbeat = window.setInterval(updateLastSeen, 5 * 60 * 1000);
    return () => window.clearInterval(heartbeat);
  }, [activeTenantId, profile, user]);

  /**
   * Supports signing in with either email or staff username.
   */
  const signIn = async (identifier: string, password: string) => {
    if (!isFirebaseConfigured) {
      throw new Error('Firebase is not configured. Add VITE_FIREBASE_* variables to enable sign-in.');
    }
    signInValidationInProgress.current = true;
    setSigningIn(true);
    const clean = identifier.trim();
    try {
      await authPersistenceReady;
      let emailToUse = clean;
      let usernameTenantId: string | null = null;
      if (!clean.includes('@')) {
        const unameSnap = await getDoc(doc(db, 'usernames', clean.toLowerCase()));
        if (!unameSnap.exists()) {
          throw new Error('Username not found. Please check your username or use your email.');
        }
        const uData = unameSnap.data() as { email: string; active?: boolean; tenantId?: string };
        if (uData.active === false) {
          throw new Error('This staff account has been deactivated. Contact an administrator.');
        }
        emailToUse = uData.email;
        usernameTenantId = uData.tenantId || null;
      }

      const cred = await signInWithEmailAndPassword(auth, emailToUse, password);
      const userMemberships = await fetchUserFarmMemberships(cred.user.uid);
      const activeList = userMemberships.filter(isMembershipActive);
      const emailLower = (cred.user.email || '').trim().toLowerCase();
      const invites = cred.user.emailVerified && emailLower ? await fetchPendingInvitesForEmail(emailLower) : [];

      if (cred.user.emailVerified && userMemberships.length > 0 && activeList.length === 0 && invites.length === 0) {
        setActiveTenantContext(null);
        setActiveTenantId(null);
        setUser(null);
        setProfile(null);
        await signOut(auth);
        throw new Error('Your farm access has been deactivated or revoked. Contact your farm administrator.');
      }

      await syncUserSessionState(cred.user, usernameTenantId);
    } finally {
      signInValidationInProgress.current = false;
      setSigningIn(false);
    }
  };

  const signUp = async (email: string, password: string, displayName?: string) => {
    if (!isFirebaseConfigured) {
      throw new Error('Firebase is not configured. Add VITE_FIREBASE_* variables to enable registration.');
    }
    const cleanEmail = email.trim().toLowerCase();
    const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    const cleanName = (displayName || '').trim();
    if (cleanName) {
      await updateProfile(credential.user, { displayName: cleanName }).catch(() => {});
    }
    await setDoc(
      doc(db, 'users', credential.user.uid),
      {
        uid: credential.user.uid,
        email: cleanEmail,
        displayName: cleanName || cleanEmail,
        createdAt: new Date().toISOString(),
      },
      { merge: true }
    ).catch(() => {});
    await sendEmailVerification(credential.user);
  };

  const sendVerificationEmail = async () => {
    if (!auth.currentUser) throw new Error('Sign in to request a verification email.');
    await sendEmailVerification(auth.currentUser);
  };

  const refreshEmailVerification = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return false;
    await reload(currentUser);
    await currentUser.getIdToken(true);
    setUser(auth.currentUser);
    if (currentUser.emailVerified) {
      await syncUserSessionState(currentUser);
    }
    return currentUser.emailVerified;
  };

  const refreshMemberships = useCallback(
    async (preferredTenantId?: string | null) => {
      if (!auth.currentUser) return;
      await syncUserSessionState(auth.currentUser, preferredTenantId ?? activeTenantId);
    },
    [activeTenantId, syncUserSessionState]
  );

  const selectFarm = useCallback(
    (tenantId: string) => {
      if (!user) return;
      const target = memberships.find((m) => m.tenantId === tenantId && isMembershipActive(m));
      if (!target) {
        throw new Error('You do not have active access to that farm.');
      }
      applyResolvedMembership(user, target);
    },
    [applyResolvedMembership, memberships, user]
  );

  const createFarm = useCallback(
    async (input: RegisterFarmInput) => {
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error('Sign in before creating a farm.');
      const { tenantId } = await createFarmWithOwner(currentUser, input);
      await syncUserSessionState(currentUser, tenantId);
      return tenantId;
    },
    [syncUserSessionState]
  );

  const acceptInvite = useCallback(
    async (invite: FarmInvite) => {
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error('Sign in before accepting an invitation.');
      await acceptPendingFarmInvite(currentUser, invite);
      await syncUserSessionState(currentUser, invite.tenantId);
      return invite.tenantId;
    },
    [syncUserSessionState]
  );

  const logout = async () => {
    syncGenerationRef.current += 1;
    setActiveTenantContext(null);
    setActiveTenantId(null);
    setProfile(null);
    setMemberships([]);
    setPendingInvites([]);
    setDeactivatedOnly(false);
    await signOut(auth);
  };

  const activeMemberships = memberships.filter(isMembershipActive);
  const activeFarm = activeTenantId
    ? activeMemberships.find((m) => m.tenantId === activeTenantId) ?? null
    : null;
  const needsFarmOnboarding = Boolean(
    user && user.emailVerified && activeMemberships.length === 0
  );
  const needsFarmSelection = Boolean(
    user &&
    user.emailVerified &&
    !activeTenantId &&
    (activeMemberships.length > 1 || (activeMemberships.length >= 1 && pendingInvites.length > 0))
  );

  const isAdmin = Boolean(
    profile && (profile.role === 'owner' || profile.role === 'admin')
  );

  const hasRole = (roles: UserRole[]) => {
    if (!profile) return false;
    if (isAdmin) return true;
    return roles.includes(profile.role);
  };

  const hasPerm = (perm: PermissionKey) => {
    if (!profile) return false;
    if (isAdmin) return true;
    const permissions = profile.permissions ?? {};
    const splitKeys: PermissionKey[] = [
      'can_read_sales', 'can_create_sales', 'can_edit_sales', 'can_delete_sales',
      'can_read_purchases', 'can_create_purchases', 'can_edit_purchases', 'can_delete_purchases',
    ];
    const hasExplicitSplit = splitKeys.some((key) => permissions[key] !== undefined);
    if (perm === 'can_read_orders') return hasExplicitSplit ? Boolean(permissions.can_read_sales || permissions.can_read_purchases) : Boolean(permissions.can_read_orders);
    if (perm === 'can_create_orders') return hasExplicitSplit ? Boolean(permissions.can_create_sales || permissions.can_create_purchases) : Boolean(permissions.can_create_orders);
    if (perm === 'can_edit_orders') return hasExplicitSplit ? Boolean(permissions.can_edit_sales || permissions.can_edit_purchases) : Boolean(permissions.can_edit_orders);
    if (perm === 'can_delete_orders') return hasExplicitSplit ? Boolean(permissions.can_delete_sales || permissions.can_delete_purchases) : Boolean(permissions.can_delete_orders);
    if (splitKeys.includes(perm) && permissions[perm] === undefined) {
      if (hasExplicitSplit) return false;
      if (perm.endsWith('_sales') || perm.endsWith('_purchases')) {
        const legacyPrefix = perm.replace(/_(sales|purchases)$/, '');
        const legacyKey = `${legacyPrefix}_orders` as PermissionKey;
        return Boolean(permissions[legacyKey]);
      }
    }
    return Boolean(permissions[perm]);
  };

  const hasUnitAccess = (unitIdOrName: string | undefined | null) => {
    if (!profile) return false;
    if (isAdmin || profile.hasAllUnitsAccess) return true;
    return isUnitInScope(profile.authorizedUnits, unitIdOrName, false);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        activeTenantId,
        activeFarm,
        memberships,
        pendingInvites,
        needsFarmOnboarding,
        needsFarmSelection,
        deactivatedOnly,
        loading,
        signingIn,
        isOnline,
        signIn,
        signUp,
        sendVerificationEmail,
        refreshEmailVerification,
        refreshMemberships,
        selectFarm,
        createFarm,
        acceptInvite,
        logout,
        hasRole,
        hasPerm,
        hasUnitAccess,
        isAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
