import {
  AppModule,
  BonoDenominationLine,
  BonoHandoverEntry,
  Employee,
  FinancialTransaction,
  PaymentMethod,
  PermissionCapabilityKey,
  RolePermissionConfig,
  SystemUser,
  UserRole,
} from '../types/hotel';

export interface ActiveWaiterOption {
  id: string;
  name: string;
  amharicName: string;
  source: 'employee' | 'user' | 'both';
  badgeLabel: string;
}

export const HIGH_VALUE_BONO_THRESHOLD = 200;

export const UNIFIED_DEFAULT_PASSWORD = '1234';

export const ACTIVE_UI_ROLES: UserRole[] = [
  'owner',
  'manager',
  'cashier',
  'storekeeper',
  'barman',
  'kitchen',
  'finance',
  'waiter',
];

export const ACTIVE_APP_MODULES: AppModule[] = [
  'owner_manager',
  'cashier',
  'store',
  'bar',
  'kitchen',
  'finance',
];

export const DEFAULT_ROLE_PASSWORDS: Record<UserRole, string> = {
  owner: '1234',
  manager: '1234',
  cashier: '1234',
  storekeeper: '1234',
  barman: '1234',
  kitchen: '1234',
  finance: '1234',
  audit: '1234',
  itadmin: '1234',
  waiter: '1234',
};

export const DEFAULT_ROLE_USERNAMES: Record<UserRole, string> = {
  owner: 'owner',
  manager: 'manager',
  cashier: 'cashier',
  storekeeper: 'storekeeper',
  barman: 'barman',
  kitchen: 'kitchen',
  finance: 'finance',
  audit: 'audit',
  itadmin: 'itadmin',
  waiter: 'waiter',
};

export const ROLE_DISPLAY_META: Record<
  UserRole,
  { label: string; amharicLabel: string; defaultModules: AppModule[] }
> = {
  owner: {
    label: 'Owner',
    amharicLabel: 'ባለቤት',
    defaultModules: ['owner_manager'],
  },
  manager: {
    label: 'Manager',
    amharicLabel: 'ሥራ አስኪያጅ',
    defaultModules: ['owner_manager'],
  },
  cashier: {
    label: 'Cashier',
    amharicLabel: 'ገንዘብ ተቀባይ',
    defaultModules: ['cashier'],
  },
  storekeeper: {
    label: 'Storekeeper',
    amharicLabel: 'ስቶር ኪፐር',
    defaultModules: ['store'],
  },
  barman: {
    label: 'Barman',
    amharicLabel: 'ባር ማን',
    defaultModules: ['bar'],
  },
  kitchen: {
    label: 'Kitchen & Jebena',
    amharicLabel: 'ወጥ ቤት እና ጀበና ቡና',
    defaultModules: ['kitchen'],
  },
  finance: {
    label: 'Finance',
    amharicLabel: 'ፋይናንስ',
    defaultModules: ['finance'],
  },
  audit: {
    label: 'Owner / Management (Legacy Audit)',
    amharicLabel: 'ባለቤት / አስተዳደር',
    defaultModules: ['owner_manager'],
  },
  itadmin: {
    label: 'Owner / Management (Legacy Admin)',
    amharicLabel: 'ባለቤት / አስተዳደር',
    defaultModules: ['owner_manager'],
  },
  waiter: {
    label: 'Waiter',
    amharicLabel: 'አስተናጋጅ',
    defaultModules: ['bar', 'kitchen'],
  },
};

