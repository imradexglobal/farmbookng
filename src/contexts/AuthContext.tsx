import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onIdTokenChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { deleteField, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, authPersistenceReady, db } from '../lib/firebase';
import type { UserProfile, UserRole } from '../types/farm';
import { ALL_PERMISSIONS_TRUE, type PermissionKey, type PermissionMap } from '../types/permissions';
import { isUnitInScope } from '../utils/assignmentScope';

const OWNER_EMAIL = 'adebowaleabdulwasiu.00@gmail.com';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  signingIn: boolean;
  isOnline: boolean;
  signIn: (identifier: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  sendVerificationEmail: () => Promise<void>;
  refreshEmailVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  hasRole: (roles: UserRole[]) => boolean;
  hasPerm: (perm: PermissionKey) => boolean;
  hasUnitAccess: (unitIdOrName: string | undefined | null) => boolean;
  isAdmin: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [, setAuthRefresh] = useState(0);
  const signInValidationInProgress = useRef(false);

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

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void authPersistenceReady.then(() => {
      if (!active) return;
      unsubscribe = onIdTokenChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (fbUser) {
        try {
          const tokenResult = await fbUser.getIdTokenResult();
          const claimRole = tokenResult.claims.role as UserRole | undefined;
          const userDocRef = doc(db, 'users', fbUser.uid);
          const userDoc = await getDoc(userDocRef);
          const data = userDoc.exists() ? (userDoc.data() as Partial<UserProfile>) : {};
          const isOwner = (fbUser.email || '').toLowerCase() === OWNER_EMAIL;

          const emailChangeRequest = data.emailChangeRequest;
          if (
            userDoc.exists() && fbUser.emailVerified && fbUser.email &&
            emailChangeRequest?.requestedEmail?.toLowerCase() === fbUser.email.toLowerCase()
          ) {
            try {
              await updateDoc(userDocRef, { email: fbUser.email.toLowerCase(), emailChangeRequest: deleteField() });
              if (data.staffProfileId) {
                await updateDoc(doc(db, 'staff', data.staffProfileId), { email: fbUser.email.toLowerCase(), emailChangeRequest: deleteField() });
              }
              if (data.username) {
                await updateDoc(doc(db, 'usernames', data.username.toLowerCase()), { email: fbUser.email.toLowerCase() });
              }
              data.email = fbUser.email.toLowerCase();
              delete data.emailChangeRequest;
            } catch (error) {
              console.warn('[Auth] Email verified; Farm Book login details will sync on the next sign-in.', error);
            }
          }

          if (!userDoc.exists() && !isOwner) {
            await signOut(auth);
            setUser(null);
            setProfile(null);
            if (!signInValidationInProgress.current) setLoading(false);
            return;
          }

          if (data.active === false && !isOwner) {
            await signOut(auth);
            setUser(null);
            setProfile(null);
            if (!signInValidationInProgress.current) setLoading(false);
            return;
          }

          if (fbUser.emailVerified && data.inviteStatus === 'pending') {
            const acceptedAt = serverTimestamp();
            await setDoc(userDocRef, { inviteStatus: 'accepted', acceptedAt }, { merge: true }).catch(() => {});
            const staffProfileId = data.staffProfileId || (typeof data.staffId === 'number' ? String(data.staffId) : '');
            if (staffProfileId) {
              await setDoc(doc(db, 'staff', staffProfileId), { inviteStatus: 'accepted', acceptedAt }, { merge: true }).catch(() => {});
            }
          }

          // Firestore is the current source of truth for role changes. Custom
          // claims can remain stale until a token is refreshed, so only use a
          // claim when the user profile has no role yet.
          const resolvedRole: UserRole = data.role || claimRole || (isOwner ? 'admin' : 'staff');
          const permissions: PermissionMap =
            isOwner || resolvedRole === 'admin' || resolvedRole === 'owner'
              ? ALL_PERMISSIONS_TRUE
              : (data.permissions ?? {});

          const resolvedProfile: UserProfile = {
            uid: fbUser.uid,
            email: fbUser.email || '',
            lastSeenAt: data.lastSeenAt,
            username: data.username,
            staffId: data.staffId ?? null,
            displayName: data.displayName || fbUser.displayName || fbUser.email || 'Farm User',
            role: resolvedRole,
            active: data.active ?? true,
            inviteStatus: data.inviteStatus,
            emailChangeRequest: data.emailChangeRequest,
            permissions,
            assignedUnitIds: data.assignedUnitIds ?? [],
            authorizedUnits: isOwner || resolvedRole === 'admin' || resolvedRole === 'owner' || data.hasAllUnitsAccess ? ['*'] : (data.authorizedUnits ?? []),
            hasAllUnitsAccess: isOwner || resolvedRole === 'admin' || resolvedRole === 'owner' || Boolean(data.hasAllUnitsAccess),
          };

          if (!userDoc.exists() && isOwner) {
            await setDoc(userDocRef, {
              email: resolvedProfile.email,
              displayName: resolvedProfile.displayName,
              role: 'admin',
              active: true,
              permissions: ALL_PERMISSIONS_TRUE,
            }).catch(() => {});
          }
          setProfile(resolvedProfile);
        } catch {
          const isOwner = (fbUser.email || '').toLowerCase() === OWNER_EMAIL;
          setProfile({
            uid: fbUser.uid,
            email: fbUser.email || '',
            displayName: fbUser.email || 'Farm User',
            role: isOwner ? 'admin' : 'staff',
            active: true,
            permissions: isOwner ? ALL_PERMISSIONS_TRUE : {},
          });
        }
      } else {
        setProfile(null);
      }
      if (!signInValidationInProgress.current) setLoading(false);
      });
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!user || !profile || user.uid !== profile.uid) return;

    const updateLastSeen = () => {
      void setDoc(doc(db, 'users', user.uid), { lastSeenAt: serverTimestamp() }, { merge: true }).catch((error) => {
        console.warn('[Auth] Could not update last-seen timestamp.', error);
      });
    };

    updateLastSeen();
    const heartbeat = window.setInterval(updateLastSeen, 5 * 60 * 1000);
    return () => window.clearInterval(heartbeat);
  }, [profile, user]);

  /**
   * Supports signing in with either email or staff username.
   */
  const signIn = async (identifier: string, password: string) => {
    signInValidationInProgress.current = true;
    setSigningIn(true);
    const clean = identifier.trim();
    try {
      await authPersistenceReady;
      let emailToUse = clean;
      if (!clean.includes('@')) {
        const unameSnap = await getDoc(doc(db, 'usernames', clean.toLowerCase()));
        if (!unameSnap.exists()) {
          throw new Error('Username not found. Please check your username or use your email.');
        }
        const uData = unameSnap.data() as { email: string; active?: boolean };
        if (uData.active === false) {
          throw new Error('This staff account has been deactivated. Contact an administrator.');
        }
        emailToUse = uData.email;
      }
      const cred = await signInWithEmailAndPassword(auth, emailToUse, password);
      const userDoc = await getDoc(doc(db, 'users', cred.user.uid));
      const isOwner = (cred.user.email || '').toLowerCase() === OWNER_EMAIL;
      if (!userDoc.exists() && !isOwner) {
        setUser(null);
        setProfile(null);
        await signOut(auth);
        throw new Error('No Farm Book invitation or staff account is linked to this email. Ask your administrator to invite you.');
      }
      if (userDoc.exists() && (userDoc.data() as Partial<UserProfile>).active === false) {
        setUser(null);
        setProfile(null);
        await signOut(auth);
        throw new Error('This account has been deactivated. Contact an administrator.');
      }
    } finally {
      signInValidationInProgress.current = false;
      setSigningIn(false);
    }
  };

  const signUp = async (email: string, password: string) => {
    if (email.trim().toLowerCase() !== OWNER_EMAIL) {
      throw new Error('Farm Book access is invitation-only. Ask your administrator to invite you by email.');
    }
    const credential = await createUserWithEmailAndPassword(auth, email, password);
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
    setAuthRefresh((version) => version + 1);
    if (currentUser.emailVerified) {
      const userDocRef = doc(db, 'users', currentUser.uid);
      const userSnap = await getDoc(userDocRef);
      if (userSnap.exists()) {
        const data = userSnap.data() as Partial<UserProfile>;
        if (data.inviteStatus === 'pending') {
          const acceptedAt = serverTimestamp();
          await setDoc(userDocRef, { inviteStatus: 'accepted', acceptedAt }, { merge: true });
          const staffProfileId = data.staffProfileId || (typeof data.staffId === 'number' ? String(data.staffId) : '');
          if (staffProfileId) {
            await setDoc(doc(db, 'staff', staffProfileId), { inviteStatus: 'accepted', acceptedAt }, { merge: true });
          }
        }
      }
    }
    return currentUser.emailVerified;
  };

  const logout = async () => {
    await signOut(auth);
  };

  const isAdmin = Boolean(
    profile && (profile.role === 'owner' || profile.role === 'admin' || profile.email.toLowerCase() === OWNER_EMAIL)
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
    <AuthContext.Provider value={{ user, profile, loading, signingIn, isOnline, signIn, signUp, sendVerificationEmail, refreshEmailVerification, logout, hasRole, hasPerm, hasUnitAccess, isAdmin }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
