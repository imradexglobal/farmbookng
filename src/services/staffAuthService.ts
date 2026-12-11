import { deleteApp, initializeApp } from 'firebase/app';
import { createUserWithEmailAndPassword, getAuth, sendEmailVerification, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { deleteField, doc, getDoc, runTransaction, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { auth, db, firebaseConfig } from '../lib/firebase';
import { ALL_PERMISSIONS_TRUE, compactPermissions, type PermissionMap } from '../types/permissions';
import type { StaffMember, UserRole } from '../types/farm';
import { logAudit } from './firestoreService';
import { resolveAuthorizedUnits } from '../utils/assignmentScope';
import { userFriendlyError } from '../utils/userFriendlyError';
import type { FarmUnit } from '../types/farmConfig';
import { requireActiveTenantId, tenantDoc, withTenantId } from './tenantPaths';

export interface ProvisionStaffAccountInput {
  staff: StaffMember;
  username: string;
  email: string;
  invitedRole?: UserRole;
  permissions: PermissionMap;
  farmUnits: FarmUnit[];
  farmName?: string;
  adminEmail: string;
  adminRole: UserRole;
}

function makeUnsharedTemporaryPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `F!${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}a9`;
}

/**
 * Provisions a tenant-scoped member + login invitation for a staff profile.
 * If the email has no Firebase Auth account yet, creates one via a secondary
 * app so the administrator stays signed in. If the email already exists in
 * Firebase Auth (multi-farm user), records a tenant-scoped email invite that
 * the user can accept upon sign-in.
 */
export async function provisionStaffAccount(input: ProvisionStaffAccountInput): Promise<{
  uid: string;
  existingUserInvited?: boolean;
  emailSent: boolean;
  emailError?: string;
  verificationEmailSent: boolean;
  verificationEmailError?: string;
}> {
  const tenantId = requireActiveTenantId();
  const invitedRole = input.invitedRole ?? 'staff';
  const grantsFullAccess = invitedRole === 'owner' || invitedRole === 'admin';
  if (grantsFullAccess && input.adminRole !== 'admin' && input.adminRole !== 'owner') {
    throw new Error(`Only an Owner or Admin can invite another ${invitedRole === 'owner' ? 'Owner' : 'Admin'}.`);
  }
  const cleanUsername = input.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (!cleanUsername || cleanUsername.length < 3) {
    throw new Error('Username must be at least 3 characters (letters, numbers, ., _, -).');
  }

  const usernameRef = doc(db, 'usernames', cleanUsername);
  const existingUsername = await getDoc(usernameRef);
  if (existingUsername.exists()) {
    throw new Error(`Username "${cleanUsername}" is already taken.`);
  }

  const authEmail = input.email.trim().toLowerCase();
  if (!authEmail || !authEmail.includes('@')) {
    throw new Error('A valid email address is required so the staff member can receive the invitation and set a password.');
  }

  const displayName = [input.staff.firstName, input.staff.surname].filter(Boolean).join(' ') || cleanUsername;
  const assignedUnitIds = input.staff.assignedUnitIds ?? [];
  const hasAllUnitsAccess = grantsFullAccess || Boolean(input.staff.hasAllUnitsAccess);
  const authorizedUnits = resolveAuthorizedUnits(assignedUnitIds, input.farmUnits, hasAllUnitsAccess);
  const resolvedPermissions = grantsFullAccess ? ALL_PERMISSIONS_TRUE : compactPermissions(input.permissions);

  const secondaryApp = initializeApp(firebaseConfig, `staff-prov-${Date.now()}`);
  const secondaryAuth = getAuth(secondaryApp);
  let newUid = '';
  let existingEmailInUse = false;
  let verificationEmailSent = true;
  let verificationEmailError: string | undefined;
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, authEmail, makeUnsharedTemporaryPassword());
    newUid = cred.user.uid;
    try {
      await sendEmailVerification(cred.user);
    } catch (error) {
      verificationEmailSent = false;
      verificationEmailError = userFriendlyError(error, 'send the verification email');
    }
    await signOut(secondaryAuth);
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    if (code === 'auth/email-already-in-use') {
      existingEmailInUse = true;
    } else {
      throw error;
    }
  } finally {
    await deleteApp(secondaryApp);
  }

  if (existingEmailInUse) {
    await setDoc(
      tenantDoc('invites', authEmail, tenantId),
      withTenantId(
        {
          id: authEmail,
          farmName: input.farmName || 'Farm Book Ng',
          email: authEmail,
          username: cleanUsername,
          staffId: input.staff.staffId,
          staffProfileId: input.staff.id,
          displayName,
          role: invitedRole,
          permissions: resolvedPermissions,
          assignedUnitIds,
          authorizedUnits,
          hasAllUnitsAccess,
          status: 'pending',
          invitedByEmail: input.adminEmail,
          invitedAt: serverTimestamp(),
        },
        tenantId
      )
    );

    await setDoc(
      tenantDoc('staff', input.staff.id, tenantId),
      withTenantId(
        {
          email: authEmail,
          accountActive: true,
          accountRole: invitedRole,
          inviteStatus: 'pending',
          invitedAt: serverTimestamp(),
        },
        tenantId
      ),
      { merge: true }
    );

    await logAudit(
      input.adminEmail,
      input.adminRole,
      'create',
      'invites',
      authEmail,
      `Created multi-farm invitation for existing account ${authEmail} / staff #${input.staff.staffId} (${displayName})`
    );

    return {
      uid: '',
      existingUserInvited: true,
      emailSent: false,
      verificationEmailSent: true,
    };
  }

  const invitedAt = serverTimestamp();

  await setDoc(
    tenantDoc('members', newUid, tenantId),
    withTenantId(
      {
        uid: newUid,
        email: authEmail,
        username: cleanUsername,
        staffId: input.staff.staffId,
        staffProfileId: input.staff.id,
        displayName,
        role: invitedRole,
        active: true,
        permissions: resolvedPermissions,
        assignedUnitIds,
        authorizedUnits,
        hasAllUnitsAccess,
        inviteStatus: 'pending',
        invitedAt,
      },
      tenantId
    )
  );

  await setDoc(
    doc(db, 'users', newUid),
    {
      uid: newUid,
      email: authEmail,
      username: cleanUsername,
      displayName,
      defaultTenantId: tenantId,
      createdAt: new Date().toISOString(),
    },
    { merge: true }
  );

  await setDoc(usernameRef, {
    username: cleanUsername,
    email: authEmail,
    uid: newUid,
    tenantId,
    staffId: input.staff.staffId,
    active: true,
  });

  await setDoc(
    tenantDoc('staff', input.staff.id, tenantId),
    withTenantId(
      {
        authUid: newUid,
        username: cleanUsername,
        email: authEmail,
        accountActive: true,
        accountRole: invitedRole,
        inviteStatus: 'pending',
        invitedAt,
      },
      tenantId
    ),
    { merge: true }
  );

  await logAudit(
    input.adminEmail,
    input.adminRole,
    'create',
    'members',
    newUid,
    `Created invitation for "${cleanUsername}" / staff #${input.staff.staffId} (${displayName})`
  );

  let emailSent = true;
  let emailError: string | undefined;
  try {
    await sendPasswordResetEmail(auth, authEmail);
    await logAudit(input.adminEmail, input.adminRole, 'update', 'members', newUid, `Sent account setup email to ${authEmail}`);
  } catch (error) {
    emailSent = false;
    emailError = userFriendlyError(error, 'send the account setup email');
  }

  return { uid: newUid, emailSent, emailError, verificationEmailSent, verificationEmailError };
}

