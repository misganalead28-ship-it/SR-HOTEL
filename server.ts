import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, 'data');
const AUTH_FILE = path.join(DATA_DIR, 'auth-users.json');
const OPS_FILE = path.join(DATA_DIR, 'ops-state.json');
const ROLE_PERMS_FILE = path.join(DATA_DIR, 'role-permissions.json');

const SESSION_COOKIE_NAME = 'srh_session';
const FIREBASE_CONFIG_FILE = path.resolve(__dirname, 'firebase-applet-config.json');

interface FirebasePublicConfig {
  apiKey?: string;
  projectId?: string;
}

function loadFirebasePublicConfig(): FirebasePublicConfig {
  try {
    if (!fs.existsSync(FIREBASE_CONFIG_FILE)) return {};
    return JSON.parse(fs.readFileSync(FIREBASE_CONFIG_FILE, 'utf8')) as FirebasePublicConfig;
  } catch {
    return {};
  }
}

const FIREBASE_PUBLIC_CONFIG = loadFirebasePublicConfig();

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
function getTokenSecret(): string {
  const envSecret = (process.env.AUTH_TOKEN_SECRET || '').trim();
  return envSecret || EPHEMERAL_SECRET;
}

type ServerRole =
  | 'owner'
  | 'manager'
  | 'finance'
  | 'storekeeper'
  | 'barman'
  | 'cashier'
  | 'waiter'
  | 'kitchen'
  | 'audit'
  | 'itadmin';

type ServerModule =
  | 'owner_manager'
  | 'cashier'
  | 'store'
  | 'bar'
  | 'kitchen'
  | 'finance'
  | 'audit';

interface StoredAuthUser {
  id: string;
  username: string;
  name: string;
  amharicName: string;
  email: string;
  phone: string;
  role: ServerRole;
  active: boolean;
  mustChangePassword?: boolean;
  passwordHash: string;
  pinCode?: string;
  customModules?: ServerModule[];
  customPermissions?: Record<string, boolean>;
  createdAt: string;
  updatedAt: string;
}

interface StoredRolePermission {
  id: ServerRole;
  role: ServerRole;
  label: string;
  amharicLabel: string;
  active: boolean;
  modules: ServerModule[];
  capabilities: Record<string, boolean>;
  passwordHash?: string;
  passwordCustomized?: boolean;
  roleUsername?: string;
  updatedAt?: string;
  updatedBy?: string;
}

interface AuthStore {
  adminClaimed: boolean;
  users: StoredAuthUser[];
}

interface SessionPayload {
  userId: string;
  username: string;
  role: ServerRole;
  name: string;
  amharicName: string;
  email: string;
  exp: number;
}

const VALID_ROLES = new Set<ServerRole>([
  'owner',
  'manager',
  'finance',
  'storekeeper',
  'barman',
  'cashier',
  'waiter',
  'kitchen',
  'audit',
  'itadmin',
]);

const VALID_MODULES = new Set<ServerModule>([
  'owner_manager',
  'cashier',
  'store',
  'bar',
  'kitchen',
  'finance',
  'audit',
]);

const ACTIVE_LOGIN_ROLES: ServerRole[] = [
  'owner',
  'manager',
  'cashier',
  'storekeeper',
  'barman',
  'kitchen',
  'finance',
  'waiter',
];

const BOOTSTRAP_LOGIN_ROLES: ServerRole[] = ACTIVE_LOGIN_ROLES;

