import { deleteApp, initializeApp } from 'firebase/app';
import { createUserWithEmailAndPassword, getAuth, sendEmailVerification, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { deleteField, doc, getDoc, runTransaction, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { auth, db, firebaseConfig } from '../lib/firebase';
import { ALL_PERMISSIONS_TRUE, type PermissionMap } from '../types/permissions';
import type { StaffMember, UserRole } from '../types/farm';
import { logAudit } from './firestoreService';
import { resolveAuthorizedUnits } from '../utils/assignmentScope';
import { userFriendlyError } from '../utils/userFriendlyError';
import type { FarmUnit } from '../types/farmConfig';

export interface ProvisionStaffAccountInput {
  staff: StaffMember;
  username: string;
  email: string;
  invitedRole?: UserRole;
  permissions: PermissionMap;
  farmUnits: FarmUnit[];
  adminEmail: string;
  adminRole: UserRole;
}

function makeUnsharedTemporaryPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `F!${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}a9`;
}

/**
 * Creates a staff login with an unshared random password, then emails the Firebase
 * password setup link. A secondary app keeps the administrator signed in.
 */
export async function provisionStaffAccount(input: ProvisionStaffAccountInput): Promise<{ uid: string; emailSent: boolean; emailError?: string; verificationEmailSent: boolean; verificationEmailError?: string }> {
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

  // Secondary app instance prevents signing out the current Admin
  const secondaryApp = initializeApp(firebaseConfig, `staff-prov-${Date.now()}`);
  const secondaryAuth = getAuth(secondaryApp);
  let newUid = '';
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
  } finally {
    await deleteApp(secondaryApp);
  }

  const displayName = [input.staff.firstName, input.staff.surname].filter(Boolean).join(' ') || cleanUsername;
  const assignedUnitIds = input.staff.assignedUnitIds ?? [];
  const hasAllUnitsAccess = grantsFullAccess || Boolean(input.staff.hasAllUnitsAccess);
  const authorizedUnits = resolveAuthorizedUnits(assignedUnitIds, input.farmUnits, hasAllUnitsAccess);

  await setDoc(doc(db, 'users', newUid), {
    uid: newUid,
    email: authEmail,
    username: cleanUsername,
    staffId: input.staff.staffId,
    staffProfileId: input.staff.id,
    displayName,
    role: invitedRole,
    active: true,
    permissions: grantsFullAccess ? ALL_PERMISSIONS_TRUE : input.permissions,
    assignedUnitIds,
    authorizedUnits,
    hasAllUnitsAccess,
    inviteStatus: 'pending',
    invitedAt: serverTimestamp(),
  });

  await setDoc(usernameRef, {
    username: cleanUsername,
    email: authEmail,
    uid: newUid,
    staffId: input.staff.staffId,
    active: true,
  });

  await setDoc(
    doc(db, 'staff', input.staff.id),
    {
      authUid: newUid,
      username: cleanUsername,
      email: authEmail,
      accountActive: true,
      accountRole: invitedRole,
      inviteStatus: 'pending',
      invitedAt: serverTimestamp(),
    },
    { merge: true }
  );

  await logAudit(
    input.adminEmail,
    input.adminRole,
    'create',
    'users',
    newUid,
    `Created invitation for "${cleanUsername}" / staff #${input.staff.staffId} (${displayName})`
  );

  let emailSent = true;
  let emailError: string | undefined;
  try {
    await sendPasswordResetEmail(auth, authEmail);
    await logAudit(input.adminEmail, input.adminRole, 'update', 'users', newUid, `Sent account setup email to ${authEmail}`);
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
  const batch = writeBatch(db);
  batch.set(doc(db, 'users', staff.authUid), { active }, { merge: true });
  if (staff.username) {
    batch.set(doc(db, 'usernames', staff.username.toLowerCase()), { active }, { merge: true });
  }
  batch.set(doc(db, 'staff', staff.id), { accountActive: active }, { merge: true });
  await batch.commit();
  await logAudit(
    adminEmail,
    adminRole,
    'update',
    'users',
    staff.authUid,
    `${active ? 'Activated' : 'Deactivated'} account for ${staff.username || staff.staffId}`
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

  const assignedUnitIds = staff.assignedUnitIds ?? [];
  const hasAllUnitsAccess = grantsFullAccess
    ? true
    : staff.assignmentStatus !== 'Inactive' && Boolean(staff.hasAllUnitsAccess);
  const authorizedUnits = grantsFullAccess
    ? ['*']
    : staff.assignmentStatus === 'Inactive'
      ? []
      : resolveAuthorizedUnits(assignedUnitIds, allUnits, hasAllUnitsAccess);
  const permissions = grantsFullAccess ? ALL_PERMISSIONS_TRUE : staffPermissions;

  const batch = writeBatch(db);
  batch.set(doc(db, 'users', staff.authUid), {
    role: nextRole,
    permissions,
    assignedUnitIds,
    authorizedUnits,
    hasAllUnitsAccess,
    roleUpdatedAt: serverTimestamp(),
  }, { merge: true });
  batch.set(doc(db, 'staff', staff.id), { accountRole: nextRole }, { merge: true });
  await batch.commit();
  await logAudit(adminEmail, adminRole, 'update', 'users', staff.authUid, `Changed ${staff.username || staff.staffId} access role to ${nextRole}`);
}

export async function resendStaffInvite(staff: StaffMember, adminEmail: string, adminRole: UserRole) {
  if (!staff.authUid || !staff.email) throw new Error('This staff account needs an email-linked login before it can be invited.');
  await sendPasswordResetEmail(auth, staff.email);
  const invitedAt = serverTimestamp();
  await setDoc(doc(db, 'users', staff.authUid), { active: true, inviteStatus: 'pending', invitedAt }, { merge: true });
  if (staff.username) await setDoc(doc(db, 'usernames', staff.username.toLowerCase()), { active: true }, { merge: true });
  await setDoc(doc(db, 'staff', staff.id), { accountActive: true, inviteStatus: 'pending', invitedAt }, { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'users', staff.authUid, `Resent invitation to ${staff.email}`);
}

export async function updateStaffLoginUsername(staff: StaffMember, username: string, adminEmail: string, adminRole: UserRole) {
  if (!staff.authUid) throw new Error('This staff profile has no linked login account.');
  const nextUsername = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (nextUsername.length < 3) throw new Error('Username must be at least 3 characters (letters, numbers, ., _, -).');
  const oldUsername = (staff.username || '').toLowerCase();
  const nextRef = doc(db, 'usernames', nextUsername);
  const userRef = doc(db, 'users', staff.authUid);
  const staffRef = doc(db, 'staff', staff.id);
  await runTransaction(db, async (transaction) => {
    const nextSnap = await transaction.get(nextRef);
    if (nextSnap.exists() && nextSnap.data().uid !== staff.authUid) {
      throw new Error(`Username "${nextUsername}" is already in use.`);
    }
    transaction.set(nextRef, {
      username: nextUsername,
      email: staff.email || '',
      uid: staff.authUid,
      staffId: staff.staffId,
      active: staff.accountActive !== false,
    });
    transaction.update(userRef, { username: nextUsername });
    transaction.update(staffRef, { username: nextUsername });
    if (oldUsername && oldUsername !== nextUsername) {
      transaction.delete(doc(db, 'usernames', oldUsername));
    }
  });
  await logAudit(adminEmail, adminRole, 'update', 'users', staff.authUid, `Changed login username for staff #${staff.staffId} to ${nextUsername}`);
}

export async function requestStaffLoginEmailChange(staff: StaffMember, email: string, adminEmail: string, adminRole: UserRole) {
  if (!staff.authUid) throw new Error('This staff profile has no linked login account.');
  const nextEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) throw new Error('Enter a valid email address.');
  if (nextEmail === staff.email?.trim().toLowerCase()) throw new Error('That is already the login email for this account.');
  const request = { requestedEmail: nextEmail, requestedBy: adminEmail, requestedAt: serverTimestamp() };
  await setDoc(doc(db, 'users', staff.authUid), { emailChangeRequest: request }, { merge: true });
  await setDoc(doc(db, 'staff', staff.id), { emailChangeRequest: request }, { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'users', staff.authUid, `Requested login email change to ${nextEmail}; target user must verify it.`);
}

export async function completeStaffLoginEmailChange(staffProfileId: string, email: string, username?: string) {
  const nextEmail = email.trim().toLowerCase();
  if (!auth.currentUser || !auth.currentUser.emailVerified || auth.currentUser.email?.toLowerCase() !== nextEmail) {
    throw new Error('Sign in with the newly verified email address to finish updating your Farm Book profile.');
  }
  const userRef = doc(db, 'users', auth.currentUser.uid);
  const staffRef = doc(db, 'staff', staffProfileId);
  await setDoc(userRef, { email: nextEmail, emailChangeRequest: deleteField() }, { merge: true });
  await setDoc(staffRef, { email: nextEmail, emailChangeRequest: deleteField() }, { merge: true });
  if (username) await setDoc(doc(db, 'usernames', username.toLowerCase()), { email: nextEmail }, { merge: true });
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
  if (!staff.authUid) throw new Error('This staff member has no linked login account.');
  await setDoc(doc(db, 'users', staff.authUid), { active: false, inviteStatus: 'revoked' }, { merge: true });
  if (staff.username) {
    await setDoc(doc(db, 'usernames', staff.username.toLowerCase()), { active: false }, { merge: true });
  }
  await setDoc(doc(db, 'staff', staff.id), { accountActive: false, inviteStatus: 'revoked' }, { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'users', staff.authUid, `Revoked invitation/access for ${staff.email || staff.username || staff.staffId}`);
}

export async function sendStaffPasswordReset(email: string, adminEmail: string, adminRole: UserRole) {
  await sendPasswordResetEmail(auth, email);
  await logAudit(adminEmail, adminRole, 'update', 'users', email, `Sent password reset email to ${email}`);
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
    doc(db, 'staff', staff.id),
    {
      assignedUnitIds,
      assignedUnit: unitNames.join(', '),
      hasAllUnitsAccess,
      assignmentStartDate,
      assignmentStatus,
      assignmentHistory: nextHistory,
    },
    { merge: true }
  );

  if (staff.authUid) {
    await setDoc(
      doc(db, 'users', staff.authUid),
      {
        assignedUnitIds,
        authorizedUnits,
        hasAllUnitsAccess: assignmentStatus === 'Active' && hasAllUnitsAccess,
      },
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