export async function toggleStaffAccountActive(
  staff: StaffMember,
  active: boolean,
  adminEmail: string,
  adminRole: UserRole
) {
  if (!staff.authUid) throw new Error('This staff member does not have a linked login account.');
  const tenantId = requireActiveTenantId();
  const batch = writeBatch(db);
  batch.set(tenantDoc('members', staff.authUid, tenantId), withTenantId({ active }, tenantId), { merge: true });
  batch.set(tenantDoc('staff', staff.id, tenantId), withTenantId({ accountActive: active }, tenantId), { merge: true });
  await batch.commit();
  await logAudit(
    adminEmail,
    adminRole,
    'update',
    'members',
    staff.authUid,
    `${active ? 'Activated' : 'Deactivated'} farm membership for ${staff.username || staff.staffId}`
  );
}

export async function updateStaffAccessRole(
  staff: StaffMember,
  nextRole: UserRole,
  staffPermissions: PermissionMap,
  allUnits: FarmUnit[],
  adminUid: string,
  adminEmail: string,
  adminRole: UserRole
) {
  if (!staff.authUid) throw new Error('This staff member does not have a linked login account.');
  if (adminRole !== 'admin' && adminRole !== 'owner') throw new Error('Only an Owner or Admin can change an account role.');
  const grantsFullAccess = nextRole === 'owner' || nextRole === 'admin';
  if (staff.authUid === adminUid && !grantsFullAccess) throw new Error('You cannot remove your own Owner/Admin access. Ask another Owner or Admin to change your role.');

  const tenantId = requireActiveTenantId();
  const assignedUnitIds = staff.assignedUnitIds ?? [];
  const hasAllUnitsAccess = grantsFullAccess
    ? true
    : staff.assignmentStatus !== 'Inactive' && Boolean(staff.hasAllUnitsAccess);
  const authorizedUnits = grantsFullAccess
    ? ['*']
    : staff.assignmentStatus === 'Inactive'
      ? []
      : resolveAuthorizedUnits(assignedUnitIds, allUnits, hasAllUnitsAccess);
  const permissions = grantsFullAccess ? ALL_PERMISSIONS_TRUE : compactPermissions(staffPermissions);

  const batch = writeBatch(db);
  batch.set(
    tenantDoc('members', staff.authUid, tenantId),
    withTenantId(
      {
        role: nextRole,
        permissions,
        assignedUnitIds,
        authorizedUnits,
        hasAllUnitsAccess,
        roleUpdatedAt: serverTimestamp(),
      },
      tenantId
    ),
    { merge: true }
  );
  batch.set(tenantDoc('staff', staff.id, tenantId), withTenantId({ accountRole: nextRole }, tenantId), { merge: true });
  await batch.commit();
  await logAudit(adminEmail, adminRole, 'update', 'members', staff.authUid, `Changed ${staff.username || staff.staffId} access role to ${nextRole}`);
}

