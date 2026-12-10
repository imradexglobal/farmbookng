import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  KeyRound,
  Mail,
  Plus,
  Search,
  Shield,
  UserCheck,
  UserPlus,
  UserX,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import {
  getStaff,
  deleteStaffMember,
  getUserAccountDetails,
  saveCustomPositions,
  savePositionTemplates,
  saveStaff,
  saveUserPermissions,
} from '../services/firestoreService';
import {
  provisionStaffAccount,
  resendStaffInvite,
  revokeStaffInvite,
  sendStaffPasswordReset,
  toggleStaffAccountActive,
  updateStaffAccessRole,
  requestStaffLoginEmailChange,
  updateStaffLoginUsername,
  updateStaffAssignments,
} from '../services/staffAuthService';
import { formatDisplayDate } from '../utils/farmCalculations';
import type { StaffMember, UserRole } from '../types/farm';
import {
  ALL_PERMISSIONS_TRUE,
  DEFAULT_POSITIONS,
  DEFAULT_POSITION_TEMPLATES,
  expandLegacyOrderPermissions,
  PERMISSION_MODULES,
  type PermissionKey,
  type PermissionMap,
  type PositionTemplate,
} from '../types/permissions';
import { formatNaira } from '../utils/farmCalculations';
import { compressPassportPhoto } from '../utils/imageCompress';

type StaffTab = 'profile' | 'assignments' | 'account' | 'permissions';

function asLastSeenDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof value.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function lastSeenLabel(value: unknown): string {
  const date = asLastSeenDate(value);
  if (!date) return 'Never seen';
  if (Date.now() - date.getTime() < 10 * 60 * 1000) return 'Online recently';
  return `Last seen ${date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
}

export function StaffPage() {
  const { profile, hasPerm, isAdmin } = useAuth();
  const { lookups, farmConfig, refreshSummariesAndRecent } = useFarmData();

  const canCreateStaff = hasPerm('can_create_staff');
  const canEditStaff = hasPerm('can_edit_staff');
  const canDeleteStaff = hasPerm('can_delete_staff');
  const canManageUsers = hasPerm('can_manage_users');
  const canManagePerms = hasPerm('can_manage_permissions');

  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [selected, setSelected] = useState<StaffMember | null>(null);
  const [selectedLoginActive, setSelectedLoginActive] = useState<boolean | null>(null);
  const [selectedLoginRole, setSelectedLoginRole] = useState<UserRole | undefined>(undefined);
  const [selectedLastSeenAt, setSelectedLastSeenAt] = useState<unknown>(null);
  const [roleForm, setRoleForm] = useState<UserRole>('staff');
  const [rolePermissionTemplate, setRolePermissionTemplate] = useState('Poultry Attendant');
  const [loadingSelectedLogin, setLoadingSelectedLogin] = useState(false);
  const [tab, setTab] = useState<StaffTab>('profile');
  const [search, setSearch] = useState('');
  const [showStaffForm, setShowStaffForm] = useState(false);
  const [staffFormTab, setStaffFormTab] = useState<'profile' | 'employment' | 'contacts'>('profile');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<{ src: string; name: string } | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraStarting, setCameraStarting] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraRequestIdRef = useRef(0);

  // Configurable positions & templates
  const positionsList = useMemo(() => {
    const custom = (lookups.customPositions as unknown as string[] | undefined) ?? [];
    const fromLookup = (lookups.positions ?? []).map((p) => p.name);
    return Array.from(new Set([...DEFAULT_POSITIONS, ...fromLookup, ...custom])).sort();
  }, [lookups]);

  const templatesList = useMemo(() => {
    const saved = (lookups.positionTemplates as unknown as PositionTemplate[] | undefined) ?? [];
    const ownerTemplate = DEFAULT_POSITION_TEMPLATES.find((template) => template.name === 'Owner')!;
    return [ownerTemplate, ...(saved.length > 0 ? saved.filter((template) => template.name !== 'Owner') : DEFAULT_POSITION_TEMPLATES.filter((template) => template.name !== 'Owner'))];
  }, [lookups]);

  const [newPositionInput, setNewPositionInput] = useState('');

  // Staff Edit/Create Form State
  const [staffForm, setStaffForm] = useState<Omit<StaffMember, 'id'>>({
    staffId: 0,
    employeeNumber: '',
    photoBase64: '',
    surname: '',
    firstName: '',
    otherName: '',
    gender: 'Male',
    maritalStatus: 'Single',
    phone: '',
    mobile: '',
    email: '',
    address: '',
    dateOfBirth: '',
    department: 'Poultry Operations',
    assignedUnit: 'Pen 1',
    positionName: 'Poultry Attendant',
    employmentDate: new Date().toISOString().slice(0, 10),
    employmentStatus: 'Active',
    statusId: 1,
    bank: { bankName: '', accountNumber: '', accountName: '' },
    contract: { startDate: '', endDate: null, positionId: null, contractTypeId: null, salary: 0, remark: '' },
    guarantor: { surname: '', firstName: '', otherName: '', phone: '', relationship: '', address: '' },
    nextOfKin: { surname: '', firstName: '', otherName: '', phone: '', relationship: '', address: '' },
  });

  // Account Provisioning State
  const [usernameInput, setUsernameInput] = useState('');
  const [loginEmailInput, setLoginEmailInput] = useState('');
  const [invitedRole, setInvitedRole] = useState<UserRole>('staff');
  const [selectedTemplate, setSelectedTemplate] = useState('Poultry Attendant');

  // Assignment State
  const [assignUnitIds, setAssignUnitIds] = useState<string[]>([]);
  const [assignAllUnits, setAssignAllUnits] = useState(false);
  const [assignStartDate, setAssignStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [assignStatus, setAssignStatus] = useState<'Active' | 'Inactive'>('Active');

  // Granular Permissions State
  const [permMap, setPermMap] = useState<PermissionMap>({});

  function stopCamera() {
    cameraRequestIdRef.current += 1;
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function cameraErrorMessage(reason: unknown): string {
    const name = reason && typeof reason === 'object' && 'name' in reason && typeof reason.name === 'string'
      ? reason.name
      : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      const embedded = window.top !== window.self;
      return embedded
        ? 'Chrome permission is allowed, but the embedded page is not allowed to use the camera. Open Farm Book directly in a Chrome tab and allow Camera for that site.'
        : 'Chrome allowed the site, but the camera is still blocked by browser or device privacy settings. Check the camera permission for this exact site and Windows Settings → Privacy & security → Camera, then try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'No camera was found. Connect or enable a camera, then try again.';
    if (name === 'NotReadableError' || name === 'TrackStartError') return 'Chrome can see the camera, but could not start it. Close other apps using the camera (such as Teams or Zoom), then try again.';
    if (name === 'SecurityError') return 'The browser blocked camera access for this page. Open Farm Book in a normal Chrome tab over HTTPS or localhost.';
    if (name === 'AbortError') return 'The camera stopped before it could start. Try again; if it repeats, close other apps using the camera.';
    return `Camera could not start${name ? ` (${name})` : ''}. Open Farm Book directly in Chrome and check the site and device camera permissions.`;
  }

  async function startCamera() {
    const requestId = ++cameraRequestIdRef.current;
    setCameraOpen(true);
    setCameraStarting(true);
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera is unavailable here. Open Farm Book over HTTPS or localhost, or choose a saved photo instead.');
      setCameraStarting(false);
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      } catch (reason) {
        const name = reason && typeof reason === 'object' && 'name' in reason ? String(reason.name) : '';
        if (!['OverconstrainedError', 'ConstraintNotSatisfiedError'].includes(name)) throw reason;
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (requestId !== cameraRequestIdRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch {
          setCameraError('Camera access was granted, but Chrome could not start the preview. Tap Try Again or close other apps using the camera.');
          stream.getTracks().forEach((track) => track.stop());
          cameraStreamRef.current = null;
        }
      }
    } catch (reason) {
      if (requestId === cameraRequestIdRef.current) setCameraError(cameraErrorMessage(reason));
    } finally {
      setCameraStarting(false);
    }
  }

  const activeUnits = useMemo(
    () => (farmConfig?.structure ?? []).filter((u) => u.active).sort((a, b) => a.displayOrder - b.displayOrder),
    [farmConfig]
  );
  const activeDepartments = useMemo(
    () => (farmConfig?.sections.departments ?? []).filter((d) => d.active),
    [farmConfig]
  );
  const activeEmpStatuses = useMemo(
    () => (farmConfig?.sections.employmentStatuses ?? []).filter((s) => s.active),
    [farmConfig]
  );

  type StaffFormData = Omit<StaffMember, 'id'>;
  function patchStaff<K extends keyof StaffFormData>(key: K, value: StaffFormData[K]) {
    setStaffForm((current) => ({ ...current, [key]: value }));
  }
  function patchContract<K extends keyof NonNullable<StaffFormData['contract']>>(key: K, value: NonNullable<StaffFormData['contract']>[K]) {
    setStaffForm((current) => ({ ...current, contract: { startDate: '', endDate: null, positionId: null, contractTypeId: null, salary: 0, remark: '', ...current.contract, [key]: value } }));
  }
  function patchBank<K extends keyof NonNullable<StaffFormData['bank']>>(key: K, value: NonNullable<StaffFormData['bank']>[K]) {
    setStaffForm((current) => ({ ...current, bank: { bankName: '', accountNumber: '', accountName: '', ...current.bank, [key]: value } }));
  }
  function patchContact(kind: 'guarantor' | 'nextOfKin', key: 'surname' | 'firstName' | 'otherName' | 'phone' | 'relationship' | 'address', value: string) {
    setStaffForm((current) => ({ ...current, [kind]: { surname: '', firstName: '', otherName: '', phone: '', relationship: '', address: '', ...current[kind], [key]: value } }));
  }

  async function loadStaff() {
    const list = await getStaff();
    setStaff(list);
    if (selected) {
      const updated = list.find((s) => s.id === selected.id) || list[0] || null;
      setSelected(updated);
    } else if (list.length > 0) {
      setSelected(list[0]);
    }
  }

  useEffect(() => {
    loadStaff();
  }, []);

  useEffect(() => {
    if (selected?.authUid) {
      setLoadingSelectedLogin(true);
      getUserAccountDetails(selected.authUid).then(({ permissions, active, role, lastSeenAt }) => {
        setPermMap(expandLegacyOrderPermissions(permissions));
        setSelectedLoginActive(active);
        setSelectedLoginRole(role);
        setSelectedLastSeenAt(lastSeenAt ?? null);
        setRoleForm(role ?? 'staff');
        const matchingTemplate = templatesList.find((template) => template.name === selected.positionName && template.name !== 'Owner');
        setRolePermissionTemplate(matchingTemplate?.name ?? 'Poultry Attendant');
      }).catch((error) => {
        setPermMap({});
        setSelectedLoginActive(null);
        setSelectedLoginRole(undefined);
        setErr(userFriendlyError(error, 'check this staff login status'));
      }).finally(() => setLoadingSelectedLogin(false));
    } else {
      setPermMap({});
      setSelectedLoginActive(null);
      setSelectedLoginRole(undefined);
      setSelectedLastSeenAt(null);
      setRoleForm('staff');
      setLoadingSelectedLogin(false);
    }
    if (selected) {
      const defaultUname =
        selected.username ||
        `${selected.firstName || ''}.${selected.surname || ''}`.toLowerCase().replace(/[^a-z0-9.]/g, '');
      setUsernameInput(defaultUname);
      setLoginEmailInput(selected.email || '');
      setSelectedTemplate(selected.positionName || 'Poultry Attendant');
      setAssignUnitIds(selected.assignedUnitIds ?? []);
      setAssignAllUnits(Boolean(selected.hasAllUnitsAccess));
      setAssignStartDate(selected.assignmentStartDate || new Date().toISOString().slice(0, 10));
      setAssignStatus(selected.assignmentStatus || 'Active');
    }
  }, [selected?.id, selected?.authUid]);

  const filteredStaff = useMemo(() => {
    const q = search.toLowerCase();
    return staff.filter(
      (s) =>
        `${s.surname} ${s.firstName} ${s.otherName}`.toLowerCase().includes(q) ||
        (s.employeeNumber || '').toLowerCase().includes(q) ||
        (s.positionName || '').toLowerCase().includes(q) ||
        (s.department || '').toLowerCase().includes(q)
    );
  }, [staff, search]);

  async function processPhoto(file: File) {
    setErr('');
    try {
      const compressed = await compressPassportPhoto(file);
      setStaffForm((prev) => ({ ...prev, photoBase64: compressed }));
    } catch (error) {
      setErr(userFriendlyError(error, 'compress photo'));
    }
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) await processPhoto(file);
  }

  async function captureCameraPhoto() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Camera is still starting. Wait a moment and try again.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError('Could not capture the camera image on this device.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!image) {
      setCameraError('Could not capture the camera image. Please try again.');
      return;
    }
    await processPhoto(new File([image], 'staff-camera-photo.jpg', { type: 'image/jpeg' }));
    stopCamera();
    setCameraOpen(false);
  }

  async function handleSaveStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    if (staffForm.staffId === 0 && !canCreateStaff) { setErr('Your account does not have permission to add staff profiles.'); return; }
    if (staffForm.staffId !== 0 && !canEditStaff) { setErr('Your account does not have permission to edit staff profiles.'); return; }
    const duplicateEmployeeNumber = staffForm.employeeNumber?.trim().toLowerCase();
    if (duplicateEmployeeNumber && staff.some((member) => member.staffId !== staffForm.staffId && member.employeeNumber?.trim().toLowerCase() === duplicateEmployeeNumber)) {
      setErr('That employee number is already assigned to another staff member.');
      return;
    }
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const isNew = staffForm.staffId === 0;
      const nextId = isNew ? Math.max(0, ...staff.map((s) => s.staffId)) + 1 : staffForm.staffId;
      const empNo = staffForm.employeeNumber || `EMP-${String(nextId).padStart(3, '0')}`;
      await saveStaff(
        { ...staffForm, staffId: nextId, employeeNumber: empNo },
        String(nextId),
        profile.email,
        profile.role,
        isNew
      );
      setShowStaffForm(false);
      setMsg(`Saved staff profile for ${staffForm.firstName} ${staffForm.surname}.`);
      await loadStaff();
    } catch (error) {
      setErr(userFriendlyError(error, 'save staff'));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteStaff() {
    if (!profile || !selected || !canDeleteStaff) return;
    if (selected.authUid) {
      setErr('This staff profile is linked to a login account. Deactivate the account and retain the profile to preserve access and audit history.');
      return;
    }
    const displayName = `${selected.firstName} ${selected.surname}`.trim();
    if (!window.confirm(`Delete the unlinked staff profile for ${displayName}?`)) return;
    setBusy(true);
    setErr('');
    try {
      await deleteStaffMember(selected, profile.email, profile.role);
      setSelected(null);
      setMsg(`Deleted staff profile for ${displayName}.`);
      await loadStaff();
    } catch (error) {
      setErr(userFriendlyError(error, 'delete the staff profile'));
    } finally {
      setBusy(false);
    }
  }

  async function handleProvisionAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || !selected) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const tpl = templatesList.find((t) => t.name === selectedTemplate);
      const invitation = await provisionStaffAccount({
        staff: selected,
        username: usernameInput,
        email: loginEmailInput,
        invitedRole,
        permissions: tpl?.permissions ?? {},
        farmUnits: farmConfig?.structure ?? [],
        adminEmail: profile.email,
        adminRole: profile.role,
      });
      setMsg(invitation.emailSent
        ? `${invitedRole[0].toUpperCase()}${invitedRole.slice(1)} invitation sent to ${loginEmailInput}. ${selected.firstName} ${selected.surname} can set a password from the link and must verify the email before getting access.${invitation.verificationEmailSent ? '' : ` The verification email could not be sent (${invitation.verificationEmailError || 'email delivery failed'}); they can request another from the verification screen after setting a password.`}`
        : `Login account created and linked, but the setup email could not be sent (${invitation.emailError || 'email delivery failed'}). Use Resend Invitation to retry.`);
      await loadStaff();
    } catch (error) {
      setErr(userFriendlyError(error, 'create staff login'));
    } finally {
      setBusy(false);
    }
  }

  async function handleResendInvite() {
    if (!profile || !selected) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await resendStaffInvite(selected, profile.email, profile.role);
      setMsg(`Invitation email sent to ${selected.email}. The user can set or reset their password, then verify their email before access is granted.`);
      await loadStaff();
    } catch (error) {
      setErr(userFriendlyError(error, 'resend the invitation'));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeInvite() {
    if (!profile || !selected) return;
    if (!window.confirm(`Revoke the invitation for ${selected.email || selected.firstName + ' ' + selected.surname}? This will block access.`)) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await revokeStaffInvite(selected, profile.email, profile.role);
      setMsg(`Invitation revoked for ${selected.email || selected.firstName + ' ' + selected.surname}.`);
      await loadStaff();
    } catch (error) {
      setErr(userFriendlyError(error, 'revoke the invitation'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveLoginUsername() {
    if (!profile || !selected?.authUid) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await updateStaffLoginUsername(selected, usernameInput, profile.email, profile.role);
      setMsg(`Login username updated to @${usernameInput.trim().toLowerCase()}.`);
      await loadStaff();
    } catch (error) {
      setErr(userFriendlyError(error, 'update the login username'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveLoginEmail() {
    if (!profile || !selected?.authUid) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await requestStaffLoginEmailChange(selected, loginEmailInput, profile.email, profile.role);
      setMsg(`Email change requested for ${loginEmailInput}. The user must sign in, confirm their current password, and verify the new address. Farm Book updates the login after Firebase confirms it.`);
      await loadStaff();
    } catch (error) {
      setErr(userFriendlyError(error, 'update the login email'));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateAccessRole() {
    if (!profile || !selected?.authUid || !isAdmin) return;
    if (roleForm === selectedLoginRole) return;
    const nextRoleHasFullAccess = roleForm === 'owner' || roleForm === 'admin';
    const currentRoleHasFullAccess = selectedLoginRole === 'owner' || selectedLoginRole === 'admin';
    if (currentRoleHasFullAccess && !nextRoleHasFullAccess && !window.confirm(`Change this ${selectedLoginRole === 'owner' ? 'Owner' : 'Admin'} to ${roleForm}? Full access will be removed and the selected permission template will be applied.`)) return;
    if (nextRoleHasFullAccess && !currentRoleHasFullAccess && !window.confirm(`Make this user an ${roleForm === 'owner' ? 'Owner' : 'Admin'}? This grants access to every module and farm unit, including user and permission management.`)) return;
    if (!nextRoleHasFullAccess && currentRoleHasFullAccess && !templatesList.some((template) => template.name === rolePermissionTemplate && template.name !== 'Owner')) {
      setErr('Choose a non-Owner permission template before removing full access.');
      return;
    }
    const selectedTemplatePermissions = expandLegacyOrderPermissions(templatesList.find((template) => template.name === rolePermissionTemplate)?.permissions ?? {});
    const permissionsForNewRole = currentRoleHasFullAccess && !nextRoleHasFullAccess
      ? selectedTemplatePermissions
      : permMap;
    setBusy(true); setErr(''); setMsg('');
    try {
      await updateStaffAccessRole(
        selected,
        roleForm,
        permissionsForNewRole,
        farmConfig?.structure ?? [],
        profile.uid,
        profile.email,
        profile.role,
      );
      setSelectedLoginRole(roleForm);
      if (nextRoleHasFullAccess) setPermMap({ ...ALL_PERMISSIONS_TRUE });
      else if (currentRoleHasFullAccess) setPermMap({ ...permissionsForNewRole });
      setMsg(`${selected.firstName} ${selected.surname}'s access role is now ${roleForm === 'owner' ? 'Owner' : roleForm === 'admin' ? 'Admin' : roleForm === 'manager' ? 'Manager' : roleForm === 'accountant' ? 'Accountant' : 'Staff'}.`);
      await loadStaff();
    } catch (error) {
      setErr(userFriendlyError(error, 'update this login role'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePermissions() {
    if (!profile || !selected?.authUid) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await saveUserPermissions(
        selected.authUid,
        permMap,
        profile.email,
        profile.role,
        `${selected.firstName} ${selected.surname}`
      );
      setMsg('Granular permissions saved and enforced.');
    } catch (error) {
      setErr(userFriendlyError(error, 'save permissions'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAsTemplate() {
    if (!profile) return;
    const templateName = window.prompt('Name this permission template', selectedTemplate || 'New template')?.trim();
    if (!templateName || templateName === 'Owner') return;
    if (templatesList.some((item) => item.name === templateName) && !window.confirm(`Update the existing "${templateName}" permission template?`)) return;
    setBusy(true);
    setErr('');
    try {
      const next = templatesList.filter((t) => t.name !== templateName && t.name !== 'Owner');
      next.push({ name: templateName, permissions: permMap });
      await savePositionTemplates(next, profile.email, profile.role);
      await refreshSummariesAndRecent();
      setSelectedTemplate(templateName);
      setMsg(`Saved "${templateName}" reusable permission template.`);
    } catch (error) {
      setErr(userFriendlyError(error, 'save permission template'));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTemplate() {
    if (!profile || !selectedTemplate || selectedTemplate === 'Owner') return;
    if (!window.confirm(`Delete the "${selectedTemplate}" permission template? Existing users keep their current permissions.`)) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      const next = templatesList.filter((item) => item.name !== selectedTemplate && item.name !== 'Owner');
      await savePositionTemplates(next, profile.email, profile.role);
      await refreshSummariesAndRecent();
      setSelectedTemplate('Poultry Attendant');
      setMsg(`Deleted the "${selectedTemplate}" template. Existing user permissions were not changed.`);
    } catch (error) {
      setErr(userFriendlyError(error, 'delete permission template'));
    } finally {
      setBusy(false);
    }
  }

  function startNewStaff() {
    setStaffForm({
      staffId: 0,
      employeeNumber: '',
      photoBase64: '',
      surname: '',
      firstName: '',
      otherName: '',
      gender: 'Male',
      maritalStatus: 'Single',
      phone: '',
      mobile: '',
      email: '',
      address: '',
      dateOfBirth: '',
      department: 'Poultry Operations',
      assignedUnit: 'Pen 1',
      positionName: 'Poultry Attendant',
      employmentDate: new Date().toISOString().slice(0, 10),
      employmentStatus: 'Active',
      statusId: 1,
      bank: { bankName: '', accountNumber: '', accountName: '' },
      contract: { startDate: new Date().toISOString().slice(0, 10), endDate: null, positionId: null, contractTypeId: null, salary: 0, remark: '' },
      guarantor: { surname: '', firstName: '', otherName: '', phone: '', relationship: '', address: '' },
      nextOfKin: { surname: '', firstName: '', otherName: '', phone: '', relationship: '', address: '' },
    });
    setStaffFormTab('profile');
    setShowStaffForm(true);
  }

  function startEditStaff(s: StaffMember) {
    const { id: _id, ...rest } = s;
    setStaffForm({
      ...rest,
      employeeNumber: rest.employeeNumber || `EMP-${String(rest.staffId).padStart(3, '0')}`,
      department: rest.department || 'Poultry Operations',
      assignedUnit: rest.assignedUnit || 'Pen 1',
      positionName: rest.positionName || 'Poultry Attendant',
      employmentStatus: rest.employmentStatus || 'Active',
      bank: rest.bank || { bankName: '', accountNumber: '', accountName: '' },
      contract: rest.contract || { startDate: '', endDate: null, positionId: null, contractTypeId: null, salary: 0, remark: '' },
      guarantor: rest.guarantor || { surname: '', firstName: '', otherName: '', phone: '', relationship: '', address: '' },
      nextOfKin: rest.nextOfKin || { surname: '', firstName: '', otherName: '', phone: '', relationship: '', address: '' },
    });
    setStaffFormTab('profile');
    setShowStaffForm(true);
  }

  const posLabel = (s: StaffMember) =>
    s.positionName || lookups.positions?.find((p) => p.id === s.contract?.positionId)?.name || 'Staff';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          {showStaffForm ? <>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">{staffForm.staffId ? `Edit Staff: ${staffForm.firstName} ${staffForm.surname}` : 'New Staff Profile'}</h1>
            <p className="text-sm text-slate-500">Update profile, employment, and contact details.</p>
          </> : <>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Staff, HR & Access Control</h1>
            <p className="text-sm text-slate-500">Manage employee profiles, passport photos, login accounts, and granular module permissions</p>
          </>}
        </div>
        {showStaffForm ? <button type="button" onClick={() => setShowStaffForm(false)} className="inline-flex items-center gap-2 self-start rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><span aria-hidden="true">←</span> Back to staff directory</button> : canCreateStaff ? (
          <button onClick={startNewStaff} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg shadow-sm"><Plus className="w-4 h-4" /> Add Staff Member</button>
        ) : null}
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{err}</div>}

      {/* Create / Edit Staff Modal-like Panel */}
      {showStaffForm && (
        <form onSubmit={handleSaveStaff} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-5">
          <div className="flex items-center justify-between border-b pb-3">
            <h2 className="text-lg font-bold text-slate-900">
              {staffForm.staffId ? `Edit Staff: ${staffForm.firstName} ${staffForm.surname}` : 'New Staff Profile'}
            </h2>
            <button type="button" onClick={() => setShowStaffForm(false)} className="text-sm text-slate-500 hover:text-slate-800">
              Close
            </button>
          </div>

          <div className="flex gap-2 overflow-x-auto border-b border-slate-200 pb-2" role="tablist" aria-label="Staff profile sections">
            {([['profile', 'Profile'], ['employment', 'Employment & Banking'], ['contacts', 'Emergency Contacts']] as const).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={staffFormTab === key} onClick={() => setStaffFormTab(key)} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${staffFormTab === key ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{label}</button>)}
          </div>
          {staffFormTab === 'profile' && <>
          {/* Photo + Core Fields */}
          <div className="flex flex-col md:flex-row gap-6">
            <div className="flex flex-col items-center gap-2 shrink-0">
              <div className="w-28 h-28 rounded-2xl bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center">
                {staffForm.photoBase64 ? (
                  <img src={staffForm.photoBase64} alt="Passport" onClick={() => setPhotoPreview({ src: staffForm.photoBase64 || '', name: `${staffForm.firstName} ${staffForm.surname}` })} className="w-full h-full object-cover cursor-zoom-in" title="Click to enlarge" />
                ) : (
                  <Camera className="w-8 h-8 text-slate-400" />
                )}
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => void startCamera()} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
                  <Camera className="h-3.5 w-3.5" /> Take Photo
                </button>
                <label className="cursor-pointer rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                  Choose Photo
                  <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
                </label>
                {staffForm.photoBase64 && <button type="button" onClick={() => patchStaff('photoBase64', '')} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">Remove Photo</button>}
              </div>
            </div>

            <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Employee #</label>
                <input value={staffForm.employeeNumber || ''} onChange={(e) => setStaffForm({ ...staffForm, employeeNumber: e.target.value })} placeholder="Auto e.g. EMP-021" className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">First Name *</label>
                <input required value={staffForm.firstName} onChange={(e) => setStaffForm({ ...staffForm, firstName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Middle Name</label>
                <input value={staffForm.otherName} onChange={(e) => setStaffForm({ ...staffForm, otherName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Surname *</label>
                <input required value={staffForm.surname} onChange={(e) => setStaffForm({ ...staffForm, surname: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Phone *</label>
                <input required value={staffForm.phone} onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Mobile / Alternate Phone</label>
                <input value={staffForm.mobile || ''} onChange={(e) => patchStaff('mobile', e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Staff Email {staffForm.authUid ? '(use Login Account to change)' : ''}</label>
                <input type="email" readOnly={Boolean(staffForm.authUid)} value={staffForm.email || ''} onChange={(e) => patchStaff('email', e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm read-only:bg-slate-100" />
                {staffForm.authUid && <p className="mt-1 text-[11px] text-slate-500">Login-linked email changes require account verification.</p>}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Gender</label>
                <select value={staffForm.gender || ''} onChange={(e) => patchStaff('gender', e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm"><option value="">Select</option><option>Female</option><option>Male</option><option>Other</option><option>Prefer not to say</option></select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Marital Status</label>
                <select value={staffForm.maritalStatus || ''} onChange={(e) => patchStaff('maritalStatus', e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm"><option value="">Select</option><option>Single</option><option>Married</option><option>Divorced</option><option>Widowed</option><option>Other</option></select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Date of Birth</label>
                <FormattedDateInput value={staffForm.dateOfBirth || ''} onChange={(dateOfBirth) => patchStaff('dateOfBirth', dateOfBirth || null)} dateFormat={farmConfig?.settings.dateFormat} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Designation / Position</label>
                <select value={staffForm.positionName || ''} onChange={(e) => { const position = lookups.positions?.find((item) => item.name === e.target.value); setStaffForm((current) => ({ ...current, positionName: e.target.value, contract: { startDate: '', endDate: null, contractTypeId: null, salary: 0, remark: '', ...current.contract, positionId: position?.id ?? null } })); }} className="w-full px-3 py-2 border rounded-lg text-sm">
                  {positionsList.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Department</label>
                <select value={staffForm.department || ''} onChange={(e) => setStaffForm({ ...staffForm, department: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                  <option value="">Select Department</option>
                  {activeDepartments.map((d) => (
                    <option key={d.id} value={d.name}>{d.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Assigned Farm / Pen (Primary)</label>
                <select value={staffForm.assignedUnit || ''} onChange={(e) => setStaffForm({ ...staffForm, assignedUnit: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                  <option value="">Select Unit</option>
                  {activeUnits.map((u) => (
                    <option key={u.id} value={u.name}>{u.name} ({u.unitType})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Employment Date</label>
                <FormattedDateInput value={staffForm.employmentDate || ''} onChange={(employmentDate) => setStaffForm({ ...staffForm, employmentDate })} dateFormat={farmConfig?.settings.dateFormat} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Employment Status</label>
                <select value={staffForm.employmentStatus || 'Active'} onChange={(e) => { const legacyStatus = lookups.staffStatuses?.find((status) => status.name === e.target.value); setStaffForm({ ...staffForm, employmentStatus: e.target.value, statusId: legacyStatus?.id ?? null }); }} className="w-full px-3 py-2 border rounded-lg text-sm">
                  {Array.from(new Set([...(activeEmpStatuses.length > 0 ? activeEmpStatuses.map((s) => s.name) : ['Active', 'Probation', 'Suspended', 'Terminated']), ...(staffForm.employmentStatus ? [staffForm.employmentStatus] : [])])).map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Residential Address</label>
                <input value={staffForm.address} onChange={(e) => setStaffForm({ ...staffForm, address: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
            </div>
          </div>

          </>}
          {staffFormTab === 'employment' && <>
          <section className="rounded-xl border border-slate-200 p-4">
            <h3 className="mb-3 text-sm font-bold text-slate-800">Contract & payroll details</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="text-xs font-medium text-slate-600">Contract Start Date<input type="date" value={staffForm.contract?.startDate || ''} onChange={(e) => patchContract('startDate', e.target.value || null)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>
              <label className="text-xs font-medium text-slate-600">Contract End Date<input type="date" value={staffForm.contract?.endDate || ''} onChange={(e) => patchContract('endDate', e.target.value || null)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>
              <label className="text-xs font-medium text-slate-600">Contract Type<select value={staffForm.contract?.contractTypeId ?? ''} onChange={(e) => patchContract('contractTypeId', e.target.value ? Number(e.target.value) : null)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"><option value="">Not specified</option>{(lookups.contracts ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label className="text-xs font-medium text-slate-600">Linked Position Record<select value={staffForm.contract?.positionId ?? ''} onChange={(e) => patchContract('positionId', e.target.value ? Number(e.target.value) : null)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"><option value="">Not linked</option>{(lookups.positions ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label className="text-xs font-medium text-slate-600">Salary / Contract Amount<input type="number" min="0" step="0.01" value={staffForm.contract?.salary ?? 0} onChange={(e) => patchContract('salary', Number(e.target.value) || 0)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>
              <label className="text-xs font-medium text-slate-600 sm:col-span-2 lg:col-span-3">Contract Remarks<textarea value={staffForm.contract?.remark || ''} onChange={(e) => patchContract('remark', e.target.value)} rows={2} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>
            </div>
          </section>
          <section className="rounded-xl border border-slate-200 p-4">
            <h3 className="mb-3 text-sm font-bold text-slate-800">Bank details</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-medium text-slate-600">Bank Name<input value={staffForm.bank?.bankName || ''} onChange={(e) => patchBank('bankName', e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>
              <label className="text-xs font-medium text-slate-600">Account Number<input value={staffForm.bank?.accountNumber || ''} onChange={(e) => patchBank('accountNumber', e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>
              <label className="text-xs font-medium text-slate-600">Account Name<input value={staffForm.bank?.accountName || ''} onChange={(e) => patchBank('accountName', e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>
            </div>
          </section>
          </>}
          {staffFormTab === 'contacts' && <>
          <div className="grid gap-4 lg:grid-cols-2">
            {(['nextOfKin', 'guarantor'] as const).map((kind) => {
              const contact = staffForm[kind];
              const heading = kind === 'nextOfKin' ? 'Next of kin / emergency contact' : 'Guarantor details';
              return <section key={kind} className="rounded-xl border border-slate-200 p-4"><h3 className="mb-3 text-sm font-bold text-slate-800">{heading}</h3><div className="grid gap-3 sm:grid-cols-2">
                {(['surname', 'firstName', 'otherName', 'phone', 'relationship'] as const).map((field) => <label key={field} className="text-xs font-medium capitalize text-slate-600">{field === 'firstName' ? 'First Name' : field === 'otherName' ? 'Middle Name' : field}<input value={contact?.[field] || ''} onChange={(e) => patchContact(kind, field, e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>)}
                <label className="text-xs font-medium text-slate-600 sm:col-span-2">Address<textarea value={contact?.address || ''} onChange={(e) => patchContact(kind, 'address', e.target.value)} rows={2} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" /></label>
              </div></section>;
            })}
          </div>
          </>}

          {staffFormTab === 'profile' && <>
          {/* Add Custom Position */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t text-xs">
            <span className="text-slate-500 font-medium">Add Custom Position:</span>
            <input
              value={newPositionInput}
              onChange={(e) => setNewPositionInput(e.target.value)}
              placeholder="e.g. Hatchery Technician"
              className="px-2.5 py-1 border rounded-md"
            />
            <button
              type="button"
              onClick={async () => {
                if (!profile || !newPositionInput.trim()) return;
                const next = Array.from(new Set([...positionsList, newPositionInput.trim()]));
                await saveCustomPositions(next, profile.email, profile.role);
                setStaffForm({ ...staffForm, positionName: newPositionInput.trim() });
                setNewPositionInput('');
                await refreshSummariesAndRecent();
              }}
              className="px-3 py-1 bg-slate-100 hover:bg-slate-200 rounded-md font-medium"
            >
              + Add Position
            </button>
          </div>
          </>}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" onClick={() => setShowStaffForm(false)} className="px-4 py-2 border rounded-lg text-sm">Cancel</button>
            <button type="submit" disabled={busy} className="px-5 py-2 bg-emerald-700 text-white rounded-lg text-sm font-semibold">
              {busy ? 'Saving...' : 'Save Staff Profile'}
            </button>
          </div>
        </form>
      )}

      {/* Split Directory + Detail / Access Workspace */}
      {!showStaffForm && <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Staff List */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="p-3 border-b border-slate-200 bg-slate-50">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search name, ID, position..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>
          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {filteredStaff.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelected(s)}
                className={`w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-slate-50 transition ${
                  selected?.id === s.id ? 'bg-emerald-50/70 border-l-4 border-emerald-600' : ''
                }`}
              >
                <div className="w-10 h-10 rounded-full bg-slate-200 overflow-hidden shrink-0 flex items-center justify-center text-xs font-bold text-slate-600">
                  {s.photoBase64 ? (
                    <img src={s.photoBase64} alt="" onClick={(event) => { event.stopPropagation(); setPhotoPreview({ src: s.photoBase64 || '', name: `${s.firstName} ${s.surname}` }); }} className="w-full h-full object-cover cursor-zoom-in" title="Click to enlarge" />
                  ) : (
                    `${(s.firstName || '?')[0]}${(s.surname || '?')[0]}`
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-sm text-slate-900 truncate">
                    {s.surname} {s.firstName} {s.otherName}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {posLabel(s)} • {s.employeeNumber || `#${s.staffId}`}
                  </p>
                </div>
                {s.authUid && (
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      s.accountActive !== false ? 'bg-emerald-500' : 'bg-red-400'
                    }`}
                    title={s.accountActive !== false ? 'Login Active' : 'Login Deactivated'}
                  />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Selected Staff Workspace */}
        {selected && (
          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            {/* Profile Header */}
            <div className="p-6 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-2xl bg-white border border-slate-200 overflow-hidden flex items-center justify-center text-lg font-bold text-slate-500 shrink-0">
                  {selected.photoBase64 ? (
                    <img src={selected.photoBase64} alt="Staff" onClick={() => setPhotoPreview({ src: selected.photoBase64 || '', name: `${selected.firstName} ${selected.surname}` })} className="w-full h-full object-cover cursor-zoom-in" title="Click to enlarge" />
                  ) : (
                    `${(selected.firstName || '?')[0]}${(selected.surname || '?')[0]}`
                  )}
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    {selected.surname} {selected.firstName} {selected.otherName}
                  </h2>
                  <p className="text-sm text-slate-600">
                    {posLabel(selected)} • {selected.department || 'Operations'} ({selected.assignedUnit || 'Main Farm'})
                  </p>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-200 text-slate-700">
                      {selected.employeeNumber || `Staff #${selected.staffId}`}
                    </span>
                    {selected.authUid && selected.inviteStatus && <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${selected.inviteStatus === 'accepted' ? 'bg-emerald-100 text-emerald-800' : selected.inviteStatus === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'}`}>
                      {selected.inviteStatus === 'accepted' ? 'Email Verified' : selected.inviteStatus === 'pending' ? 'Invite Pending' : 'Invite Revoked'}
                    </span>}
                    {selected.authUid && selectedLoginRole === 'owner' && <span className="px-2 py-0.5 rounded-full bg-violet-100 text-xs font-semibold text-violet-800">Owner</span>}
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        selected.authUid
                          ? selectedLoginActive === true
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {selected.authUid
                        ? loadingSelectedLogin
                          ? `Checking login status (@${selected.username})`
                          : selectedLoginActive === null
                            ? `Login profile missing (@${selected.username})`
                            : selectedLoginActive
                              ? `Login Active (@${selected.username})`
                              : `Login Disabled (@${selected.username})`
                        : 'No Login Account'}
                    </span>
                  </div>
                  {selected.authUid && (
                    <p className="mt-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-600">Last seen:</span>{' '}
                      {loadingSelectedLogin ? 'Checking...' : lastSeenLabel(selectedLastSeenAt)}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {canEditStaff && <button type="button" onClick={() => startEditStaff(selected)} className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg text-sm font-medium">Edit Profile</button>}
                {canDeleteStaff && <button type="button" disabled={busy || Boolean(selected.authUid)} title={selected.authUid ? 'Linked login profiles must be retained; deactivate the login instead.' : 'Delete unlinked staff profile'} onClick={() => void handleDeleteStaff()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"><Trash2 className="h-4 w-4" /> Delete Profile</button>}
              </div>
            </div>

            {/* Sub-Tabs */}
            <div className="px-6 pt-2 border-b border-slate-200 flex flex-wrap gap-4">
              {(
                [
                  ['profile', 'HR Profile'],
                  ...(canEditStaff || canManageUsers ? [['assignments', 'Farm & Pen Assignments'] as const] : []),
                  ...(canManageUsers ? [['account', 'Login Account'] as const] : []),
                  ...(canManagePerms ? [['permissions', 'Granular Permissions'] as const] : []),
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setTab(k)}
                  className={`py-2.5 text-sm font-medium border-b-2 transition ${
                    tab === k ? 'border-emerald-700 text-emerald-800' : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="p-6">
              {tab === 'profile' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
                  <div className="space-y-1.5">
                    <h3 className="font-semibold text-slate-800 mb-2">Personal & Contact</h3>
                    <p><span className="text-slate-500">Gender:</span> {selected.gender || '-'}</p>
                    <p><span className="text-slate-500">Marital Status:</span> {selected.maritalStatus || '-'}</p>
                    <p><span className="text-slate-500">Phone:</span> {selected.phone || '-'}</p>
                    <p><span className="text-slate-500">Mobile:</span> {selected.mobile || '-'}</p>
                    <p><span className="text-slate-500">Email:</span> {selected.email || '-'}</p>
                    <p><span className="text-slate-500">Address:</span> {selected.address || '-'}</p>
                    <p><span className="text-slate-500">Date of Birth:</span> {formatDisplayDate(selected.dateOfBirth, farmConfig?.settings.dateFormat)}</p>
                    <p><span className="text-slate-500">Employment Status:</span> {selected.employmentStatus || '-'}</p>
                    <p><span className="text-slate-500">Employment Date:</span> {formatDisplayDate(selected.employmentDate || selected.contract?.startDate, farmConfig?.settings.dateFormat)}</p>
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="font-semibold text-slate-800 mb-2">Contract & Bank</h3>
                    <p><span className="text-slate-500">Contract Period:</span> {formatDisplayDate(selected.contract?.startDate, farmConfig?.settings.dateFormat)} – {formatDisplayDate(selected.contract?.endDate, farmConfig?.settings.dateFormat)}</p>
                    <p><span className="text-slate-500">Contract Type:</span> {lookups.contracts?.find((item) => item.id === selected.contract?.contractTypeId)?.name || '-'}</p>
                    <p><span className="text-slate-500">Contract Position ID:</span> {selected.contract?.positionId ?? '-'}</p>
                    <p><span className="text-slate-500">Salary:</span> {selected.contract ? formatNaira(selected.contract.salary) : '-'}</p>
                    <p><span className="text-slate-500">Contract Remarks:</span> {selected.contract?.remark || '-'}</p>
                    <p><span className="text-slate-500">Bank:</span> {selected.bank?.bankName || '-'}</p>
                    <p><span className="text-slate-500">Account No:</span> {selected.bank?.accountNumber || '-'}</p>
                    <p><span className="text-slate-500">Account Name:</span> {selected.bank?.accountName || '-'}</p>
                  </div>
                  <div className="space-y-1">
                    <h3 className="font-semibold text-slate-800 mb-1">Emergency / Next of Kin</h3>
                    <p>{selected.nextOfKin?.surname} {selected.nextOfKin?.firstName} {selected.nextOfKin?.otherName}</p>
                    <p className="text-slate-500">{selected.nextOfKin?.relationship} • {selected.nextOfKin?.phone}</p>
                    <p className="text-slate-500">{selected.nextOfKin?.address || '-'}</p>
                  </div>
                  <div className="space-y-1">
                    <h3 className="font-semibold text-slate-800 mb-1">Guarantor</h3>
                    <p>{selected.guarantor?.surname} {selected.guarantor?.firstName} {selected.guarantor?.otherName}</p>
                    <p className="text-slate-500">{selected.guarantor?.relationship} • {selected.guarantor?.phone}</p>
                    <p className="text-slate-500">{selected.guarantor?.address || '-'}</p>
                  </div>
                </div>
              )}

              {tab === 'assignments' && (canEditStaff || canManageUsers) && (
                <div className="space-y-5">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">Operational Unit Assignments</h3>
                        <p className="text-xs text-slate-500">
                          Checked units control where this staff member can work in Farm Book. Inactive removes their access to assigned units but keeps the selections, so Active restores them. This does not disable their login. Assigning a parent unit grants access to its child pens.
                        </p>
                      </div>
                      {isAdmin && (
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={assignAllUnits}
                            onChange={(e) => setAssignAllUnits(e.target.checked)}
                            className="w-4 h-4 accent-emerald-700"
                          />
                          All Farm Units (Unrestricted)
                        </label>
                      )}
                    </div>

                    {!assignAllUnits && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto p-1">
                        {activeUnits.map((u) => {
                          const checked = assignUnitIds.includes(u.id);
                          return (
                            <label
                              key={u.id}
                              className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs cursor-pointer transition ${
                                checked ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-white border-slate-200 text-slate-700'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setAssignUnitIds(
                                    e.target.checked
                                      ? [...assignUnitIds, u.id]
                                      : assignUnitIds.filter((id) => id !== u.id)
                                  )
                                }
                                className="w-4 h-4 accent-emerald-700"
                              />
                              <span className="font-semibold">{u.name}</span>
                              <span className="text-[10px] uppercase text-slate-400 ml-auto">{u.unitType.replace('_', ' ')}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Assignment Start Date</label>
                    <FormattedDateInput value={assignStartDate} onChange={setAssignStartDate} dateFormat={farmConfig?.settings.dateFormat} className="w-full px-3 py-1.5 bg-white border rounded-lg text-sm" />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Assignment Status</label>
                        <select value={assignStatus} onChange={(e) => setAssignStatus(e.target.value as 'Active' | 'Inactive')} className="w-full px-3 py-1.5 bg-white border rounded-lg text-sm">
                          <option value="Active">Active</option>
                          <option value="Inactive">Inactive</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (!profile || !selected) return;
                          setBusy(true);
                          setErr('');
                          setMsg('');
                          try {
                            await updateStaffAssignments(
                              selected,
                              assignUnitIds,
                              assignAllUnits,
                              assignStartDate,
                              assignStatus,
                              farmConfig?.structure ?? [],
                              profile.email,
                              profile.role
                            );
                            setMsg('Staff assignment updated and enforced.');
                            await loadStaff();
                          } catch (error) {
                            setErr(userFriendlyError(error, 'update assignment'));
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold"
                      >
                        {busy ? 'Saving...' : 'Save Assignments'}
                      </button>
                    </div>
                  </div>

                  {(selected.assignmentHistory ?? []).length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Assignment History</h4>
                      <div className="border rounded-xl overflow-hidden">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-50 text-slate-600 border-b">
                            <tr>
                              <th className="px-3 py-2">Assigned Units</th>
                              <th className="px-3 py-2">Start Date</th>
                              <th className="px-3 py-2">Changed By</th>
                              <th className="px-3 py-2">Timestamp</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {(selected.assignmentHistory ?? []).map((h, i) => (
                              <tr key={i}>
                                <td className="px-3 py-2 font-medium">{h.unitNames.join(', ') || 'None'}</td>
                                <td className="px-3 py-2">{formatDisplayDate(h.startDate, farmConfig?.settings.dateFormat)}</td>
                                <td className="px-3 py-2">{h.changedBy}</td>
                                <td className="px-3 py-2 text-slate-500">{h.changedAt.slice(0, 16).replace('T', ' ')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'account' && canManageUsers && (
                <div className="space-y-5">
                  {!selected.authUid ? (
                    <form onSubmit={handleProvisionAccount} className="space-y-4 max-w-lg">
                      <p className="text-sm text-slate-600">
                        Invite <strong>{selected.firstName} {selected.surname}</strong> by email. They set their own password using the secure Firebase link; no password is shared with the administrator.
                      </p>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Unique Username *</label>
                        <input required value={usernameInput} onChange={(e) => setUsernameInput(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Invitation Email *</label>
                        <input type="email" required value={loginEmailInput} onChange={(e) => setLoginEmailInput(e.target.value)} placeholder="staff@example.com" className="w-full px-3 py-2 border rounded-lg text-sm" />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Account Role</label>
                        <select value={invitedRole} onChange={(e) => {
                          const nextRole = e.target.value as UserRole;
                          setInvitedRole(nextRole);
                          setSelectedTemplate(nextRole === 'owner' || nextRole === 'admin' ? 'Owner' : nextRole === 'manager' ? 'Farm Manager' : nextRole === 'accountant' ? 'Accountant' : 'Poultry Attendant');
                        }} className="w-full px-3 py-2 border rounded-lg text-sm">
                          <option value="staff">Staff · permissions from template</option>
                          <option value="manager">Manager · permissions from template</option>
                          <option value="accountant">Accountant · permissions from template</option>
                          <option value="owner" disabled={!isAdmin}>Owner · all permissions and all farm units</option>
                          <option value="admin" disabled={!isAdmin}>Admin · all permissions and all farm units</option>
                        </select>
                        {(invitedRole === 'owner' || invitedRole === 'admin') && <p className="mt-1 text-xs text-emerald-800">{invitedRole === 'owner' ? 'Owner' : 'Admin'} can access every module and unit, manage permissions, and invite users. Only an existing Admin or Owner can grant full access.</p>}
                      </div>
                      {invitedRole !== 'owner' && invitedRole !== 'admin' && <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Starting Permission Template</label>
                        <select value={selectedTemplate} onChange={(e) => setSelectedTemplate(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                          {templatesList.map((t) => (
                            <option key={t.name} value={t.name}>{t.name}</option>
                          ))}
                        </select>
                      </div>}
                      <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-lg text-sm font-semibold">
                        <UserPlus className="w-4 h-4" /> {busy ? 'Sending invite...' : `Invite ${invitedRole[0].toUpperCase()}${invitedRole.slice(1)}`}
                      </button>
                    </form>
                  ) : (
                    <div className="space-y-4">
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-sm space-y-1">
                        <p><span className="text-slate-500">Login username:</span> <strong>@{selected.username}</strong></p>
                        <p><span className="text-slate-500">Auth Email:</span> {selected.email}</p>
                        <p><span className="text-slate-500">Login account status:</span> {loadingSelectedLogin ? 'Checking…' : selectedLoginActive === null ? 'Login profile missing' : selectedLoginActive ? 'Active' : 'Deactivated'}</p>
                        <p><span className="text-slate-500">Invitation:</span> <strong className={selected.inviteStatus === 'pending' ? 'text-amber-700' : selected.inviteStatus === 'revoked' ? 'text-red-700' : 'text-emerald-700'}>
                          {selected.inviteStatus === 'pending' ? 'Pending email verification' : selected.inviteStatus === 'accepted' ? 'Accepted · email verified' : selected.inviteStatus === 'revoked' ? 'Revoked' : 'Existing account · status not recorded'}
                        </strong></p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-4">
                        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                          <div>
                            <label className="block text-xs font-medium text-slate-600">Access role</label>
                            <select value={roleForm} onChange={(event) => setRoleForm(event.target.value as UserRole)} disabled={!isAdmin || busy || loadingSelectedLogin} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100">
                              <option value="staff">Staff · permissions set separately</option>
                              <option value="manager">Manager · permissions set separately</option>
                              <option value="accountant">Accountant · permissions set separately</option>
                              <option value="owner" disabled={!isAdmin}>Owner · all permissions and all farm units</option>
                              {selectedLoginRole === 'admin' && <option value="admin">Admin · full access (legacy)</option>}
                            </select>
                            {(roleForm === 'owner' || roleForm === 'admin') && <p className="mt-1 text-xs text-violet-800">{roleForm === 'owner' ? 'Owner' : 'Admin'} access includes every module, all farm units, and user/permission management.</p>}
                          </div>
                          <button type="button" onClick={() => void handleUpdateAccessRole()} disabled={!isAdmin || busy || loadingSelectedLogin || roleForm === selectedLoginRole} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Saving…' : 'Save Role'}</button>
                        </div>
                        {(selectedLoginRole === 'owner' || selectedLoginRole === 'admin') && roleForm !== 'owner' && roleForm !== 'admin' && <div className="mt-3 max-w-xl">
                          <label className="block text-xs font-medium text-slate-600">Permission template after removing Owner access</label>
                          <select value={rolePermissionTemplate} onChange={(event) => setRolePermissionTemplate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                            {templatesList.filter((template) => template.name !== 'Owner').map((template) => <option key={template.name} value={template.name}>{template.name}</option>)}
                          </select>
                          <p className="mt-1 text-xs text-slate-500">The chosen template replaces Owner’s full permissions. Existing farm-unit assignments are restored according to the staff assignment settings.</p>
                        </div>}
                        {!isAdmin && <p className="mt-2 text-xs text-slate-500">Only an Owner or Admin can change account roles.</p>}
                      </div>
                      {selected.emailChangeRequest?.requestedEmail && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Email change awaiting user confirmation: <strong>{selected.emailChangeRequest.requestedEmail}</strong>. The user needs to sign in and complete verification.</div>}
                      <form onSubmit={(event) => { event.preventDefault(); void handleSaveLoginUsername(); }} className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end">
                        <label className="flex-1 text-xs font-medium text-slate-600">Update login username
                          <input required minLength={3} value={usernameInput} onChange={(event) => setUsernameInput(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                        </label>
                        <button type="submit" disabled={busy || usernameInput.trim().toLowerCase() === (selected.username || '').toLowerCase()} className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save Username'}</button>
                      </form>
                      <form onSubmit={(event) => { event.preventDefault(); void handleSaveLoginEmail(); }} className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end">
                        <label className="flex-1 text-xs font-medium text-slate-600">Update login email
                          <input required type="email" value={loginEmailInput} onChange={(event) => setLoginEmailInput(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                        </label>
                        <button type="submit" disabled={busy || loginEmailInput.trim().toLowerCase() === (selected.email || '').toLowerCase()} className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save Email'}</button>
                      </form>
                      <div className="flex flex-wrap gap-3">
                        {selected.inviteStatus === 'pending' && <>
                          <button type="button" disabled={busy} onClick={() => void handleResendInvite()} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-lg text-sm font-medium disabled:opacity-60">
                            <Mail className="w-4 h-4" /> Resend Invitation
                          </button>
                          <button type="button" disabled={busy} onClick={() => void handleRevokeInvite()} className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm font-medium disabled:opacity-60">
                            <UserX className="w-4 h-4" /> Revoke Invitation
                          </button>
                        </>}
                        {selected.inviteStatus === 'revoked' && <button type="button" disabled={busy} onClick={() => void handleResendInvite()} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-lg text-sm font-medium disabled:opacity-60">
                          <Mail className="w-4 h-4" /> Resend Invitation
                        </button>}
                        {selected.inviteStatus !== 'pending' && selected.inviteStatus !== 'revoked' && <button
                          type="button"
                          disabled={busy || loadingSelectedLogin || selectedLoginActive === null}
                          onClick={async () => {
                            if (!profile) return;
                            setBusy(true);
                            try {
                              await toggleStaffAccountActive(
                                selected,
                                !selectedLoginActive,
                                profile.email,
                                profile.role
                              );
                              setSelectedLoginActive(!selectedLoginActive);
                              await loadStaff();
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium ${
                            selectedLoginActive === true
                              ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                              : 'bg-emerald-700 text-white hover:bg-emerald-800'
                          }`}
                        >
                          {selectedLoginActive === true ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                          {selectedLoginActive === true ? 'Deactivate Account' : 'Reactivate Account'}
                        </button>}
                        {selected.email && selected.inviteStatus !== 'pending' && selected.inviteStatus !== 'revoked' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              if (!profile || !selected.email) return;
                              setBusy(true);
                              try {
                                await sendStaffPasswordReset(selected.email, profile.email, profile.role);
                                setMsg(`Password reset email sent to ${selected.email}`);
                              } catch (e) {
                                setErr(userFriendlyError(e, 'send reset email'));
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg text-sm font-medium"
                          >
                            <KeyRound className="w-4 h-4" /> Send Password Reset Email
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'permissions' && canManagePerms && (
                <div className="space-y-4">
                  {!selected.authUid ? (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-800">
                      Create a login account for this staff member under the <strong>Login Account</strong> tab first before configuring granular permissions.
                    </div>
                  ) : selectedLoginRole === 'owner' || selectedLoginRole === 'admin' ? (
                    <div className="rounded-xl border border-violet-200 bg-violet-50 p-4 text-sm text-violet-900">
                      <strong>Owner access is fixed.</strong> Owners always have all granular permissions and access to every farm unit. Choose the Owner template when inviting another user if you want to copy those permissions to a staff account.
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                        <div className="flex flex-wrap items-center gap-2">
                          <Shield className="w-4 h-4 text-emerald-700" />
                          <span className="text-xs font-semibold text-slate-700">Apply Template:</span>
                          <select
                            value={selectedTemplate}
                            onChange={(e) => setSelectedTemplate(e.target.value)}
                            className="px-2.5 py-1.5 bg-white border rounded-lg text-xs"
                          >
                            {templatesList.map((t) => (
                              <option key={t.name} value={t.name}>{t.name}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const tpl = templatesList.find((t) => t.name === selectedTemplate);
                              if (tpl) setPermMap(expandLegacyOrderPermissions(tpl.permissions));
                            }}
                            className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium hover:bg-slate-100"
                          >
                            Load Template
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveAsTemplate}
                            disabled={busy}
                            className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium hover:bg-slate-100"
                          >
                            Create / Update Template
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteTemplate()}
                            disabled={busy || selectedTemplate === 'Owner'}
                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-red-200 rounded-lg text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Delete Template
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleSavePermissions}
                          className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold"
                        >
                          {busy ? 'Saving...' : 'Save Permissions'}
                        </button>
                      </div>

                      <div className="overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-sm">
                          <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                            <tr>
                              <th className="px-3 py-2.5 text-left">Module</th>
                              <th className="px-3 py-2.5 text-center">Read</th>
                              <th className="px-3 py-2.5 text-center">Create</th>
                              <th className="px-3 py-2.5 text-center">Edit</th>
                              <th className="px-3 py-2.5 text-center">Delete</th>
                              <th className="px-3 py-2.5 text-left">Special Capabilities</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {PERMISSION_MODULES.map((m) => {
                              const renderBox = (key?: PermissionKey) =>
                                key ? (
                                  <input
                                    type="checkbox"
                                    checked={Boolean(permMap[key])}
                                    onChange={(e) => setPermMap({ ...permMap, [key]: e.target.checked })}
                                    className="w-4 h-4 accent-emerald-700 cursor-pointer"
                                  />
                                ) : (
                                  <span className="text-slate-300">—</span>
                                );
                              return (
                                <tr key={m.module} className="hover:bg-slate-50">
                                  <td className="px-3 py-2.5 font-medium text-slate-800">{m.module}</td>
                                  <td className="px-3 py-2.5 text-center">{renderBox(m.read)}</td>
                                  <td className="px-3 py-2.5 text-center">{renderBox(m.create)}</td>
                                  <td className="px-3 py-2.5 text-center">{renderBox(m.edit)}</td>
                                  <td className="px-3 py-2.5 text-center">{renderBox(m.delete)}</td>
                                  <td className="px-3 py-2.5">
                                    <div className="flex flex-wrap gap-3">
                                      {(m.extras || []).map((ex) => (
                                        <label key={ex.key} className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                                          <input
                                            type="checkbox"
                                            checked={Boolean(permMap[ex.key])}
                                            onChange={(e) => setPermMap({ ...permMap, [ex.key]: e.target.checked })}
                                            className="w-3.5 h-3.5 accent-emerald-700"
                                          />
                                          {ex.label}
                                        </label>
                                      ))}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>}
      {photoPreview && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/80 p-4" role="dialog" aria-modal="true" aria-label={`${photoPreview.name} photo preview`} onClick={() => setPhotoPreview(null)}>
        <div className="relative flex max-h-[95vh] max-w-[95vw] flex-col items-center" onClick={(event) => event.stopPropagation()}>
          <button type="button" onClick={() => setPhotoPreview(null)} aria-label="Close photo preview" className="absolute -right-3 -top-3 z-10 rounded-full bg-white p-2 text-slate-800 shadow-lg hover:bg-slate-100"><X className="h-5 w-5" /></button>
          <img src={photoPreview.src} alt={photoPreview.name} className="max-h-[85vh] max-w-[90vw] rounded-xl bg-white object-contain shadow-2xl" />
          <p className="mt-3 rounded-full bg-black/50 px-3 py-1 text-sm font-medium text-white">{photoPreview.name}</p>
        </div>
      </div>}
      {cameraOpen && <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/90 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Take staff photo" onClick={() => { stopCamera(); setCameraOpen(false); }}>
        <div className="w-full max-w-2xl space-y-3 rounded-2xl bg-white p-4 shadow-2xl sm:p-5" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-center justify-between gap-3"><div><h2 className="font-semibold text-slate-900">Take staff photo</h2><p className="text-xs text-slate-500">The photo is processed on this device and can be saved offline.</p></div><button type="button" onClick={() => { stopCamera(); setCameraOpen(false); }} aria-label="Close camera" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
          {cameraError ? <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{cameraError}</div> : <div className="overflow-hidden rounded-xl bg-black"><video ref={videoRef} autoPlay playsInline muted className="max-h-[68vh] min-h-64 w-full object-contain" />{cameraStarting && <p className="p-3 text-center text-sm text-white">Opening camera…</p>}</div>}
          <div className="flex flex-wrap justify-end gap-2"><button type="button" onClick={() => { stopCamera(); setCameraOpen(false); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">Cancel</button>{cameraError && <button type="button" disabled={cameraStarting} onClick={() => void startCamera()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Try Again</button>}{!cameraError && <button type="button" disabled={cameraStarting} onClick={() => void captureCameraPhoto()} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Camera className="h-4 w-4" /> Capture photo</button>}</div>
        </div>
      </div>}
    </div>
  );
}