const SERVER_DEFAULT_ROLE_PASSWORDS: Record<ServerRole, string> = {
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

const DEFAULT_ROLE_META: Record<
  ServerRole,
  {
    label: string;
    amharicLabel: string;
    defaultUsername: string;
    defaultName: string;
    defaultAmharicName: string;
    modules: ServerModule[];
    capabilities: Record<string, boolean>;
  }
> = {
  owner: {
    label: 'Owner',
    amharicLabel: 'ባለቤት',
    defaultUsername: 'owner',
    defaultName: 'Kidist Zenebe',
    defaultAmharicName: 'ቅድስት ዘነበ',
    modules: ['owner_manager'],
    capabilities: {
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
  },
  manager: {
    label: 'Manager',
    amharicLabel: 'ሥራ አስኪያጅ',
    defaultUsername: 'manager',
    defaultName: 'Manager',
    defaultAmharicName: 'ሥራ አስኪያጅ',
    modules: ['owner_manager'],
    capabilities: {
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
  },
  cashier: {
    label: 'Cashier',
    amharicLabel: 'ገንዘብ ተቀባይ',
    defaultUsername: 'cashier',
    defaultName: 'Cashier',
    defaultAmharicName: 'ገንዘብ ተቀባይ',
    modules: ['cashier'],
    capabilities: {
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
  },
  storekeeper: {
    label: 'Storekeeper',
    amharicLabel: 'ስቶር ኪፐር',
    defaultUsername: 'storekeeper',
    defaultName: 'Storekeeper',
    defaultAmharicName: 'ስቶር ኪፐር',
    modules: ['store'],
    capabilities: {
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
  },
  barman: {
    label: 'Barman',
    amharicLabel: 'ባር ማን',
    defaultUsername: 'barman',
    defaultName: 'Barman',
    defaultAmharicName: 'ባር ማን',
    modules: ['bar'],
    capabilities: {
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
  },
  kitchen: {
    label: 'Kitchen & Jebena',
    amharicLabel: 'ወጥ ቤት እና ጀበና ቡና',
    defaultUsername: 'kitchen',
    defaultName: 'Kitchen & Jebena',
    defaultAmharicName: 'ወጥ ቤት እና ጀበና ቡና',
    modules: ['kitchen'],
    capabilities: {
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
  },
  finance: {
    label: 'Finance',
    amharicLabel: 'ፋይናንስ',
    defaultUsername: 'finance',
    defaultName: 'Finance',
    defaultAmharicName: 'ፋይናንስ',
    modules: ['finance'],
    capabilities: {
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
  },
  audit: {
    label: 'Owner / Management (Legacy Audit)',
    amharicLabel: 'ባለቤት / አስተዳደር',
    defaultUsername: 'audit',
    defaultName: 'Administration',
    defaultAmharicName: 'ባለቤት / አስተዳደር',
    modules: ['owner_manager'],
    capabilities: {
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
  },
  itadmin: {
    label: 'Owner / Management (Legacy Admin)',
    amharicLabel: 'ባለቤት / አስተዳደር',
    defaultUsername: 'itadmin',
    defaultName: 'System Admin',
    defaultAmharicName: 'ባለቤት / አስተዳደር',
    modules: ['owner_manager'],
    capabilities: {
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
  },
  waiter: {
    label: 'Waiter',
    amharicLabel: 'አስተናጋጅ',
    defaultUsername: 'waiter',
    defaultName: 'Waiter',
    defaultAmharicName: 'አስተናጋጅ',
    modules: ['bar', 'kitchen'],
    capabilities: {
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
  },
};

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function loadAuthStore(): AuthStore {
  ensureDataDir();
  if (!fs.existsSync(AUTH_FILE)) {
    return { adminClaimed: false, users: [] };
  }
  try {
    const raw = fs.readFileSync(AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as AuthStore;
    return {
      adminClaimed: Boolean(parsed?.adminClaimed),
      users: Array.isArray(parsed?.users) ? parsed.users : [],
    };
  } catch {
    return { adminClaimed: false, users: [] };
  }
}

function saveAuthStore(store: AuthStore): void {
  ensureDataDir();
  fs.writeFileSync(AUTH_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
}

function normalizeModulesList(rawModules: unknown, fallback: ServerModule[]): ServerModule[] {
  if (!Array.isArray(rawModules)) return [...fallback];
  const out: ServerModule[] = [];
  const seen = new Set<ServerModule>();
  for (const m of rawModules) {
    if (typeof m !== 'string') continue;
    const mapped = (m === 'audit' ? 'owner_manager' : m) as ServerModule;
    if (VALID_MODULES.has(mapped) && !seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  return out.length > 0 ? out : [...fallback];
}

function defaultRolePermissionsList(): StoredRolePermission[] {
  return (Object.keys(DEFAULT_ROLE_META) as ServerRole[]).map((role) => ({
    id: role,
    role,
    label: DEFAULT_ROLE_META[role].label,
    amharicLabel: DEFAULT_ROLE_META[role].amharicLabel,
    active: role !== 'audit' && role !== 'itadmin',
    modules: [...DEFAULT_ROLE_META[role].modules],
    capabilities: { ...DEFAULT_ROLE_META[role].capabilities },
    passwordCustomized: false,
  }));
}

function loadRolePermissionsStore(): StoredRolePermission[] {
  ensureDataDir();
  const defaults = defaultRolePermissionsList();
  if (!fs.existsSync(ROLE_PERMS_FILE)) {
    return defaults;
  }
  try {
    const raw = fs.readFileSync(ROLE_PERMS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredRolePermission[];
    if (!Array.isArray(parsed)) return defaults;
    const byRole = new Map(parsed.map((r) => [r.role, r]));
    return defaults.map((def) => {
      const saved = byRole.get(def.role);
      if (!saved) return def;
      const cleanModules = normalizeModulesList(saved.modules, def.modules);
      return {
        ...def,
        active: typeof saved.active === 'boolean' ? saved.active : def.active,
        modules: cleanModules,
        capabilities: {
          ...def.capabilities,
          ...(saved.capabilities && typeof saved.capabilities === 'object' ? saved.capabilities : {}),
        },
        passwordHash: saved.passwordHash,
        passwordCustomized: Boolean(saved.passwordCustomized),
        ...(saved.roleUsername ? { roleUsername: saved.roleUsername } : {}),
        updatedAt: saved.updatedAt,
        updatedBy: saved.updatedBy,
      };
    });
  } catch {
    return defaults;
  }
}

function saveRolePermissionsStore(items: StoredRolePermission[]): void {
  ensureDataDir();
  fs.writeFileSync(ROLE_PERMS_FILE, JSON.stringify(items, null, 2), { mode: 0o600 });
}

function sanitizeRolePermissionDto(rp: StoredRolePermission) {
  return {
    id: rp.id,
    role: rp.role,
    label: rp.label,
    amharicLabel: rp.amharicLabel,
    active: rp.active,
    modules: rp.modules,
    capabilities: rp.capabilities,
    passwordCustomized: Boolean(rp.passwordCustomized),
    ...(rp.roleUsername ? { roleUsername: rp.roleUsername } : {}),
    updatedAt: rp.updatedAt,
    updatedBy: rp.updatedBy,
  };
}

function sanitizePublicUser(u: StoredAuthUser, overrideMustChange?: boolean) {
  const customMods = Array.isArray(u.customModules)
    ? normalizeModulesList(u.customModules, DEFAULT_ROLE_META[u.role]?.modules ?? ['owner_manager'])
    : undefined;
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    amharicName: u.amharicName,
    email: u.email,
    phone: u.phone,
    role: u.role,
    active: u.active,
    mustChangePassword:
      overrideMustChange !== undefined ? overrideMustChange : Boolean(u.mustChangePassword),
    ...(customMods ? { customModules: customMods } : {}),
    ...(u.customPermissions ? { customPermissions: u.customPermissions } : {}),
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function sanitizeAdminUser(u: StoredAuthUser) {
  return {
    ...sanitizePublicUser(u),
    ...(u.pinCode ? { pinCode: u.pinCode } : {}),
  };
}

function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 12,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (!parsed.username || !VALID_ROLES.has(parsed.role)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(req: Request): Record<string, string> {
  const raw = String(req.headers.cookie || '');
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return req.secure || forwardedProto === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${12 * 60 * 60}`,
    ...(isHttps ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    ...(isHttps ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function hasValidCookieCsrf(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if (String(req.headers['x-requested-with'] || '').trim() === 'XMLHttpRequest') return true;
  const origin = String(req.headers.origin || '').trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!origin || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

async function verifyFirebaseSession(idToken: string): Promise<SessionPayload | null> {
  const apiKey = (FIREBASE_PUBLIC_CONFIG.apiKey || '').trim();
  if (!apiKey || !idToken) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
        disabled?: boolean;
      }>;
    };
    const fbUser = data.users?.[0];
    if (!fbUser || fbUser.disabled || !fbUser.emailVerified || !fbUser.email) return null;

    const emailLower = fbUser.email.trim().toLowerCase();
    const store = loadAuthStore();
    const matched = store.users.find((u) => u.email.trim().toLowerCase() === emailLower);
    const isBootOwner = emailLower === 'misganalead28@gmail.com';
    if (!isBootOwner && (!matched || !matched.active)) {
      return null;
    }

    const role: ServerRole = isBootOwner ? 'owner' : matched!.role;
    const ownerRecord = store.users.find((u) => u.role === 'owner');
    const resolvedUser = matched ?? (isBootOwner ? ownerRecord : undefined);

    return {
      userId: resolvedUser?.id ?? fbUser.localId ?? 'usr-owner',
      username: resolvedUser?.username ?? (isBootOwner ? 'owner' : emailLower),
      role,
      name: resolvedUser?.name ?? fbUser.displayName ?? fbUser.email,
      amharicName: resolvedUser?.amharicName ?? fbUser.displayName ?? 'ባለቤት',
      email: emailLower,
      exp: Date.now() + 60 * 60 * 1000,
    };
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  authSession?: SessionPayload;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = String(req.headers.authorization || '');
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const firebaseMatch = authHeader.match(/^Firebase\s+(.+)$/i);

  let session: SessionPayload | null = null;
  let usedCookie = false;

  if (bearerMatch) {
    session = verifySessionToken(bearerMatch[1].trim());
  } else if (firebaseMatch) {
    session = await verifyFirebaseSession(firebaseMatch[1].trim());
  } else {
    const cookies = parseCookies(req);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    if (cookieToken) {
      if (!hasValidCookieCsrf(req)) {
        res.status(403).json({ error: 'Cross-site request validation failed.' });
        return;
      }
      session = verifySessionToken(cookieToken);
      usedCookie = Boolean(session);
    }
  }

  if (!session) {
    if (usedCookie) clearSessionCookie(req, res);
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const store = loadAuthStore();
  const matchedUser = store.users.find((u) => u.id === session!.userId);
  const rolePerms = loadRolePermissionsStore();
  const rolePerm = rolePerms.find((rp) => rp.role === (matchedUser?.role ?? session!.role));

  if (matchedUser && !matchedUser.active) {
    if (usedCookie) clearSessionCookie(req, res);
    res.status(403).json({
      error: 'ይህ ክፍል/ተጠቃሚ ታግዷል። / Access for this role or account is currently disabled.',
    });
    return;
  }
  if (rolePerm && rolePerm.active === false && (matchedUser?.role ?? session.role) !== 'owner') {
    if (usedCookie) clearSessionCookie(req, res);
    res.status(403).json({
      error: 'ይህ ክፍል/ተጠቃሚ ታግዷል። / Access for this role or account is currently disabled.',
    });
    return;
  }

  if (matchedUser) {
    session = {
      ...session,
      username: matchedUser.username,
      role: matchedUser.role,
      name: matchedUser.name,
      amharicName: matchedUser.amharicName,
      email: matchedUser.email,
    };
  }

  req.authSession = session;
  next();
}

function isAdminOrManager(role: ServerRole): boolean {
  return role === 'owner' || role === 'manager' || role === 'itadmin';
}

function isSystemAdmin(role: ServerRole): boolean {
  return role === 'owner' || role === 'manager' || role === 'audit' || role === 'itadmin';
}

function normalizeUsername(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 60);
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || '').trim();
}

function loadOpsState(): Record<string, unknown> | null {
  ensureDataDir();
  if (!fs.existsSync(OPS_FILE)) return null;
  try {
    const raw = fs.readFileSync(OPS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function saveOpsState(state: Record<string, unknown>): void {
  ensureDataDir();
  fs.writeFileSync(OPS_FILE, JSON.stringify(state), { mode: 0o600 });
}

function isExcludedPublicMenuItem(name: string, amharicName = '', category = ''): boolean {
  const en = name.trim().toLowerCase();
  const am = amharicName.trim().toLowerCase();
  const cat = category.trim().toLowerCase();
  const combined = `${en} ${am} ${cat}`;
  if (
    /\btea\b/.test(combined) ||
    combined.includes('spiced tea') ||
    combined.includes('green tea') ||
    combined.includes('ሻይ') ||
    combined.includes('espresso') ||
    combined.includes('ኤስፕሬሶ') ||
    combined.includes('cappuccino') ||
    combined.includes('latte') ||
    combined.includes('macchiato') ||
    combined.includes('ማኪያቶ') ||
    combined.includes('hot chocolate') ||
    combined.includes('chocolate drink') ||
    combined.includes('cocoa') ||
    combined.includes('ቸኮሌት') ||
    combined.includes('juice') ||
    combined.includes('spris') ||
    combined.includes('ጁስ') ||
    combined.includes('ስፕሪስ') ||
    combined.includes('whisky') ||
    combined.includes('whiskey') ||
    combined.includes('johnnie') ||
    combined.includes('chivas') ||
    combined.includes('jack daniel') ||
    combined.includes('jameson') ||
    combined.includes('ballantine') ||
    combined.includes('glenfiddich') ||
    combined.includes('scotch') ||
    combined.includes('bourbon') ||
    combined.includes('absolut') ||
    combined.includes('ውስኪ')
  ) {
    return true;
  }
  if (
    en === 'milk' ||
    am === 'ወተት' ||
    combined.includes('milk only') ||
    combined.includes('plain milk') ||
    combined.includes('fresh milk') ||
    combined.includes('hot milk') ||
    combined.includes('warm milk') ||
    combined.includes('coffee with milk') ||
    combined.includes('ቡና በወተት') ||
    combined.includes('ትኩስ ወተት')
  ) {
    return true;
  }
  return false;
}

function normalizePublicCategory(rawCategory: string, name: string, station: string): string {
  const cat = rawCategory.trim().toLowerCase();
  const title = name.trim().toLowerCase();
  if (
    cat === 'beers' ||
    cat === 'beer' ||
    title.includes('beer') ||
    title.includes('ቢራ') ||
    title.includes('st. george') ||
    title.includes('castel') ||
    title.includes('habesha') ||
    title.includes('walia') ||
    title.includes('bedele') ||
    title.includes('dashen') ||
    title.includes('harar') ||
    title.includes('meta') ||
    title.includes('raya') ||
    title.includes('zebidar') ||
    title.includes('doppel') ||
    title.includes("sen'q") ||
    title.includes('heineken') ||
    title.includes('amber')
  ) {
    return 'Beers';
  }
  if (
    cat === 'spirits & wines' ||
    cat.includes('wine') ||
    cat.includes('spirit') ||
    cat.includes('whisky') ||
    title.includes('wine') ||
    title.includes('ወይን') ||
    title.includes('whisky') ||
    title.includes('johnnie') ||
    title.includes('chivas') ||
    title.includes('jack daniel') ||
    title.includes('jameson') ||
    title.includes('absolut') ||
    title.includes('gin') ||
    title.includes('vodka') ||
    title.includes('gouder') ||
    title.includes('awash') ||
    title.includes('acacia') ||
    title.includes('rift valley')
  ) {
    return 'Spirits & Wines';
  }
  if (
    cat === 'coffee only' ||
    cat.includes('coffee') ||
    title.includes('coffee') ||
    title.includes('bunna') ||
    title.includes('buna') ||
    title.includes('ቡና') ||
    title.includes('macchiato') ||
    title.includes('ማኪያቶ') ||
    title.includes('espresso') ||
    title.includes('ኤስፕሬሶ')
  ) {
    return 'Coffee Only';
  }
  if (
    cat === 'soft drinks & water' ||
    cat.includes('soft') ||
    cat.includes('water') ||
    title.includes('water') ||
    title.includes('ውሃ') ||
    title.includes('ambo') ||
    title.includes('coca') ||
    title.includes('fanta') ||
    title.includes('sprite') ||
    title.includes('pepsi') ||
    title.includes('mirinda') ||
    title.includes('7up') ||
    title.includes('soda') ||
    title.includes('ለስላሳ')
  ) {
    return 'Soft Drinks & Water';
  }
  if (cat === 'beer & spirits') return 'Beers';
  if (station === 'bar') return 'Soft Drinks & Water';
  if (
    cat === 'non-fasting & meat dishes' ||
    cat.includes('non-fasting') ||
    cat.includes('meat') ||
    cat.includes('ፍስክ') ||
    cat.includes('ስጋ') ||
    title.includes('bozena') ||
    title.includes('ቦዘና') ||
    title.includes('tibs') ||
    title.includes('ጥብስ') ||
    title.includes('kitfo') ||
    title.includes('ክትፎ') ||
    title.includes('dulet') ||
    title.includes('ዱለት') ||
    title.includes('kurt') ||
    title.includes('tire siga') ||
    title.includes('ቁርጥ') ||
    title.includes('ጥሬ ስጋ') ||
    title.includes('fish') ||
    title.includes('tilapia') ||
    title.includes('አሳ') ||
    title.includes('chicken') ||
    title.includes('doro') ||
    title.includes('ዶሮ') ||
    title.includes('egg') ||
    title.includes('እንቁላል') ||
    title.includes('club sandwich') ||
    title.includes('ክለብ ሳንድዊች')
  ) {
    return 'Non-Fasting & Meat Dishes';
  }
  if (
    cat === 'fasting dishes' ||
    cat.includes('fasting') ||
    cat.includes('ፆም') ||
    cat.includes('ጾም') ||
    title.includes('fasting') ||
    title.includes('ፆም') ||
    title.includes('ጾም') ||
    title.includes('beyaynetu') ||
    title.includes('በያይነቱ') ||
    title.includes('shiro') ||
    title.includes('ሽሮ') ||
    title.includes('tegamino') ||
    title.includes('ተጋሚኖ') ||
    title.includes('misir') ||
    title.includes('ምስር') ||
    title.includes('kik') ||
    title.includes('ክክ') ||
    title.includes('gomen') ||
    title.includes('ጎመን') ||
    title.includes('pasta') ||
    title.includes('macaroni') ||
    title.includes('ፓስታ') ||
    title.includes('ማካሮኒ')
  ) {
    return 'Fasting Dishes';
  }
  return 'Non-Fasting & Meat Dishes';
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/public/menu', (_req, res) => {
    const state = loadOpsState();
    const rawItems = Array.isArray(state?.menuItems) ? state.menuItems : [];
    const todayISO = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
    const items = rawItems
      .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
      .filter(
        (item) =>
          !isExcludedPublicMenuItem(
            String(item.name ?? ''),
            String(item.amharicName ?? ''),
            String(item.category ?? '')
          )
      )
      .map((item) => {
        const name = String(item.name ?? 'Menu Item');
        const station =
          item.station === 'bar'
            ? 'bar'
            : item.station === 'jebena_buna'
            ? 'jebena_buna'
            : 'kitchen';
        const category = normalizePublicCategory(String(item.category ?? ''), name, station);
        const unavailableDate =
          typeof item.unavailableDate === 'string' ? item.unavailableDate : undefined;
        const unavailableToday = unavailableDate === todayISO || !Boolean(item.available);
        return {
          id: String(item.id ?? ''),
          code: String(item.code ?? ''),
          name,
          amharicName: String(item.amharicName ?? name),
          category,
          station: category === 'Coffee Only' ? 'jebena_buna' : station,
          price: Math.max(0, Number(item.price) || 0),
          available: !unavailableToday,
          unavailableToday,
          ...(unavailableDate ? { unavailableDate } : {}),
        };
      });

    res.json({
      items,
      updatedAt: new Date().toISOString(),
    });
  });

  app.get('/api/auth/status', (_req, res) => {
    const store = loadAuthStore();
    const hasEnvAdminPassword = getEnvAdminPassword().length > 0;
    res.json({
      needsAdminSetup: false,
      hasEnvAdminPassword,
      userCount: store.users.length,
    });
  });

  app.get('/api/auth/login-options', (_req, res) => {
    const store = loadAuthStore();
    const rolePerms = loadRolePermissionsStore();
    const rolePermMap = new Map(rolePerms.map((rp) => [rp.role, rp]));

    const activeUsers = store.users.filter((u) => {
      if (!u.active) return false;
      if (u.role === 'audit' || u.role === 'itadmin') return false;
      const rp = rolePermMap.get(u.role);
      return rp ? rp.active !== false : true;
    });

    const rolesWithUsers = new Set(activeUsers.map((u) => u.role));
    const options = activeUsers.map((u) => {
      const meta = DEFAULT_ROLE_META[u.role];
      const rp = rolePermMap.get(u.role);
      const needsChange =
        Boolean(u.mustChangePassword) ||
        (!rp?.passwordCustomized && u.mustChangePassword !== false);
      return {
        id: u.id,
        username: u.username,
        name: u.name,
        amharicName: u.amharicName || u.name,
        role: u.role,
        roleLabel: rp?.label || meta.label,
        roleAmharicLabel: rp?.amharicLabel || meta.amharicLabel,
        requiresPasswordChange: needsChange,
      };
    });

    for (const r of ACTIVE_LOGIN_ROLES) {
      if (rolesWithUsers.has(r)) continue;
      const rp = rolePermMap.get(r);
      if (rp && rp.active === false) continue;
      const meta = DEFAULT_ROLE_META[r];
      options.push({
        id: `usr-${r}`,
        username: rp?.roleUsername || meta.defaultUsername,
        name: rp?.label || meta.label,
        amharicName: rp?.amharicLabel || meta.amharicLabel,
        role: r,
        roleLabel: rp?.label || meta.label,
        roleAmharicLabel: rp?.amharicLabel || meta.amharicLabel,
        requiresPasswordChange: !rp?.passwordCustomized,
      });
    }

    const roleOrder = new Map(ACTIVE_LOGIN_ROLES.map((r, i) => [r, i]));
    options.sort((a, b) => {
      const ra = roleOrder.get(a.role) ?? 99;
      const rb = roleOrder.get(b.role) ?? 99;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });

    res.json({ options });
  });

  app.post('/api/auth/setup-admin', (req, res) => {
    const store = loadAuthStore();
    const envPass = getEnvAdminPassword();
    if (envPass || store.adminClaimed) {
      res.status(409).json({ error: 'Administrator password has already been configured.' });
      return;
    }

    const username = normalizeUsername(req.body?.username || 'owner') || 'owner';
    const password = String(req.body?.password ?? '');
    const fullName = String(req.body?.name ?? 'System Administrator').trim() || 'System Administrator';
    const amharicName = String(req.body?.amharicName ?? 'የስርዓት አስተዳዳሪ').trim() || 'የስርዓት አስተዳዳሪ';
    const staffPassword = String(req.body?.staffPassword ?? '');
    const createStarterStaff = Boolean(req.body?.createStarterStaff);

    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Owner password must be between 4 and 128 characters.' });
      return;
    }
    if (createStarterStaff && staffPassword.trim() && (staffPassword.trim().length < 4 || staffPassword.trim().length > 128)) {
      res.status(400).json({ error: 'Starter staff password must be at least 4 characters.' });
      return;
    }

    const now = new Date().toISOString();
    const adminUser: StoredAuthUser = {
      id: 'usr-owner',
      username,
      name: fullName,
      amharicName,
      email: 'misganalead28@gmail.com',
      phone: '+251 916 821 004',
      role: 'owner',
      active: true,
      mustChangePassword: password.trim() === '1234',
      passwordHash: hashPassword(password),
      createdAt: now,
      updatedAt: now,
    };

    const users: StoredAuthUser[] = [adminUser];

    saveAuthStore({ adminClaimed: true, users });

    const token = signSessionToken({
      userId: adminUser.id,
      username: adminUser.username,
      role: adminUser.role,
      name: adminUser.name,
      amharicName: adminUser.amharicName,
      email: adminUser.email,
    });
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      requiresPasswordChange: Boolean(adminUser.mustChangePassword),
      user: sanitizePublicUser(adminUser),
      rolePermissions: loadRolePermissionsStore().map(sanitizeRolePermissionDto),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const rawUsername = String(req.body?.username ?? '').trim();
    const username = normalizeUsername(rawUsername);
    const email = rawUsername.toLowerCase();
    const password = String(req.body?.password ?? '').trim();

    if (!username || !password) {
      res.status(400).json({
        error: 'እባክዎ የተጠቃሚ ስም እና የይለፍ ቃል ያስገቡ። / Username and password are required.',
      });
      return;
    }

    const store = loadAuthStore();
    const rolePerms = loadRolePermissionsStore();
    const rolePermMap = new Map(rolePerms.map((rp) => [rp.role, rp]));
    const isRoleEnabled = (role: ServerRole): boolean => {
      const rp = rolePermMap.get(role);
      return rp ? rp.active !== false : true;
    };

    const buildSyntheticUser = (role: ServerRole, passToHash: string): StoredAuthUser => {
      const meta = DEFAULT_ROLE_META[role];
      const rp = rolePermMap.get(role);
      const roleUsername = rp?.roleUsername || meta.defaultUsername;
      const now = new Date().toISOString();
      return {
        id: `usr-${role}`,
        username: roleUsername,
        name: rp?.label || meta.label,
        amharicName: rp?.amharicLabel || meta.amharicLabel,
        email:
          role === 'owner'
            ? 'misganalead28@gmail.com'
            : `${roleUsername}@sidamarediethotel.et`,
        phone: '+251 916 821 004',
        role,
        active: true,
        mustChangePassword: passToHash === '1234',
        passwordHash: hashPassword(passToHash),
        createdAt: now,
        updatedAt: now,
      };
    };

    const envAdminPass = getEnvAdminPassword();
    const storedOwner = store.users.find((u) => u.role === 'owner');

    let matchedUser: StoredAuthUser | null = null;
    let sawDisabledMatch = false;

    const tryEnvAdminMatch = (): StoredAuthUser | null => {
      if (!envAdminPass) return null;
      const a = Buffer.from(password, 'utf8');
      const b = Buffer.from(envAdminPass, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return {
          ...(storedOwner ?? buildSyntheticUser('owner', envAdminPass)),
          name: storedOwner?.name || 'Kidist Zenebe',
          amharicName: storedOwner?.amharicName || 'ቅድስት ዘነበ',
          email: storedOwner?.email || 'misganalead28@gmail.com',
        };
      }
      return null;
    };

    if (username === 'hotel') {
      // 1. Live customized / registered user accounts whose passwordHash matches
      const userMatches = store.users.filter((u) => {
        const rp = rolePermMap.get(u.role);
        const matchesHash = verifyPassword(password, u.passwordHash);
        const matchesUnchangedDefault =
          !rp?.passwordCustomized && u.mustChangePassword === true && password === '1234';
        return matchesHash || matchesUnchangedDefault;
      });
      const enabledUserMatch = userMatches.find((u) => u.active && isRoleEnabled(u.role));
      if (enabledUserMatch) {
        matchedUser = enabledUserMatch;
      } else if (userMatches.length > 0) {
        sawDisabledMatch = true;
      }

      // 2. Role-level customized passwords (role-permissions.json)
      if (!matchedUser) {
        const matchedRoles = rolePerms.filter(
          (rp) => rp.passwordHash && verifyPassword(password, rp.passwordHash)
        );
        for (const rp of matchedRoles) {
          if (!rp.active) {
            sawDisabledMatch = true;
            continue;
          }
          const existingForRole =
            store.users.find((u) => u.role === rp.role && u.active) ??
            store.users.find((u) => u.role === rp.role);
          if (existingForRole && !existingForRole.active) {
            sawDisabledMatch = true;
            continue;
          }
          if (existingForRole) {
            matchedUser = existingForRole;
            break;
          }
          if (ACTIVE_LOGIN_ROLES.includes(rp.role)) {
            matchedUser = buildSyntheticUser(rp.role, password);
            break;
          }
        }
      }

      // 3. Env admin password
      if (!matchedUser) {
        const envMatched = tryEnvAdminMatch();
        if (envMatched) {
          if (!isRoleEnabled('owner') || !envMatched.active) {
            sawDisabledMatch = true;
          } else {
            matchedUser = envMatched;
          }
        }
      }

      // 4. Default role password fallback when Owner/Manager is not customized yet
      if (!matchedUser && !sawDisabledMatch) {
        for (const r of BOOTSTRAP_LOGIN_ROLES) {
          if (password !== SERVER_DEFAULT_ROLE_PASSWORDS[r]) continue;
          const rp = rolePermMap.get(r);
          const hasUsersForRole = store.users.some((u) => u.role === r);
          if (rp?.passwordCustomized || hasUsersForRole) {
            continue;
          }
          if (!isRoleEnabled(r)) {
            sawDisabledMatch = true;
            break;
          }
          matchedUser = buildSyntheticUser(r, password);
          break;
        }
      }
    } else {
      // Custom username or role username selected from LOV
      if (
        envAdminPass &&
        (username === 'owner' ||
          (storedOwner && username === storedOwner.username) ||
          email === 'misganalead28@gmail.com')
      ) {
        const envMatched = tryEnvAdminMatch();
        if (envMatched) {
          if (!isRoleEnabled('owner') || !envMatched.active) {
            sawDisabledMatch = true;
          } else {
            matchedUser = envMatched;
          }
        }
      }

      if (!matchedUser && !sawDisabledMatch) {
        const usernameAliases = new Set<string>([username]);
        if (username === 'store') usernameAliases.add('storekeeper');
        if (username === 'storekeeper') usernameAliases.add('store');
        if (username === 'bar') usernameAliases.add('barman');
        if (username === 'barman') usernameAliases.add('bar');
        if (username === 'admin') usernameAliases.add('audit');

        const candidates = store.users.filter(
          (u) => usernameAliases.has(u.username) || u.email.toLowerCase() === email
        );
        const allMatches = candidates.filter((u) => {
          const rp = rolePermMap.get(u.role);
          const hashOk = verifyPassword(password, u.passwordHash);
          const roleHashOk = Boolean(rp?.passwordHash) && verifyPassword(password, rp!.passwordHash!);
          const defaultUnchangedOk =
            !rp?.passwordCustomized && u.mustChangePassword === true && password === '1234';
          return hashOk || roleHashOk || defaultUnchangedOk;
        });
        const activeMatches = allMatches.filter((u) => u.active && isRoleEnabled(u.role));
        if (activeMatches.length > 0) {
          matchedUser = activeMatches[0];
        } else if (allMatches.length > 0) {
          sawDisabledMatch = true;
        } else {
          const aliasToRole: Record<string, ServerRole> = {
            owner: 'owner',
            manager: 'manager',
            cashier: 'cashier',
            storekeeper: 'storekeeper',
            store: 'storekeeper',
            barman: 'barman',
            bar: 'barman',
            kitchen: 'kitchen',
            jebena: 'kitchen',
            jebenabuna: 'kitchen',
            finance: 'finance',
            waiter: 'waiter',
          };
          const customRoleMatch = rolePerms.find(
            (rp) => rp.roleUsername && normalizeUsername(rp.roleUsername) === username
          );
          const mappedRole: ServerRole | undefined =
            customRoleMatch?.role ?? aliasToRole[username];
          if (mappedRole) {
            const rp = rolePermMap.get(mappedRole);
            const activeUsersForRole = store.users.filter((u) => u.role === mappedRole && u.active);
            const hasUsersForRole = store.users.some((u) => u.role === mappedRole);
            const matchesCustomRole =
              Boolean(rp?.passwordHash) && verifyPassword(password, rp!.passwordHash!);
            const matchesDefaultRole =
              !rp?.passwordCustomized &&
              !hasUsersForRole &&
              password === SERVER_DEFAULT_ROLE_PASSWORDS[mappedRole];
            if (matchesCustomRole || matchesDefaultRole) {
              if (!isRoleEnabled(mappedRole)) {
                sawDisabledMatch = true;
              } else {
                const existing =
                  activeUsersForRole[0] ?? store.users.find((u) => u.role === mappedRole);
                if (existing && !existing.active && activeUsersForRole.length === 0) {
                  sawDisabledMatch = true;
                } else {
                  matchedUser = existing ?? buildSyntheticUser(mappedRole, password);
                }
              }
            }
          }
        }
      }
    }

    if (sawDisabledMatch && !matchedUser) {
      res.status(403).json({
        error: 'ይህ ክፍል/ተጠቃሚ ታግዷል። / Access for this role or account is currently disabled.',
      });
      return;
    }

    if (!matchedUser) {
      res.status(401).json({
        error: 'የተሳሳተ የተጠቃሚ ስም ወይም የይለፍ ቃል። / Invalid username or password.',
      });
      return;
    }

    const rpMatched = rolePermMap.get(matchedUser.role);
    const requiresPasswordChange =
      password === '1234' ||
      Boolean(matchedUser.mustChangePassword) ||
      verifyPassword('1234', matchedUser.passwordHash) ||
      Boolean(!rpMatched?.passwordCustomized && matchedUser.mustChangePassword !== false);

    const token = signSessionToken({
      userId: matchedUser.id,
      username: matchedUser.username,
      role: matchedUser.role,
      name: matchedUser.name,
      amharicName: matchedUser.amharicName,
      email: matchedUser.email,
    });
    setSessionCookie(req, res, token);

    res.json({
      token,
      requiresPasswordChange,
      user: sanitizePublicUser(matchedUser, requiresPasswordChange),
      rolePermissions: rolePerms.map(sanitizeRolePermissionDto),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const store = loadAuthStore();
    const rolePerms = loadRolePermissionsStore();
    const user = store.users.find((u) => u.id === req.authSession?.userId);
    if (user && !user.active) {
      res.status(403).json({ error: 'Account disabled' });
      return;
    }
    const rp = rolePerms.find((r) => r.role === (user?.role ?? req.authSession!.role));
    const requiresPasswordChange = user
      ? Boolean(user.mustChangePassword) || verifyPassword('1234', user.passwordHash)
      : !rp?.passwordCustomized;

    const publicUser = user
      ? sanitizePublicUser(user, requiresPasswordChange)
      : {
          id: req.authSession!.userId,
          username: req.authSession!.username,
          name: req.authSession!.name,
          amharicName: req.authSession!.amharicName,
          email: req.authSession!.email,
          phone: '',
          role: req.authSession!.role,
          active: true,
          mustChangePassword: requiresPasswordChange,
        };
    const refreshedToken = signSessionToken({
      userId: publicUser.id,
      username: publicUser.username,
      role: publicUser.role,
      name: publicUser.name,
      amharicName: publicUser.amharicName,
      email: publicUser.email,
    });
    res.json({
      token: refreshedToken,
      requiresPasswordChange,
      user: publicUser,
      rolePermissions: rolePerms.map(sanitizeRolePermissionDto),
    });
  });

  app.post('/api/auth/verify-override', requireAuth, (req: AuthedRequest, res) => {
    const username = normalizeUsername(req.body?.username);
    const password = String(req.body?.password ?? '');
    if (!username || !password) {
      res.status(400).json({ error: 'Manager/Admin username and password are required.' });
      return;
    }

    const envAdminPass = getEnvAdminPassword();
    if (envAdminPass && (username === 'admin' || username === 'owner')) {
      const a = Buffer.from(password, 'utf8');
      const b = Buffer.from(envAdminPass, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        res.json({ approved: true, approverName: 'Administrator', approverRole: 'owner' });
        return;
      }
    }

    const store = loadAuthStore();
    const approver = store.users.find(
      (u) => u.username === username && u.active && isAdminOrManager(u.role)
    );
    if (!approver || !verifyPassword(password, approver.passwordHash)) {
      res.status(403).json({ error: 'Invalid Manager/Admin approval credentials.' });
      return;
    }

    res.json({
      approved: true,
      approverName: approver.name,
      approverRole: approver.role,
    });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const currentPassword = String(req.body?.currentPassword ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '').trim();
    const firstLoginSetup = Boolean(req.body?.firstLoginSetup);
    if (newPassword.length < 4 || newPassword.length > 128) {
      res.status(400).json({ error: 'አዲሱ የይለፍ ቃል ቢያንስ 4 ፊደላት/ቁጥሮች መሆን አለበት። / New password must be 4 to 128 characters.' });
      return;
    }
    if (newPassword === '1234') {
      res.status(400).json({
        error: 'እባክዎ ከ1234 የተለየ የግል የይለፍ ቃል ይምረጡ። / Please choose a personal password other than the default 1234.',
      });
      return;
    }

    const store = loadAuthStore();
    const rolePerms = loadRolePermissionsStore();
    const session = req.authSession!;
    let idx = store.users.findIndex((u) => u.id === session.userId);
    const now = new Date().toISOString();

    if (idx < 0) {
      const role = session.role;
      const meta = DEFAULT_ROLE_META[role];
      const rp = rolePerms.find((r) => r.role === role);
      const validSyntheticCur =
        (rp?.passwordHash ? verifyPassword(currentPassword, rp.passwordHash) : false) ||
        (!rp?.passwordCustomized && (currentPassword === '1234' || firstLoginSetup));
      if (!validSyntheticCur) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      const createdUser: StoredAuthUser = {
        id: session.userId,
        username: session.username || meta.defaultUsername,
        name: session.name || meta.defaultName,
        amharicName: session.amharicName || meta.defaultAmharicName,
        email: session.email || `${meta.defaultUsername}@sidamarediethotel.et`,
        phone: '+251 916 821 004',
        role,
        active: true,
        mustChangePassword: false,
        passwordHash: hashPassword(newPassword),
        createdAt: now,
        updatedAt: now,
      };
      store.users.push(createdUser);
      idx = store.users.length - 1;
    } else {
      const user = store.users[idx];
      const rp = rolePerms.find((r) => r.role === user.role);
      const isForcedDefault =
        Boolean(user.mustChangePassword) ||
        verifyPassword('1234', user.passwordHash) ||
        Boolean(!rp?.passwordCustomized && user.mustChangePassword !== false);
      const curMatchesHash = currentPassword ? verifyPassword(currentPassword, user.passwordHash) : false;
      const curMatchesRoleHash =
        currentPassword && rp?.passwordHash ? verifyPassword(currentPassword, rp.passwordHash) : false;
      const forcedOk = firstLoginSetup && isForcedDefault && (!currentPassword || currentPassword === '1234');
      if (!curMatchesHash && !curMatchesRoleHash && !forcedOk) {
        res.status(401).json({ error: 'የአሁኑ የይለፍ ቃል ትክክል አይደለም። / Current password is incorrect.' });
        return;
      }
      store.users[idx] = {
        ...user,
        mustChangePassword: false,
        passwordHash: hashPassword(newPassword),
        updatedAt: now,
      };
    }

    store.adminClaimed = true;
    saveAuthStore(store);

    const updatedUser = store.users[idx];
    const rpIdx = rolePerms.findIndex((r) => r.role === updatedUser.role);
    const sameRoleCount = store.users.filter((u) => u.role === updatedUser.role && u.active).length;
    if (
      rpIdx >= 0 &&
      (updatedUser.username === DEFAULT_ROLE_META[updatedUser.role].defaultUsername || sameRoleCount <= 1)
    ) {
      rolePerms[rpIdx] = {
        ...rolePerms[rpIdx],
        passwordHash: updatedUser.passwordHash,
        passwordCustomized: true,
        updatedAt: now,
        updatedBy: updatedUser.name,
      };
      saveRolePermissionsStore(rolePerms);
    }

    res.json({
      ok: true,
      requiresPasswordChange: false,
      user: sanitizePublicUser(updatedUser, false),
      rolePermissions: rolePerms.map(sanitizeRolePermissionDto),
    });
  });

  app.get('/api/auth/role-permissions', requireAuth, (_req, res) => {
    const rolePerms = loadRolePermissionsStore();
    res.json({ rolePermissions: rolePerms.map(sanitizeRolePermissionDto) });
  });

  app.put('/api/auth/role-permissions', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authSession || !isSystemAdmin(req.authSession.role)) {
      res.status(403).json({
        error: 'Only Owner, Manager, or Administration can update user rights and role passwords.',
      });
      return;
    }
    const targetRole = String(req.body?.role ?? '') as ServerRole;
    if (!VALID_ROLES.has(targetRole)) {
      res.status(400).json({ error: 'Invalid role selected.' });
      return;
    }
    if (req.authSession.role !== 'owner' && (targetRole === 'owner' || targetRole === 'itadmin')) {
      res.status(403).json({ error: 'Only Owner can modify Owner or System Admin permissions.' });
      return;
    }
    if (targetRole === 'owner' && req.body?.active === false) {
      res.status(400).json({ error: 'The Owner role cannot be disabled.' });
      return;
    }

    const rolePerms = loadRolePermissionsStore();
    const idx = rolePerms.findIndex((rp) => rp.role === targetRole);
    if (idx < 0) {
      res.status(404).json({ error: 'Role configuration not found.' });
      return;
    }

    const current = rolePerms[idx];
    const nextActive = typeof req.body?.active === 'boolean' ? req.body.active : current.active;
    const rawModules = Array.isArray(req.body?.modules) ? req.body.modules : current.modules;
    const nextModules = normalizeModulesList(rawModules, current.modules);
    if (nextActive && nextModules.length === 0) {
      res.status(400).json({ error: 'Select at least one accessible module for an active role.' });
      return;
    }

    const nextCaps: Record<string, boolean> = { ...current.capabilities };
    if (req.body?.capabilities && typeof req.body.capabilities === 'object') {
      for (const [k, v] of Object.entries(req.body.capabilities as Record<string, unknown>)) {
        if (typeof v === 'boolean' && k in nextCaps) {
          nextCaps[k] = v;
        }
      }
    }

    const rawNewPass = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
    const resetToDefault = Boolean(req.body?.resetToDefault);
    const hasRoleUsername = typeof req.body?.roleUsername === 'string' && req.body.roleUsername.trim().length > 0;
    const requestedRoleUsername = hasRoleUsername
      ? normalizeUsername(req.body.roleUsername)
      : '';

    if (hasRoleUsername && requestedRoleUsername.length < 2) {
      res.status(400).json({ error: 'Role username must be at least 2 letters or numbers.' });
      return;
    }

    let nextPassHash = current.passwordHash;
    let nextCustomized = Boolean(current.passwordCustomized);
    const meta = DEFAULT_ROLE_META[targetRole];
    const store = loadAuthStore();
    const now = new Date().toISOString();

    if (resetToDefault) {
      const defaultUsername = meta.defaultUsername;
      const defaultPass = '1234';
      if (store.users.some((u) => u.role !== targetRole && u.username === defaultUsername)) {
        res.status(409).json({
          error: `Default username "${defaultUsername}" is currently used by another role account.`,
        });
        return;
      }
      nextPassHash = undefined;
      nextCustomized = false;
      const resetHash = hashPassword(defaultPass);
      let updatedPrimary = false;
      store.users = store.users.map((u) => {
        if (u.role === targetRole) {
          if (!updatedPrimary) {
            updatedPrimary = true;
            return {
              ...u,
              username: defaultUsername,
              mustChangePassword: true,
              passwordHash: resetHash,
              active: true,
              updatedAt: now,
            };
          }
          return { ...u, mustChangePassword: true, passwordHash: resetHash, updatedAt: now };
        }
        return u;
      });
      if (!updatedPrimary && ACTIVE_LOGIN_ROLES.includes(targetRole)) {
        store.users.push({
          id: `usr-${targetRole}`,
          username: defaultUsername,
          name: meta.label,
          amharicName: meta.amharicLabel,
          email:
            targetRole === 'owner'
              ? 'misganalead28@gmail.com'
              : `${defaultUsername}@sidamarediethotel.et`,
          phone: '+251 916 821 004',
          role: targetRole,
          active: true,
          mustChangePassword: true,
          passwordHash: resetHash,
          createdAt: now,
          updatedAt: now,
        });
      }
      store.adminClaimed = true;
      saveAuthStore(store);
    } else {
      if (
        hasRoleUsername &&
        store.users.some((u) => u.role !== targetRole && u.username === requestedRoleUsername)
      ) {
        res.status(409).json({
          error: `Username "${requestedRoleUsername}" is already used by another account.`,
        });
        return;
      }

      if (rawNewPass.length > 0) {
        if (rawNewPass.length < 4 || rawNewPass.length > 128) {
          res.status(400).json({ error: 'Role password must be between 4 and 128 characters.' });
          return;
        }
        nextPassHash = hashPassword(rawNewPass);
        nextCustomized = rawNewPass !== '1234';
      }

      if (rawNewPass.length > 0 || hasRoleUsername) {
        const targetUsername = hasRoleUsername
          ? requestedRoleUsername
          : current.roleUsername || meta.defaultUsername;
        let updatedPrimary = false;
        store.users = store.users.map((u) => {
          if (u.role === targetRole) {
            const nextUser: StoredAuthUser = {
              ...u,
              ...(rawNewPass.length > 0 && nextPassHash
                ? { passwordHash: nextPassHash, mustChangePassword: rawNewPass === '1234' }
                : {}),
              ...(!updatedPrimary && hasRoleUsername ? { username: targetUsername } : {}),
              updatedAt: now,
            };
            updatedPrimary = true;
            return nextUser;
          }
          return u;
        });
        if (!updatedPrimary && ACTIVE_LOGIN_ROLES.includes(targetRole)) {
          const passToSet = rawNewPass || SERVER_DEFAULT_ROLE_PASSWORDS[targetRole];
          store.users.push({
            id: `usr-${targetRole}`,
            username: targetUsername,
            name: meta.label,
            amharicName: meta.amharicLabel,
            email:
              targetRole === 'owner'
                ? 'misganalead28@gmail.com'
                : `${targetUsername}@sidamarediethotel.et`,
            phone: '+251 916 821 004',
            role: targetRole,
            active: true,
            mustChangePassword: passToSet === '1234',
            passwordHash: nextPassHash ?? hashPassword(passToSet),
            createdAt: now,
            updatedAt: now,
          });
        }
        store.adminClaimed = true;
        saveAuthStore(store);
      }
    }

    const updatedRole: StoredRolePermission = {
      ...current,
      active: resetToDefault ? true : nextActive,
      modules: nextModules,
      capabilities: nextCaps,
      passwordCustomized: nextCustomized,
      roleUsername: resetToDefault
        ? meta.defaultUsername
        : hasRoleUsername
        ? requestedRoleUsername
        : current.roleUsername ?? meta.defaultUsername,
      updatedAt: now,
      updatedBy: req.authSession.name,
    };
    if (nextPassHash) {
      updatedRole.passwordHash = nextPassHash;
    } else {
      delete updatedRole.passwordHash;
    }

    rolePerms[idx] = updatedRole;
    saveRolePermissionsStore(rolePerms);

    const primaryRoleUser = store.users.find((u) => u.role === targetRole);
    res.json({
      rolePermission: sanitizeRolePermissionDto(updatedRole),
      rolePermissions: rolePerms.map(sanitizeRolePermissionDto),
      roleUsername: primaryRoleUser?.username ?? updatedRole.roleUsername ?? meta.defaultUsername,
      users: store.users.map((u) => sanitizePublicUser(u)),
    });
  });

  app.get('/api/auth/staff-directory', requireAuth, (_req, res) => {
    const store = loadAuthStore();
    res.json({ users: store.users.map((u) => sanitizePublicUser(u)) });
  });

  app.get('/api/auth/users', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authSession || !isSystemAdmin(req.authSession.role)) {
      res.status(403).json({ error: 'Only Owner, Manager, or Administration can list accounts.' });
      return;
    }
    const store = loadAuthStore();
    res.json({ users: store.users.map(sanitizeAdminUser) });
  });

  app.post('/api/auth/users', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authSession || !isSystemAdmin(req.authSession.role)) {
      res.status(403).json({ error: 'Only Owner, Manager, or Administration can create user credentials.' });
      return;
    }

    const username = normalizeUsername(req.body?.username);
    const rawPassword = req.body?.password !== undefined ? String(req.body.password).trim() : '';
    const password = rawPassword || '1234';
    const rawPin = req.body?.pinCode !== undefined ? String(req.body.pinCode).trim() : '';
    const name = String(req.body?.name ?? '').trim();
    const amharicName = String(req.body?.amharicName ?? name).trim();
    const email = String(req.body?.email ?? `${username}-${Date.now()}@sidamarediethotel.et`).trim().toLowerCase();
    const phone = String(req.body?.phone ?? '+251 916 000 000').trim();
    const role = String(req.body?.role ?? 'waiter') as ServerRole;
    const active = req.body?.active !== false;
    if (req.authSession.role !== 'owner' && (role === 'owner' || role === 'itadmin')) {
      res.status(403).json({ error: 'Only the Owner can create Owner or System Admin accounts.' });
      return;
    }

    if (!username || username.length < 2) {
      res.status(400).json({ error: 'Username must be at least 2 characters (letters/numbers).' });
      return;
    }
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 4 and 128 characters.' });
      return;
    }
    if (rawPin && !/^\d{4,6}$/.test(rawPin)) {
      res.status(400).json({ error: 'Staff PIN must be 4 to 6 digits.' });
      return;
    }
    if (!name) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    if (!VALID_ROLES.has(role)) {
      res.status(400).json({ error: 'Invalid role selected.' });
      return;
    }

    const store = loadAuthStore();
    if (store.users.some((u) => u.username === username)) {
      res.status(409).json({ error: `Username "${username}" already exists.` });
      return;
    }

    const customModules = Array.isArray(req.body?.customModules)
      ? normalizeModulesList(req.body.customModules, DEFAULT_ROLE_META[role].modules)
      : undefined;
    const customPermissions =
      req.body?.customPermissions && typeof req.body.customPermissions === 'object'
        ? (req.body.customPermissions as Record<string, boolean>)
        : undefined;

    const now = new Date().toISOString();
    const created: StoredAuthUser = {
      id: String(req.body?.id || `usr-${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '-'),
      username,
      name,
      amharicName: amharicName || name,
      email,
      phone,
      role,
      active,
      mustChangePassword: password === '1234',
      passwordHash: hashPassword(password),
      ...(rawPin ? { pinCode: rawPin } : {}),
      ...(customModules && customModules.length > 0 ? { customModules } : {}),
      ...(customPermissions ? { customPermissions } : {}),
      createdAt: now,
      updatedAt: now,
    };

    store.users.push(created);
    saveAuthStore(store);
    res.status(201).json({ user: sanitizeAdminUser(created) });
  });

  app.patch('/api/auth/users/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authSession || !isSystemAdmin(req.authSession.role)) {
      res.status(403).json({ error: 'Only Owner, Manager, or Administration can update credentials.' });
      return;
    }

    const targetId = String(req.params.id || '');
    const store = loadAuthStore();
    const idx = store.users.findIndex((u) => u.id === targetId);
    if (idx === -1) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const current = store.users[idx];
    if (req.authSession.role !== 'owner' && (current.role === 'owner' || current.role === 'itadmin')) {
      res.status(403).json({ error: 'Only Owner can modify the Owner or System Admin account.' });
      return;
    }
    const nextUsername =
      req.body?.username !== undefined ? normalizeUsername(req.body.username) : current.username;
    if (!nextUsername || nextUsername.length < 2) {
      res.status(400).json({ error: 'Valid username is required.' });
      return;
    }
    if (store.users.some((u, i) => i !== idx && u.username === nextUsername)) {
      res.status(409).json({ error: `Username "${nextUsername}" is already taken.` });
      return;
    }

    let nextHash = current.passwordHash;
    let nextMustChange = Boolean(current.mustChangePassword);
    if (typeof req.body?.password === 'string' && req.body.password.trim().length > 0) {
      const cleanPass = req.body.password.trim();
      if (cleanPass.length < 4 || cleanPass.length > 128) {
        res.status(400).json({ error: 'New password must be 4 to 128 characters.' });
        return;
      }
      nextHash = hashPassword(cleanPass);
      nextMustChange = cleanPass === '1234';
    }

    let nextPin = current.pinCode;
    if (req.body?.pinCode !== undefined) {
      const cleanedPin = String(req.body.pinCode ?? '').trim();
      if (cleanedPin && !/^\d{4,6}$/.test(cleanedPin)) {
        res.status(400).json({ error: 'Staff PIN must be 4 to 6 digits.' });
        return;
      }
      nextPin = cleanedPin || undefined;
    }

    const nextRole = req.body?.role ? (String(req.body.role) as ServerRole) : current.role;
    if (req.authSession.role !== 'owner' && (nextRole === 'owner' || nextRole === 'itadmin')) {
      res.status(403).json({ error: 'Only the Owner can assign Owner or System Admin roles.' });
      return;
    }
    if (!VALID_ROLES.has(nextRole)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    if (current.role === 'owner' && nextRole !== 'owner') {
      res.status(400).json({ error: 'The Owner role cannot be changed.' });
      return;
    }
    if (targetId === req.authSession.userId && nextRole !== current.role) {
      res.status(400).json({ error: 'You cannot change the role of your currently signed-in account.' });
      return;
    }

    const nextActive = typeof req.body?.active === 'boolean' ? req.body.active : current.active;
    if ((current.role === 'owner' || targetId === req.authSession.userId) && !nextActive) {
      res.status(400).json({ error: 'The Owner or currently signed-in account cannot be deactivated.' });
      return;
    }

    const hasCustomModulesField = Array.isArray(req.body?.customModules);
    const customModules = hasCustomModulesField
      ? normalizeModulesList(req.body.customModules, DEFAULT_ROLE_META[nextRole].modules)
      : current.customModules;
    const customPermissions =
      req.body?.customPermissions && typeof req.body.customPermissions === 'object'
        ? (req.body.customPermissions as Record<string, boolean>)
        : current.customPermissions;

    const updated: StoredAuthUser = {
      ...current,
      username: nextUsername,
      name: req.body?.name !== undefined ? String(req.body.name).trim() || current.name : current.name,
      amharicName:
        req.body?.amharicName !== undefined
          ? String(req.body.amharicName).trim() || current.amharicName
          : current.amharicName,
      email:
        req.body?.email !== undefined
          ? String(req.body.email).trim().toLowerCase() || current.email
          : current.email,
      phone: req.body?.phone !== undefined ? String(req.body.phone).trim() : current.phone,
      role: nextRole,
      active: nextActive,
      mustChangePassword: nextMustChange,
      passwordHash: nextHash,
      pinCode: nextPin,
      ...(customPermissions ? { customPermissions } : {}),
      updatedAt: new Date().toISOString(),
    };
    if (customModules && customModules.length > 0) {
      updated.customModules = customModules;
    } else if (hasCustomModulesField) {
      delete updated.customModules;
    }

    store.users[idx] = updated;
    saveAuthStore(store);
    res.json({ user: sanitizeAdminUser(updated) });
  });

  app.delete('/api/auth/users/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authSession || !isSystemAdmin(req.authSession.role)) {
      res.status(403).json({ error: 'Only Owner, Manager, or Administration can remove staff accounts.' });
      return;
    }
    const targetId = String(req.params.id || '');
    if (targetId === req.authSession.userId) {
      res.status(400).json({ error: 'You cannot delete the currently signed-in account.' });
      return;
    }
    const store = loadAuthStore();
    const idx = store.users.findIndex((u) => u.id === targetId);
    if (idx === -1) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    const current = store.users[idx];
    if (current.role === 'owner') {
      res.status(403).json({ error: 'The Owner account cannot be deleted.' });
      return;
    }
    store.users.splice(idx, 1);
    saveAuthStore(store);

    const opsState = loadOpsState();
    if (opsState) {
      const prevDelUsers = Array.isArray(opsState.deletedUserIds)
        ? (opsState.deletedUserIds as string[])
        : [];
      const nextDelUsers = Array.from(new Set([...prevDelUsers, targetId])).slice(-500);
      const nextUsers = Array.isArray(opsState.users)
        ? (opsState.users as Array<Record<string, unknown>>).filter(
            (u) => String(u?.id ?? '') !== targetId
          )
        : [];
      saveOpsState({
        ...opsState,
        deletedUserIds: nextDelUsers,
        users: nextUsers,
      });
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/sync-directory', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authSession || !isSystemAdmin(req.authSession.role)) {
      res.status(403).json({ error: 'Only Owner or Manager can sync staff directory.' });
      return;
    }
    const incomingUsers = Array.isArray(req.body?.users)
      ? (req.body.users as Array<Record<string, unknown>>)
      : null;
    if (!incomingUsers) {
      res.status(400).json({ error: 'Invalid users array.' });
      return;
    }

    const store = loadAuthStore();
    const opsState = loadOpsState();
    const deletedSet = new Set<string>(
      Array.isArray(opsState?.deletedUserIds) ? (opsState.deletedUserIds as string[]) : []
    );
    const existingById = new Map(store.users.map((u) => [u.id, u]));
    const existingByUsername = new Map(store.users.map((u) => [u.username, u]));
    const now = new Date().toISOString();

    const nextUsers: StoredAuthUser[] = [];
    const seenIds = new Set<string>();

    // Always preserve primary owner account
    const ownerUser = store.users.find((u) => u.role === 'owner');

    for (const raw of incomingUsers) {
      if (!raw || typeof raw !== 'object') continue;
      const id = String(raw.id ?? '').trim();
      const role = String(raw.role ?? '') as ServerRole;
      if (!id || !VALID_ROLES.has(role) || deletedSet.has(id)) continue;

      const cleanName = String(raw.name ?? '').trim();
      if (!cleanName) continue;
      const cleanAmharic = String(raw.amharicName ?? cleanName).trim() || cleanName;
      const cleanUsername =
        normalizeUsername(raw.username || cleanName.replace(/[^a-z0-9]/gi, '') || id) || id;
      const cleanEmail =
        String(raw.email ?? `${cleanUsername}@sidamarediethotel.et`).trim().toLowerCase();
      const cleanPhone = String(raw.phone ?? '').trim();
      const active = raw.active !== false;
      const existing = existingById.get(id) ?? existingByUsername.get(cleanUsername);

      if (seenIds.has(existing?.id ?? id)) continue;
      const resolvedId = existing?.id ?? id;
      seenIds.add(resolvedId);

      nextUsers.push({
        id: resolvedId,
        username: cleanUsername,
        name: cleanName,
        amharicName: cleanAmharic,
        email: cleanEmail,
        phone: cleanPhone,
        role,
        active,
        mustChangePassword:
          existing !== undefined
            ? Boolean(existing.mustChangePassword)
            : raw.mustChangePassword !== undefined
            ? Boolean(raw.mustChangePassword)
            : true,
        passwordHash: existing?.passwordHash ?? hashPassword('1234'),
        ...(raw.pinCode ? { pinCode: String(raw.pinCode).trim() } : existing?.pinCode ? { pinCode: existing.pinCode } : {}),
        ...(Array.isArray(raw.customModules) ? { customModules: raw.customModules as ServerModule[] } : {}),
        ...(raw.customPermissions && typeof raw.customPermissions === 'object'
          ? { customPermissions: raw.customPermissions as Record<string, boolean> }
          : {}),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
    }

    if (ownerUser && !nextUsers.some((u) => u.role === 'owner')) {
      nextUsers.unshift(ownerUser);
    }

    store.users = nextUsers;
    store.adminClaimed = true;
    saveAuthStore(store);
    res.json({ ok: true, users: store.users.map(sanitizeAdminUser) });
  });

  app.post('/api/auth/purge-staff', requireAuth, (req: AuthedRequest, res) => {
    if (
      !req.authSession ||
      (req.authSession.role !== 'owner' && req.authSession.role !== 'manager')
    ) {
      res.status(403).json({
        error: 'Only Owner can purge non-Owner staff accounts.',
      });
      return;
    }

    const store = loadAuthStore();
    const beforeCount = store.users.length;
    const removedUserIds = store.users.filter((u) => u.role !== 'owner').map((u) => u.id);
    const keptUsers = store.users.filter((u) => u.role === 'owner');
    const removedCount = Math.max(0, beforeCount - keptUsers.length);
    store.users = keptUsers;
    saveAuthStore(store);

    const rolePerms = loadRolePermissionsStore().map((rp) => {
      if (rp.role === 'owner') return rp;
      const cleaned = { ...rp, passwordCustomized: false };
      delete cleaned.passwordHash;
      delete cleaned.updatedAt;
      delete cleaned.updatedBy;
      return cleaned;
    });
    saveRolePermissionsStore(rolePerms);

    const opsState = loadOpsState();
    if (opsState) {
      const existingEmps = Array.isArray(opsState.employees)
        ? (opsState.employees as Array<Record<string, unknown>>)
        : [];
      const keptEmployees = existingEmps.filter((emp) => {
        const id = String(emp?.id ?? '');
        const title = String(emp?.roleTitle ?? '').trim().toLowerCase();
        return id !== 'emp-samuel' && title === 'owner';
      });
      const keptEmpIds = new Set(keptEmployees.map((e) => String(e.id ?? '')));
      const removedEmpIds = existingEmps
        .map((e) => String(e?.id ?? ''))
        .filter((eid) => eid && !keptEmpIds.has(eid));
      const prevDelUsers = Array.isArray(opsState.deletedUserIds)
        ? (opsState.deletedUserIds as string[])
        : [];
      const prevDelEmps = Array.isArray(opsState.deletedEmployeeIds)
        ? (opsState.deletedEmployeeIds as string[])
        : [];
      const existingOpsUserIds = Array.isArray(opsState.users)
        ? (opsState.users as Array<Record<string, unknown>>)
            .filter((u) => String(u?.role ?? '') !== 'owner')
            .map((u) => String(u?.id ?? ''))
            .filter(Boolean)
        : [];

      const keptLoans = Array.isArray(opsState.loans)
        ? (opsState.loans as Array<Record<string, unknown>>).filter(
            (l) => String(l?.id ?? '') !== 'loan-seed-1' && keptEmpIds.has(String(l?.employeeId ?? ''))
          )
        : [];
      const keptPayrollRuns = Array.isArray(opsState.payrollRuns)
        ? (opsState.payrollRuns as Array<Record<string, unknown>>).filter(
            (pr) => String(pr?.id ?? '') !== 'pay-seed-1'
          )
        : [];
      saveOpsState({
        ...opsState,
        staffPurgedV3: true,
        users: keptUsers.map((u) => sanitizePublicUser(u)),
        employees: keptEmployees,
        deletedUserIds: Array.from(
          new Set([...prevDelUsers, ...removedUserIds, ...existingOpsUserIds, 'usr-manager'])
        ).slice(-500),
        deletedEmployeeIds: Array.from(
          new Set([...prevDelEmps, ...removedEmpIds, 'emp-samuel'])
        ).slice(-500),
        loans: keptLoans,
        payrollRuns: keptPayrollRuns,
      });
    }

    res.json({
      ok: true,
      removedCount,
      users: keptUsers.map(sanitizeAdminUser),
      rolePermissions: rolePerms.map(sanitizeRolePermissionDto),
    });
  });

  // Operational state endpoints for cross-session sync (Password & Firebase)
  const OPS_UNION_COLLECTION_KEYS = [
    'storePurchases',
    'requisitions',
    'bonoHandoverEntries',
    'storeReconciliations',
    'barSales',
    'kitchenBonos',
    'bottleReturns',
    'cashierHandovers',
    'financeSubmissions',
    'jebenaBatches',
    'transactions',
    'movements',
    'dayLocks',
    'employees',
    'loans',
    'payrollRuns',
    'auditLogs',
    'orders',
    'bills',
  ] as const;

  function getOpsRecordRank(colKey: string, rec: Record<string, unknown>): number {
    if (colKey === 'storePurchases') {
      return rec.status === 'Received' ? 2 : 1;
    }
    if (colKey === 'requisitions') {
      if (rec.status === 'Received' || rec.status === 'Rejected') return 3;
      if (rec.status === 'Issued') return 2;
      return 1;
    }
    if (colKey === 'storeReconciliations') {
      return rec.status === 'Reconciled' ? 2 : 1;
    }
    if (colKey === 'cashierHandovers') {
      return rec.status === 'Received by Finance' ? 2 : 1;
    }
    if (colKey === 'financeSubmissions') {
      return rec.status === 'Acknowledged by Owner' ? 2 : 1;
    }
    if (colKey === 'barSales') {
      if (rec.voided === true || rec.cashierStatus === 'Voided') return 4;
      if (rec.cashierStatus === 'Synced with Cashier') return 3;
      if (rec.handedOverToCashier === true) return 2;
      return 1;
    }
    if (colKey === 'kitchenBonos') {
      if (rec.voided === true || rec.cashierStatus === 'Voided') return 3;
      if (rec.cashierStatus === 'Synced with Cashier') return 2;
      return 1;
    }
    if (colKey === 'bills') {
      if (rec.status === 'Voided') return 4;
      if (rec.status === 'Paid') return 3;
      if (rec.status === 'Bill Requested') return 2;
      return 1;
    }
    if (colKey === 'orders') {
      const items = Array.isArray(rec.items) ? (rec.items as Array<{ status?: string }>) : [];
      return items.reduce((sum, it) => {
        if (it?.status === 'Voided') return sum + 4;
        if (it?.status === 'Ready') return sum + 3;
        if (it?.status === 'Preparing') return sum + 2;
        return sum + 1;
      }, 1);
    }
    if (colKey === 'bottleReturns') {
      let score = rec.returnStatus === 'Full Return' ? 3 : rec.returnStatus === 'Partial Return' ? 2 : 1;
      if (rec.status === 'Confirmed') score += 0.5;
      score += Math.min(0.49, (Number(rec.returnedQty ?? 0) || 0) / 100000);
      return score;
    }
    if (colKey === 'bonoHandoverEntries') {
      if (rec.eventType === 'bar_handover') {
        return rec.status === 'AUTHORIZED' ? 3 : 1;
      }
      let score = 1;
      if (rec.status === 'Verified' || rec.status === 'Settled') score = 3;
      else if (rec.status !== 'Pending Cashier Acceptance') score = 2;
      if (rec.carryoverAccepted === true) score += 0.5;
      return score;
    }
    if (colKey === 'transactions') {
      let score = rec.status === 'Approved' || rec.status === 'Rejected' ? 2 : 1;
      if (rec.creditSettled === true) score += 0.5;
      return score;
    }
    if (colKey === 'payrollRuns') {
      return rec.approvalStatus === 'Approved' ? 2 : 1;
    }
    if (colKey === 'dayLocks') {
      return rec.unlockedAt ? 2 : 1;
    }
    return 1;
  }

  function getOpsRecordStamp(rec: Record<string, unknown>): string {
    const keys = [
      'unlockedAt',
      'acknowledgedDate',
      'receivedDate',
      'confirmedDate',
      'acceptedAt',
      'handedOverAt',
      'syncedAt',
      'paidAt',
      'approvedDate',
      'processedDate',
      'voidedAt',
      'settledDate',
      'handledDate',
      'updatedAt',
      'lastUpdated',
      'createdAt',
    ];
    let best = '';
    for (const k of keys) {
      const val = rec[k];
      if (typeof val === 'string' && val > best) {
        best = val;
      }
    }
    return best;
  }

  function mergeInventoryLists(
    prevArr: Array<Record<string, unknown>>,
    incArr: Array<Record<string, unknown>>
  ): Array<Record<string, unknown>> {
    const byId = new Map<string, Record<string, unknown>>();
    for (const item of prevArr) {
      if (item && typeof item.id === 'string' && item.id) {
        byId.set(item.id, item);
      }
    }
    for (const inc of incArr) {
      if (!inc || typeof inc.id !== 'string' || !inc.id) continue;
      const prev = byId.get(inc.id);
      if (!prev) {
        byId.set(inc.id, inc);
        continue;
      }
      const prevStoreTs = String(prev.storeUpdatedAt || prev.lastUpdated || '');
      const incStoreTs = String(inc.storeUpdatedAt || inc.lastUpdated || '');
      const storeWinner = incStoreTs >= prevStoreTs ? inc : prev;

      const prevBarTs = String(prev.barUpdatedAt || '');
      const incBarTs = String(inc.barUpdatedAt || '');
      const barWinner =
        incBarTs || prevBarTs ? (incBarTs >= prevBarTs ? inc : prev) : inc;

      const prevKitchenTs = String(prev.kitchenUpdatedAt || '');
      const incKitchenTs = String(inc.kitchenUpdatedAt || '');
      const kitchenWinner =
        incKitchenTs || prevKitchenTs ? (incKitchenTs >= prevKitchenTs ? inc : prev) : inc;

      const prevJebenaTs = String(prev.jebenaUpdatedAt || '');
      const incJebenaTs = String(inc.jebenaUpdatedAt || '');
      const jebenaWinner =
        incJebenaTs || prevJebenaTs ? (incJebenaTs >= prevJebenaTs ? inc : prev) : inc;

      const prevLast = String(prev.lastUpdated || '');
      const incLast = String(inc.lastUpdated || '');

      byId.set(inc.id, {
        ...storeWinner,
        barQty: barWinner.barQty,
        ...(barWinner.barUpdatedAt ? { barUpdatedAt: barWinner.barUpdatedAt } : {}),
        kitchenQty: kitchenWinner.kitchenQty,
        ...(kitchenWinner.kitchenUpdatedAt ? { kitchenUpdatedAt: kitchenWinner.kitchenUpdatedAt } : {}),
        jebenaQty: jebenaWinner.jebenaQty,
        ...(jebenaWinner.jebenaUpdatedAt ? { jebenaUpdatedAt: jebenaWinner.jebenaUpdatedAt } : {}),
        lastUpdated: incLast >= prevLast ? incLast : prevLast,
      });
    }
    return Array.from(byId.values());
  }

  function mergeMenuItemsLists(
    prevArr: Array<Record<string, unknown>>,
    incArr: Array<Record<string, unknown>>
  ): Array<Record<string, unknown>> {
    const byId = new Map<string, Record<string, unknown>>();
    for (const item of prevArr) {
      if (item && typeof item.id === 'string' && item.id) {
        byId.set(item.id, item);
      }
    }
    for (const inc of incArr) {
      if (!inc || typeof inc.id !== 'string' || !inc.id) continue;
      const prev = byId.get(inc.id);
      if (!prev) {
        byId.set(inc.id, inc);
        continue;
      }
      const prevTs = String(prev.updatedAt || '');
      const incTs = String(inc.updatedAt || '');
      byId.set(inc.id, incTs >= prevTs ? inc : prev);
    }
    return Array.from(byId.values());
  }

  function mergeOpsStates(
    prev: Record<string, unknown> | null,
    incoming: Record<string, unknown>
  ): Record<string, unknown> {
    if (!prev) return incoming;
    const merged: Record<string, unknown> = { ...prev, ...incoming };
    const deletedEmployeeIds = Array.from(
      new Set<string>([
        ...(Array.isArray(prev.deletedEmployeeIds) ? (prev.deletedEmployeeIds as string[]) : []),
        ...(Array.isArray(incoming.deletedEmployeeIds) ? (incoming.deletedEmployeeIds as string[]) : []),
      ])
    ).slice(-500);
    const deletedUserIds = Array.from(
      new Set<string>([
        ...(Array.isArray(prev.deletedUserIds) ? (prev.deletedUserIds as string[]) : []),
        ...(Array.isArray(incoming.deletedUserIds) ? (incoming.deletedUserIds as string[]) : []),
      ])
    ).slice(-500);
    const deletedEmployeeSet = new Set(deletedEmployeeIds);
    const deletedUserSet = new Set(deletedUserIds);
    merged.deletedEmployeeIds = deletedEmployeeIds;
    merged.deletedUserIds = deletedUserIds;

    for (const key of OPS_UNION_COLLECTION_KEYS) {
      const prevArr = Array.isArray(prev[key])
        ? (prev[key] as Array<Record<string, unknown>>)
        : [];
      const incArr = Array.isArray(incoming[key])
        ? (incoming[key] as Array<Record<string, unknown>>)
        : [];
      const byId = new Map<string, Record<string, unknown>>();
      for (const item of prevArr) {
        if (item && typeof item.id === 'string' && item.id) {
          if (key === 'employees' && deletedEmployeeSet.has(item.id)) continue;
          byId.set(item.id, item);
        }
      }
      for (const item of incArr) {
        if (!item || typeof item.id !== 'string' || !item.id) continue;
        if (key === 'employees' && deletedEmployeeSet.has(item.id)) continue;
        const existing = byId.get(item.id);
        if (!existing) {
          byId.set(item.id, item);
          continue;
        }
        const prevRank = getOpsRecordRank(key, existing);
        const incRank = getOpsRecordRank(key, item);
        if (incRank > prevRank) {
          byId.set(item.id, item);
        } else if (incRank < prevRank) {
          byId.set(item.id, existing);
        } else {
          const prevStamp = getOpsRecordStamp(existing);
          const incStamp = getOpsRecordStamp(item);
          byId.set(item.id, incStamp >= prevStamp ? item : existing);
        }
      }
      merged[key] = Array.from(byId.values());
    }
    if (Array.isArray(merged.users)) {
      merged.users = (merged.users as Array<Record<string, unknown>>).filter(
        (u) => !(typeof u?.id === 'string' && deletedUserSet.has(u.id))
      );
    }
    if (Array.isArray(prev.inventory) || Array.isArray(incoming.inventory)) {
      const prevInv = Array.isArray(prev.inventory)
        ? (prev.inventory as Array<Record<string, unknown>>)
        : [];
      const incInv = Array.isArray(incoming.inventory)
        ? (incoming.inventory as Array<Record<string, unknown>>)
        : [];
      merged.inventory = mergeInventoryLists(prevInv, incInv);
    }
    if (Array.isArray(prev.menuItems) || Array.isArray(incoming.menuItems)) {
      const prevMenu = Array.isArray(prev.menuItems)
        ? (prev.menuItems as Array<Record<string, unknown>>)
        : [];
      const incMenu = Array.isArray(incoming.menuItems)
        ? (incoming.menuItems as Array<Record<string, unknown>>)
        : [];
      merged.menuItems = mergeMenuItemsLists(prevMenu, incMenu);
    }
    return merged;
  }

  app.get('/api/ops/state', requireAuth, (_req, res) => {
    const state = loadOpsState();
    res.json({ state });
  });

  app.put('/api/ops/state', requireAuth, (req: AuthedRequest, res) => {
    const incomingState = req.body?.state;
    const replaceAll = Boolean(req.body?.replaceAll);
    if (!incomingState || typeof incomingState !== 'object') {
      res.status(400).json({ error: 'Invalid workspace state payload.' });
      return;
    }

    const role = req.authSession!.role;
    const prev = loadOpsState();

    // Enforce server-side Storekeeper / Non-Admin RBAC protection on closed bills & audit logs
    if (prev && !isAdminOrManager(role) && role !== 'finance') {
      const prevLogs = Array.isArray(prev.auditLogs) ? prev.auditLogs : [];
      const nextLogs = Array.isArray((incomingState as Record<string, unknown>).auditLogs)
        ? ((incomingState as Record<string, unknown>).auditLogs as unknown[])
        : [];
      if (nextLogs.length < prevLogs.length) {
        res.status(403).json({ error: 'Insufficient permissions to delete audit logs.' });
        return;
      }
      if (role === 'storekeeper') {
        const prevBills = Array.isArray(prev.bills) ? prev.bills : [];
        const nextBills = Array.isArray((incomingState as Record<string, unknown>).bills)
          ? ((incomingState as Record<string, unknown>).bills as unknown[])
          : [];
        const prevClosed = prevBills.filter(
          (b) => typeof b === 'object' && b !== null && (b as { status?: string }).status === 'Paid'
        );
        const nextClosed = nextBills.filter(
          (b) => typeof b === 'object' && b !== null && (b as { status?: string }).status === 'Paid'
        );
        if (JSON.stringify(prevClosed) !== JSON.stringify(nextClosed)) {
          res.status(403).json({ error: 'Storekeeper cannot alter closed bills.' });
          return;
        }
      }
    }

    const nextToSave =
      replaceAll && isAdminOrManager(role)
        ? (incomingState as Record<string, unknown>)
        : mergeOpsStates(prev, incomingState as Record<string, unknown>);
    saveOpsState(nextToSave);
    res.json({ ok: true, state: nextToSave });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        ...(process.env.DISABLE_HMR === 'true'
          ? { hmr: false }
          : { hmr: { server: httpServer } }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