export async function resendStaffInvite(staff: StaffMember, adminEmail: string, adminRole: UserRole) {
  if (!staff.authUid || !staff.email) throw new Error('This staff account needs an email-linked login before it can be invited.');
  const tenantId = requireActiveTenantId();
  await sendPasswordResetEmail(auth, staff.email);
  const invitedAt = serverTimestamp();
  await setDoc(tenantDoc('members', staff.authUid, tenantId), withTenantId({ active: true, inviteStatus: 'pending', invitedAt }, tenantId), { merge: true });
  await setDoc(tenantDoc('staff', staff.id, tenantId), withTenantId({ accountActive: true, inviteStatus: 'pending', invitedAt }, tenantId), { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'members', staff.authUid, `Resent invitation to ${staff.email}`);
}

export async function updateStaffLoginUsername(staff: StaffMember, username: string, adminEmail: string, adminRole: UserRole) {
  if (!staff.authUid) throw new Error('This staff profile has no linked login account.');
  const tenantId = requireActiveTenantId();
  const nextUsername = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (nextUsername.length < 3) throw new Error('Username must be at least 3 characters (letters, numbers, ., _, -).');
  const oldUsername = (staff.username || '').toLowerCase();
  const nextRef = doc(db, 'usernames', nextUsername);
  const memberRef = tenantDoc('members', staff.authUid, tenantId);
  const staffRef = tenantDoc('staff', staff.id, tenantId);

  await runTransaction(db, async (transaction) => {
    const nextSnap = await transaction.get(nextRef);
    if (nextSnap.exists() && nextSnap.data().uid !== staff.authUid) {
      throw new Error(`Username "${nextUsername}" is already in use.`);
    }
    const oldSnap = oldUsername && oldUsername !== nextUsername
      ? await transaction.get(doc(db, 'usernames', oldUsername))
      : null;

    transaction.set(nextRef, {
      username: nextUsername,
      email: staff.email || '',
      uid: staff.authUid,
      tenantId,
      staffId: staff.staffId,
      active: staff.accountActive !== false,
    });
    transaction.update(memberRef, { username: nextUsername, tenantId });
    transaction.update(staffRef, { username: nextUsername, tenantId });
    if (oldSnap?.exists()) {
      const oldTenantId = oldSnap.data().tenantId;
      if (oldTenantId === tenantId) {
        transaction.delete(oldSnap.ref);
      } else if (!oldTenantId && oldSnap.data().uid === staff.authUid) {
        transaction.update(oldSnap.ref, { active: false, tenantId });
      }
    }
  });
  await logAudit(adminEmail, adminRole, 'update', 'members', staff.authUid, `Changed login username for staff #${staff.staffId} to ${nextUsername}`);
}

export async function requestStaffLoginEmailChange(staff: StaffMember, email: string, adminEmail: string, adminRole: UserRole) {
  if (!staff.authUid) throw new Error('This staff profile has no linked login account.');
  const tenantId = requireActiveTenantId();
  const nextEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) throw new Error('Enter a valid email address.');
  if (nextEmail === staff.email?.trim().toLowerCase()) throw new Error('That is already the login email for this account.');
  const request = { requestedEmail: nextEmail, requestedBy: adminEmail, requestedAt: serverTimestamp() };
  await setDoc(tenantDoc('members', staff.authUid, tenantId), withTenantId({ emailChangeRequest: request }, tenantId), { merge: true });
  await setDoc(tenantDoc('staff', staff.id, tenantId), withTenantId({ emailChangeRequest: request }, tenantId), { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'members', staff.authUid, `Requested login email change to ${nextEmail}; target user must verify it.`);
}

export async function completeStaffLoginEmailChange(staffProfileId: string, email: string, username?: string) {
  const nextEmail = email.trim().toLowerCase();
  if (!auth.currentUser || !auth.currentUser.emailVerified || auth.currentUser.email?.toLowerCase() !== nextEmail) {
    throw new Error('Sign in with the newly verified email address to finish updating your Farm Book profile.');
  }
  const tenantId = requireActiveTenantId();
  await setDoc(tenantDoc('members', auth.currentUser.uid, tenantId), withTenantId({ email: nextEmail, emailChangeRequest: deleteField() }, tenantId), { merge: true });
  if (staffProfileId) {
    await setDoc(tenantDoc('staff', staffProfileId, tenantId), withTenantId({ email: nextEmail, emailChangeRequest: deleteField() }, tenantId), { merge: true });
  }
  await setDoc(doc(db, 'users', auth.currentUser.uid), { email: nextEmail, emailChangeRequest: deleteField() }, { merge: true }).catch(() => {});
  if (username) await setDoc(doc(db, 'usernames', username.toLowerCase()), { email: nextEmail }, { merge: true }).catch(() => {});
}

export async function startOwnLoginEmailChange(newEmail: string, currentPassword: string) {
  const user = auth.currentUser;
  if (!user?.email) throw new Error('Sign in with your email and password to update your login email.');
  const nextEmail = newEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) throw new Error('Enter a valid email address.');
  if (nextEmail === user.email.toLowerCase()) throw new Error('Enter a different email address.');
  const { EmailAuthProvider, reauthenticateWithCredential, verifyBeforeUpdateEmail } = await import('firebase/auth');
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await verifyBeforeUpdateEmail(user, nextEmail, {
    url: `${window.location.origin}/`,
    handleCodeInApp: false,
  });
}