export const ROLE_PERMISSION_DEFAULTS: Record<UserRole, Record<PermissionCapabilityKey, boolean>> = {
  owner: {
    canManageUsers: true,
    canCleanTestData: true,
    canApproveExpenses: true,
    canApproveOwnerRequests: true,
    canDeleteFinancial: true,
    canRunPayroll: true,
    canManageInventory: true,
    canRequestStock: true,
    canLogWastage: true,
    canRecordSales: true,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: true,
    canRecordPettyCash: true,
    canViewFullPL: true,
    canTakeOrders: true,
    canProcessPosPayment: true,
    canManageMenu: true,
    canUpdateKdsKitchen: true,
    canUpdateKdsBar: true,
    canVoidOrDiscountWithoutApproval: true,
  },
  manager: {
    canManageUsers: true,
    canCleanTestData: false,
    canApproveExpenses: true,
    canApproveOwnerRequests: true,
    canDeleteFinancial: false,
    canRunPayroll: true,
    canManageInventory: true,
    canRequestStock: true,
    canLogWastage: true,
    canRecordSales: true,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: true,
    canRecordPettyCash: true,
    canViewFullPL: true,
    canTakeOrders: true,
    canProcessPosPayment: true,
    canManageMenu: true,
    canUpdateKdsKitchen: true,
    canUpdateKdsBar: true,
    canVoidOrDiscountWithoutApproval: true,
  },
  audit: {
    canManageUsers: true,
    canCleanTestData: false,
    canApproveExpenses: false,
    canApproveOwnerRequests: false,
    canDeleteFinancial: false,
    canRunPayroll: false,
    canManageInventory: false,
    canRequestStock: false,
    canLogWastage: false,
    canRecordSales: false,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: false,
    canRecordPettyCash: false,
    canViewFullPL: true,
    canTakeOrders: false,
    canProcessPosPayment: false,
    canManageMenu: true,
    canUpdateKdsKitchen: false,
    canUpdateKdsBar: false,
    canVoidOrDiscountWithoutApproval: false,
  },
  itadmin: {
    canManageUsers: true,
    canCleanTestData: false,
    canApproveExpenses: false,
    canApproveOwnerRequests: false,
    canDeleteFinancial: false,
    canRunPayroll: false,
    canManageInventory: false,
    canRequestStock: false,
    canLogWastage: false,
    canRecordSales: false,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: false,
    canRecordPettyCash: false,
    canViewFullPL: false,
    canTakeOrders: false,
    canProcessPosPayment: false,
    canManageMenu: true,
    canUpdateKdsKitchen: false,
    canUpdateKdsBar: false,
    canVoidOrDiscountWithoutApproval: false,
  },
  finance: {
    canManageUsers: false,
    canCleanTestData: false,
    canApproveExpenses: true,
    canApproveOwnerRequests: false,
    canDeleteFinancial: true,
    canRunPayroll: true,
    canManageInventory: false,
    canRequestStock: false,
    canLogWastage: false,
    canRecordSales: true,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: true,
    canRecordPettyCash: true,
    canViewFullPL: true,
    canTakeOrders: false,
    canProcessPosPayment: true,
    canManageMenu: false,
    canUpdateKdsKitchen: false,
    canUpdateKdsBar: false,
    canVoidOrDiscountWithoutApproval: false,
  },
  storekeeper: {
    canManageUsers: false,
    canCleanTestData: false,
    canApproveExpenses: false,
    canApproveOwnerRequests: false,
    canDeleteFinancial: false,
    canRunPayroll: false,
    canManageInventory: true,
    canRequestStock: true,
    canLogWastage: true,
    canRecordSales: false,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: false,
    canRecordPettyCash: false,
    canViewFullPL: false,
    canTakeOrders: false,
    canProcessPosPayment: false,
    canManageMenu: false,
    canUpdateKdsKitchen: false,
    canUpdateKdsBar: false,
    canVoidOrDiscountWithoutApproval: false,
  },
  cashier: {
    canManageUsers: false,
    canCleanTestData: false,
    canApproveExpenses: false,
    canApproveOwnerRequests: false,
    canDeleteFinancial: false,
    canRunPayroll: false,
    canManageInventory: false,
    canRequestStock: false,
    canLogWastage: false,
    canRecordSales: true,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: false,
    canRecordPettyCash: true,
    canViewFullPL: false,
    canTakeOrders: true,
    canProcessPosPayment: true,
    canManageMenu: false,
    canUpdateKdsKitchen: false,
    canUpdateKdsBar: false,
    canVoidOrDiscountWithoutApproval: false,
  },
  waiter: {
    canManageUsers: false,
    canCleanTestData: false,
    canApproveExpenses: false,
    canApproveOwnerRequests: false,
    canDeleteFinancial: false,
    canRunPayroll: false,
    canManageInventory: false,
    canRequestStock: false,
    canLogWastage: false,
    canRecordSales: false,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: false,
    canRecordPettyCash: false,
    canViewFullPL: false,
    canTakeOrders: true,
    canProcessPosPayment: false,
    canManageMenu: false,
    canUpdateKdsKitchen: false,
    canUpdateKdsBar: false,
    canVoidOrDiscountWithoutApproval: false,
  },
  kitchen: {
    canManageUsers: false,
    canCleanTestData: false,
    canApproveExpenses: false,
    canApproveOwnerRequests: false,
    canDeleteFinancial: false,
    canRunPayroll: false,
    canManageInventory: false,
    canRequestStock: true,
    canLogWastage: true,
    canRecordSales: false,
    canRecordBarSalesOnly: false,
    canRecordFullExpenses: false,
    canRecordPettyCash: false,
    canViewFullPL: false,
    canTakeOrders: false,
    canProcessPosPayment: false,
    canManageMenu: false,
    canUpdateKdsKitchen: true,
    canUpdateKdsBar: false,
    canVoidOrDiscountWithoutApproval: false,
  },
  barman: {
    canManageUsers: false,
    canCleanTestData: false,
    canApproveExpenses: false,
    canApproveOwnerRequests: false,
    canDeleteFinancial: false,
    canRunPayroll: false,
    canManageInventory: false,
    canRequestStock: true,
    canLogWastage: true,
    canRecordSales: true,
    canRecordBarSalesOnly: true,
    canRecordFullExpenses: false,
    canRecordPettyCash: false,
    canViewFullPL: false,
    canTakeOrders: false,
    canProcessPosPayment: false,
    canManageMenu: false,
    canUpdateKdsKitchen: false,
    canUpdateKdsBar: true,
    canVoidOrDiscountWithoutApproval: false,
  },
};

