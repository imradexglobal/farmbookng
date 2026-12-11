export const LEGACY_COLLECTIONS = [
  'auditLogs',
  'batches',
  'customersVendors',
  'dailyRecords',
  'expenses',
  'farmConfig',
  'feedStockAdjustments',
  'lookups',
  'orders',
  'payments',
  'products',
  'staff',
  'stockMovements',
  'summaries',
  'targetProduction',
];

export const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]{2,80}$/;
export const MAX_ESTIMATED_DOCUMENT_BYTES = 900 * 1024;
export const BACKFILL_TOOL_ID = 'backfill_legacy_farm_to_tenant_v1';

export function estimateBytes(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export function chunk(items, size) {
  const result = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

export function buildFarmRootPayload({
  tenantId,
  farmName,
  farmCode = '',
  ownerUid,
  nowIso,
  migrationMarker,
}) {
  return {
    tenantId,
    farmName,
    farmCode,
    ownerUid,
    status: 'active',
    schemaVersion: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
    _tenantBackfill: {
      ...migrationMarker,
      sourcePath: 'farmConfig/info',
    },
  };
}

export function buildScopedDocPayload({
  sourceData,
  tenantId,
  sourcePath,
  migrationMarker,
}) {
  // Stamps string `tenantId` while preserving legacy numeric `Batch.farmId` and all other fields.
  return {
    ...sourceData,
    tenantId,
    _tenantBackfill: {
      ...migrationMarker,
      sourcePath,
    },
  };
}

export function resolveAuthorizedUnitsForBackfill(assignedUnitIds, allUnits = [], hasAllUnitsAccess = false) {
  if (hasAllUnitsAccess) return ['*'];
  if (!Array.isArray(assignedUnitIds) || assignedUnitIds.length === 0) return [];
  const childrenByParent = new Map();
  const unitById = new Map();
  for (const u of allUnits) {
    if (!u || !u.id) continue;
    unitById.set(u.id, u);
    if (u.parentId) {
      if (!childrenByParent.has(u.parentId)) childrenByParent.set(u.parentId, []);
      childrenByParent.get(u.parentId).push(u);
    }
  }
  const visited = new Set();
  const tokens = new Set();
  const queue = [...assignedUnitIds];
  while (queue.length > 0) {
    const id = queue.shift();
    if (visited.has(id)) continue;
    visited.add(id);
    const unit = unitById.get(id);
    if (unit) {
      tokens.add(unit.id);
      if (unit.name) tokens.add(unit.name);
      for (const leg of unit.legacyNames || []) {
        if (leg) tokens.add(leg);
      }
      for (const child of childrenByParent.get(unit.id) || []) {
        if (!visited.has(child.id)) queue.push(child.id);
      }
    } else if (id) {
      tokens.add(id);
    }
  }
  return Array.from(tokens);
}

export function buildMemberPayload({
  uid,
  tenantId,
  ownerUid,
  userData = {},
  staffMatch = null,
  authUser = null,
  farmUnits = [],
  migrationMarker,
  sourcePath,
}) {
  const isOwner = uid === ownerUid;
  const resolvedRole = isOwner ? 'owner' : (userData.role || 'staff');
  const isAdminRole = resolvedRole === 'owner' || resolvedRole === 'admin';
  const email = String(
    userData.email || authUser?.email || staffMatch?.email || ''
  ).trim().toLowerCase();
  const displayName = String(
    userData.displayName
    || authUser?.displayName
    || (staffMatch ? [staffMatch.firstName, staffMatch.surname].filter(Boolean).join(' ') : '')
    || email
    || (isOwner ? 'Farm Owner' : 'Farm User')
  ).trim();

  const assignedUnitIds = Array.isArray(userData.assignedUnitIds)
    ? userData.assignedUnitIds
    : (Array.isArray(staffMatch?.assignedUnitIds) ? staffMatch.assignedUnitIds : []);

  const hasAllUnitsAccess = isAdminRole
    ? true
    : Boolean(userData.hasAllUnitsAccess ?? staffMatch?.hasAllUnitsAccess ?? false);

  const authorizedUnits = isAdminRole || hasAllUnitsAccess
    ? ['*']
    : Array.isArray(userData.authorizedUnits)
      ? userData.authorizedUnits
      : resolveAuthorizedUnitsForBackfill(assignedUnitIds, farmUnits, false);

  const staffProfileId = userData.staffProfileId || staffMatch?.id || undefined;
  const staffId = userData.staffId ?? staffMatch?.staffId ?? undefined;
  const username = userData.username || staffMatch?.username || undefined;

  const payload = {
    ...userData,
    uid,
    tenantId,
    role: resolvedRole,
    email,
    displayName,
    active: isOwner ? true : userData.active !== false,
    inviteStatus: isOwner ? 'accepted' : (userData.inviteStatus || 'accepted'),
    permissions: userData.permissions || {},
    assignedUnitIds,
    authorizedUnits,
    hasAllUnitsAccess,
    _tenantBackfill: {
      ...migrationMarker,
      sourcePath,
    },
  };

  if (staffProfileId !== undefined) payload.staffProfileId = staffProfileId;
  if (staffId !== undefined) payload.staffId = staffId;
  if (username !== undefined) payload.username = username;

  return payload;
}

export function planUsernameStamp({
  usernameId,
  data,
  memberUids,
  tenantId,
  migrationMarker,
}) {
  if (!data || !memberUids.has(data.uid)) {
    return { status: 'skipped' };
  }
  if (data.tenantId === tenantId) {
    return { status: 'already-stamped' };
  }
  if (data.tenantId && data.tenantId !== tenantId) {
    return {
      status: 'conflict',
      reason: `usernames/${usernameId} already belongs to tenantId=${data.tenantId}`,
    };
  }
  return {
    status: 'stamp',
    patch: {
      tenantId,
      ...(typeof data.email === 'string' ? { email: data.email.trim().toLowerCase() } : {}),
      _tenantBackfill: {
        ...migrationMarker,
        sourcePath: `usernames/${usernameId}`,
      },
    },
  };
}