export async function revokeStaffInvite(staff: StaffMember, adminEmail: string, adminRole: UserRole) {
  const tenantId = requireActiveTenantId();
  if (!staff.authUid && staff.email) {
    await setDoc(tenantDoc('invites', staff.email.trim().toLowerCase(), tenantId), withTenantId({ status: 'revoked' }, tenantId), { merge: true }).catch(() => {});
    await setDoc(tenantDoc('staff', staff.id, tenantId), withTenantId({ accountActive: false, inviteStatus: 'revoked' }, tenantId), { merge: true });
    await logAudit(adminEmail, adminRole, 'update', 'invites', staff.email, `Revoked pending invitation for ${staff.email}`);
    return;
  }
  if (!staff.authUid) throw new Error('This staff member has no linked login account.');
  await setDoc(tenantDoc('members', staff.authUid, tenantId), withTenantId({ active: false, inviteStatus: 'revoked' }, tenantId), { merge: true });
  await setDoc(tenantDoc('staff', staff.id, tenantId), withTenantId({ accountActive: false, inviteStatus: 'revoked' }, tenantId), { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'members', staff.authUid, `Revoked invitation/access for ${staff.email || staff.username || staff.staffId}`);
}

export async function sendStaffPasswordReset(email: string, adminEmail: string, adminRole: UserRole) {
  await sendPasswordResetEmail(auth, email);
  await logAudit(adminEmail, adminRole, 'update', 'members', email, `Sent password reset email to ${email}`);
}

export async function updateStaffAssignments(
  staff: StaffMember,
  assignedUnitIds: string[],
  hasAllUnitsAccess: boolean,
  assignmentStartDate: string,
  assignmentStatus: 'Active' | 'Inactive',
  allUnits: FarmUnit[],
  adminEmail: string,
  adminRole: UserRole
) {
  const tenantId = requireActiveTenantId();
  const authorizedUnits = assignmentStatus === 'Active'
    ? resolveAuthorizedUnits(assignedUnitIds, allUnits, hasAllUnitsAccess)
    : [];
  const unitNames = hasAllUnitsAccess
    ? ['All Farm Units']
    : assignedUnitIds.map((id) => allUnits.find((u) => u.id === id)?.name || id);

  const historyEntry = {
    unitIds: assignedUnitIds,
    unitNames,
    startDate: assignmentStartDate,
    changedBy: adminEmail,
    changedAt: new Date().toISOString(),
  };

  const prevHistory = staff.assignmentHistory ?? [];
  const nextHistory = [historyEntry, ...prevHistory].slice(0, 25);

  await setDoc(
    tenantDoc('staff', staff.id, tenantId),
    withTenantId(
      {
        assignedUnitIds,
        assignedUnit: unitNames.join(', '),
        hasAllUnitsAccess,
        assignmentStartDate,
        assignmentStatus,
        assignmentHistory: nextHistory,
      },
      tenantId
    ),
    { merge: true }
  );

  if (staff.authUid) {
    await setDoc(
      tenantDoc('members', staff.authUid, tenantId),
      withTenantId(
        {
          assignedUnitIds,
          authorizedUnits,
          hasAllUnitsAccess: assignmentStatus === 'Active' && hasAllUnitsAccess,
        },
        tenantId
      ),
      { merge: true }
    );
  }

  await logAudit(
    adminEmail,
    adminRole,
    'update',
    'staff_assignment',
    String(staff.staffId),
    `Assigned ${staff.firstName} ${staff.surname} to [${unitNames.join(', ')}] (status: ${assignmentStatus})`
  );
}