export function buildDefaultRolePermissionConfigs(): RolePermissionConfig[] {
  return (Object.keys(ROLE_DISPLAY_META) as UserRole[]).map((role) => ({
    id: role,
    role,
    label: ROLE_DISPLAY_META[role].label,
    amharicLabel: ROLE_DISPLAY_META[role].amharicLabel,
    active: role !== 'audit' && role !== 'itadmin',
    modules: [...ROLE_DISPLAY_META[role].defaultModules],
    capabilities: { ...ROLE_PERMISSION_DEFAULTS[role] },
    passwordCustomized: false,
  }));
}

export function resolveEffectivePermissions(
  user: SystemUser,
  rolePermissions?: RolePermissionConfig[]
): { modules: AppModule[] } & Record<PermissionCapabilityKey, boolean> {
  const roleConfig = rolePermissions?.find((r) => r.role === user.role);
  const baseCaps = {
    ...ROLE_PERMISSION_DEFAULTS[user.role],
    ...(roleConfig?.capabilities ?? {}),
    ...(user.customPermissions ?? {}),
  };

  let rawModules: AppModule[];
  if (Array.isArray(user.customModules) && user.customModules.length > 0) {
    rawModules = [...user.customModules];
  } else if (roleConfig && Array.isArray(roleConfig.modules) && roleConfig.modules.length > 0) {
    rawModules = [...roleConfig.modules];
  } else {
    rawModules = [...ROLE_DISPLAY_META[user.role].defaultModules];
  }

  const modules = Array.from(
    new Set<AppModule>(rawModules.map((m) => (m === 'audit' ? 'owner_manager' : m)))
  );

  return {
    modules,
    ...baseCaps,
  };
}

const EXCLUDED_NON_WAITER_KEYWORDS = [
  'kitchen',
  'chef',
  'cook',
  'barman',
  'bartender',
  'barista',
  'cashier',
  'storekeeper',
  'store keeper',
  'finance',
  'accountant',
  'manager',
  'owner',
  'audit',
  'admin',
  'cleaner',
  'housekeeping',
  'security',
  'guard',
  'driver',
  'butcher',
  'ገንዘብ',
  'ስቶር',
  'ሼፍ',
  'ፋይናንስ',
  'አስኪያጅ',
  'ባለቤት',
  'ኦዲት',
  'ባር',
  'ጽዳት',
  'ጥበቃ',
];

export function isWaiterRoleOrTitle(roleOrTitle?: string | null, department?: string | null): boolean {
  const raw = String(roleOrTitle ?? '').trim().toLowerCase();
  const dept = String(department ?? '').trim().toLowerCase();
  if (!raw) return false;
  if (raw === 'waiter' || raw === 'waitress' || raw === 'server') return true;
  if (raw.includes('አስተናጋጅ') || raw.includes('waiter') || raw.includes('waitress')) {
    return !EXCLUDED_NON_WAITER_KEYWORDS.some((kw) => raw.includes(kw));
  }
  if (raw.includes('floor staff') || (dept === 'bar & restaurant' && raw.includes('service'))) {
    return !EXCLUDED_NON_WAITER_KEYWORDS.some((kw) => raw.includes(kw));
  }
  return false;
}

function normalizePersonKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveActiveWaiters(
  employees: Employee[],
  users: SystemUser[]
): ActiveWaiterOption[] {
  const byKey = new Map<string, ActiveWaiterOption>();
  const byId = new Map<string, ActiveWaiterOption>();

  // 1. Registered system users with waiter role
  for (const u of users) {
    if (!u.active) continue;
    if (u.role !== 'waiter' && !isWaiterRoleOrTitle(u.role) && !isWaiterRoleOrTitle(u.name)) {
      continue;
    }
    const cleanName = (u.name || u.username || u.id).trim();
    const key = normalizePersonKey(cleanName);
    const opt: ActiveWaiterOption = {
      id: u.id,
      name: cleanName,
      amharicName: (u.amharicName || cleanName).trim(),
      source: 'user',
      badgeLabel: cleanName,
    };
    byId.set(u.id, opt);
    if (key) byKey.set(key, opt);
  }

  // 2. Registered staff in Employees collection whose job title/role matches Waiter / አስተናጋጅ
  for (const emp of employees) {
    if (emp.status !== 'Active') continue;
    if (!isWaiterRoleOrTitle(emp.roleTitle, emp.department)) continue;

    const cleanName = emp.name.trim();
    const key = normalizePersonKey(cleanName);
    const existingById = byId.get(emp.id);
    const existingByKey = key ? byKey.get(key) : undefined;

    if (existingById) {
      existingById.source = 'both';
      if (!existingById.amharicName && emp.amharicName) {
        existingById.amharicName = emp.amharicName.trim();
      }
      continue;
    }
    if (existingByKey) {
      existingByKey.source = 'both';
      if (emp.amharicName && existingByKey.amharicName === existingByKey.name) {
        existingByKey.amharicName = emp.amharicName.trim();
      }
      continue;
    }

    const opt: ActiveWaiterOption = {
      id: emp.id,
      name: cleanName,
      amharicName: (emp.amharicName || cleanName).trim(),
      source: 'employee',
      badgeLabel: emp.employeeCode ? `${cleanName} (${emp.employeeCode})` : cleanName,
    };
    byId.set(emp.id, opt);
    if (key) byKey.set(key, opt);
  }

  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function resolveWaitersWithoutSystemAccess(
  employees: Employee[],
  users: SystemUser[]
): ActiveWaiterOption[] {
  const activeUserIds = new Set(users.filter((u) => u.active).map((u) => u.id));
  const activeUserNames = new Set(
    users
      .filter((u) => u.active)
      .map((u) => normalizePersonKey(u.name || u.username || ''))
      .filter(Boolean)
  );
  return resolveActiveWaiters(employees, users).filter(
    (w) =>
      w.source === 'employee' &&
      !activeUserIds.has(w.id) &&
      !activeUserNames.has(normalizePersonKey(w.name))
  );
}

export function findActiveWaiterById(
  waiterId: string,
  employees: Employee[],
  users: SystemUser[]
): ActiveWaiterOption | undefined {
  if (!waiterId) return undefined;
  return resolveActiveWaiters(employees, users).find((w) => w.id === waiterId);
}

export function normalizePaymentRef(ref?: string | null): string {
  return String(ref ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function isDigitalBankMethod(method?: PaymentMethod | string): boolean {
  return method === 'Bank Transfer' || method === 'Telebirr' || method === 'CBE Birr';
}

export function hasDuplicatePaymentReference(
  ref: string | undefined | null,
  method: PaymentMethod | string | undefined,
  transactions: FinancialTransaction[],
  bonoHandoverEntries: BonoHandoverEntry[],
  excludeId?: string
): { duplicate: boolean; existingSource?: string } {
  const norm = normalizePaymentRef(ref);
  if (norm.length < 2 || !isDigitalBankMethod(method)) {
    return { duplicate: false };
  }

  const matchedTx = transactions.find(
    (tx) =>
      tx.id !== excludeId &&
      tx.status !== 'Rejected' &&
      isDigitalBankMethod(tx.paymentMethod) &&
      normalizePaymentRef(tx.referenceNo) === norm
  );
  if (matchedTx) {
    return {
      duplicate: true,
      existingSource: `${matchedTx.paymentMethod} (${matchedTx.date}: ${matchedTx.description})`,
    };
  }

  const matchedEntry = bonoHandoverEntries.find(
    (entry) =>
      entry.id !== excludeId &&
      isDigitalBankMethod(entry.paymentMethod) &&
      normalizePaymentRef(entry.voucherRef) === norm
  );
  if (matchedEntry) {
    return {
      duplicate: true,
      existingSource: `${matchedEntry.paymentMethod} (${matchedEntry.date}: ${matchedEntry.waiterName || matchedEntry.cashierName})`,
    };
  }

  return { duplicate: false };
}

export function isHighValueBonoEntry(
  denominations?: BonoDenominationLine[],
  fallbackBonoValue?: number
): boolean {
  if (Array.isArray(denominations) && denominations.length > 0) {
    return denominations.some((line) => line.bonoValue >= HIGH_VALUE_BONO_THRESHOLD && line.quantity > 0);
  }
  return Number(fallbackBonoValue ?? 0) >= HIGH_VALUE_BONO_THRESHOLD;
}

export async function hashPasswordSaltedSha256(password: string): Promise<string> {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const saltHex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const data = new TextEncoder().encode(`${saltHex}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const digestHex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sha256:${saltHex}:${digestHex}`;
}

export async function verifyPasswordSaltedSha256(
  password: string,
  storedVerifier?: string | null
): Promise<boolean> {
  if (!storedVerifier) return false;
  const parts = storedVerifier.split(':');
  if (parts.length !== 3 || parts[0] !== 'sha256') return false;
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) return false;
  const data = new TextEncoder().encode(`${saltHex}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const actualHex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}
