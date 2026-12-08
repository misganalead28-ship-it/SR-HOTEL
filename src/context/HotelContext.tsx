import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { doc, getDoc, onSnapshot, runTransaction, serverTimestamp, updateDoc } from 'firebase/firestore';
import { createSeedDatabase } from '../data/seedData';
import {
  auth,
  db as firestoreDb,
  ensureFirestoreNetwork,
  googleProvider,
  handleFirestoreError,
  isBootstrappedAdminEmail,
  isTransientFirestoreError,
  OperationType,
} from '../firebase';
import { TRANSLATIONS, TranslationStrings } from '../i18n/translations';
import {
  AppModule,
  AuditAction,
  AuditLogEntry,
  BarSale,
  BonoDenominationLine,
  BonoExceptionType,
  BonoHandoverEntry,
  BonoStation,
  BonoVarianceReason,
  BonoTicketType,
  BottleReturnDirection,
  BottleReturnEntry,
  BottleReturnPartyType,
  BottleReturnProgress,
  CalendarMode,
  CashierHandover,
  CostLayer,
  DayLock,
  Employee,
  FinanceOwnerSubmission,
  FinancialTransaction,
  HeaderTaskItem,
  HotelDatabase,
  InventoryCategory,
  InventoryItem,
  IssueDepartment,
  JebenaBatchEntry,
  KitchenBonoOrder,
  Language,
  LoanType,
  MenuItem,
  OrderStation,
  OrderTicketItem,
  PaymentMethod,
  PayrollAdjustment,
  PayrollRun,
  PermissionCapabilityKey,
  PosBill,
  PosOrder,
  RequisitionTarget,
  RolePermissionConfig,
  StaffLoan,
  StockMovement,
  StockRequisition,
  StorePurchase,
  StoreReconciliation,
  SystemUser,
  TicketItemStatus,
  UserRole,
  ValuationMethod,
} from '../types/hotel';
import {
  computeCashierBonoStockByDenom,
  computeLinesFaceValue,
  computeWaiterBonoStockByDenom,
  formatDenominationSummary,
  getEntryDenominations,
  normalizeDenominationLines,
} from '../utils/bonoUtils';
import {
  isExcludedCatalogItem,
  isExcludedMenuItem,
  loadHotelCatalogFromCsvs,
  normalizeMenuCategory,
} from '../utils/catalogLoader';
import { formatETB, getTodayISO } from '../utils/ethiopianCalendar';
import {
  buildScopedQuery,
  ensureUserProfileAndWorkspace,
  fsWriteBundle,
  getMetaDocId,
  isValidEmailFormat,
  LIMITS,
  normalizeEmail,
  purgeNonOwnerStaffFromFirestore,
  removeUserGrantFromFirestore,
  sanitizeId,
  seedDatabaseToFirestore,
  syncPublicMenuCatalog,
  syncUserGrantToFirestore,
  TestWipeScope,
  toAuditPayload,
  toBarSalePayload,
  toBonoHandoverPayload,
  toBottleReturnPayload,
  toCashierHandoverPayload,
  toDayLockPayload,
  toEmployeePayload,
  toFinanceSubmissionPayload,
  toInventoryPayload,
  toJebenaBatchPayload,
  toKitchenBonoPayload,
  toLoanPayload,
  toMenuItemPayload,
  toMovementPayload,
  toPayrollRunPayload,
  toPosBillPayload,
  toPosOrderPayload,
  toRequisitionPayload,
  toRolePermissionPayload,
  toStorePurchasePayload,
  toStoreReconciliationPayload,
  toSystemUserPayload,
  toTransactionPayload,
  tsToIso,
  wipeTestDataFromFirestore,
} from '../utils/firestoreSync';
import { computePayrollLine, round2 } from '../utils/payrollTax';
import {
  ACTIVE_UI_ROLES,
  buildDefaultRolePermissionConfigs,
  DEFAULT_ROLE_PASSWORDS,
  DEFAULT_ROLE_USERNAMES,
  findActiveWaiterById,
  hasDuplicatePaymentReference,
  hashPasswordSaltedSha256,
  isHighValueBonoEntry,
  resolveActiveWaiters,
  resolveEffectivePermissions,
  ROLE_DISPLAY_META,
  UNIFIED_DEFAULT_PASSWORD,
  verifyPasswordSaltedSha256,
} from '../utils/staffHelpers';

const OPS_LOCAL_CACHE_KEY = 'srh_ops_cache_v6';
const PREFS_STORAGE_KEY = 'srh_hotel_prefs_v5';
const ROLE_PERMS_CACHE_KEY = 'srh_role_permissions_v1';

function loadRolePermissionsCache(): RolePermissionConfig[] {
  try {
    const raw = localStorage.getItem(ROLE_PERMS_CACHE_KEY);
    if (!raw) return buildDefaultRolePermissionConfigs();
    const parsed = JSON.parse(raw) as RolePermissionConfig[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return buildDefaultRolePermissionConfigs();
    }
    const defaults = buildDefaultRolePermissionConfigs();
    const byRole = new Map(parsed.map((r) => [r.role, r]));
    return defaults.map((d) => {
      const saved = byRole.get(d.role);
      if (!saved) return d;
      return {
        ...d,
        ...saved,
        capabilities: { ...d.capabilities, ...(saved.capabilities ?? {}) },
      };
    });
  } catch {
    return buildDefaultRolePermissionConfigs();
  }
}

function saveRolePermissionsCache(items: RolePermissionConfig[]): void {
  try {
    localStorage.setItem(ROLE_PERMS_CACHE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

function mergeRolePermissionLists(
  base: RolePermissionConfig[],
  incoming?: RolePermissionConfig[] | null
): RolePermissionConfig[] {
  const defaults = base.length > 0 ? base : buildDefaultRolePermissionConfigs();
  if (!incoming || incoming.length === 0) return defaults;
  const byRole = new Map(incoming.map((r) => [r.role, r]));
  return defaults.map((def) => {
    const upd = byRole.get(def.role);
    if (!upd) return def;
    const isExplicitlyReset = upd.passwordCustomized === false && !upd.passwordHash;
    const rawModules =
      Array.isArray(upd.modules) && upd.modules.length > 0 ? upd.modules : def.modules;
    const normalizedModules = Array.from(
      new Set<AppModule>(rawModules.map((m) => (m === 'audit' ? 'owner_manager' : m)))
    );
    return {
      ...def,
      ...upd,
      modules: normalizedModules,
      capabilities: { ...def.capabilities, ...(upd.capabilities ?? {}) },
      passwordHash: isExplicitlyReset ? undefined : upd.passwordHash || def.passwordHash,
      passwordCustomized:
        typeof upd.passwordCustomized === 'boolean'
          ? upd.passwordCustomized
          : def.passwordCustomized,
    };
  });
}

function normalizeStrictMenuItems(items: MenuItem[]): MenuItem[] {
  return items
    .filter((m) => !isExcludedMenuItem(m.name, m.amharicName, m.category))
    .map((m) => {
      const cat = normalizeMenuCategory(m.category, m.name, m.station);
      const station: OrderStation =
        cat === 'Coffee Only' || m.station === 'jebena_buna'
          ? 'jebena_buna'
          : m.station === 'bar'
          ? 'bar'
          : 'kitchen';
      return {
        ...m,
        category: cat,
        station,
      };
    });
}

function sanitizeInventoryList(items: InventoryItem[]): InventoryItem[] {
  return items.filter(
    (item) =>
      item.id !== 'inv-mango' &&
      !isExcludedCatalogItem(item.name, item.subCategory, item.brandOrLocation)
  );
}

function loadLocalOpsCache(): HotelDatabase | null {
  try {
    const raw = localStorage.getItem(OPS_LOCAL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HotelDatabase>;
    if (!parsed || !Array.isArray(parsed.inventory)) return null;
    return parsed as HotelDatabase;
  } catch {
    return null;
  }
}

function saveLocalOpsCache(state: HotelDatabase): void {
  try {
    // Operational state only — never stores auth tokens or passwords
    const safeSnapshot: HotelDatabase = {
      ...state,
      users: state.users.map(({ pinCode: _pin, ...rest }) => rest),
    };
    localStorage.setItem(OPS_LOCAL_CACHE_KEY, JSON.stringify(safeSnapshot));
  } catch {
    // ignore storage errors
  }
}

let clientUniqueSeq = 0;
function nextUniqueId(prefix: string): string {
  clientUniqueSeq = (clientUniqueSeq + 1) % 100000;
  return sanitizeId(
    `${prefix}-${Date.now().toString(36)}-${clientUniqueSeq.toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`
  );
}

function getClientOpsRank(colKey: string, rec: Record<string, unknown>): number {
  if (colKey === 'storePurchases') return rec.status === 'Received' ? 2 : 1;
  if (colKey === 'requisitions') {
    if (rec.status === 'Received' || rec.status === 'Rejected') return 3;
    if (rec.status === 'Issued') return 2;
    return 1;
  }
  if (colKey === 'storeReconciliations') return rec.status === 'Reconciled' ? 2 : 1;
  if (colKey === 'cashierHandovers') return rec.status === 'Received by Finance' ? 2 : 1;
  if (colKey === 'financeSubmissions') return rec.status === 'Acknowledged by Owner' ? 2 : 1;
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
  if (colKey === 'payrollRuns') return rec.approvalStatus === 'Approved' ? 2 : 1;
  if (colKey === 'dayLocks') return rec.unlockedAt ? 2 : 1;
  return 1;
}

function getClientOpsStamp(rec: Record<string, unknown>): string {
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
    if (typeof val === 'string' && val > best) best = val;
  }
  return best;
}

function mergeUnionByRankAndTime<T extends { id: string }>(
  colKey: string,
  prevArr: T[],
  incArr?: T[] | null
): T[] {
  if (!Array.isArray(incArr) || incArr.length === 0) return prevArr;
  const map = new Map<string, T>();
  for (const item of prevArr) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const inc of incArr) {
    if (!inc || !inc.id) continue;
    const prev = map.get(inc.id);
    if (!prev) {
      map.set(inc.id, inc);
      continue;
    }
    const prevRec = prev as unknown as Record<string, unknown>;
    const incRec = inc as unknown as Record<string, unknown>;
    const prevRank = getClientOpsRank(colKey, prevRec);
    const incRank = getClientOpsRank(colKey, incRec);
    if (incRank > prevRank) {
      map.set(inc.id, inc);
    } else if (incRank === prevRank && getClientOpsStamp(incRec) >= getClientOpsStamp(prevRec)) {
      map.set(inc.id, inc);
    }
  }
  return Array.from(map.values());
}

function mergeClientInventoryLists(
  prevArr: InventoryItem[],
  incArr?: InventoryItem[] | null
): InventoryItem[] {
  if (!Array.isArray(incArr) || incArr.length === 0) return prevArr;
  const byId = new Map<string, InventoryItem>();
  for (const item of prevArr) {
    if (item && item.id) byId.set(item.id, item);
  }
  for (const inc of incArr) {
    if (!inc || !inc.id) continue;
    const prev = byId.get(inc.id);
    if (!prev) {
      byId.set(inc.id, inc);
      continue;
    }
    const prevStoreTs = prev.storeUpdatedAt || prev.lastUpdated || '';
    const incStoreTs = inc.storeUpdatedAt || inc.lastUpdated || '';
    const storeWinner = incStoreTs >= prevStoreTs ? inc : prev;

    const prevBarTs = prev.barUpdatedAt || '';
    const incBarTs = inc.barUpdatedAt || '';
    const barWinner = incBarTs || prevBarTs ? (incBarTs >= prevBarTs ? inc : prev) : inc;

    const prevKitchenTs = prev.kitchenUpdatedAt || '';
    const incKitchenTs = inc.kitchenUpdatedAt || '';
    const kitchenWinner =
      incKitchenTs || prevKitchenTs ? (incKitchenTs >= prevKitchenTs ? inc : prev) : inc;

    const prevJebenaTs = prev.jebenaUpdatedAt || '';
    const incJebenaTs = inc.jebenaUpdatedAt || '';
    const jebenaWinner =
      incJebenaTs || prevJebenaTs ? (incJebenaTs >= prevJebenaTs ? inc : prev) : inc;

    const latestUpdated =
      (inc.lastUpdated || '') >= (prev.lastUpdated || '') ? inc.lastUpdated : prev.lastUpdated;

    byId.set(inc.id, {
      ...storeWinner,
      barQty: barWinner.barQty ?? 0,
      ...(barWinner.barUpdatedAt ? { barUpdatedAt: barWinner.barUpdatedAt } : {}),
      kitchenQty: kitchenWinner.kitchenQty ?? 0,
      ...(kitchenWinner.kitchenUpdatedAt ? { kitchenUpdatedAt: kitchenWinner.kitchenUpdatedAt } : {}),
      jebenaQty: jebenaWinner.jebenaQty ?? 0,
      ...(jebenaWinner.jebenaUpdatedAt ? { jebenaUpdatedAt: jebenaWinner.jebenaUpdatedAt } : {}),
      lastUpdated: latestUpdated,
    });
  }
  return Array.from(byId.values());
}

function mergeClientMenuItemsLists(
  prevArr: MenuItem[],
  incArr?: MenuItem[] | null
): MenuItem[] {
  if (!Array.isArray(incArr) || incArr.length === 0) return prevArr;
  const map = new Map<string, MenuItem>();
  for (const item of prevArr) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const inc of incArr) {
    if (!inc || !inc.id) continue;
    const prev = map.get(inc.id);
    if (!prev || (inc.updatedAt || '') >= (prev.updatedAt || '')) {
      map.set(inc.id, inc);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
}

interface HotelPrefs {
  language: Language;
  calendarMode: CalendarMode;
  activeUserId: string;
}

export interface PermissionMatrix {
  modules: AppModule[];
  canManageUsers: boolean;
  canCleanTestData: boolean;
  canApproveExpenses: boolean;
  canApproveOwnerRequests: boolean;
  canDeleteFinancial: boolean;
  canRunPayroll: boolean;
  canManageInventory: boolean;
  canRequestStock: boolean;
  canLogWastage: boolean;
  canRecordSales: boolean;
  canRecordBarSalesOnly: boolean;
  canRecordFullExpenses: boolean;
  canRecordPettyCash: boolean;
  canViewFullPL: boolean;
  canTakeOrders: boolean;
  canProcessPosPayment: boolean;
  canManageMenu: boolean;
  canUpdateKdsKitchen: boolean;
  canUpdateKdsBar: boolean;
  canVoidOrDiscountWithoutApproval: boolean;
}

export const ROLE_PERMISSIONS: Record<UserRole, PermissionMatrix> = {
  owner: {
    modules: ['owner_manager'],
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
  audit: {
    modules: ['audit'],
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
    modules: ['audit'],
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
  manager: {
    modules: ['owner_manager'],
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
  finance: {
    modules: ['finance'],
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
    modules: ['store'],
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
    modules: ['cashier'],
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
    modules: ['bar', 'kitchen'],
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
    modules: ['kitchen'],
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
    modules: ['bar'],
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

export function getItemValuation(item: InventoryItem, method: ValuationMethod): number {
  const totalQty = item.quantity;
  if (method === 'wac') {
    return round2(totalQty * item.wacCost);
  }
  const fifoSum = item.layers.reduce((sum, l) => sum + l.qtyRemaining * l.unitCost, 0);
  return item.layers.length > 0 ? round2(fifoSum) : round2(totalQty * item.wacCost);
}

interface ServerUserDto {
  id: string;
  username: string;
  name: string;
  amharicName: string;
  email: string;
  phone: string;
  role: UserRole;
  pinCode?: string;
  mustChangePassword?: boolean;
  active: boolean;
  customModules?: AppModule[];
  customPermissions?: Partial<Record<PermissionCapabilityKey, boolean>>;
}

interface HotelContextValue {
  db: HotelDatabase;
  firebaseUser: User | null;
  authToken: string | null;
  isPasswordSession: boolean;
  requiresPasswordChange: boolean;
  needsAdminSetup: boolean;
  authReady: boolean;
  workspaceLoading: boolean;
  authError: string | null;
  retryWorkspaceConnection: () => void;
  refreshWorkspaceState: () => Promise<void>;
  loginWithPassword: (username: string, password: string, role?: UserRole) => Promise<{ ok: boolean; error?: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  signInWithGoogle: () => Promise<{ ok: boolean; error?: string }>;
  setupAdminPassword: (payload: {
    username: string;
    password: string;
    name?: string;
    createStarterStaff?: boolean;
    staffPassword?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  verifyManagerOverride: (
    username: string,
    password: string
  ) => Promise<{ ok: boolean; approverName?: string; error?: string }>;
  isAdminUser: boolean;
  isAdminAccount: boolean;
  isTerminalRoleLocked: boolean;
  signOutUser: () => Promise<void>;
  language: Language;
  setLanguage: (lang: Language) => void;
  t: TranslationStrings;
  calendarMode: CalendarMode;
  setCalendarMode: (mode: CalendarMode) => void;
  activeUser: SystemUser;
  setActiveUserId: (id: string) => void;
  signInWithStaffPin: (userId: string, pin: string) => { ok: boolean; error?: string };
  clearTerminalRoleLock: (adminPin: string) => { ok: boolean; error?: string };
  permissions: PermissionMatrix;
  activeModule: AppModule;
  setActiveModule: (mod: AppModule) => void;
  headerTasks: HeaderTaskItem[];
  activeTaskId: string;
  setActiveTaskId: (taskId: string) => void;
  registerHeaderTasks: (moduleId: AppModule, tasks: HeaderTaskItem[], defaultTaskId?: string) => void;
  quickActionModal: 'sale' | 'expense' | 'stock_in' | 'stock_out' | 'loan' | 'requisition' | null;
  setQuickActionModal: (m: 'sale' | 'expense' | 'stock_in' | 'stock_out' | 'loan' | 'requisition' | null) => void;
  // Inventory & Storekeeper
  addInventoryItem: (payload: {
    sku: string;
    name: string;
    amharicName: string;
    category: InventoryCategory;
    subCategory?: string;
    brandOrLocation?: string;
    unit: string;
    stockInUnit?: string;
    lifespan?: string;
    assetStatus?: string;
    quantity: number;
    minThreshold: number;
    unitCost: number;
  }) => { ok: boolean; error?: string };
  updateInventoryPricing: (
    itemId: string,
    payload: { wacCost: number; quantity?: number; minThreshold?: number }
  ) => { ok: boolean; error?: string };
  archiveInventoryItem: (itemId: string) => { ok: boolean; error?: string };
  updateFixedAsset: (
    itemId: string,
    payload: {
      assetStatus: string;
      brandOrLocation?: string;
      lifespan?: string;
      subCategory?: string;
      quantity?: number;
      wacCost?: number;
    }
  ) => void;
  recordStockIn: (payload: {
    itemId: string;
    quantity: number;
    unitPrice: number;
    supplierName: string;
    invoiceNumber: string;
    expiryDate?: string;
    date: string;
    postToFinance?: boolean;
    paymentMethod?: PaymentMethod;
  }) => { ok: boolean; error?: string };
  recordStockOut: (payload: {
    itemId: string;
    quantity: number;
    department: IssueDepartment;
    staffName: string;
    date: string;
    notes?: string;
  }) => { ok: boolean; error?: string };
  recordWastage: (payload: {
    itemId: string;
    quantity: number;
    wastageReason: string;
    date: string;
    department?: IssueDepartment;
    notes?: string;
  }) => { ok: boolean; error?: string };
  createRequisition: (payload: {
    itemId: string;
    quantity: number;
    department: IssueDepartment;
    requestTarget?: RequisitionTarget;
    date: string;
    notes?: string;
  }) => void;
  fulfillRequisition: (reqId: string) => { ok: boolean; error?: string };
  rejectRequisition: (reqId: string) => { ok: boolean; error?: string };
  reloadCatalogFromCsv: () => Promise<number>;
  // POS, KDS & Menu
  placeTableOrder: (payload: {
    tableId?: string;
    billId?: string;
    orderLabel?: string;
    items: Array<{ menuItemId: string; quantity: number; notes?: string }>;
  }) => { ok: boolean; billId?: string; error?: string };
  updateOrderItemStatus: (
    orderId: string,
    ticketItemId: string,
    status: TicketItemStatus
  ) => void;
  requestTableBill: (billOrTableId: string) => { ok: boolean; error?: string };
  voidOrderItem: (payload: {
    orderId: string;
    ticketItemId: string;
    reason: string;
    approvedBy: string;
  }) => { ok: boolean; error?: string };
  applyBillDiscount: (payload: {
    billId: string;
    discountAmount: number;
    reason: string;
    approvedBy: string;
  }) => { ok: boolean; error?: string };
  settleTableBill: (payload: {
    billId: string;
    paymentMethod: PaymentMethod;
  }) => { ok: boolean; bill?: PosBill; error?: string };
  upsertMenuItem: (payload: {
    id?: string;
    code: string;
    name: string;
    amharicName: string;
    category: MenuItem['category'];
    station: MenuItem['station'];
    price: number;
    available: boolean;
    recipe: MenuItem['recipe'];
  }) => { ok: boolean; error?: string };
  toggleMenuAvailability: (menuId: string) => void;
  markMenuUnavailableToday: (menuId: string) => void;
  // 8-Module Operational Actions
  isDateLocked: (date: string) => boolean;
  createStorePurchase: (payload: {
    itemId: string;
    quantity: number;
    unitCost: number;
    supplierName: string;
    invoiceNumber?: string;
    date: string;
    notes?: string;
    postExpenseToFinance?: boolean;
    paymentMethod?: PaymentMethod;
  }) => { ok: boolean; error?: string };
  receiveStorePurchase: (purchaseId: string) => { ok: boolean; error?: string };
  submitStoreReconciliation: (payload: {
    periodLabel: string;
    physicalStockValue?: number;
    varianceNote?: string;
  }) => { ok: boolean; error?: string };
  confirmStoreReconciliation: (reconciliationId: string) => { ok: boolean; error?: string };
  confirmRequisitionReceipt: (reqId: string) => { ok: boolean; error?: string };
  recordBarSale: (payload: {
    menuItemId: string;
    quantity: number;
    paymentMethod: PaymentMethod;
    date?: string;
    isCredit?: boolean;
    creditParty?: string;
    bonoNumber?: string;
  }) => { ok: boolean; error?: string };
  syncBarBonoCashier: (payload: {
    bonoId: string;
    paymentMethod: PaymentMethod;
    isCredit?: boolean;
    creditParty?: string;
  }) => { ok: boolean; error?: string };
  handoverBarBonosToCashier: (payload: { countedBonoAmount: number }) => Promise<{
    ok: boolean;
    count?: number;
    totalAmount?: number;
    expectedAmount?: number;
    handoverId?: string;
    error?: string;
  }>;
  authorizeBarBonoHandover: (handoverId: string) => Promise<{ ok: boolean; error?: string }>;
  voidBarSale: (payload: {
    bonoId: string;
    reason: string;
  }) => { ok: boolean; error?: string };
  recordKitchenBono: (payload: {
    bonoNumber: string;
    menuItemId: string;
    quantity: number;
    ticketType?: BonoTicketType;
    date?: string;
    isCredit?: boolean;
    creditParty?: string;
  }) => { ok: boolean; error?: string };
  syncKitchenBonoCashier: (payload: {
    bonoId: string;
    paymentMethod: PaymentMethod;
    isCredit?: boolean;
    creditParty?: string;
  }) => { ok: boolean; error?: string };
  voidKitchenBono: (payload: {
    bonoId: string;
    reason: string;
  }) => { ok: boolean; error?: string };
  submitCashierHandover: (payload: {
    date: string;
    notes?: string;
    overrideReason?: string;
    overrideBy?: string;
  }) => { ok: boolean; error?: string };
  receiveCashierHandover: (handoverId: string) => { ok: boolean; error?: string };
  createBonoAllocation: (payload: {
    date: string;
    cashierId: string;
    bonoQuantity?: number;
    bonoValue?: number;
    lines?: Array<{ bonoValue: number; quantity: number }>;
    startingCash: number;
  }) => { ok: boolean; error?: string };
  acceptBonoAllocation: (entryId: string) => { ok: boolean; error?: string };
  issueWaiterBonos: (payload: {
    date: string;
    waiterId: string;
    bonoValue?: number;
    quantity?: number;
    lines?: Array<{ bonoValue: number; quantity: number }>;
  }) => { ok: boolean; error?: string };
  settleWaiterBonos: (payload: {
    date: string;
    waiterId: string;
    returnedByDenomination?: Record<string, number>;
    returnedUnusedQuantity?: number;
    collectedCash: number;
    varianceReason?: BonoVarianceReason;
  }) => Promise<{ ok: boolean; error?: string }>;
  replenishWaiterBonos: (payload: {
    date: string;
    waiterId: string;
    paymentMethod: PaymentMethod;
    isCredit?: boolean;
    creditParty?: string;
    voucherRef?: string;
    collectedAmount?: number;
    lines: Array<{ bonoValue: number; quantity: number }>;
    notes?: string;
  }) => { ok: boolean; error?: string };
  rolloverWaiterBonos: (payload: {
    date: string;
    fromWaiterId: string;
    toWaiterId: string;
    lines: Array<{ bonoValue: number; quantity: number }>;
    notes?: string;
  }) => { ok: boolean; error?: string };
  recordDropBoxCount: (payload: {
    date: string;
    station: BonoStation;
    lines: Array<{ bonoValue: number; quantity: number }>;
    openedBy: string;
    notes?: string;
  }) => { ok: boolean; error?: string };
  acceptCarryoverRollover: (entryId: string) => { ok: boolean; error?: string };
  recordJebenaBatch: (payload: {
    date: string;
    batchCount: number;
    cupsEstimated?: number;
    coffeeKgUsed?: number;
    notes?: string;
  }) => { ok: boolean; error?: string };
  recordBonoException: (payload: {
    date: string;
    exceptionType: BonoExceptionType;
    waiterId?: string;
    station?: BonoStation;
    amount?: number;
    lines?: Array<{ bonoValue: number; quantity: number }>;
    notes: string;
  }) => { ok: boolean; error?: string };
  submitFinanceToOwner: (payload: {
    periodLabel: string;
    totalIncome: number;
    totalExpense: number;
    notes?: string;
  }) => { ok: boolean; error?: string };
  acknowledgeFinanceSubmission: (submissionId: string) => { ok: boolean; error?: string };
  approvePayrollRun: (runId: string) => { ok: boolean; error?: string };
  recordBottleReturn: (payload: {
    date: string;
    itemId: string;
    partyType: BottleReturnPartyType;
    partyName: string;
    direction: BottleReturnDirection;
    quantity: number;
    unit: 'Bottle' | 'Crate';
    notes?: string;
  }) => { ok: boolean; error?: string };
  confirmBottleReturn: (entryId: string) => { ok: boolean; error?: string };
  updateBottleReturnProgress: (payload: {
    entryId: string;
    action: 'partial' | 'full';
    returnedIncrement?: number;
  }) => { ok: boolean; error?: string };
  settleCreditTransaction: (
    txId: string,
    paymentMethod: PaymentMethod
  ) => { ok: boolean; error?: string };
  unlockDay: (date: string, reason: string) => { ok: boolean; error?: string };
  // HR & Payroll
  addEmployee: (
    emp: Omit<Employee, 'id'>
  ) => Promise<{ ok: boolean; error?: string; employee?: Employee }>;
  updateEmployeeStatus: (
    id: string,
    status: Employee['status']
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteEmployee: (id: string) => Promise<{ ok: boolean; error?: string }>;
  addStaffLoan: (payload: {
    employeeId: string;
    type: LoanType;
    principalAmount: number;
    monthlyInstallment: number;
    issuedDate: string;
    reason: string;
  }) => void;
  recordLoanRepayment: (loanId: string, amount: number) => void;
  finalizePayrollRun: (payload: {
    monthKey: string;
    adjustments: Record<string, PayrollAdjustment>;
    globalPensionEnabled: boolean;
  }) => PayrollRun;
  // Finance
  addTransaction: (
    payload: Omit<FinancialTransaction, 'id' | 'createdAt' | 'recordedBy' | 'status' | 'approvedBy'>
  ) => { ok: boolean; error?: string };
  updateTransactionStatus: (id: string, status: 'Approved' | 'Rejected') => { ok: boolean; error?: string };
  deleteTransaction: (id: string) => { ok: boolean; error?: string };
  // Users & Admin
  addSystemUser: (
    user: Omit<SystemUser, 'id'> & { password?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  updateSystemUser: (
    id: string,
    updates: Partial<Omit<SystemUser, 'id'>> & { password?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteSystemUser: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onboardStaffMember: (payload: {
    role: UserRole;
    name: string;
    amharicName?: string;
    username: string;
    phone?: string;
    basicSalary?: number;
    bankOrTelebirr?: string;
    email?: string;
    password?: string;
    pinCode?: string;
    customModules?: AppModule[];
  }) => Promise<{
    ok: boolean;
    error?: string;
    user?: SystemUser;
    employee?: Employee;
    initialPassword?: string;
  }>;
  purgeNonOwnerStaff: () => Promise<{
    ok: boolean;
    error?: string;
    removedCount: number;
  }>;
  updateUserRole: (id: string, role: UserRole) => void;
  saveRolePermissionConfig: (payload: {
    role: UserRole;
    active: boolean;
    modules: AppModule[];
    capabilities: Record<PermissionCapabilityKey, boolean>;
    newPassword?: string;
    roleUsername?: string;
    resetToDefault?: boolean;
  }) => Promise<{
    ok: boolean;
    error?: string;
    username?: string;
    resetPasswordHint?: string;
  }>;
  restoreBackup: (backup: HotelDatabase) => void;
  wipeTestData: (scope: TestWipeScope) => Promise<{ deletedDocs: number }>;
}

const HotelContext = createContext<HotelContextValue | null>(null);

function consumeFifoLayers(
  layers: CostLayer[],
  qtyToConsume: number,
  fallbackCost: number
): { remainingLayers: CostLayer[]; consumedCost: number } {
  let needed = qtyToConsume;
  let consumedCost = 0;
  const remainingLayers: CostLayer[] = [];

  for (const layer of layers) {
    if (needed <= 0) {
      remainingLayers.push(layer);
      continue;
    }
    if (layer.qtyRemaining <= needed) {
      consumedCost += layer.qtyRemaining * layer.unitCost;
      needed = round2(needed - layer.qtyRemaining);
    } else {
      consumedCost += needed * layer.unitCost;
      remainingLayers.push({
        ...layer,
        qtyRemaining: round2(layer.qtyRemaining - needed),
      });
      needed = 0;
    }
  }

  if (needed > 0) {
    consumedCost += needed * fallbackCost;
  }

  return {
    remainingLayers,
    consumedCost: round2(consumedCost),
  };
}

const EMPTY_DB: HotelDatabase = {
  catalogHydrated: false,
  staffPurgedV3: true,
  users: createSeedDatabase().users,
  tables: [],
  menuItems: createSeedDatabase().menuItems,
  orders: [],
  bills: [],
  inventory: [],
  movements: [],
  requisitions: [],
  storePurchases: [],
  storeReconciliations: [],
  barSales: [],
  kitchenBonos: [],
  cashierHandovers: [],
  bonoHandoverEntries: [],
  financeSubmissions: [],
  bottleReturns: [],
  dayLocks: [],
  employees: [],
  loans: [],
  payrollRuns: [],
  transactions: [],
  auditLogs: [],
  rolePermissions: buildDefaultRolePermissionConfigs(),
  jebenaBatches: [],
  deletedEmployeeIds: [],
  deletedUserIds: [],
};

function mergeInventoryWithCsv(
  baseInventory: InventoryItem[],
  csvItems: InventoryItem[]
): InventoryItem[] {
  const map = new Map<string, InventoryItem>();
  baseInventory.forEach((item) => map.set(sanitizeId(item.id), item));
  csvItems.forEach((item) => {
    const sid = sanitizeId(item.id);
    if (!map.has(sid)) {
      map.set(sid, item);
    }
  });
  return Array.from(map.values()).sort((a, b) => a.sku.localeCompare(b.sku));
}

export const HotelProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [serverUser, setServerUser] = useState<SystemUser | null>(null);
  const [requiresPasswordChange, setRequiresPasswordChange] = useState(false);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [serverStatusReady, setServerStatusReady] = useState(false);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceOwnerUid, setWorkspaceOwnerUid] = useState<string | null>(null);
  const [authRole, setAuthRole] = useState<UserRole>('cashier');
  const [authError, setAuthError] = useState<string | null>(null);
  const [workspaceAttempt, setWorkspaceAttempt] = useState(0);
  const [terminalSessionUserId, setTerminalSessionUserId] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const [opsHydrated, setOpsHydrated] = useState(false);

  const authTokenRef = useRef<string | null>(authToken);
  authTokenRef.current = authToken;
  const serverUserRef = useRef<SystemUser | null>(serverUser);
  serverUserRef.current = serverUser;
  const initialSessionPasswordRef = useRef<string | null>(null);
  const applyingRemotePollRef = useRef<boolean>(false);
  const lastLocalMutationAtRef = useRef<number>(0);
  const opsDirtyRef = useRef<boolean>(false);
  const replaceAllPendingRef = useRef<boolean>(false);
  const lastSyncedDirectorySigRef = useRef<string>('');

  const [db, setDbState] = useState<HotelDatabase>(EMPTY_DB);
  const setDb: React.Dispatch<React.SetStateAction<HotelDatabase>> = useCallback((action) => {
    if (!applyingRemotePollRef.current) {
      lastLocalMutationAtRef.current = Date.now();
      opsDirtyRef.current = true;
    }
    setDbState(action);
  }, []);

  const [prefs, setPrefs] = useState<HotelPrefs>(() => {
    try {
      const saved = localStorage.getItem(PREFS_STORAGE_KEY);
      if (saved) {
        return JSON.parse(saved) as HotelPrefs;
      }
    } catch {
      // ignore
    }
    return {
      language: 'en',
      calendarMode: 'dual',
      activeUserId: 'usr-owner',
    };
  });

  const [activeModule, setActiveModule] = useState<AppModule>('owner_manager');
  const [headerTasksByModule, setHeaderTasksByModule] = useState<
    Partial<Record<AppModule, HeaderTaskItem[]>>
  >({});
  const [activeTaskByModule, setActiveTaskByModule] = useState<
    Partial<Record<AppModule, string>>
  >({});
  const headerTasksRef = useRef(headerTasksByModule);
  headerTasksRef.current = headerTasksByModule;
  const activeTaskByModuleRef = useRef(activeTaskByModule);
  activeTaskByModuleRef.current = activeTaskByModule;

  const registerHeaderTasks = useCallback(
    (moduleId: AppModule, tasks: HeaderTaskItem[], defaultTaskId?: string) => {
      const prev = headerTasksRef.current[moduleId];
      const unchanged =
        prev &&
        prev.length === tasks.length &&
        prev.every(
          (item, i) =>
            item.id === tasks[i].id &&
            item.label === tasks[i].label &&
            String(item.badge ?? '') === String(tasks[i].badge ?? '')
        );
      if (!unchanged) {
        setHeaderTasksByModule((old) => ({ ...old, [moduleId]: tasks }));
      }
      const curTask = activeTaskByModuleRef.current[moduleId];
      if (curTask !== '__summary__' && (!curTask || !tasks.some((t) => t.id === curTask))) {
        const nextId = defaultTaskId && tasks.some((t) => t.id === defaultTaskId)
          ? defaultTaskId
          : tasks[0]?.id ?? '';
        if (nextId && nextId !== curTask) {
          setActiveTaskByModule((old) => ({ ...old, [moduleId]: nextId }));
        }
      }
    },
    []
  );

  const headerTasks = headerTasksByModule[activeModule] ?? [];
  const activeTaskId = activeTaskByModule[activeModule] ?? headerTasks[0]?.id ?? '';
  const setActiveTaskId = useCallback(
    (taskId: string) => {
      setActiveTaskByModule((old) => ({ ...old, [activeModule]: taskId }));
    },
    [activeModule]
  );

  const [quickActionModal, setQuickActionModal] = useState<
    'sale' | 'expense' | 'stock_in' | 'stock_out' | 'loan' | 'requisition' | null
  >(null);

  const saveTimerRef = useRef<number | null>(null);
  const dbRef = useRef<HotelDatabase>(db);
  dbRef.current = db;

  if (fatalError) {
    throw fatalError;
  }

  const runAsyncFirestore = (promise: Promise<unknown>) => {
    promise.catch((err) => {
      if (isTransientFirestoreError(err)) {
        console.warn('Firestore write deferred while offline; will sync automatically.', err);
        void ensureFirestoreNetwork();
        return;
      }
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    });
  };

  const commitFirestoreStrict = async (
    ops: Parameters<typeof fsWriteBundle>[0],
    pathLabel: string
  ): Promise<{ ok: boolean; deferredOffline?: boolean; error?: string }> => {
    if (!firebaseUser || !workspaceOwnerUid) return { ok: true };
    try {
      await fsWriteBundle(ops, pathLabel);
      return { ok: true };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (isTransientFirestoreError(err)) {
        console.warn(
          `Firestore write deferred while offline (${pathLabel}); will sync automatically.`,
          err
        );
        void ensureFirestoreNetwork();
        return { ok: true, deferredOffline: true };
      }
      try {
        handleFirestoreError(err, OperationType.WRITE, pathLabel);
      } catch (wrapped) {
        return {
          ok: false,
          error: wrapped instanceof Error ? wrapped.message : errMsg,
        };
      }
      return {
        ok: false,
        error: errMsg,
      };
    }
  };

  const handleSnapshotError = (err: unknown, pathLabel: string) => {
    if (isTransientFirestoreError(err)) {
      console.warn(`Firestore listener offline for ${pathLabel}; keeping local cached state.`, err);
      void ensureFirestoreNetwork();
      return;
    }
    try {
      handleFirestoreError(err, OperationType.GET, pathLabel);
    } catch (wrapped) {
      setFatalError(wrapped as Error);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }, [prefs]);

  // Check backend password-auth status and restore active HttpOnly cookie session if present
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch('/api/auth/status')
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
      fetch('/api/auth/me', { credentials: 'include' })
        .then(async (res) => (res.ok ? res.json().catch(() => null) : null))
        .catch(() => null),
    ])
      .then(async ([statusData, meData]) => {
        if (cancelled) return;
        if (statusData && typeof statusData.needsAdminSetup === 'boolean') {
          setNeedsAdminSetup(statusData.needsAdminSetup);
        }
        if (meData && meData.user && !auth.currentUser && !authTokenRef.current) {
          const u = meData.user as ServerUserDto;
          const mustChange = Boolean(meData.requiresPasswordChange || u.mustChangePassword);
          const mappedUser: SystemUser = {
            id: u.id,
            username: u.username,
            name: u.name,
            amharicName: u.amharicName || u.name,
            email: u.email,
            phone: u.phone || '',
            role: u.role,
            mustChangePassword: mustChange,
            ...(Array.isArray(u.customModules) ? { customModules: u.customModules } : {}),
            ...(u.customPermissions ? { customPermissions: u.customPermissions } : {}),
            active: u.active,
          };
          const restoredToken =
            typeof meData.token === 'string' && meData.token ? meData.token : 'cookie-session';
          const serverRPs = Array.isArray(meData.rolePermissions)
            ? (meData.rolePermissions as RolePermissionConfig[])
            : undefined;
          setAuthToken(restoredToken);
          setServerUser(mappedUser);
          setRequiresPasswordChange(mustChange);
          setAuthRole(u.role);
          setAuthError(null);
          setTerminalSessionUserId(null);
          setPrefs((p) => ({ ...p, activeUserId: u.id }));
          await hydratePasswordWorkspace(restoredToken, mappedUser, serverRPs);
        }
      })
      .finally(() => {
        if (!cancelled) setServerStatusReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Firebase Google Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setFirebaseAuthReady(true);
      setAuthError(null);
      setTerminalSessionUserId(null);
      if (!user) {
        if (!authTokenRef.current) {
          setWorkspaceReady(false);
          setWorkspaceOwnerUid(null);
          setDb(EMPTY_DB);
        }
        return;
      }
      // Clear any prior password-session state so Google Auth and Password Auth never mix
      if (authTokenRef.current || serverUserRef.current) {
        setAuthToken(null);
        setServerUser(null);
        setOpsHydrated(false);
      }
      setWorkspaceReady(false);
      ensureUserProfileAndWorkspace(user)
        .then(({ authRole: resolvedRole, catalogHydrated, workspaceOwnerUid: ownerUid }) => {
          setAuthRole(resolvedRole);
          setWorkspaceOwnerUid(ownerUid);
          setDb((prev) => ({ ...prev, catalogHydrated }));
          setAuthError(null);
          setWorkspaceReady(true);
        })
        .catch((err) => {
          setAuthError(err instanceof Error ? err.message : String(err));
          setWorkspaceReady(false);
        });
    });
    return () => unsubscribe();
  }, [workspaceAttempt]);

  const hydratePasswordWorkspace = async (
    token: string,
    loggedInUser: SystemUser,
    loginRolePermissions?: RolePermissionConfig[]
  ) => {
    setOpsHydrated(false);
    setWorkspaceReady(false);
    try {
      const isAdminSession =
        loggedInUser.role === 'owner' ||
        loggedInUser.role === 'manager' ||
        loggedInUser.role === 'audit' ||
        loggedInUser.role === 'itadmin';

      const [stateRes, usersRes, rolePermsRes, csvItems] = await Promise.all([
        token && !token.startsWith('offline-')
          ? fetch('/api/ops/state', { headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
          : Promise.resolve(null),
        token && !token.startsWith('offline-')
          ? fetch(isAdminSession ? '/api/auth/users' : '/api/auth/staff-directory', {
              headers: { Authorization: `Bearer ${token}` },
            }).catch(() => null)
          : Promise.resolve(null),
        token && !token.startsWith('offline-')
          ? fetch('/api/auth/role-permissions', {
              headers: { Authorization: `Bearer ${token}` },
            }).catch(() => null)
          : Promise.resolve(null),
        loadHotelCatalogFromCsvs(true).catch(() => [] as InventoryItem[]),
      ]);

      const stateJson =
        stateRes && stateRes.ok
          ? ((await stateRes.json()) as { state?: HotelDatabase | null })
          : null;
      const localCached = loadLocalOpsCache();
      const persisted = stateJson?.state && Array.isArray(stateJson.state.inventory)
        ? stateJson.state
        : localCached;
      const seed = createSeedDatabase();
      const cachedRolePerms = loadRolePermissionsCache();

      let baseState: HotelDatabase;
      if (persisted && Array.isArray(persisted.inventory)) {
        const cleanInv = sanitizeInventoryList(persisted.inventory);
        const cleanTx = (Array.isArray(persisted.transactions) ? persisted.transactions : []).filter(
          (tx) => String(tx.category) !== 'Hall Rental'
        );
        const persistedDeletedEmpSet = new Set(
          Array.isArray(persisted.deletedEmployeeIds) ? persisted.deletedEmployeeIds : []
        );
        const persistedDeletedUserSet = new Set(
          Array.isArray(persisted.deletedUserIds) ? persisted.deletedUserIds : []
        );
        baseState = {
          ...seed,
          ...persisted,
          tables: [],
          menuItems: normalizeStrictMenuItems(
            Array.isArray(persisted.menuItems) && persisted.menuItems.length > 0
              ? persisted.menuItems
              : seed.menuItems
          ),
          orders: Array.isArray(persisted.orders) ? persisted.orders : [],
          bills: Array.isArray(persisted.bills) ? persisted.bills : [],
          inventory:
            cleanInv.length > 0
              ? cleanInv
              : mergeInventoryWithCsv(seed.inventory, csvItems),
          movements: Array.isArray(persisted.movements)
            ? persisted.movements
            : seed.movements,
          requisitions: Array.isArray(persisted.requisitions)
            ? persisted.requisitions
            : seed.requisitions,
          storePurchases: Array.isArray(persisted.storePurchases)
            ? persisted.storePurchases
            : seed.storePurchases,
          storeReconciliations: Array.isArray(persisted.storeReconciliations)
            ? persisted.storeReconciliations
            : seed.storeReconciliations,
          barSales: Array.isArray(persisted.barSales) ? persisted.barSales : seed.barSales,
          kitchenBonos: Array.isArray(persisted.kitchenBonos)
            ? persisted.kitchenBonos
            : seed.kitchenBonos,
          cashierHandovers: Array.isArray(persisted.cashierHandovers)
            ? persisted.cashierHandovers
            : seed.cashierHandovers,
          bonoHandoverEntries: Array.isArray(persisted.bonoHandoverEntries)
            ? persisted.bonoHandoverEntries
            : [],
          financeSubmissions: Array.isArray(persisted.financeSubmissions)
            ? persisted.financeSubmissions
            : seed.financeSubmissions,
          bottleReturns: Array.isArray(persisted.bottleReturns)
            ? persisted.bottleReturns
            : seed.bottleReturns,
          dayLocks: Array.isArray(persisted.dayLocks) ? persisted.dayLocks : seed.dayLocks,
          employees: Array.isArray(persisted.employees)
            ? persisted.employees.filter((emp) => !persistedDeletedEmpSet.has(emp.id))
            : [],
          users: (Array.isArray(persisted.users) ? persisted.users : seed.users).filter(
            (u) => !persistedDeletedUserSet.has(u.id)
          ),
          deletedEmployeeIds: Array.from(persistedDeletedEmpSet),
          deletedUserIds: Array.from(persistedDeletedUserSet),
          loans: Array.isArray(persisted.loans) ? persisted.loans : seed.loans,
          payrollRuns: Array.isArray(persisted.payrollRuns)
            ? persisted.payrollRuns
            : seed.payrollRuns,
          transactions: Array.isArray(persisted.transactions) ? cleanTx : seed.transactions,
          auditLogs: Array.isArray(persisted.auditLogs) ? persisted.auditLogs : seed.auditLogs,
          jebenaBatches: Array.isArray(persisted.jebenaBatches) ? persisted.jebenaBatches : [],
          rolePermissions: mergeRolePermissionLists(cachedRolePerms, persisted.rolePermissions),
          staffPurgedV3: Boolean(persisted.staffPurgedV3),
        };
        if (!persisted.staffPurgedV3) {
          const keptEmployees = baseState.employees.filter((emp) => {
            const title = String(emp.roleTitle || '').trim().toLowerCase();
            return emp.id !== 'emp-samuel' && title === 'owner';
          });
          const keptEmpIds = new Set(keptEmployees.map((e) => e.id));
          const removedUserIds = baseState.users
            .filter((u) => u.role !== 'owner')
            .map((u) => u.id);
          const removedEmpIds = baseState.employees
            .filter((e) => !keptEmpIds.has(e.id))
            .map((e) => e.id);
          baseState = {
            ...baseState,
            staffPurgedV3: true,
            users: baseState.users.filter((u) => u.role === 'owner'),
            employees: keptEmployees,
            deletedEmployeeIds: Array.from(
              new Set([...(baseState.deletedEmployeeIds ?? []), ...removedEmpIds, 'emp-samuel'])
            ),
            deletedUserIds: Array.from(
              new Set([...(baseState.deletedUserIds ?? []), ...removedUserIds, 'usr-manager'])
            ),
            loans: baseState.loans.filter(
              (l) => l.id !== 'loan-seed-1' && keptEmpIds.has(l.employeeId)
            ),
            payrollRuns: baseState.payrollRuns.filter((pr) => pr.id !== 'pay-seed-1'),
          };
        }
      } else {
        baseState = {
          ...seed,
          staffPurgedV3: true,
          employees: [],
          loans: [],
          payrollRuns: [],
          deletedEmployeeIds: [],
          deletedUserIds: [],
          inventory: mergeInventoryWithCsv(seed.inventory, csvItems),
          catalogHydrated: true,
          jebenaBatches: [],
          rolePermissions: cachedRolePerms,
        };
      }

      if (usersRes && usersRes.ok) {
        const uData = (await usersRes.json()) as { users?: ServerUserDto[] };
        if (Array.isArray(uData.users) && uData.users.length > 0) {
          const delUserSet = new Set(baseState.deletedUserIds ?? []);
          const mergedUsers: SystemUser[] = uData.users
            .filter((su) => !delUserSet.has(su.id))
            .map((su) => ({
              id: su.id,
              username: su.username,
              name: su.name,
              amharicName: su.amharicName || su.name,
              email: su.email,
              phone: su.phone,
              role: su.role,
              ...(su.pinCode ? { pinCode: su.pinCode } : {}),
              ...(Array.isArray(su.customModules) ? { customModules: su.customModules } : {}),
              ...(su.customPermissions ? { customPermissions: su.customPermissions } : {}),
              active: su.active,
            }));
          if (mergedUsers.length > 0) {
            baseState = { ...baseState, users: mergedUsers, staffPurgedV3: true };
          }
        }
      }

      let serverRolePerms: RolePermissionConfig[] | null = loginRolePermissions ?? null;
      if (!serverRolePerms && rolePermsRes && rolePermsRes.ok) {
        const rpJson = (await rolePermsRes.json()) as { rolePermissions?: RolePermissionConfig[] };
        if (Array.isArray(rpJson.rolePermissions)) {
          serverRolePerms = rpJson.rolePermissions;
        }
      }
      if (serverRolePerms) {
        const mergedRP = mergeRolePermissionLists(cachedRolePerms, serverRolePerms);
        baseState = { ...baseState, rolePermissions: mergedRP };
        saveRolePermissionsCache(mergedRP);
      }

      applyingRemotePollRef.current = true;
      try {
        setDb(baseState);
        saveLocalOpsCache(baseState);
        opsDirtyRef.current = false;
      } finally {
        applyingRemotePollRef.current = false;
      }
      setOpsHydrated(true);
      setWorkspaceReady(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to load workspace');
    }
  };

  const getOpsSyncHeaders = useCallback(async (): Promise<Record<string, string> | null> => {
    const tok = authTokenRef.current;
    if (tok && !tok.startsWith('offline-') && !auth.currentUser) {
      return {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok}`,
      };
    }
    if (auth.currentUser) {
      try {
        const idToken = await auth.currentUser.getIdToken();
        return {
          'Content-Type': 'application/json',
          Authorization: `Firebase ${idToken}`,
        };
      } catch {
        return null;
      }
    }
    return null;
  }, []);

  const refreshWorkspaceState = useCallback(async () => {
    if (opsDirtyRef.current || Date.now() - lastLocalMutationAtRef.current < 1500) {
      return;
    }
    const headers = await getOpsSyncHeaders();
    if (!headers) return;
    try {
      const res = await fetch('/api/ops/state', { headers, credentials: 'include' });
      if (!res.ok) return;
      const json = (await res.json().catch(() => null)) as { state?: HotelDatabase | null } | null;
      const incoming = json?.state;
      if (!incoming || !Array.isArray(incoming.inventory)) return;
      if (opsDirtyRef.current || Date.now() - lastLocalMutationAtRef.current < 1500) {
        return;
      }
      const cachedRolePerms = loadRolePermissionsCache();
      applyingRemotePollRef.current = true;
      try {
        setDb((prev) => {
          const isGoogleMode = Boolean(auth.currentUser);
          const cleanInv = sanitizeInventoryList(incoming.inventory);
          const cleanTx = (Array.isArray(incoming.transactions) ? incoming.transactions : []).filter(
            (tx) => String(tx.category) !== 'Hall Rental'
          );
          const mergedMenu =
            Array.isArray(incoming.menuItems) && incoming.menuItems.length > 0
              ? mergeClientMenuItemsLists(prev.menuItems, normalizeStrictMenuItems(incoming.menuItems))
              : prev.menuItems;

          const mergedDeletedEmpIds = Array.from(
            new Set([
              ...(prev.deletedEmployeeIds ?? []),
              ...(Array.isArray(incoming.deletedEmployeeIds) ? incoming.deletedEmployeeIds : []),
            ])
          );
          const mergedDeletedUserIds = Array.from(
            new Set([
              ...(prev.deletedUserIds ?? []),
              ...(Array.isArray(incoming.deletedUserIds) ? incoming.deletedUserIds : []),
            ])
          );
          const delEmpSet = new Set(mergedDeletedEmpIds);
          const delUserSet = new Set(mergedDeletedUserIds);

          const baseMerged = {
            ...prev,
            staffPurgedV3: Boolean(incoming.staffPurgedV3 ?? prev.staffPurgedV3),
            deletedEmployeeIds: mergedDeletedEmpIds,
            deletedUserIds: mergedDeletedUserIds,
            storePurchases: mergeUnionByRankAndTime('storePurchases', prev.storePurchases, incoming.storePurchases),
            requisitions: mergeUnionByRankAndTime('requisitions', prev.requisitions, incoming.requisitions),
            storeReconciliations: mergeUnionByRankAndTime(
              'storeReconciliations',
              prev.storeReconciliations,
              incoming.storeReconciliations
            ),
            bonoHandoverEntries: mergeUnionByRankAndTime(
              'bonoHandoverEntries',
              prev.bonoHandoverEntries,
              incoming.bonoHandoverEntries
            ),
            bottleReturns: mergeUnionByRankAndTime('bottleReturns', prev.bottleReturns, incoming.bottleReturns),
            cashierHandovers: mergeUnionByRankAndTime(
              'cashierHandovers',
              prev.cashierHandovers,
              incoming.cashierHandovers
            ),
            financeSubmissions: mergeUnionByRankAndTime(
              'financeSubmissions',
              prev.financeSubmissions,
              incoming.financeSubmissions
            ),
            barSales: mergeUnionByRankAndTime('barSales', prev.barSales, incoming.barSales),
            kitchenBonos: mergeUnionByRankAndTime('kitchenBonos', prev.kitchenBonos, incoming.kitchenBonos),
            jebenaBatches: mergeUnionByRankAndTime(
              'jebenaBatches',
              prev.jebenaBatches ?? [],
              incoming.jebenaBatches
            ),
          };

          if (isGoogleMode) {
            return {
              ...baseMerged,
              ...(cleanInv.length > 0 ? { inventory: mergeClientInventoryLists(prev.inventory, cleanInv) } : {}),
              menuItems: mergedMenu,
              orders: mergeUnionByRankAndTime('orders', prev.orders, incoming.orders),
              bills: mergeUnionByRankAndTime('bills', prev.bills, incoming.bills),
            };
          }

          const mergedRP = mergeRolePermissionLists(cachedRolePerms, incoming.rolePermissions);
          saveRolePermissionsCache(mergedRP);
          const mergedUsersRaw =
            Array.isArray(incoming.users) && incoming.users.length > 0
              ? incoming.users
              : prev.users;
          return {
            ...baseMerged,
            catalogHydrated: Boolean(incoming.catalogHydrated ?? prev.catalogHydrated),
            menuItems: mergedMenu,
            orders: mergeUnionByRankAndTime('orders', prev.orders, incoming.orders),
            bills: mergeUnionByRankAndTime('bills', prev.bills, incoming.bills),
            inventory: cleanInv.length > 0 ? mergeClientInventoryLists(prev.inventory, cleanInv) : prev.inventory,
            movements: mergeUnionByRankAndTime('movements', prev.movements, incoming.movements),
            dayLocks: mergeUnionByRankAndTime('dayLocks', prev.dayLocks, incoming.dayLocks),
            employees: mergeUnionByRankAndTime('employees', prev.employees, incoming.employees).filter(
              (e) => !delEmpSet.has(e.id)
            ),
            loans: mergeUnionByRankAndTime('loans', prev.loans, incoming.loans),
            payrollRuns: mergeUnionByRankAndTime('payrollRuns', prev.payrollRuns, incoming.payrollRuns),
            transactions: mergeUnionByRankAndTime('transactions', prev.transactions, cleanTx),
            auditLogs: mergeUnionByRankAndTime('auditLogs', prev.auditLogs, incoming.auditLogs).slice(0, 400),
            users: mergedUsersRaw.filter((u) => !delUserSet.has(u.id)),
            rolePermissions: mergedRP,
          };
        });
      } finally {
        applyingRemotePollRef.current = false;
      }
    } catch {
      // Non-fatal background poll
    }
  }, [getOpsSyncHeaders, setDb]);

  // Persist ops state immediately on local change across BOTH Password and Google sessions
  useEffect(() => {
    const canSyncPassword = Boolean(authToken && opsHydrated && !firebaseUser);
    const canSyncGoogle = Boolean(firebaseUser && workspaceReady);
    if (!canSyncPassword && !canSyncGoogle) return;
    if (!opsDirtyRef.current) return;

    saveLocalOpsCache(db);
    if (authToken?.startsWith('offline-')) {
      opsDirtyRef.current = false;
      return;
    }
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    const useReplaceAll = replaceAllPendingRef.current;
    saveTimerRef.current = window.setTimeout(async () => {
      const headers = await getOpsSyncHeaders();
      if (!headers) return;
      const safeSnapshot: HotelDatabase = {
        ...dbRef.current,
        users: dbRef.current.users.map(({ pinCode: _pin, ...rest }) => rest),
      };
      fetch('/api/ops/state', {
        method: 'PUT',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          state: safeSnapshot,
          ...(useReplaceAll ? { replaceAll: true } : {}),
        }),
      })
        .then((res) => {
          if (res.ok) {
            opsDirtyRef.current = false;
            replaceAllPendingRef.current = false;
          }
        })
        .catch(() => {
          // Non-fatal background sync (local fallback cache remains updated)
        });
    }, 60);

    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [db, authToken, opsHydrated, firebaseUser, workspaceReady, getOpsSyncHeaders]);

  // Live background sync poll every 5s + on focus/visibility so Owner <-> Store <-> Cashier stay in sync
  useEffect(() => {
    const canPollPassword = Boolean(
      authToken && !authToken.startsWith('offline-') && opsHydrated && !firebaseUser
    );
    const canPollGoogle = Boolean(firebaseUser && workspaceReady);
    if (!canPollPassword && !canPollGoogle) return;

    const timer = window.setInterval(() => {
      void refreshWorkspaceState();
    }, 5000);
    const onFocus = () => {
      void refreshWorkspaceState();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshWorkspaceState();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [authToken, opsHydrated, firebaseUser, workspaceReady, refreshWorkspaceState]);

  // Immediate server/local flush helper for critical staff & HR mutations
  const flushOpsStateToServer = async (snapshot: HotelDatabase, replaceAll = false) => {
    lastLocalMutationAtRef.current = Date.now();
    saveLocalOpsCache(snapshot);
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (authTokenRef.current?.startsWith('offline-')) {
      opsDirtyRef.current = false;
      replaceAllPendingRef.current = false;
      return;
    }
    const headers = await getOpsSyncHeaders();
    if (!headers) return;
    const safeSnapshot: HotelDatabase = {
      ...snapshot,
      users: snapshot.users.map(({ pinCode: _pin, ...rest }) => rest),
    };
    try {
      const res = await fetch('/api/ops/state', {
        method: 'PUT',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          state: safeSnapshot,
          ...(replaceAll ? { replaceAll: true } : {}),
        }),
      });
      if (res.ok) {
        opsDirtyRef.current = false;
        replaceAllPendingRef.current = false;
      }
    } catch {
      // Non-fatal fallback; local cache already updated
    }
  };

  // Keep local fallback cache refreshed during active Firebase sessions for offline resilience
  useEffect(() => {
    if (!firebaseUser || !workspaceReady) return;
    const timer = window.setTimeout(() => {
      saveLocalOpsCache(db);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [db, firebaseUser, workspaceReady]);

  // Auto-recover Firebase workspace bootstrap when browser regains connectivity
  useEffect(() => {
    if (!firebaseUser || workspaceReady) return;
    const handleOnlineReconnect = () => {
      void ensureFirestoreNetwork().then(() => {
        setAuthError(null);
        setWorkspaceAttempt((c) => c + 1);
      });
    };
    window.addEventListener('online', handleOnlineReconnect);
    return () => window.removeEventListener('online', handleOnlineReconnect);
  }, [firebaseUser, workspaceReady]);

  // Automatically flush cached local state to server when connectivity returns
  useEffect(() => {
    if (!authToken || !opsHydrated || firebaseUser || authToken.startsWith('offline-')) return;
    const handleOnline = () => {
      const latest = loadLocalOpsCache() || dbRef.current;
      fetch('/api/ops/state', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ state: latest }),
      })
        .then((res) => {
          if (res.ok) opsDirtyRef.current = false;
        })
        .catch(() => {});
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [authToken, opsHydrated, firebaseUser]);

  const retryWorkspaceConnection = () => {
    void ensureFirestoreNetwork();
    setAuthError(null);
    setWorkspaceAttempt((c) => c + 1);
  };

  const loginWithPassword: HotelContextValue['loginWithPassword'] = async (
    username,
    password,
    role
  ) => {
    const cleanUser = username.trim();
    const cleanPass = password.trim();
    if (!cleanUser || !cleanPass) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'እባክዎ የተጠቃሚ ስም እና የይለፍ ቃል ያስገቡ።'
            : 'Please enter both username and password.',
      };
    }

    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ username: cleanUser, password: cleanPass, role }),
      });
      const data = await res.json().catch(() => null);
      if (res.status >= 400 && res.status < 500) {
        return {
          ok: false,
          error:
            (data && typeof data.error === 'string' && data.error) ||
            'የተሳሳተ የተጠቃሚ ስም ወይም የይለፍ ቃል። / Invalid username or password.',
        };
      }
      if (!res.ok || !data || !data.user || !data.token) {
        throw new Error('Auth API unavailable');
      }
      const u = data.user as ServerUserDto;
      const mustChange = Boolean(data.requiresPasswordChange || u.mustChangePassword);
      const mappedUser: SystemUser = {
        id: u.id,
        username: u.username,
        name: u.name,
        amharicName: u.amharicName || u.name,
        email: u.email,
        phone: u.phone || '',
        role: u.role,
        mustChangePassword: mustChange,
        ...(Array.isArray(u.customModules) ? { customModules: u.customModules } : {}),
        ...(u.customPermissions ? { customPermissions: u.customPermissions } : {}),
        active: u.active,
      };
      const serverRPs = Array.isArray(data.rolePermissions)
        ? (data.rolePermissions as RolePermissionConfig[])
        : undefined;
      initialSessionPasswordRef.current = cleanPass;
      setAuthToken(data.token);
      setServerUser(mappedUser);
      setRequiresPasswordChange(mustChange);
      setAuthRole(u.role);
      setAuthError(null);
      setTerminalSessionUserId(null);
      setPrefs((p) => ({ ...p, activeUserId: u.id }));
      await hydratePasswordWorkspace(data.token, mappedUser, serverRPs);
      return { ok: true };
    } catch {
      // Offline / static host fallback ONLY: check cached role_permissions verifiers and defaults
      const cachedRPs = loadRolePermissionsCache();
      const cachedOps = loadLocalOpsCache();
      const seed = createSeedDatabase();
      const delUserSet = new Set(cachedOps?.deletedUserIds ?? []);
      const cachedUsers = (
        cachedOps && Array.isArray(cachedOps.users) && cachedOps.users.length > 0
          ? cachedOps.users
          : seed.users
      ).filter((cu) => !delUserSet.has(cu.id));
      const cleanLower = cleanUser.toLowerCase();

      let offlineUser: SystemUser | null = null;
      let disabledMatch = false;

      const defaultPriority: UserRole[] = ACTIVE_UI_ROLES;

      if (cleanLower === 'hotel') {
        for (const rp of cachedRPs) {
          if (rp.passwordHash && (await verifyPasswordSaltedSha256(cleanPass, rp.passwordHash))) {
            if (!rp.active) {
              disabledMatch = true;
              continue;
            }
            const candidate =
              cachedUsers.find((cu) => cu.role === rp.role && cu.active) ??
              cachedUsers.find((cu) => cu.role === rp.role);
            if (candidate && !candidate.active) {
              disabledMatch = true;
              continue;
            }
            if (candidate) {
              offlineUser = candidate;
              break;
            }
            if (rp.role === 'owner') {
              offlineUser = {
                id: 'usr-owner',
                username: rp.roleUsername || DEFAULT_ROLE_USERNAMES[rp.role],
                name: rp.label,
                amharicName: rp.amharicLabel,
                email: 'misganalead28@gmail.com',
                phone: '',
                role: rp.role,
                active: true,
              };
              break;
            }
          }
        }
        if (!offlineUser && !disabledMatch) {
          for (const r of defaultPriority) {
            if (cleanPass !== DEFAULT_ROLE_PASSWORDS[r]) continue;
            const rp = cachedRPs.find((item) => item.role === r);
            if (rp?.passwordCustomized) continue;
            if (rp && !rp.active) {
              disabledMatch = true;
              break;
            }
            const candidate =
              cachedUsers.find((cu) => cu.role === r && cu.active) ??
              cachedUsers.find((cu) => cu.role === r);
            if (candidate && !candidate.active) {
              disabledMatch = true;
              break;
            }
            offlineUser = candidate ?? {
              id: `usr-${r}`,
              username: rp?.roleUsername || DEFAULT_ROLE_USERNAMES[r],
              name: rp?.label || r,
              amharicName: rp?.amharicLabel || r,
              email: `${r}@sidamarediethotel.et`,
              phone: '',
              role: r,
              active: true,
            };
            break;
          }
        }
      } else {
        // Offline support for all active roles, customized roleUsernames, and registered usernames/emails
        const aliasToRole: Record<string, UserRole> = {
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
        const matchedUserRecord = cachedUsers.find(
          (cu) =>
            (cu.username ?? '').trim().toLowerCase() === cleanLower ||
            cu.email.trim().toLowerCase() === cleanLower
        );
        const matchedRolePermByUsername = cachedRPs.find(
          (rp) => (rp.roleUsername ?? '').trim().toLowerCase() === cleanLower
        );
        const mappedRole =
          matchedUserRecord?.role ?? matchedRolePermByUsername?.role ?? aliasToRole[cleanLower];
        if (mappedRole) {
          const rp = cachedRPs.find((item) => item.role === mappedRole);
          const customOk = Boolean(
            rp?.passwordHash && (await verifyPasswordSaltedSha256(cleanPass, rp.passwordHash))
          );
          const defaultOk = !rp?.passwordCustomized && cleanPass === DEFAULT_ROLE_PASSWORDS[mappedRole];
          if (customOk || defaultOk) {
            if (rp && !rp.active) {
              disabledMatch = true;
            } else if (matchedUserRecord && !matchedUserRecord.active) {
              disabledMatch = true;
            } else if (matchedUserRecord) {
              offlineUser = matchedUserRecord;
            } else if (ACTIVE_UI_ROLES.includes(mappedRole)) {
              offlineUser = {
                id: `usr-${mappedRole}`,
                username: rp?.roleUsername || DEFAULT_ROLE_USERNAMES[mappedRole],
                name: rp?.label || ROLE_DISPLAY_META[mappedRole].label,
                amharicName: rp?.amharicLabel || ROLE_DISPLAY_META[mappedRole].amharicLabel,
                email: `${mappedRole}@sidamarediethotel.et`,
                phone: '',
                role: mappedRole,
                active: true,
              };
            }
          }
        }
      }

      if (disabledMatch && !offlineUser) {
        return {
          ok: false,
          error:
            'ይህ ክፍል/ተጠቃሚ ታግዷል። / Access for this role or account is currently disabled.',
        };
      }
      if (offlineUser) {
        const offlineRP = cachedRPs.find((r) => r.role === offlineUser!.role);
        const offlineNeedsPwd = Boolean(
          offlineUser.mustChangePassword ||
            cleanPass === UNIFIED_DEFAULT_PASSWORD ||
            (!offlineRP?.passwordCustomized && !offlineRP?.passwordHash)
        );
        const offlineToken = `offline-${offlineUser.id}-${Date.now()}`;
        initialSessionPasswordRef.current = cleanPass;
        setAuthToken(offlineToken);
        setServerUser({ ...offlineUser, mustChangePassword: offlineNeedsPwd });
        setRequiresPasswordChange(offlineNeedsPwd);
        setAuthRole(offlineUser.role);
        setAuthError(null);
        setTerminalSessionUserId(null);
        setPrefs((p) => ({ ...p, activeUserId: offlineUser!.id }));
        await hydratePasswordWorkspace(offlineToken, offlineUser, cachedRPs);
        return { ok: true };
      }

      return {
        ok: false,
        error:
          'የተሳሳተ የተጠቃሚ ስም ወይም የይለፍ ቃል / Unable to reach auth server.',
      };
    }
  };

  const changePassword: HotelContextValue['changePassword'] = async (currentPassword, newPassword) => {
    if (!authToken) return { ok: false, error: 'Please sign in again before changing your password.' };
    const cleanNew = newPassword.trim();
    if (cleanNew.length < 4) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'አዲሱ የይለፍ ቃል ቢያንስ 4 ቁምፊ መሆን አለበት።'
            : 'New password must be at least 4 characters.',
      };
    }
    if (cleanNew === UNIFIED_DEFAULT_PASSWORD) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `እባክዎ ከመነሻው ፓስወርድ (${UNIFIED_DEFAULT_PASSWORD}) የተለየ የግል ፓስወርድ ይምረጡ።`
            : `Please choose a personal password different from the default (${UNIFIED_DEFAULT_PASSWORD}).`,
      };
    }
    const effectiveCurrent =
      currentPassword.trim() || initialSessionPasswordRef.current || UNIFIED_DEFAULT_PASSWORD;

    if (!authToken.startsWith('offline-')) {
      try {
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            currentPassword: effectiveCurrent,
            newPassword: cleanNew,
            firstLoginSetup: requiresPasswordChange,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return { ok: false, error: data.error || 'Unable to change password.' };
        }
        initialSessionPasswordRef.current = null;
        setRequiresPasswordChange(false);
        const updatedServerUser: SystemUser | null = serverUser
          ? { ...serverUser, mustChangePassword: false }
          : null;
        if (updatedServerUser) {
          setServerUser(updatedServerUser);
        }
        const newVerifier = await hashPasswordSaltedSha256(cleanNew);
        const cachedList = loadRolePermissionsCache();
        const serverRPs = Array.isArray(data.rolePermissions)
          ? (data.rolePermissions as RolePermissionConfig[])
          : undefined;
        let nextRolePerms = mergeRolePermissionLists(cachedList, serverRPs);
        if (updatedServerUser) {
          nextRolePerms = nextRolePerms.map((rp) =>
            rp.role === updatedServerUser.role
              ? { ...rp, passwordHash: newVerifier, passwordCustomized: true }
              : rp
          );
        }
        saveRolePermissionsCache(nextRolePerms);
        setDb((prev) => ({
          ...prev,
          users: updatedServerUser
            ? prev.users.map((u) =>
                u.id === updatedServerUser.id ? { ...u, mustChangePassword: false } : u
              )
            : prev.users,
          rolePermissions: nextRolePerms,
        }));
        return { ok: true };
      } catch {
        return { ok: false, error: 'Unable to reach authentication server.' };
      }
    }

    // Offline fallback update
    const targetUser = serverUser ?? activeUser;
    const cachedList = loadRolePermissionsCache();
    const newVerifier = await hashPasswordSaltedSha256(cleanNew);
    const nextRolePerms = cachedList.map((rp) =>
      rp.role === targetUser.role
        ? { ...rp, passwordHash: newVerifier, passwordCustomized: true }
        : rp
    );
    saveRolePermissionsCache(nextRolePerms);
    initialSessionPasswordRef.current = null;
    setRequiresPasswordChange(false);
    if (serverUser) {
      setServerUser({ ...serverUser, mustChangePassword: false });
    }
    setDb((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === targetUser.id ? { ...u, mustChangePassword: false } : u
      ),
      rolePermissions: nextRolePerms,
    }));
    return { ok: true };
  };

  const signInWithGoogle: HotelContextValue['signInWithGoogle'] = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      return { ok: true };
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? String(error.code)
        : '';
      const currentHost =
        typeof window !== 'undefined' && window.location.hostname
          ? window.location.hostname
          : 'this domain';
      const messages: Record<string, string> = {
        'auth/popup-closed-by-user':
          prefs.language === 'am'
            ? 'የGoogle መግቢያ ተቋርጧል። እባክዎ እንደገና ይሞክሩ ወይም ከላይ በUsername እና Password ይግቡ።'
            : 'Google sign-in was cancelled.',
        'auth/popup-blocked':
          prefs.language === 'am'
            ? 'እባክዎ ለዚህ ድረ-ገጽ Pop-up ይፍቀዱ ወይም ከላይ በUsername እና Password ይግቡ።'
            : 'Allow pop-ups for this site, then try Google sign-in again.',
        'auth/operation-not-allowed':
          prefs.language === 'am'
            ? 'Google Sign-In በFirebase ውስጥ አልተከፈተም። ከላይ በUsername እና Password ይግቡ።'
            : 'Google sign-in is not enabled in Firebase Authentication.',
        'auth/unauthorized-domain':
          prefs.language === 'am'
            ? `ይህ ዶሜይን (${currentHost}) በFirebase Authorized domains ውስጥ አልተጨመረም። በFirebase Console ውስጥ ይጨምሩት ወይም ከላይ በUsername (Hotel) እና Password ወዲያውኑ ይግቡ።`
            : `Domain "${currentHost}" is not in Firebase Authorized domains. Add it in Firebase Console -> Authentication -> Settings -> Authorized domains, or sign in right above with Username (Hotel) & Password.`,
      };
      return {
        ok: false,
        error: messages[code] || 'Unable to sign in with Google. Please try again.',
      };
    }
  };

  const setupAdminPassword: HotelContextValue['setupAdminPassword'] = async (payload) => {
    try {
      const res = await fetch('/api/auth/setup-admin', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to configure admin password.' };
      }
      const u = data.user as ServerUserDto;
      const mustChange = Boolean(data.requiresPasswordChange || u.mustChangePassword);
      const mappedUser: SystemUser = {
        id: u.id,
        username: u.username,
        name: u.name,
        amharicName: u.amharicName || u.name,
        email: u.email,
        phone: u.phone || '',
        role: u.role,
        mustChangePassword: mustChange,
        active: u.active,
      };
      setNeedsAdminSetup(false);
      setAuthToken(data.token);
      setServerUser(mappedUser);
      setRequiresPasswordChange(mustChange);
      setAuthRole(u.role);
      setAuthError(null);
      setTerminalSessionUserId(null);
      setPrefs((p) => ({ ...p, activeUserId: u.id }));
      await hydratePasswordWorkspace(data.token, mappedUser);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach authentication server.' };
    }
  };

  const verifyManagerOverride: HotelContextValue['verifyManagerOverride'] = async (
    username,
    password
  ) => {
    if (authToken) {
      try {
        const res = await fetch('/api/auth/verify-override', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ username: username.trim(), password }),
        });
        const data = await res.json();
        if (!res.ok || !data.approved) {
          return { ok: false, error: data.error || 'Manager override denied.' };
        }
        return { ok: true, approverName: String(data.approverName || 'Manager') };
      } catch {
        return { ok: false, error: 'Override verification service unavailable.' };
      }
    }

    // Google Firebase mode fallback: match active Manager / Owner / IT Admin PIN
    const cleanUser = username.trim().toLowerCase();
    const cleanPass = password.trim();
    const approver = db.users.find(
      (u) =>
        u.active &&
        (u.role === 'owner' || u.role === 'manager' || u.role === 'itadmin') &&
        ((u.username?.toLowerCase() === cleanUser || u.email.toLowerCase() === cleanUser) &&
          (u.pinCode ?? '').trim() === cleanPass)
    );
    if (!approver) {
      return {
        ok: false,
        error: 'Invalid Manager/Owner username or Staff PIN.',
      };
    }
    return { ok: true, approverName: approver.name };
  };

  const applyRemoteDbUpdate = useCallback((updater: React.SetStateAction<HotelDatabase>) => {
    applyingRemotePollRef.current = true;
    try {
      setDb(updater);
    } finally {
      applyingRemotePollRef.current = false;
    }
  }, [setDb]);

  // Firestore real-time listeners (when Google signed in)
  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser || !workspaceReady || !workspaceOwnerUid) return;

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        buildScopedQuery('system_users', workspaceOwnerUid),
        (snap) => {
          const delUserSet = new Set(dbRef.current.deletedUserIds ?? []);
          const rows = snap.docs
            .flatMap((d) => {
              const data = d.data();
              const uid = String(data.id ?? d.id);
              if (delUserSet.has(uid)) return [];
              const email = String(data.email ?? '');
              return [{
                id: uid,
                username: data.username ? String(data.username) : undefined,
                name: String(data.name ?? ''),
                amharicName: String(data.amharicName ?? ''),
                email,
                role: (data.role as UserRole) ?? 'cashier',
                phone: String(data.phone ?? ''),
                pinCode: data.pinCode ? String(data.pinCode) : undefined,
                mustChangePassword:
                  typeof data.mustChangePassword === 'boolean' ? data.mustChangePassword : undefined,
                customModules: Array.isArray(data.customModules)
                  ? (data.customModules as AppModule[])
                  : undefined,
                customPermissions:
                  data.customPermissions && typeof data.customPermissions === 'object'
                    ? (data.customPermissions as Partial<Record<PermissionCapabilityKey, boolean>>)
                    : undefined,
                active: Boolean(data.active ?? true),
              } satisfies SystemUser];
            })
            .sort((a, b) => a.id.localeCompare(b.id));

          const hasOwner = rows.some((u) => u.role === 'owner');
          const nextUsers = hasOwner ? rows : [createSeedDatabase().users[0], ...rows];

          applyRemoteDbUpdate((prev) => {
            const nextState = { ...prev, users: nextUsers };
            saveLocalOpsCache(nextState);
            return nextState;
          });

          if (
            !snap.metadata.fromCache &&
            (isBootstrappedAdminEmail(firebaseUser.email) ||
              authRole === 'owner' ||
              authRole === 'manager')
          ) {
            const sig = nextUsers
              .map((u) => `${u.id}:${u.username ?? ''}:${u.name}:${u.role}:${u.active ? 1 : 0}`)
              .join('|');
            if (sig !== lastSyncedDirectorySigRef.current) {
              lastSyncedDirectorySigRef.current = sig;
              void firebaseUser
                .getIdToken()
                .then((idToken) =>
                  fetch('/api/auth/sync-directory', {
                    method: 'POST',
                    credentials: 'include',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Firebase ${idToken}`,
                      'X-Requested-With': 'XMLHttpRequest',
                    },
                    body: JSON.stringify({
                      users: nextUsers,
                      deletedUserIds: dbRef.current.deletedUserIds ?? [],
                    }),
                  })
                )
                .catch(() => {});
            }
          }
        },
        (err) => handleSnapshotError(err, 'system_users')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('role_permissions', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: (data.role as UserRole) ?? (d.id as UserRole),
              role: (data.role as UserRole) ?? (d.id as UserRole),
              label: String(data.label ?? d.id),
              amharicLabel: String(data.amharicLabel ?? d.id),
              active: Boolean(data.active ?? true),
              modules: Array.isArray(data.modules) ? (data.modules as AppModule[]) : [],
              capabilities:
                data.capabilities && typeof data.capabilities === 'object'
                  ? (data.capabilities as Record<PermissionCapabilityKey, boolean>)
                  : ({} as Record<PermissionCapabilityKey, boolean>),
              roleUsername: data.roleUsername ? String(data.roleUsername) : undefined,
              passwordHash: data.passwordHash ? String(data.passwordHash) : undefined,
              passwordCustomized: Boolean(data.passwordCustomized ?? false),
              updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
              updatedAt: tsToIso(data.updatedAt),
            } satisfies RolePermissionConfig;
          });
          if (rows.length > 0) {
            const merged = mergeRolePermissionLists(loadRolePermissionsCache(), rows);
            saveRolePermissionsCache(merged);
            applyRemoteDbUpdate((prev) => ({ ...prev, rolePermissions: merged }));
          }
        },
        (err) => handleSnapshotError(err, 'role_permissions')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('jebena_batches', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                batchCount: Number(data.batchCount ?? 0),
                cupsEstimated:
                  typeof data.cupsEstimated === 'number' ? Number(data.cupsEstimated) : undefined,
                coffeeKgUsed:
                  typeof data.coffeeKgUsed === 'number' ? Number(data.coffeeKgUsed) : undefined,
                notes: data.notes ? String(data.notes) : undefined,
                recordedBy: String(data.recordedBy ?? ''),
                createdAt: tsToIso(data.createdAt),
              } satisfies JebenaBatchEntry;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, jebenaBatches: rows }));
        },
        (err) => handleSnapshotError(err, 'jebena_batches')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('menu_items', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              const station: OrderStation =
                data.station === 'bar'
                  ? 'bar'
                  : data.station === 'jebena_buna'
                  ? 'jebena_buna'
                  : 'kitchen';
              const category = normalizeMenuCategory(
                String(data.category ?? ''),
                String(data.name ?? ''),
                station
              );
              return {
                id: String(data.id ?? d.id),
                code: String(data.code ?? ''),
                name: String(data.name ?? ''),
                amharicName: String(data.amharicName ?? ''),
                category,
                station: category === 'Coffee Only' ? 'jebena_buna' : station,
                price: Number(data.price ?? 0),
                available: Boolean(data.available ?? true),
                unavailableDate: data.unavailableDate ? String(data.unavailableDate) : undefined,
                recipe: Array.isArray(data.recipe) ? data.recipe : [],
                updatedAt: tsToIso(data.updatedAt),
              } satisfies MenuItem;
            })
            .filter((m) => !isExcludedMenuItem(m.name, m.amharicName, m.category))
            .sort((a, b) => a.code.localeCompare(b.code));
          if (rows.length > 0) {
            applyRemoteDbUpdate((prev) => ({ ...prev, menuItems: rows }));
          }
        },
        (err) => handleSnapshotError(err, 'menu_items')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('pos_orders', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                billId: String(data.billId ?? ''),
                tableId: String(data.tableId ?? ''),
                tableName: String(data.tableName ?? ''),
                waiterName: String(data.waiterName ?? ''),
                createdAt: tsToIso(data.createdAt),
                items: Array.isArray(data.items) ? (data.items as OrderTicketItem[]) : [],
              } satisfies PosOrder;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, orders: rows }));
        },
        (err) => handleSnapshotError(err, 'pos_orders')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('pos_bills', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                billNumber: String(data.billNumber ?? ''),
                tableId: String(data.tableId ?? ''),
                tableName: String(data.tableName ?? ''),
                waiterName: String(data.waiterName ?? ''),
                status: (data.status as PosBill['status']) ?? 'Open',
                subtotal: Number(data.subtotal ?? 0),
                discountAmount: Number(data.discountAmount ?? 0),
                discountReason: data.discountReason ? String(data.discountReason) : undefined,
                approvedBy: data.approvedBy ? String(data.approvedBy) : undefined,
                totalAmount: Number(data.totalAmount ?? 0),
                paymentMethod: data.paymentMethod as PaymentMethod | undefined,
                paidAt: data.paidAt ? String(data.paidAt) : undefined,
                cashierName: data.cashierName ? String(data.cashierName) : undefined,
                createdAt: tsToIso(data.createdAt),
                updatedAt: tsToIso(data.updatedAt),
              } satisfies PosBill;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, bills: rows }));
        },
        (err) => handleSnapshotError(err, 'pos_bills')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('inventory', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                archivedAt: data.archivedAt ? tsToIso(data.archivedAt) : undefined,
                sku: String(data.sku ?? ''),
                name: String(data.name ?? ''),
                amharicName: String(data.amharicName ?? ''),
                category: data.category as InventoryCategory,
                subCategory: data.subCategory as string | undefined,
                brandOrLocation: data.brandOrLocation as string | undefined,
                unit: String(data.unit ?? 'Unit'),
                stockInUnit: data.stockInUnit as string | undefined,
                lifespan: data.lifespan as string | undefined,
                assetStatus: data.assetStatus as string | undefined,
                quantity: Number(data.quantity ?? 0),
                kitchenQty: Number(data.kitchenQty ?? 0),
                barQty: Number(data.barQty ?? 0),
                jebenaQty: Number(data.jebenaQty ?? 0),
                minThreshold: Number(data.minThreshold ?? 0),
                wacCost: Number(data.wacCost ?? 0),
                layers: Array.isArray(data.layers) ? (data.layers as CostLayer[]) : [],
                lastUpdated: String(data.lastUpdated ?? getTodayISO()),
              } satisfies InventoryItem;
            })
            .sort((a, b) => a.sku.localeCompare(b.sku));
          applyRemoteDbUpdate((prev) => {
            const prevMap = new Map(prev.inventory.map((it) => [it.id, it]));
            const merged = rows.map((row) => {
              const old = prevMap.get(row.id);
              if (!old) return row;
              return {
                ...row,
                ...(old.storeUpdatedAt && old.quantity === row.quantity
                  ? { storeUpdatedAt: old.storeUpdatedAt }
                  : {}),
                ...(old.barUpdatedAt && (old.barQty ?? 0) === (row.barQty ?? 0)
                  ? { barUpdatedAt: old.barUpdatedAt }
                  : {}),
                ...(old.kitchenUpdatedAt && (old.kitchenQty ?? 0) === (row.kitchenQty ?? 0)
                  ? { kitchenUpdatedAt: old.kitchenUpdatedAt }
                  : {}),
                ...(old.jebenaUpdatedAt && (old.jebenaQty ?? 0) === (row.jebenaQty ?? 0)
                  ? { jebenaUpdatedAt: old.jebenaUpdatedAt }
                  : {}),
              };
            });
            return { ...prev, inventory: merged };
          });
        },
        (err) => handleSnapshotError(err, 'inventory')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('movements', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                type: data.type as StockMovement['type'],
                itemId: String(data.itemId ?? ''),
                itemName: String(data.itemName ?? ''),
                unit: String(data.unit ?? ''),
                quantity: Number(data.quantity ?? 0),
                unitPrice: Number(data.unitPrice ?? 0),
                totalValue: Number(data.totalValue ?? 0),
                supplierName: data.supplierName as string | undefined,
                invoiceNumber: data.invoiceNumber as string | undefined,
                expiryDate: data.expiryDate as string | undefined,
                department: data.department as IssueDepartment | undefined,
                staffName: data.staffName as string | undefined,
                wastageReason: data.wastageReason as string | undefined,
                notes: data.notes as string | undefined,
                recordedBy: String(data.recordedBy ?? ''),
                createdAt: tsToIso(data.createdAt),
              } satisfies StockMovement;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, movements: rows }));
        },
        (err) => handleSnapshotError(err, 'movements')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('requisitions', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                itemId: String(data.itemId ?? ''),
                itemName: String(data.itemName ?? ''),
                unit: String(data.unit ?? ''),
                quantity: Number(data.quantity ?? 0),
                estimatedValue: Number(data.estimatedValue ?? 0),
                department: data.department as IssueDepartment,
                requestTarget:
                  data.requestTarget === 'owner' || data.requestTarget === 'storekeeper'
                    ? (data.requestTarget as RequisitionTarget)
                    : data.department === 'Main Store'
                    ? 'owner'
                    : 'storekeeper',
                requestedBy: String(data.requestedBy ?? ''),
                requestedRole: (data.requestedRole as UserRole) ?? 'barman',
                notes: data.notes as string | undefined,
                status: data.status as StockRequisition['status'],
                handledBy: data.handledBy as string | undefined,
                handledDate: data.handledDate as string | undefined,
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies StockRequisition;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, requisitions: rows }));
        },
        (err) => handleSnapshotError(err, 'requisitions')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('employees', workspaceOwnerUid),
        (snap) => {
          const delEmpSet = new Set(dbRef.current.deletedEmployeeIds ?? []);
          const rows = snap.docs
            .flatMap((d) => {
              const data = d.data();
              const empId = String(data.id ?? d.id);
              if (delEmpSet.has(empId)) return [];
              return [{
                id: empId,
                employeeCode: String(data.employeeCode ?? ''),
                name: String(data.name ?? ''),
                amharicName: String(data.amharicName ?? ''),
                roleTitle: String(data.roleTitle ?? ''),
                department: data.department as Employee['department'],
                basicSalary: Number(data.basicSalary ?? 0),
                transportAllowance: Number(data.transportAllowance ?? 0),
                positionAllowance: Number(data.positionAllowance ?? 0),
                bankOrTelebirr: String(data.bankOrTelebirr ?? ''),
                hireDate: String(data.hireDate ?? ''),
                status: data.status as Employee['status'],
                pensionExempt: data.pensionExempt as boolean | undefined,
              } satisfies Employee];
            })
            .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
          applyRemoteDbUpdate((prev) => {
            const nextState = { ...prev, employees: rows };
            saveLocalOpsCache(nextState);
            return nextState;
          });
        },
        (err) => handleSnapshotError(err, 'employees')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('loans', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                employeeId: String(data.employeeId ?? ''),
                employeeName: String(data.employeeName ?? ''),
                type: data.type as LoanType,
                principalAmount: Number(data.principalAmount ?? 0),
                monthlyInstallment: Number(data.monthlyInstallment ?? 0),
                remainingBalance: Number(data.remainingBalance ?? 0),
                issuedDate: String(data.issuedDate ?? ''),
                reason: String(data.reason ?? ''),
                status: data.status as StaffLoan['status'],
                installmentsPaid: Number(data.installmentsPaid ?? 0),
              } satisfies StaffLoan;
            })
            .sort((a, b) => b.issuedDate.localeCompare(a.issuedDate));
          applyRemoteDbUpdate((prev) => ({ ...prev, loans: rows }));
        },
        (err) => handleSnapshotError(err, 'loans')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('payroll_runs', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                monthKey: String(data.monthKey ?? ''),
                monthLabel: String(data.monthLabel ?? ''),
                processedDate: String(data.processedDate ?? ''),
                processedBy: String(data.processedBy ?? ''),
                totalGross: Number(data.totalGross ?? 0),
                totalTax: Number(data.totalTax ?? 0),
                totalEmployeePension: Number(data.totalEmployeePension ?? 0),
                totalEmployerPension: Number(data.totalEmployerPension ?? 0),
                totalLoanDeductions: Number(data.totalLoanDeductions ?? 0),
                totalNetPay: Number(data.totalNetPay ?? 0),
                approvalStatus:
                  (data.approvalStatus as PayrollRun['approvalStatus']) ?? 'Pending Owner Approval',
                approvedBy: data.approvedBy ? String(data.approvedBy) : undefined,
                approvedDate: data.approvedDate ? String(data.approvedDate) : undefined,
                updatedAt: tsToIso(data.updatedAt),
                lines: Array.isArray(data.lines) ? data.lines : [],
              } satisfies PayrollRun;
            })
            .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
          applyRemoteDbUpdate((prev) => ({ ...prev, payrollRuns: rows }));
        },
        (err) => handleSnapshotError(err, 'payroll_runs')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('store_purchases', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                itemId: String(data.itemId ?? ''),
                itemName: String(data.itemName ?? ''),
                unit: String(data.unit ?? ''),
                quantity: Number(data.quantity ?? 0),
                unitCost: Number(data.unitCost ?? 0),
                totalCost: Number(data.totalCost ?? 0),
                supplierName: String(data.supplierName ?? ''),
                invoiceNumber: data.invoiceNumber ? String(data.invoiceNumber) : undefined,
                recordedBy: String(data.recordedBy ?? ''),
                status: (data.status as StorePurchase['status']) ?? 'Pending Store Receipt',
                receivedBy: data.receivedBy ? String(data.receivedBy) : undefined,
                receivedDate: data.receivedDate ? String(data.receivedDate) : undefined,
                notes: data.notes ? String(data.notes) : undefined,
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies StorePurchase;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, storePurchases: rows }));
        },
        (err) => handleSnapshotError(err, 'store_purchases')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('store_reconciliations', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                periodLabel: String(data.periodLabel ?? ''),
                totalStockInValue: Number(data.totalStockInValue ?? 0),
                totalStockOutValue: Number(data.totalStockOutValue ?? 0),
                remainingStoreValue: Number(data.remainingStoreValue ?? 0),
                physicalStockValue:
                  typeof data.physicalStockValue === 'number'
                    ? Number(data.physicalStockValue)
                    : undefined,
                varianceAmount:
                  typeof data.varianceAmount === 'number' ? Number(data.varianceAmount) : undefined,
                varianceNote: data.varianceNote ? String(data.varianceNote) : undefined,
                submittedBy: String(data.submittedBy ?? ''),
                submittedRole: (data.submittedRole as UserRole) ?? 'storekeeper',
                status: (data.status as StoreReconciliation['status']) ?? 'Pending Confirmation',
                confirmedBy: data.confirmedBy ? String(data.confirmedBy) : undefined,
                confirmedDate: data.confirmedDate ? String(data.confirmedDate) : undefined,
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies StoreReconciliation;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, storeReconciliations: rows }));
        },
        (err) => handleSnapshotError(err, 'store_reconciliations')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('bar_sales', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                bonoNumber: data.bonoNumber ? String(data.bonoNumber) : undefined,
                date: String(data.date ?? ''),
                menuItemId: String(data.menuItemId ?? ''),
                itemName: String(data.itemName ?? ''),
                inventoryItemId: data.inventoryItemId ? String(data.inventoryItemId) : undefined,
                quantity: Number(data.quantity ?? 0),
                unitPrice: Number(data.unitPrice ?? 0),
                totalAmount: Number(data.totalAmount ?? 0),
                paymentMethod: (data.paymentMethod as PaymentMethod) ?? 'Cash',
                isCredit: typeof data.isCredit === 'boolean' ? data.isCredit : undefined,
                creditParty: data.creditParty ? String(data.creditParty) : undefined,
                creditSettled:
                  typeof data.creditSettled === 'boolean' ? data.creditSettled : undefined,
                cashierStatus:
                  (data.cashierStatus as BarSale['cashierStatus']) ?? 'Synced with Cashier',
                handedOverToCashier:
                  typeof data.handedOverToCashier === 'boolean'
                    ? data.handedOverToCashier
                    : undefined,
                handedOverAt: data.handedOverAt ? String(data.handedOverAt) : undefined,
                handedOverBy: data.handedOverBy ? String(data.handedOverBy) : undefined,
                handoverId: data.handoverId ? String(data.handoverId) : undefined,
                syncedBy: data.syncedBy ? String(data.syncedBy) : undefined,
                syncedAt: data.syncedAt ? String(data.syncedAt) : undefined,
                voided: typeof data.voided === 'boolean' ? data.voided : undefined,
                voidReason: data.voidReason ? String(data.voidReason) : undefined,
                voidedBy: data.voidedBy ? String(data.voidedBy) : undefined,
                voidedAt: data.voidedAt ? String(data.voidedAt) : undefined,
                transactionId: data.transactionId ? String(data.transactionId) : undefined,
                recordedBy: String(data.recordedBy ?? ''),
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies BarSale;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, barSales: rows }));
        },
        (err) => handleSnapshotError(err, 'bar_sales')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('kitchen_bonos', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                bonoNumber: String(data.bonoNumber ?? ''),
                ticketType: data.ticketType as BonoTicketType | undefined,
                date: String(data.date ?? ''),
                menuItemId: String(data.menuItemId ?? ''),
                dishName: String(data.dishName ?? ''),
                quantity: Number(data.quantity ?? 0),
                unitPrice: Number(data.unitPrice ?? 0),
                totalAmount: Number(data.totalAmount ?? 0),
                paymentMethod: data.paymentMethod as PaymentMethod | undefined,
                isCredit: typeof data.isCredit === 'boolean' ? data.isCredit : undefined,
                creditParty: data.creditParty ? String(data.creditParty) : undefined,
                creditSettled:
                  typeof data.creditSettled === 'boolean' ? data.creditSettled : undefined,
                recordedBy: String(data.recordedBy ?? ''),
                cashierStatus:
                  (data.cashierStatus as KitchenBonoOrder['cashierStatus']) ?? 'Pending Cashier',
                syncedBy: data.syncedBy ? String(data.syncedBy) : undefined,
                syncedAt: data.syncedAt ? String(data.syncedAt) : undefined,
                voided: typeof data.voided === 'boolean' ? data.voided : undefined,
                voidReason: data.voidReason ? String(data.voidReason) : undefined,
                voidedBy: data.voidedBy ? String(data.voidedBy) : undefined,
                voidedAt: data.voidedAt ? String(data.voidedAt) : undefined,
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies KitchenBonoOrder;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, kitchenBonos: rows }));
        },
        (err) => handleSnapshotError(err, 'kitchen_bonos')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('cashier_handovers', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                totalIncome: Number(data.totalIncome ?? 0),
                totalExpense: Number(data.totalExpense ?? 0),
                netHandoverAmount: Number(data.netHandoverAmount ?? 0),
                creditTotal:
                  typeof data.creditTotal === 'number' ? Number(data.creditTotal) : undefined,
                cashDigitalTotal:
                  typeof data.cashDigitalTotal === 'number'
                    ? Number(data.cashDigitalTotal)
                    : undefined,
                cashierName: String(data.cashierName ?? ''),
                notes: data.notes ? String(data.notes) : undefined,
                openBonoCount:
                  typeof data.openBonoCount === 'number' ? Number(data.openBonoCount) : undefined,
                overrideReason: data.overrideReason ? String(data.overrideReason) : undefined,
                overrideBy: data.overrideBy ? String(data.overrideBy) : undefined,
                status: (data.status as CashierHandover['status']) ?? 'Submitted to Finance',
                receivedBy: data.receivedBy ? String(data.receivedBy) : undefined,
                receivedDate: data.receivedDate ? String(data.receivedDate) : undefined,
                createdAt: tsToIso(data.createdAt),
              } satisfies CashierHandover;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, cashierHandovers: rows }));
        },
        (err) => handleSnapshotError(err, 'cashier_handovers')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('bono_handover_entries', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              const parsedDenoms = Array.isArray(data.denominations)
                ? normalizeDenominationLines(
                    data.denominations.map((line: Record<string, unknown>) => ({
                      bonoValue: Number(line?.bonoValue ?? 0),
                      quantity: Number(line?.quantity ?? 0),
                      returnedUnusedQuantity:
                        typeof line?.returnedUnusedQuantity === 'number'
                          ? line.returnedUnusedQuantity
                          : undefined,
                      usedBonos:
                        typeof line?.usedBonos === 'number' ? line.usedBonos : undefined,
                      expectedCash:
                        typeof line?.expectedCash === 'number' ? line.expectedCash : undefined,
                    }))
                  )
                : undefined;

              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                eventType: data.eventType as BonoHandoverEntry['eventType'],
                status: data.status as BonoHandoverEntry['status'],
                cashierId: String(data.cashierId ?? ''),
                cashierName: String(data.cashierName ?? ''),
                cashierEmail: data.cashierEmail ? String(data.cashierEmail) : undefined,
                waiterId: data.waiterId ? String(data.waiterId) : undefined,
                waiterName: data.waiterName ? String(data.waiterName) : undefined,
                targetWaiterId: data.targetWaiterId ? String(data.targetWaiterId) : undefined,
                targetWaiterName: data.targetWaiterName ? String(data.targetWaiterName) : undefined,
                bonoQuantity: Number(data.bonoQuantity ?? 0),
                bonoValue: Number(data.bonoValue ?? 0),
                denominations: parsedDenoms && parsedDenoms.length > 0 ? parsedDenoms : undefined,
                sourceSaleIds: Array.isArray(data.sourceSaleIds)
                  ? data.sourceSaleIds.map((id: unknown) => String(id))
                  : undefined,
                sourceHandoverAllocations: Array.isArray(data.sourceHandoverAllocations)
                  ? data.sourceHandoverAllocations.map((allocation: Record<string, unknown>) => ({
                      handoverId: String(allocation.handoverId ?? ''),
                      amount: Number(allocation.amount ?? 0),
                    }))
                  : undefined,
                availableCash:
                  typeof data.availableCash === 'number' ? Number(data.availableCash) : undefined,
                stockDeductions: Array.isArray(data.stockDeductions)
                  ? data.stockDeductions.map((line: Record<string, unknown>) => ({
                      itemId: String(line.itemId ?? ''),
                      itemName: String(line.itemName ?? ''),
                      unit: String(line.unit ?? ''),
                      quantity: Number(line.quantity ?? 0),
                      totalValue: Number(line.totalValue ?? 0),
                    }))
                  : undefined,
                startingCash: typeof data.startingCash === 'number' ? data.startingCash : undefined,
                returnedUnusedQuantity:
                  typeof data.returnedUnusedQuantity === 'number' ? data.returnedUnusedQuantity : undefined,
                usedBonos: typeof data.usedBonos === 'number' ? data.usedBonos : undefined,
                expectedCash: typeof data.expectedCash === 'number' ? data.expectedCash : undefined,
                collectedCash: typeof data.collectedCash === 'number' ? data.collectedCash : undefined,
                variance: typeof data.variance === 'number' ? data.variance : undefined,
                varianceReason: data.varianceReason as BonoVarianceReason | undefined,
                paymentMethod: data.paymentMethod as PaymentMethod | undefined,
                creditParty: data.creditParty ? String(data.creditParty) : undefined,
                voucherRef: data.voucherRef ? String(data.voucherRef) : undefined,
                station: data.station as BonoStation | undefined,
                exceptionType: data.exceptionType as BonoExceptionType | undefined,
                notes: data.notes ? String(data.notes) : undefined,
                transactionId: data.transactionId ? String(data.transactionId) : undefined,
                carryover: typeof data.carryover === 'boolean' ? data.carryover : undefined,
                carryoverAccepted:
                  typeof data.carryoverAccepted === 'boolean' ? data.carryoverAccepted : undefined,
                highValueAlert:
                  typeof data.highValueAlert === 'boolean' ? data.highValueAlert : undefined,
                openedBy: data.openedBy ? String(data.openedBy) : undefined,
                openedAt: data.openedAt ? String(data.openedAt) : undefined,
                createdBy: String(data.createdBy ?? ''),
                acceptedBy: data.acceptedBy ? String(data.acceptedBy) : undefined,
                acceptedAt: data.acceptedAt ? String(data.acceptedAt) : undefined,
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies BonoHandoverEntry;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, bonoHandoverEntries: rows }));
        },
        (err) => handleSnapshotError(err, 'bono_handover_entries')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('finance_submissions', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                periodLabel: String(data.periodLabel ?? ''),
                totalIncome: Number(data.totalIncome ?? 0),
                totalExpense: Number(data.totalExpense ?? 0),
                netBalance: Number(data.netBalance ?? 0),
                submittedBy: String(data.submittedBy ?? ''),
                notes: data.notes ? String(data.notes) : undefined,
                status:
                  (data.status as FinanceOwnerSubmission['status']) ?? 'Submitted to Owner',
                acknowledgedBy: data.acknowledgedBy ? String(data.acknowledgedBy) : undefined,
                acknowledgedDate: data.acknowledgedDate
                  ? String(data.acknowledgedDate)
                  : undefined,
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies FinanceOwnerSubmission;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, financeSubmissions: rows }));
        },
        (err) => handleSnapshotError(err, 'finance_submissions')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('transactions', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                type: data.type as FinancialTransaction['type'],
                category: data.category as FinancialTransaction['category'],
                description: String(data.description ?? ''),
                amount: Number(data.amount ?? 0),
                paymentMethod: data.paymentMethod as PaymentMethod,
                referenceNo: String(data.referenceNo ?? ''),
                status: data.status as FinancialTransaction['status'],
                isCredit: typeof data.isCredit === 'boolean' ? data.isCredit : undefined,
                creditParty: data.creditParty ? String(data.creditParty) : undefined,
                creditSettled:
                  typeof data.creditSettled === 'boolean' ? data.creditSettled : undefined,
                settledDate: data.settledDate ? String(data.settledDate) : undefined,
                recordedBy: String(data.recordedBy ?? ''),
                approvedBy: data.approvedBy as string | undefined,
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies FinancialTransaction;
            })
            .filter((tx) => String(tx.category) !== 'Hall Rental')
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, transactions: rows }));
        },
        (err) => handleSnapshotError(err, 'transactions')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('bottle_returns', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                itemId: String(data.itemId ?? ''),
                itemName: String(data.itemName ?? ''),
                partyType: (data.partyType as BottleReturnPartyType) ?? 'Bar',
                partyName: String(data.partyName ?? ''),
                direction: (data.direction as BottleReturnDirection) ?? 'Issued Out',
                quantity: Number(data.quantity ?? 0),
                returnedQty:
                  typeof data.returnedQty === 'number' ? Number(data.returnedQty) : undefined,
                returnStatus: data.returnStatus as BottleReturnProgress | undefined,
                unit: data.unit === 'Crate' ? 'Crate' : 'Bottle',
                notes: data.notes ? String(data.notes) : undefined,
                recordedBy: String(data.recordedBy ?? ''),
                status:
                  (data.status as BottleReturnEntry['status']) ?? 'Confirmed',
                confirmedBy: data.confirmedBy ? String(data.confirmedBy) : undefined,
                confirmedDate: data.confirmedDate ? String(data.confirmedDate) : undefined,
                lastUpdated: data.lastUpdated ? String(data.lastUpdated) : undefined,
                updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
                updatedAt: tsToIso(data.updatedAt),
                createdAt: tsToIso(data.createdAt),
              } satisfies BottleReturnEntry;
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          applyRemoteDbUpdate((prev) => ({ ...prev, bottleReturns: rows }));
        },
        (err) => handleSnapshotError(err, 'bottle_returns')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('day_locks', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                date: String(data.date ?? ''),
                locked: Boolean(data.locked ?? false),
                lockedBy: String(data.lockedBy ?? ''),
                lockedAt: String(data.lockedAt ?? ''),
                handoverId: data.handoverId ? String(data.handoverId) : undefined,
                unlockedBy: data.unlockedBy ? String(data.unlockedBy) : undefined,
                unlockedAt: data.unlockedAt ? String(data.unlockedAt) : undefined,
                unlockReason: data.unlockReason ? String(data.unlockReason) : undefined,
              } satisfies DayLock;
            })
            .sort((a, b) => b.date.localeCompare(a.date));
          applyRemoteDbUpdate((prev) => ({ ...prev, dayLocks: rows }));
        },
        (err) => handleSnapshotError(err, 'day_locks')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('audit_logs', workspaceOwnerUid),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: String(data.id ?? d.id),
                timestamp: String(data.timestamp ?? tsToIso(data.createdAt)),
                userName: String(data.userName ?? ''),
                userRole: (data.userRole as UserRole) ?? 'owner',
                module: data.module as AuditLogEntry['module'],
                action: data.action as AuditAction,
                summary: String(data.summary ?? ''),
              } satisfies AuditLogEntry;
            })
            .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
          applyRemoteDbUpdate((prev) => ({ ...prev, auditLogs: rows }));
        },
        (err) => handleSnapshotError(err, 'audit_logs')
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [firebaseAuthReady, firebaseUser, workspaceReady, workspaceOwnerUid, applyRemoteDbUpdate]);

  const isPasswordSession = Boolean(authToken && serverUser);
  const authReady = serverStatusReady && firebaseAuthReady;
  const isAuthenticated = Boolean(firebaseUser || isPasswordSession);

  const isAdminAccount = Boolean(
    (firebaseUser &&
      (isBootstrappedAdminEmail(firebaseUser.email) ||
        authRole === 'owner' ||
        authRole === 'itadmin')) ||
      (serverUser && (serverUser.role === 'owner' || serverUser.role === 'itadmin'))
  );

  const activeUser = useMemo(() => {
    if (terminalSessionUserId) {
      const terminalMatched = db.users.find((u) => u.id === terminalSessionUserId && u.active);
      if (terminalMatched) return terminalMatched;
    }
    if (serverUser && !firebaseUser) {
      const matched = db.users.find((u) => u.id === serverUser.id);
      return matched
        ? {
            ...matched,
            role: serverUser.role,
            customModules: serverUser.customModules ?? matched.customModules,
            customPermissions: serverUser.customPermissions ?? matched.customPermissions,
          }
        : serverUser;
    }
    if (firebaseUser) {
      const emailLower = normalizeEmail(firebaseUser.email ?? '');
      const resolvedRole: UserRole = isBootstrappedAdminEmail(firebaseUser.email) ? 'owner' : authRole;
      const matchedByEmail =
        db.users.find((u) => normalizeEmail(u.email) === emailLower) ??
        (isBootstrappedAdminEmail(firebaseUser.email)
          ? db.users.find((u) => u.role === 'owner')
          : undefined);
      if (matchedByEmail) {
        return {
          ...matchedByEmail,
          role: resolvedRole,
        };
      }
      return {
        id: firebaseUser.uid,
        name: firebaseUser.displayName || firebaseUser.email || 'Hotel User',
        amharicName: firebaseUser.displayName || (resolvedRole === 'owner' ? 'ባለቤት' : 'የሆቴል ሰራተኛ'),
        email: firebaseUser.email || '',
        role: resolvedRole,
        phone: '',
        active: true,
      };
    }
    return db.users.find((u) => u.id === prefs.activeUserId) ?? db.users[0];
  }, [
    db.users,
    prefs.activeUserId,
    firebaseUser,
    serverUser,
    authRole,
    terminalSessionUserId,
  ]);

  const isTerminalRoleLocked = Boolean(
    terminalSessionUserId && activeUser.role !== 'owner' && activeUser.role !== 'itadmin'
  );

  const isAdminUser = Boolean(isAdminAccount && !isTerminalRoleLocked);

  const permissions = useMemo(
    () => resolveEffectivePermissions(activeUser, db.rolePermissions),
    [activeUser, db.rolePermissions]
  );

  useEffect(() => {
    if (permissions.modules.length > 0 && !permissions.modules.includes(activeModule)) {
      setActiveModule(permissions.modules[0]);
    }
  }, [activeUser.role, permissions.modules, activeModule]);

  // Enforce live deactivation if an active user's account or role is disabled mid-session
  useEffect(() => {
    if (!isAuthenticated || !workspaceReady) return;
    if (activeUser.role === 'owner' || isBootstrappedAdminEmail(firebaseUser?.email)) return;
    const roleCfg = db.rolePermissions?.find((r) => r.role === activeUser.role);
    if (!activeUser.active || (roleCfg && roleCfg.active === false)) {
      setAuthToken(null);
      setServerUser(null);
      setOpsHydrated(false);
      setTerminalSessionUserId(null);
      setWorkspaceReady(false);
      setAuthError(
        'ይህ ክፍል/ተጠቃሚ ታግዷል። / Access for this role or account is currently disabled.'
      );
      void fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      }).catch(() => {});
    }
  }, [
    isAuthenticated,
    workspaceReady,
    activeUser.active,
    activeUser.role,
    db.rolePermissions,
    firebaseUser,
  ]);

  const signOutUser = async () => {
    initialSessionPasswordRef.current = null;
    setRequiresPasswordChange(false);
    setAuthToken(null);
    setServerUser(null);
    setAuthError(null);
    setOpsHydrated(false);
    setTerminalSessionUserId(null);
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => {});
    if (firebaseUser) {
      await signOut(auth);
    } else {
      setWorkspaceReady(false);
      setDb(EMPTY_DB);
    }
  };

  const createAuditLog = (
    module: AuditLogEntry['module'],
    action: AuditAction,
    summary: string
  ): AuditLogEntry => ({
    id: nextUniqueId('aud'),
    timestamp: new Date().toISOString(),
    userName: activeUser.name,
    userRole: activeUser.role,
    module,
    action,
    summary,
  });

  const persistFirestore = (ops: Parameters<typeof fsWriteBundle>[0], pathLabel: string) => {
    if (firebaseUser && workspaceOwnerUid) {
      runAsyncFirestore(fsWriteBundle(ops, pathLabel));
    }
  };

  const isDateLocked = (date: string): boolean => {
    if (!date) return false;
    return db.dayLocks.some((dl) => dl.date === date && dl.locked);
  };

  const matchesCashierEntry = (entryCashierId: string): boolean =>
    entryCashierId === activeUser.id ||
    (activeUser.role === 'cashier' &&
      entryCashierId === 'usr-cashier' &&
      (activeUser.id === 'usr-cashier' ||
        !db.users.some((u) => u.id === 'usr-cashier' && u.active)));

  const setLanguage = (language: Language) => setPrefs((p) => ({ ...p, language }));
  const setCalendarMode = (calendarMode: CalendarMode) => setPrefs((p) => ({ ...p, calendarMode }));
  const setActiveUserId = (activeUserId: string) => setPrefs((p) => ({ ...p, activeUserId }));

  const signInWithStaffPin: HotelContextValue['signInWithStaffPin'] = (userId, pin) => {
    const target = db.users.find((u) => u.id === userId);
    if (!target) {
      return { ok: false, error: 'User not found.' };
    }
    if (!target.active) {
      return { ok: false, error: 'This user account is deactivated by Admin.' };
    }
    const expected = (target.pinCode ?? '').trim();
    if (!expected) {
      return { ok: false, error: 'No PIN configured for this staff role. Ask Admin to set one.' };
    }
    if (pin.trim() !== expected) {
      return { ok: false, error: 'Incorrect Staff PIN.' };
    }
    setTerminalSessionUserId(target.id);
    setPrefs((p) => ({ ...p, activeUserId: target.id }));
    return { ok: true };
  };

  const clearTerminalRoleLock: HotelContextValue['clearTerminalRoleLock'] = (adminPin) => {
    const admins = db.users.filter(
      (u) => u.active && (u.role === 'owner' || u.role === 'itadmin') && (u.pinCode ?? '').trim()
    );
    const matched = admins.find((a) => (a.pinCode ?? '').trim() === adminPin.trim());
    if (!matched) {
      return { ok: false, error: 'Invalid Owner / IT Admin PIN.' };
    }
    setTerminalSessionUserId(null);
    setPrefs((p) => ({ ...p, activeUserId: matched.id }));
    return { ok: true };
  };

  const reloadCatalogFromCsv = async (): Promise<number> => {
    if (!isAuthenticated) return 0;
    const catalogItems = await loadHotelCatalogFromCsvs(true);
    if (catalogItems.length === 0) return 0;

    const log = createAuditLog(
      'Inventory',
      'UPDATE',
      `Synchronized ${catalogItems.length} food, beverage, and hospitality SKUs from Sidama Rediet CSV catalogs`
    );

    const existingMap = new Map(db.inventory.map((i) => [sanitizeId(i.id), i]));
    const newItems: InventoryItem[] = [];
    catalogItems.forEach((item) => {
      const sid = sanitizeId(item.id);
      if (!existingMap.has(sid)) {
        newItems.push(item);
      }
    });

    setDb((prev) => ({
      ...prev,
      catalogHydrated: true,
      inventory: [...prev.inventory, ...newItems].sort((a, b) => a.sku.localeCompare(b.sku)),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (firebaseUser && workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = newItems.map((item) => (batch) =>
        batch.set(
          doc(firestoreDb, 'inventory', sanitizeId(item.id)),
          toInventoryPayload(item, workspaceOwnerUid, true)
        )
      );
      const metaId = getMetaDocId();
      ops.push((batch) =>
        batch.update(doc(firestoreDb, 'hotel_meta', metaId), {
          catalogHydrated: true,
          catalogAutoSeededV1: true,
          updatedAt: serverTimestamp(),
        })
      );
      ops.push((batch) =>
        batch.set(
          doc(firestoreDb, 'audit_logs', sanitizeId(log.id)),
          toAuditPayload(log, workspaceOwnerUid)
        )
      );
      await fsWriteBundle(ops, 'inventory-csv-sync');
    }

    return catalogItems.length;
  };

  const addInventoryItem: HotelContextValue['addInventoryItem'] = (payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!permissions.canManageInventory) {
      return { ok: false, error: 'You do not have permission to manage inventory.' };
    }
    if (!payload.sku.trim() || !payload.name.trim() || !payload.unit.trim()) {
      return { ok: false, error: 'SKU, item name, and unit are required.' };
    }
    if (
      db.inventory.some((item) => item.sku.trim().toLowerCase() === payload.sku.trim().toLowerCase())
    ) {
      return { ok: false, error: `SKU ${payload.sku.trim()} already exists.` };
    }
    if (isExcludedCatalogItem(payload.name) || isExcludedCatalogItem(payload.amharicName)) {
      return { ok: false, error: 'This item cannot be added to the inventory catalog.' };
    }
    if (
      !Number.isFinite(payload.quantity) ||
      payload.quantity < 0 ||
      !Number.isFinite(payload.minThreshold) ||
      payload.minThreshold < 0 ||
      !Number.isFinite(payload.unitCost) ||
      payload.unitCost < 0
    ) {
      return { ok: false, error: 'Opening quantity, minimum stock, and unit cost must be non-negative numbers.' };
    }

    const nowIso = new Date().toISOString();
    const newItem: InventoryItem = {
      id: nextUniqueId('inv'),
      sku: payload.sku.trim(),
      name: payload.name.trim(),
      amharicName: payload.amharicName.trim() || payload.name.trim(),
      category: payload.category,
      subCategory: payload.subCategory,
      brandOrLocation: payload.brandOrLocation,
      unit: payload.unit,
      stockInUnit: payload.stockInUnit,
      ...(payload.lifespan ? { lifespan: payload.lifespan.trim() } : {}),
      ...(payload.assetStatus ? { assetStatus: payload.assetStatus.trim() } : {}),
      quantity: Math.max(0, payload.quantity),
      kitchenQty: 0,
      barQty: 0,
      jebenaQty: 0,
      minThreshold: Math.max(0, payload.minThreshold),
      wacCost: Math.max(0, payload.unitCost),
      layers:
        payload.quantity > 0
          ? [
              {
                id: nextUniqueId('lay'),
                date: getTodayISO(),
                qtyRemaining: payload.quantity,
                unitCost: payload.unitCost,
                invoiceNo: 'OPENING',
              },
            ]
          : [],
      lastUpdated: getTodayISO(),
      storeUpdatedAt: nowIso,
    };

    const log = createAuditLog(
      'Inventory',
      'CREATE',
      `Added SKU ${newItem.sku} (${newItem.name}) with opening stock ${newItem.quantity} ${newItem.unit}`
    );

    setDb((prev) => ({
      ...prev,
      inventory: [newItem, ...prev.inventory],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'inventory', newItem.id),
              toInventoryPayload(newItem, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `inventory/${newItem.id}`
      );
    }
    return { ok: true };
  };

  const updateInventoryPricing: HotelContextValue['updateInventoryPricing'] = (itemId, payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!permissions.canManageInventory) {
      return { ok: false, error: 'You do not have permission to manage inventory.' };
    }
    const target = db.inventory.find((i) => i.id === itemId);
    if (!target || target.archivedAt) return { ok: false, error: 'Active inventory item not found.' };
    if (
      !Number.isFinite(payload.wacCost) ||
      payload.wacCost < 0 ||
      (payload.quantity !== undefined &&
        (!Number.isFinite(payload.quantity) || payload.quantity < 0)) ||
      (payload.minThreshold !== undefined &&
        (!Number.isFinite(payload.minThreshold) || payload.minThreshold < 0))
    ) {
      return { ok: false, error: 'Price, quantity, and minimum stock must be non-negative numbers.' };
    }

    const nextCost = Math.max(0, round2(payload.wacCost));
    const nextQty =
      payload.quantity !== undefined ? Math.max(0, round2(payload.quantity)) : target.quantity;
    const nextMin =
      payload.minThreshold !== undefined
        ? Math.max(0, round2(payload.minThreshold))
        : target.minThreshold;
    const today = getTodayISO();

    const nextLayers: CostLayer[] =
      target.layers.length > 0
        ? target.layers.map((l) => ({ ...l, unitCost: nextCost }))
        : nextQty > 0
        ? [
            {
              id: sanitizeId(`lay-open-${Date.now()}`),
              date: today,
              qtyRemaining: nextQty,
              unitCost: nextCost,
              invoiceNo: 'OPENING-PRICE',
            },
          ]
        : [];

    const updatedItem: InventoryItem = {
      ...target,
      wacCost: nextCost,
      quantity: nextQty,
      minThreshold: nextMin,
      layers: nextLayers.slice(-LIMITS.LAYERS),
      lastUpdated: today,
      storeUpdatedAt: new Date().toISOString(),
    };

    const log = createAuditLog(
      'Inventory',
      'UPDATE',
      `Updated price/stock for ${target.name} (${target.sku}): Unit Cost ${nextCost.toLocaleString()} ETB, Main Store Qty ${nextQty} ${target.unit}`
    );

    setDb((prev) => ({
      ...prev,
      inventory: prev.inventory.map((i) => (i.id === target.id ? updatedItem : i)),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'inventory', sanitizeId(target.id)), {
              wacCost: updatedItem.wacCost,
              quantity: updatedItem.quantity,
              minThreshold: updatedItem.minThreshold,
              layers: updatedItem.layers,
              lastUpdated: updatedItem.lastUpdated,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `inventory/${target.id}`
      );
    }
    return { ok: true };
  };

  const archiveInventoryItem: HotelContextValue['archiveInventoryItem'] = (itemId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!permissions.canManageInventory) {
      return { ok: false, error: 'You do not have permission to manage inventory.' };
    }
    const target = db.inventory.find((item) => item.id === itemId && !item.archivedAt);
    if (!target) return { ok: false, error: 'Active inventory item not found.' };
    if (
      target.quantity > 0 ||
      (target.kitchenQty ?? 0) > 0 ||
      (target.barQty ?? 0) > 0 ||
      (target.jebenaQty ?? 0) > 0
    ) {
      return { ok: false, error: 'An item can only be archived after all department stock is zero.' };
    }
    if (
      db.menuItems.some(
        (menuItem) =>
          menuItem.recipe.some((ingredient) => ingredient.inventoryItemId === target.id)
      )
    ) {
      return {
        ok: false,
        error: 'Remove this item from all menu recipes before archiving it.',
      };
    }

    const archivedAt = new Date().toISOString();
    const log = createAuditLog(
      'Inventory',
      'UPDATE',
      `Archived inventory item ${target.name} (${target.sku})`
    );
    setDb((prev) => ({
      ...prev,
      inventory: prev.inventory.map((item) =>
        item.id === target.id ? { ...item, archivedAt } : item
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (batch) =>
            batch.update(doc(firestoreDb, 'inventory', sanitizeId(target.id)), {
              archivedAt,
              updatedAt: serverTimestamp(),
            }),
          (batch) =>
            batch.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `inventory/${target.id}`
      );
    }
    return { ok: true };
  };

  const updateFixedAsset: HotelContextValue['updateFixedAsset'] = (itemId, payload) => {
    if (!isAuthenticated) return;
    const target = db.inventory.find((i) => i.id === itemId);
    if (!target) return;

    const today = getTodayISO();
    const nextStatus = payload.assetStatus.trim().slice(0, 60) || target.assetStatus || 'Active';
    const nextLocation =
      payload.brandOrLocation !== undefined
        ? payload.brandOrLocation.trim().slice(0, 120)
        : target.brandOrLocation;
    const nextLifespan =
      payload.lifespan !== undefined
        ? payload.lifespan.trim().slice(0, 60)
        : target.lifespan;
    const nextSubCategory =
      payload.subCategory !== undefined
        ? payload.subCategory.trim().slice(0, 120)
        : target.subCategory;
    const nextQty =
      payload.quantity !== undefined ? Math.max(0, round2(payload.quantity)) : target.quantity;
    const nextCost =
      payload.wacCost !== undefined ? Math.max(0, round2(payload.wacCost)) : target.wacCost;

    const updatedItem: InventoryItem = {
      ...target,
      assetStatus: nextStatus,
      ...(nextLocation ? { brandOrLocation: nextLocation } : {}),
      ...(nextLifespan ? { lifespan: nextLifespan } : {}),
      ...(nextSubCategory ? { subCategory: nextSubCategory } : {}),
      quantity: nextQty,
      wacCost: nextCost,
      lastUpdated: today,
      storeUpdatedAt: new Date().toISOString(),
    };

    const log = createAuditLog(
      'Store',
      'UPDATE',
      `Updated fixed asset ${target.sku} (${target.name}): Status ${nextStatus}${nextLocation ? `, Location ${nextLocation}` : ''}, Qty ${nextQty}`
    );

    setDb((prev) => ({
      ...prev,
      inventory: prev.inventory.map((i) => (i.id === target.id ? updatedItem : i)),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'inventory', sanitizeId(target.id)), {
              assetStatus: nextStatus,
              ...(nextLocation ? { brandOrLocation: nextLocation } : {}),
              ...(nextLifespan ? { lifespan: nextLifespan } : {}),
              ...(nextSubCategory ? { subCategory: nextSubCategory } : {}),
              quantity: nextQty,
              wacCost: nextCost,
              lastUpdated: today,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `inventory/${target.id}`
      );
    }
  };

  const recordStockIn: HotelContextValue['recordStockIn'] = (payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const target = db.inventory.find((i) => i.id === payload.itemId);
    if (!target) return { ok: false, error: 'Inventory item not found.' };
    if (target.archivedAt) return { ok: false, error: 'Archived inventory items cannot receive stock.' };
    if (payload.quantity <= 0 || payload.unitPrice <= 0) {
      return { ok: false, error: 'Quantity and unit price must be greater than zero.' };
    }
    const duplicateInv = db.movements.some(
      (m) =>
        m.type === 'stock_in' &&
        m.invoiceNumber?.trim().toLowerCase() === payload.invoiceNumber.trim().toLowerCase() &&
        m.itemId === target.id
    );
    if (duplicateInv) {
      return {
        ok: false,
        error: `Duplicate invoice "${payload.invoiceNumber}" already recorded for ${target.name}.`,
      };
    }
    if (payload.postToFinance) {
      const dupBank = hasDuplicatePaymentReference(
        payload.invoiceNumber,
        payload.paymentMethod ?? 'Bank Transfer',
        db.transactions,
        db.bonoHandoverEntries
      );
      if (dupBank.duplicate) {
        return {
          ok: false,
          error:
            prefs.language === 'am'
              ? `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ ቁጥር (${payload.invoiceNumber})፦ ${dupBank.existingSource}`
              : `Duplicate Bank / Telebirr reference "${payload.invoiceNumber}" already used in ${dupBank.existingSource}.`,
        };
      }
    }

    const oldQty = target.quantity;
    const oldTotalVal = oldQty * target.wacCost;
    const incomingVal = round2(payload.quantity * payload.unitPrice);
    const newQty = round2(oldQty + payload.quantity);
    const newWac = newQty > 0 ? round2((oldTotalVal + incomingVal) / newQty) : payload.unitPrice;

    const nowIso = new Date().toISOString();
    const updatedLayers: CostLayer[] = [
      ...target.layers,
      {
        id: nextUniqueId('lay'),
        date: payload.date,
        qtyRemaining: payload.quantity,
        unitCost: payload.unitPrice,
        invoiceNo: payload.invoiceNumber,
      },
    ].slice(-LIMITS.LAYERS);

    const updatedItem: InventoryItem = {
      ...target,
      quantity: newQty,
      wacCost: newWac,
      lastUpdated: payload.date,
      storeUpdatedAt: nowIso,
      layers: updatedLayers,
    };

    const movement: StockMovement = {
      id: nextUniqueId('mov'),
      date: payload.date,
      type: 'stock_in',
      itemId: target.id,
      itemName: target.name,
      unit: target.unit,
      quantity: payload.quantity,
      unitPrice: payload.unitPrice,
      totalValue: incomingVal,
      supplierName: payload.supplierName,
      invoiceNumber: payload.invoiceNumber,
      expiryDate: payload.expiryDate || undefined,
      recordedBy: activeUser.name,
      createdAt: nowIso,
    };

    const financeExpense: FinancialTransaction | null = payload.postToFinance
      ? {
          id: nextUniqueId('tx-stk'),
          date: payload.date,
          type: 'expense',
          category: 'Raw Material Purchases',
          description: `Stock-In Purchase: ${payload.quantity} ${target.unit} of ${target.name} from ${payload.supplierName}`,
          amount: incomingVal,
          paymentMethod: payload.paymentMethod ?? 'Bank Transfer',
          referenceNo: payload.invoiceNumber,
          status: permissions.canApproveExpenses ? 'Approved' : 'Pending',
          recordedBy: activeUser.name,
          approvedBy: permissions.canApproveExpenses ? activeUser.name : undefined,
          createdAt: nowIso,
        }
      : null;

    const log = createAuditLog(
      'Inventory',
      'CREATE',
      `Stock-In: +${payload.quantity} ${target.unit} of ${target.name} from ${payload.supplierName} (Inv: ${payload.invoiceNumber}, ${incomingVal.toLocaleString()} ETB)${payload.postToFinance ? ' -> Posted to Finance' : ''}`
    );

    setDb((prev) => ({
      ...prev,
      inventory: prev.inventory.map((i) => (i.id === target.id ? updatedItem : i)),
      movements: [movement, ...prev.movements],
      transactions: financeExpense ? [financeExpense, ...prev.transactions] : prev.transactions,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.update(doc(firestoreDb, 'inventory', sanitizeId(target.id)), {
            quantity: updatedItem.quantity,
            wacCost: updatedItem.wacCost,
            layers: updatedItem.layers,
            lastUpdated: updatedItem.lastUpdated,
            updatedAt: serverTimestamp(),
          }),
        (b) =>
          b.set(
            doc(firestoreDb, 'movements', movement.id),
            toMovementPayload(movement, workspaceOwnerUid)
          ),
        (b) =>
          b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
      ];

      if (financeExpense) {
        ops.push((b) =>
          b.set(
            doc(firestoreDb, 'transactions', financeExpense.id),
            toTransactionPayload(financeExpense, workspaceOwnerUid, true)
          )
        );
      }

      persistFirestore(ops, `inventory/${target.id}`);
    }

    return { ok: true };
  };

  const recordStockOut: HotelContextValue['recordStockOut'] = (payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const target = db.inventory.find((i) => i.id === payload.itemId);
    if (!target) return { ok: false, error: 'Item not found.' };
    if (target.archivedAt) return { ok: false, error: 'Archived inventory items cannot be issued.' };
    if (payload.quantity <= 0) return { ok: false, error: 'Quantity must be positive.' };
    if (payload.quantity > target.quantity) {
      return {
        ok: false,
        error: `Insufficient Main Store stock. Available: ${target.quantity} ${target.unit}`,
      };
    }

    const { remainingLayers, consumedCost } = consumeFifoLayers(
      target.layers,
      payload.quantity,
      target.wacCost
    );
    const unitCostUsed = round2(consumedCost / payload.quantity);
    const needsTwoStepConfirm =
      payload.department === 'Bar' ||
      payload.department === 'Kitchen' ||
      payload.department === 'Jebena Buna';

    const nowIso = new Date().toISOString();
    const updatedItem: InventoryItem = {
      ...target,
      quantity: round2(target.quantity - payload.quantity),
      layers: remainingLayers.slice(-LIMITS.LAYERS),
      lastUpdated: payload.date,
      storeUpdatedAt: nowIso,
    };

    const movement: StockMovement = {
      id: nextUniqueId('mov'),
      date: payload.date,
      type: 'stock_out',
      itemId: target.id,
      itemName: target.name,
      unit: target.unit,
      quantity: payload.quantity,
      unitPrice: unitCostUsed,
      totalValue: round2(payload.quantity * target.wacCost),
      department: payload.department,
      staffName: payload.staffName,
      notes: payload.notes,
      recordedBy: activeUser.name,
      createdAt: nowIso,
    };

    const issuedReq: StockRequisition | null = needsTwoStepConfirm
      ? {
          id: nextUniqueId('req-dir'),
          date: payload.date,
          itemId: target.id,
          itemName: target.name,
          unit: target.unit,
          quantity: payload.quantity,
          estimatedValue: round2(payload.quantity * target.wacCost),
          department: payload.department,
          requestTarget: 'storekeeper',
          requestedBy: payload.staffName.trim() || `${payload.department} Staff`,
          requestedRole: payload.department === 'Bar' ? 'barman' : 'kitchen',
          notes: payload.notes?.trim() || 'Direct Store Issue (Pending Confirmation)',
          status: 'Issued',
          handledBy: activeUser.name,
          handledDate: payload.date,
          updatedAt: nowIso,
          createdAt: nowIso,
        }
      : null;

    const log = createAuditLog(
      'Inventory',
      'TRANSFER',
      needsTwoStepConfirm
        ? `Issued ${payload.quantity} ${target.unit} of ${target.name} from Main Store -> ${payload.department} (${payload.staffName}) · Pending ${payload.department} Receipt Confirmation`
        : `Transferred ${payload.quantity} ${target.unit} of ${target.name} from Main Store -> ${payload.department} (Received by: ${payload.staffName})`
    );

    setDb((prev) => ({
      ...prev,
      inventory: prev.inventory.map((i) => (i.id === target.id ? updatedItem : i)),
      movements: [movement, ...prev.movements],
      requisitions: issuedReq ? [issuedReq, ...prev.requisitions] : prev.requisitions,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.update(doc(firestoreDb, 'inventory', sanitizeId(target.id)), {
            quantity: updatedItem.quantity,
            layers: updatedItem.layers,
            lastUpdated: updatedItem.lastUpdated,
            updatedAt: serverTimestamp(),
          }),
        (b) =>
          b.set(
            doc(firestoreDb, 'movements', movement.id),
            toMovementPayload(movement, workspaceOwnerUid)
          ),
        (b) =>
          b.set(
            doc(firestoreDb, 'audit_logs', log.id),
            toAuditPayload(log, workspaceOwnerUid)
          ),
      ];
      if (issuedReq) {
        ops.push((b) =>
          b.set(
            doc(firestoreDb, 'requisitions', issuedReq.id),
            toRequisitionPayload(issuedReq, workspaceOwnerUid, true)
          )
        );
      }
      persistFirestore(ops, `inventory/${target.id}`);
    }

    return { ok: true };
  };

  const recordWastage: HotelContextValue['recordWastage'] = (payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const target = db.inventory.find((i) => i.id === payload.itemId);
    if (!target) return { ok: false, error: 'Item not found.' };
    if (target.archivedAt) return { ok: false, error: 'Archived inventory items cannot be adjusted.' };
    if (payload.quantity <= 0) return { ok: false, error: 'Quantity must be positive.' };

    const dept: IssueDepartment = payload.department ?? 'Main Store';
    let nextBar = target.barQty ?? 0;
    let nextKitchen = target.kitchenQty ?? 0;
    let nextJebena = target.jebenaQty ?? 0;
    let nextStore = target.quantity;
    let storeDeduction = 0;

    if (dept === 'Bar') {
      if (payload.quantity > nextBar) {
        return {
          ok: false,
          error: `Wastage exceeds Bar shelf stock on hand (${nextBar} ${target.unit}).`,
        };
      }
      nextBar = round2(nextBar - payload.quantity);
    } else if (dept === 'Kitchen') {
      if (payload.quantity > nextKitchen) {
        return {
          ok: false,
          error: `Wastage exceeds Kitchen stock on hand (${nextKitchen} ${target.unit}).`,
        };
      }
      nextKitchen = round2(nextKitchen - payload.quantity);
    } else if (dept === 'Jebena Buna') {
      if (payload.quantity > nextJebena) {
        return {
          ok: false,
          error: `Wastage exceeds Jebena Buna stock on hand (${nextJebena} ${target.unit}).`,
        };
      }
      nextJebena = round2(nextJebena - payload.quantity);
    } else {
      if (payload.quantity > target.quantity) {
        return {
          ok: false,
          error: `Wastage exceeds Main Store stock on hand (${target.quantity} ${target.unit}).`,
        };
      }
      storeDeduction = payload.quantity;
      nextStore = round2(target.quantity - payload.quantity);
    }

    const { remainingLayers } =
      storeDeduction > 0
        ? consumeFifoLayers(target.layers, storeDeduction, target.wacCost)
        : { remainingLayers: target.layers };
    const lossValue = round2(payload.quantity * target.wacCost);

    const nowIso = new Date().toISOString();
    const updatedItem: InventoryItem = {
      ...target,
      quantity: nextStore,
      barQty: nextBar,
      kitchenQty: nextKitchen,
      jebenaQty: nextJebena,
      layers: remainingLayers.slice(-LIMITS.LAYERS),
      lastUpdated: payload.date,
      ...(dept === 'Bar'
        ? { barUpdatedAt: nowIso }
        : dept === 'Kitchen'
        ? { kitchenUpdatedAt: nowIso }
        : dept === 'Jebena Buna'
        ? { jebenaUpdatedAt: nowIso }
        : { storeUpdatedAt: nowIso }),
    };

    const movement: StockMovement = {
      id: nextUniqueId('mov'),
      date: payload.date,
      type: 'wastage',
      itemId: target.id,
      itemName: target.name,
      unit: target.unit,
      quantity: payload.quantity,
      unitPrice: target.wacCost,
      totalValue: lossValue,
      department: dept,
      wastageReason: payload.wastageReason,
      notes: payload.notes,
      recordedBy: activeUser.name,
      createdAt: nowIso,
    };

    const log = createAuditLog(
      dept === 'Bar' ? 'Bar' : dept === 'Kitchen' || dept === 'Jebena Buna' ? 'Kitchen' : 'Inventory',
      'CREATE',
      `Logged ${dept} Wastage: ${payload.quantity} ${target.unit} of ${target.name} (${lossValue.toLocaleString()} ETB loss — ${payload.wastageReason})`
    );

    setDb((prev) => ({
      ...prev,
      inventory: prev.inventory.map((i) => (i.id === target.id ? updatedItem : i)),
      movements: [movement, ...prev.movements],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'inventory', sanitizeId(target.id)), {
              quantity: updatedItem.quantity,
              barQty: updatedItem.barQty ?? 0,
              kitchenQty: updatedItem.kitchenQty ?? 0,
              jebenaQty: updatedItem.jebenaQty ?? 0,
              layers: updatedItem.layers,
              lastUpdated: updatedItem.lastUpdated,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'movements', movement.id),
              toMovementPayload(movement, workspaceOwnerUid)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `inventory/${target.id}`
      );
    }

    return { ok: true };
  };

  const createRequisition: HotelContextValue['createRequisition'] = (payload) => {
    if (!isAuthenticated) return;
    const target = db.inventory.find((i) => i.id === payload.itemId);
    if (!target || payload.quantity <= 0) return;

    const resolvedTarget: RequisitionTarget =
      payload.requestTarget ??
      (payload.department === 'Main Store' ? 'owner' : 'storekeeper');
    const resolvedDept: IssueDepartment =
      resolvedTarget === 'owner' ? 'Main Store' : payload.department;

    const nowIso = new Date().toISOString();
    const req: StockRequisition = {
      id: nextUniqueId('req'),
      date: payload.date,
      itemId: target.id,
      itemName: target.name,
      unit: target.unit,
      quantity: payload.quantity,
      estimatedValue: round2(payload.quantity * target.wacCost),
      department: resolvedDept,
      requestTarget: resolvedTarget,
      requestedBy: activeUser.name,
      requestedRole: activeUser.role,
      notes: payload.notes,
      status: 'Pending',
      updatedAt: nowIso,
      createdAt: nowIso,
    };

    const targetLabel = resolvedTarget === 'owner' ? 'Hotel Owner' : 'Storekeeper';
    const log = createAuditLog(
      'Workflow',
      'CREATE',
      `${activeUser.name} (${activeUser.role}) requested ${req.quantity} ${req.unit} of ${target.name} for ${req.department} -> ${targetLabel}`
    );

    setDb((prev) => ({
      ...prev,
      requisitions: [req, ...prev.requisitions],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'requisitions', req.id),
              toRequisitionPayload(req, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `requisitions/${req.id}`
      );
    }
  };

  const fulfillRequisition: HotelContextValue['fulfillRequisition'] = (reqId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const req = db.requisitions.find((r) => r.id === reqId);
    if (!req || req.status !== 'Pending') {
      return { ok: false, error: 'Requisition not found or already processed.' };
    }
    const target = db.inventory.find((i) => i.id === req.itemId);
    if (!target) {
      return { ok: false, error: 'Inventory item not found.' };
    }
    if (target.archivedAt) return { ok: false, error: 'Archived inventory items cannot be issued.' };

    const isOwnerRequest = req.requestTarget === 'owner' || req.department === 'Main Store';
    const today = getTodayISO();

    // Tier 1: Storekeeper -> Hotel Owner (Owner authorizes Main Store replenishment; no store deduction)
    if (isOwnerRequest) {
      if (!permissions.canApproveOwnerRequests) {
        return {
          ok: false,
          error:
            prefs.language === 'am'
              ? 'የስቶር ኪፐር ጥያቄን ማጽደቅ የሚችለው የሆቴሉ ባለቤት (Owner) ብቻ ነው።'
              : 'Only the Hotel Owner can approve Storekeeper requests.',
        };
      }

      const log = createAuditLog(
        'Workflow',
        'APPROVE',
        `Owner (${activeUser.name}) approved Storekeeper request for ${req.quantity} ${target.unit} of ${target.name} (Main Store)`
      );

      const nowIso = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        requisitions: prev.requisitions.map((r) =>
          r.id === reqId
            ? { ...r, status: 'Issued', handledBy: activeUser.name, handledDate: today, updatedAt: nowIso }
            : r
        ),
        auditLogs: [log, ...prev.auditLogs],
      }));

      if (workspaceOwnerUid) {
        persistFirestore(
          [
            (b) =>
              b.update(doc(firestoreDb, 'requisitions', sanitizeId(reqId)), {
                status: 'Issued',
                handledBy: activeUser.name,
                handledDate: today,
                updatedAt: serverTimestamp(),
              }),
            (b) =>
              b.set(
                doc(firestoreDb, 'audit_logs', log.id),
                toAuditPayload(log, workspaceOwnerUid)
              ),
          ],
          `requisitions/${reqId}`
        );
      }

      return { ok: true };
    }

    // Tier 2: Bar / Kitchen / Cleaning -> Storekeeper (Storekeeper authorizes & hands over from Main Store)
    if (!permissions.canManageInventory) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'የክፍሎች እቃ ርክክብን አውቶራይዝ አድርጎ መስጠት የሚችለው ስቶር ኪፐር ነው።'
            : 'Only Storekeeper or Management can authorize and issue departmental handovers.',
      };
    }

    if (req.quantity > target.quantity) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `በዋና ስቶር ውስጥ በቂ "${target.amharicName || target.name}" የለም። ያለው፡ ${target.quantity} ${target.unit}`
            : `Insufficient Main Store stock for ${target.name}. Available: ${target.quantity} ${target.unit}`,
      };
    }

    const { remainingLayers, consumedCost } = consumeFifoLayers(
      target.layers,
      req.quantity,
      target.wacCost
    );
    const unitCostUsed = round2(consumedCost / req.quantity);

    const nowIso = new Date().toISOString();
    const updatedItem: InventoryItem = {
      ...target,
      quantity: round2(target.quantity - req.quantity),
      layers: remainingLayers.slice(-LIMITS.LAYERS),
      lastUpdated: today,
      storeUpdatedAt: nowIso,
    };

    const movement: StockMovement = {
      id: nextUniqueId('mov-req'),
      date: today,
      type: 'stock_out',
      itemId: target.id,
      itemName: target.name,
      unit: target.unit,
      quantity: req.quantity,
      unitPrice: unitCostUsed,
      totalValue: round2(req.quantity * target.wacCost),
      department: req.department,
      staffName: req.requestedBy,
      notes: `Handover ${req.id}${req.notes ? ` · ${req.notes}` : ''}`,
      recordedBy: activeUser.name,
      createdAt: nowIso,
    };

    const log = createAuditLog(
      'Workflow',
      'APPROVE',
      `Storekeeper (${activeUser.name}) issued ${req.quantity} ${target.unit} of ${target.name} to ${req.department} (${req.requestedBy}) · Pending ${req.department} Confirmation`
    );

    setDb((prev) => ({
      ...prev,
      inventory: prev.inventory.map((i) => (i.id === target.id ? updatedItem : i)),
      movements: [movement, ...prev.movements],
      requisitions: prev.requisitions.map((r) =>
        r.id === reqId
          ? { ...r, status: 'Issued', handledBy: activeUser.name, handledDate: today, updatedAt: nowIso }
          : r
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'inventory', sanitizeId(target.id)), {
              quantity: updatedItem.quantity,
              layers: updatedItem.layers,
              lastUpdated: updatedItem.lastUpdated,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'movements', movement.id),
              toMovementPayload(movement, workspaceOwnerUid)
            ),
          (b) =>
            b.update(doc(firestoreDb, 'requisitions', sanitizeId(reqId)), {
              status: 'Issued',
              handledBy: activeUser.name,
              handledDate: today,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `requisitions/${reqId}`
      );
    }

    return { ok: true };
  };

  const rejectRequisition: HotelContextValue['rejectRequisition'] = (reqId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const req = db.requisitions.find((r) => r.id === reqId);
    if (!req || req.status !== 'Pending') {
      return { ok: false, error: 'Requisition not found or already processed.' };
    }
    const isOwnerRequest = req.requestTarget === 'owner' || req.department === 'Main Store';
    if (isOwnerRequest && !permissions.canApproveOwnerRequests) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'የስቶር ኪፐር ጥያቄን ውድቅ ማድረግ የሚችለው የሆቴሉ ባለቤት ብቻ ነው።'
            : 'Only the Hotel Owner can reject Storekeeper requests.',
      };
    }
    if (!isOwnerRequest && !permissions.canManageInventory) {
      return {
        ok: false,
        error: 'Only Storekeeper or Management can reject departmental handovers.',
      };
    }

    const today = getTodayISO();
    const log = createAuditLog(
      'Workflow',
      'REJECT',
      `Rejected handover request for ${req.quantity} ${req.unit} of ${req.itemName} requested by ${req.requestedBy}`
    );

    const nowIso = new Date().toISOString();
    setDb((prev) => ({
      ...prev,
      requisitions: prev.requisitions.map((r) =>
        r.id === reqId
          ? { ...r, status: 'Rejected', handledBy: activeUser.name, handledDate: today, updatedAt: nowIso }
          : r
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'requisitions', sanitizeId(reqId)), {
              status: 'Rejected',
              handledBy: activeUser.name,
              handledDate: today,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `requisitions/${reqId}`
      );
    }

    return { ok: true };
  };

  // =========================================================================
  // POS Direct Orders, Kitchen/Bar KDS & Menu Actions
  // =========================================================================

  const computeBillSubtotal = (billId: string, ordersList: PosOrder[]): number => {
    return round2(
      ordersList
        .filter((o) => o.billId === billId)
        .flatMap((o) => o.items)
        .filter((it) => it.status !== 'Voided')
        .reduce((sum, it) => sum + it.quantity * it.unitPrice, 0)
    );
  };

  const placeTableOrder: HotelContextValue['placeTableOrder'] = ({
    billId: existingBillIdArg,
    orderLabel,
    items,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!items || items.length === 0) return { ok: false, error: 'Add at least one menu item.' };

    const nowIso = new Date().toISOString();
    const todayIso = getTodayISO();
    const ticketItems: OrderTicketItem[] = [];
    for (const line of items) {
      const menu = db.menuItems.find((m) => m.id === line.menuItemId);
      if (!menu || !menu.available || menu.unavailableDate === todayIso || line.quantity <= 0) continue;
      ticketItems.push({
        id: sanitizeId(`tkt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
        menuItemId: menu.id,
        code: menu.code,
        name: menu.name,
        amharicName: menu.amharicName,
        station: menu.station === 'bar' ? 'bar' : 'kitchen',
        quantity: Math.max(1, Math.round(line.quantity)),
        unitPrice: menu.price,
        notes: line.notes?.trim() || undefined,
        status: 'Pending',
      });
    }

    if (ticketItems.length === 0) {
      return { ok: false, error: 'No valid available items selected.' };
    }

    const existingBill = existingBillIdArg
      ? db.bills.find(
          (b) =>
            b.id === existingBillIdArg &&
            (b.status === 'Open' || b.status === 'Bill Requested')
        )
      : undefined;

    const billId = existingBill?.id ?? sanitizeId(`bill-${Date.now()}`);
    const billNumber = existingBill?.billNumber ?? `SRH-${Date.now().toString().slice(-5)}`;
    const resolvedLabel = (
      orderLabel?.trim() ||
      existingBill?.tableName ||
      `Direct #${billNumber.slice(-4)}`
    ).slice(0, 80);

    const order: PosOrder = {
      id: sanitizeId(`ord-${Date.now()}`),
      billId,
      tableId: 'direct',
      tableName: resolvedLabel,
      waiterName: existingBill?.waiterName || activeUser.name,
      createdAt: nowIso,
      items: ticketItems,
    };

    const nextOrders = [order, ...db.orders];
    const subtotal = computeBillSubtotal(billId, nextOrders);
    const discountAmount = existingBill?.discountAmount ?? 0;
    const totalAmount = Math.max(0, round2(subtotal - discountAmount));

    const nextBill: PosBill = existingBill
      ? {
          ...existingBill,
          subtotal,
          totalAmount,
          updatedAt: nowIso,
        }
      : {
          id: billId,
          billNumber,
          tableId: 'direct',
          tableName: resolvedLabel,
          waiterName: activeUser.name,
          status: 'Open',
          subtotal,
          discountAmount: 0,
          totalAmount,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

    const kitchenCount = ticketItems.filter((i) => i.station === 'kitchen').length;
    const barCount = ticketItems.filter((i) => i.station === 'bar').length;
    const log = createAuditLog(
      'POS',
      'CREATE',
      `Order ${order.id} (${resolvedLabel}): ${kitchenCount} Kitchen item(s), ${barCount} Bar item(s) — Bill ${nextBill.billNumber} (${totalAmount.toLocaleString()} ETB)`
    );

    setDb((prev) => ({
      ...prev,
      tables: [],
      bills: existingBill
        ? prev.bills.map((b) => (b.id === billId ? nextBill : b))
        : [nextBill, ...prev.bills],
      orders: [order, ...prev.orders],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      // Ensure bill exists BEFORE pos_order (security rules check existsAfter pos_bills)
      persistFirestore(
        [
          (b) =>
            existingBill
              ? b.update(doc(firestoreDb, 'pos_bills', sanitizeId(nextBill.id)), {
                  subtotal: nextBill.subtotal,
                  totalAmount: nextBill.totalAmount,
                  updatedAt: serverTimestamp(),
                })
              : b.set(
                  doc(firestoreDb, 'pos_bills', sanitizeId(nextBill.id)),
                  toPosBillPayload(nextBill, workspaceOwnerUid, true)
                ),
          (b) =>
            b.set(
              doc(firestoreDb, 'pos_orders', sanitizeId(order.id)),
              toPosOrderPayload(order, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `pos_orders/${order.id}`
      );
    }

    return { ok: true, billId };
  };

  const updateOrderItemStatus: HotelContextValue['updateOrderItemStatus'] = (
    orderId,
    ticketItemId,
    status
  ) => {
    if (!isAuthenticated) return;
    const order = db.orders.find((o) => o.id === orderId);
    if (!order) return;
    const targetItem = order.items.find((it) => it.id === ticketItemId);
    if (!targetItem || targetItem.status === 'Voided') return;

    const updatedItems = order.items.map((it) =>
      it.id === ticketItemId ? { ...it, status } : it
    );
    const log = createAuditLog(
      targetItem.station === 'bar' ? 'Bar' : 'Kitchen',
      'UPDATE',
      `${targetItem.station === 'bar' ? 'Bar' : 'Kitchen'} updated ${order.tableName} (${targetItem.quantity}x ${targetItem.name}) -> ${status}`
    );

    setDb((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? { ...o, items: updatedItems } : o)),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const sanitizedOrder = toPosOrderPayload(
        { ...order, items: updatedItems },
        workspaceOwnerUid,
        false
      );
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'pos_orders', sanitizeId(orderId)), {
              items: sanitizedOrder.items,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `pos_orders/${orderId}`
      );
    }
  };

  const requestTableBill: HotelContextValue['requestTableBill'] = (billOrTableId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const bill = db.bills.find(
      (b) =>
        (b.id === billOrTableId || b.tableId === billOrTableId) &&
        (b.status === 'Open' || b.status === 'Bill Requested')
    );
    if (!bill) {
      return { ok: false, error: 'No active open bill found.' };
    }
    if (bill.status === 'Bill Requested') {
      return { ok: true };
    }

    const nowIso = new Date().toISOString();
    const log = createAuditLog(
      'POS',
      'UPDATE',
      `${activeUser.name} requested Bill ${bill.billNumber} (${bill.tableName}) — ${bill.totalAmount.toLocaleString()} ETB`
    );

    setDb((prev) => ({
      ...prev,
      bills: prev.bills.map((b) =>
        b.id === bill.id ? { ...b, status: 'Bill Requested', updatedAt: nowIso } : b
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'pos_bills', sanitizeId(bill.id)), {
              status: 'Bill Requested',
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `pos_bills/${bill.id}`
      );
    }
    return { ok: true };
  };

  const voidOrderItem: HotelContextValue['voidOrderItem'] = ({
    orderId,
    ticketItemId,
    reason,
    approvedBy,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!reason.trim()) return { ok: false, error: 'Void reason is required.' };
    const order = db.orders.find((o) => o.id === orderId);
    if (!order) return { ok: false, error: 'Order ticket not found.' };
    const bill = db.bills.find((b) => b.id === order.billId);
    if (!bill || bill.status === 'Paid') {
      return { ok: false, error: 'Cannot void items on a closed/paid bill.' };
    }
    const targetItem = order.items.find((it) => it.id === ticketItemId);
    if (!targetItem || targetItem.status === 'Voided') {
      return { ok: false, error: 'Ticket item already voided.' };
    }

    const nextItems = order.items.map((it) =>
      it.id === ticketItemId
        ? {
            ...it,
            status: 'Voided' as TicketItemStatus,
            voidReason: reason.trim(),
            voidedBy: approvedBy,
          }
        : it
    );
    const nextOrders = db.orders.map((o) =>
      o.id === orderId ? { ...o, items: nextItems } : o
    );
    const nextSubtotal = computeBillSubtotal(bill.id, nextOrders);
    const nextDiscount = Math.min(bill.discountAmount, nextSubtotal);
    const nextTotal = Math.max(0, round2(nextSubtotal - nextDiscount));
    const nowIso = new Date().toISOString();

    const log = createAuditLog(
      'POS',
      'VOID',
      `VOIDED ${targetItem.quantity}x ${targetItem.name} on ${bill.billNumber} (${order.tableName}) — Reason: "${reason.trim()}" · Approved by: ${approvedBy}`
    );

    setDb((prev) => ({
      ...prev,
      orders: nextOrders,
      bills: prev.bills.map((b) =>
        b.id === bill.id
          ? {
              ...b,
              subtotal: nextSubtotal,
              discountAmount: nextDiscount,
              totalAmount: nextTotal,
              updatedAt: nowIso,
            }
          : b
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const sanitizedOrder = toPosOrderPayload({ ...order, items: nextItems }, workspaceOwnerUid, false);
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'pos_orders', sanitizeId(orderId)), {
              items: sanitizedOrder.items,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.update(doc(firestoreDb, 'pos_bills', sanitizeId(bill.id)), {
              subtotal: nextSubtotal,
              discountAmount: nextDiscount,
              totalAmount: nextTotal,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `pos_bills/${bill.id}`
      );
    }

    return { ok: true };
  };

  const applyBillDiscount: HotelContextValue['applyBillDiscount'] = ({
    billId,
    discountAmount,
    reason,
    approvedBy,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const bill = db.bills.find((b) => b.id === billId);
    if (!bill || bill.status === 'Paid') {
      return { ok: false, error: 'Bill not found or already closed.' };
    }
    if (discountAmount < 0 || discountAmount > bill.subtotal) {
      return {
        ok: false,
        error: `Discount must be between 0 and ${bill.subtotal.toLocaleString()} ETB.`,
      };
    }
    if (!reason.trim()) return { ok: false, error: 'Discount reason is required.' };

    const nextDiscount = round2(discountAmount);
    const nextTotal = Math.max(0, round2(bill.subtotal - nextDiscount));
    const nowIso = new Date().toISOString();

    const log = createAuditLog(
      'POS',
      'DISCOUNT',
      `Applied ${nextDiscount.toLocaleString()} ETB discount on ${bill.billNumber} (${bill.tableName}) — Reason: "${reason.trim()}" · Approved by: ${approvedBy}`
    );

    setDb((prev) => ({
      ...prev,
      bills: prev.bills.map((b) =>
        b.id === billId
          ? {
              ...b,
              discountAmount: nextDiscount,
              discountReason: reason.trim(),
              approvedBy,
              totalAmount: nextTotal,
              updatedAt: nowIso,
            }
          : b
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'pos_bills', sanitizeId(billId)), {
              discountAmount: nextDiscount,
              discountReason: reason.trim(),
              approvedBy,
              totalAmount: nextTotal,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `pos_bills/${billId}`
      );
    }

    return { ok: true };
  };

  const settleTableBill: HotelContextValue['settleTableBill'] = ({ billId, paymentMethod }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const bill = db.bills.find((b) => b.id === billId);
    if (!bill) return { ok: false, error: 'Bill not found.' };
    if (bill.status === 'Paid') return { ok: false, error: 'Bill is already paid.' };

    const billOrders = db.orders.filter((o) => o.billId === bill.id);
    const activeTicketItems = billOrders
      .flatMap((o) => o.items)
      .filter((it) => it.status !== 'Voided');

    if (activeTicketItems.length === 0) {
      return { ok: false, error: 'Cannot settle a bill with zero active items.' };
    }

    // Calculate food vs beverage revenue split for Finance ledger accuracy
    const foodGross = activeTicketItems
      .filter((i) => i.station === 'kitchen')
      .reduce((s, i) => s + i.quantity * i.unitPrice, 0);
    const barGross = activeTicketItems
      .filter((i) => i.station === 'bar')
      .reduce((s, i) => s + i.quantity * i.unitPrice, 0);
    const totalGross = foodGross + barGross;
    const foodNet =
      totalGross > 0 ? round2(bill.totalAmount * (foodGross / totalGross)) : bill.totalAmount;
    const barNet = round2(Math.max(0, bill.totalAmount - foodNet));

    // Auto-deduct recipe ingredients strictly per station (Kitchen, Bar, Jebena Buna) without touching Main Store
    const kitchenNeed = new Map<string, number>();
    const barNeed = new Map<string, number>();
    const jebenaNeed = new Map<string, number>();
    for (const ticketItem of activeTicketItems) {
      const menu = db.menuItems.find((m) => m.id === ticketItem.menuItemId);
      if (!menu) continue;
      const targetMap =
        ticketItem.station === 'bar'
          ? barNeed
          : ticketItem.station === 'jebena_buna'
          ? jebenaNeed
          : kitchenNeed;
      for (const ing of menu.recipe) {
        const qtyNeeded = ing.quantityPerUnit * ticketItem.quantity;
        targetMap.set(
          ing.inventoryItemId,
          round2((targetMap.get(ing.inventoryItemId) ?? 0) + qtyNeeded)
        );
      }
    }

    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const modifiedInventory: InventoryItem[] = [];
    const nextInventory = db.inventory.map((inv) => {
      const kUse = kitchenNeed.get(inv.id) ?? 0;
      const bUse = barNeed.get(inv.id) ?? 0;
      const jUse = jebenaNeed.get(inv.id) ?? 0;
      if (kUse <= 0 && bUse <= 0 && jUse <= 0) return inv;

      const nextK = kUse > 0 ? round2(Math.max(0, (inv.kitchenQty ?? 0) - kUse)) : (inv.kitchenQty ?? 0);
      const nextB = bUse > 0 ? round2(Math.max(0, (inv.barQty ?? 0) - bUse)) : (inv.barQty ?? 0);
      const nextJ = jUse > 0 ? round2(Math.max(0, (inv.jebenaQty ?? 0) - jUse)) : (inv.jebenaQty ?? 0);

      const updated: InventoryItem = {
        ...inv,
        kitchenQty: nextK,
        barQty: nextB,
        jebenaQty: nextJ,
        lastUpdated: today,
        ...(kUse > 0 ? { kitchenUpdatedAt: nowIso } : {}),
        ...(bUse > 0 ? { barUpdatedAt: nowIso } : {}),
        ...(jUse > 0 ? { jebenaUpdatedAt: nowIso } : {}),
      };
      modifiedInventory.push(updated);
      return updated;
    });

    const paidBill: PosBill = {
      ...bill,
      status: 'Paid',
      paymentMethod,
      paidAt: nowIso,
      cashierName: activeUser.name,
      updatedAt: nowIso,
    };

    const newTransactions: FinancialTransaction[] = [];
    if (foodNet > 0) {
      newTransactions.push({
        id: nextUniqueId('tx-pos-f'),
        date: today,
        type: 'income',
        category: 'Restaurant / Food Sales',
        description: `POS Bill ${bill.billNumber} (${bill.tableName}) — Kitchen Food Sales`,
        amount: foodNet,
        paymentMethod,
        referenceNo: bill.billNumber,
        status: 'Approved',
        recordedBy: activeUser.name,
        approvedBy: activeUser.name,
        createdAt: nowIso,
      });
    }
    if (barNet > 0) {
      newTransactions.push({
        id: nextUniqueId('tx-pos-b'),
        date: today,
        type: 'income',
        category: 'Bar / Beverage Sales',
        description: `POS Bill ${bill.billNumber} (${bill.tableName}) — Bar & Beverage Sales`,
        amount: barNet,
        paymentMethod,
        referenceNo: bill.billNumber,
        status: 'Approved',
        recordedBy: activeUser.name,
        approvedBy: activeUser.name,
        createdAt: nowIso,
      });
    }

    const log = createAuditLog(
      'POS',
      'APPROVE',
      `Settled ${bill.billNumber} (${bill.tableName}): ${bill.totalAmount.toLocaleString()} ETB via ${paymentMethod} · Auto-deducted ${modifiedInventory.length} recipe stock item(s)`
    );

    setDb((prev) => ({
      ...prev,
      tables: [],
      bills: prev.bills.map((b) => (b.id === bill.id ? paidBill : b)),
      inventory: nextInventory,
      transactions: [...newTransactions, ...prev.transactions],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.update(doc(firestoreDb, 'pos_bills', sanitizeId(bill.id)), {
            status: 'Paid',
            paymentMethod,
            paidAt: nowIso,
            cashierName: activeUser.name,
            updatedAt: serverTimestamp(),
          }),
        ...modifiedInventory.map(
          (inv) =>
            (b: Parameters<typeof fsWriteBundle>[0][number] extends (x: infer B) => void ? B : never) =>
              b.update(doc(firestoreDb, 'inventory', sanitizeId(inv.id)), {
                kitchenQty: inv.kitchenQty ?? 0,
                barQty: inv.barQty ?? 0,
                jebenaQty: inv.jebenaQty ?? 0,
                lastUpdated: inv.lastUpdated,
                updatedAt: serverTimestamp(),
              })
        ),
        ...newTransactions.map(
          (tx) =>
            (b: Parameters<typeof fsWriteBundle>[0][number] extends (x: infer B) => void ? B : never) =>
              b.set(
                doc(firestoreDb, 'transactions', sanitizeId(tx.id)),
                toTransactionPayload(tx, workspaceOwnerUid, true)
              )
        ),
        (b) =>
          b.set(
            doc(firestoreDb, 'audit_logs', log.id),
            toAuditPayload(log, workspaceOwnerUid)
          ),
      ];
      persistFirestore(ops, `pos_bills/${bill.id}`);
    }

    return { ok: true, bill: paidBill };
  };

  const upsertMenuItem: HotelContextValue['upsertMenuItem'] = (payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!payload.code.trim() || !payload.name.trim()) {
      return { ok: false, error: 'Menu code and item name are required.' };
    }
    if (payload.price <= 0) {
      return { ok: false, error: 'Selling price must be greater than zero.' };
    }
    if (isExcludedMenuItem(payload.name, payload.amharicName, payload.category)) {
      return {
        ok: false,
        error:
          'Tea, plain milk, hot chocolate, juices, raw butchery shop entries, and room/hall rentals are excluded from the QR menu.',
      };
    }
    const dupCode = db.menuItems.some(
      (m) => m.id !== payload.id && m.code.toLowerCase() === payload.code.trim().toLowerCase()
    );
    if (dupCode) {
      return { ok: false, error: `Menu code "${payload.code.trim()}" already exists.` };
    }

    const normalizedCategory = normalizeMenuCategory(payload.category, payload.name, payload.station);
    const nextStation: OrderStation =
      normalizedCategory === 'Coffee Only' || payload.station === 'jebena_buna'
        ? 'jebena_buna'
        : payload.station === 'bar'
        ? 'bar'
        : 'kitchen';
    const nextItem: MenuItem = {
      id: payload.id ? sanitizeId(payload.id) : nextUniqueId('mnu'),
      code: payload.code.trim().toUpperCase(),
      name: payload.name.trim(),
      amharicName: payload.amharicName.trim() || payload.name.trim(),
      category: normalizedCategory,
      station: nextStation,
      price: round2(payload.price),
      available: payload.available,
      recipe: payload.recipe.filter((r) => r.inventoryItemId && r.quantityPerUnit > 0),
      updatedAt: new Date().toISOString(),
    };

    const isUpdate = Boolean(payload.id && db.menuItems.some((m) => m.id === nextItem.id));
    const log = createAuditLog(
      'Menu',
      isUpdate ? 'UPDATE' : 'CREATE',
      `${isUpdate ? 'Updated' : 'Added'} menu item ${nextItem.code} (${nextItem.name}) -> ${nextItem.station.toUpperCase()} @ ${nextItem.price} ETB`
    );

    const nextMenuItems = isUpdate
      ? db.menuItems.map((m) => (m.id === nextItem.id ? nextItem : m))
      : [...db.menuItems, nextItem].sort((a, b) => a.code.localeCompare(b.code));

    const nextDbState: HotelDatabase = {
      ...db,
      menuItems: nextMenuItems,
      auditLogs: [log, ...db.auditLogs],
    };

    setDb(nextDbState);

    if (authToken && !firebaseUser) {
      fetch('/api/ops/state', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ state: nextDbState }),
      }).catch(() => {});
    }

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'menu_items', sanitizeId(nextItem.id)),
              toMenuItemPayload(nextItem, workspaceOwnerUid)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `menu_items/${nextItem.id}`
      );
      syncPublicMenuCatalog(nextMenuItems, workspaceOwnerUid).catch(() => {});
    }

    return { ok: true };
  };

  const toggleMenuAvailability: HotelContextValue['toggleMenuAvailability'] = (menuId) => {
    if (!isAuthenticated) return;
    const item = db.menuItems.find((m) => m.id === menuId);
    if (!item) return;
    const nextItem: MenuItem = {
      ...item,
      available: !item.available,
      updatedAt: new Date().toISOString(),
    };
    const log = createAuditLog(
      'Menu',
      'UPDATE',
      `Marked ${item.name} (${item.code}) as ${nextItem.available ? 'Available' : 'Out of Stock'}`
    );

    const nextMenuItems = db.menuItems.map((m) => (m.id === menuId ? nextItem : m));
    const nextDbState: HotelDatabase = {
      ...db,
      menuItems: nextMenuItems,
      auditLogs: [log, ...db.auditLogs],
    };

    setDb(nextDbState);

    if (authToken && !firebaseUser) {
      fetch('/api/ops/state', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ state: nextDbState }),
      }).catch(() => {});
    }

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'menu_items', sanitizeId(menuId)),
              toMenuItemPayload(nextItem, workspaceOwnerUid)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `menu_items/${menuId}`
      );
      syncPublicMenuCatalog(nextMenuItems, workspaceOwnerUid).catch(() => {});
    }
  };

  const markMenuUnavailableToday: HotelContextValue['markMenuUnavailableToday'] = (menuId) => {
    if (!isAuthenticated) return;
    const item = db.menuItems.find((m) => m.id === menuId);
    if (!item) return;
    const today = getTodayISO();
    const isCurrentlyUnavailableToday = item.unavailableDate === today;
    const nextItem: MenuItem = {
      ...item,
      available: isCurrentlyUnavailableToday ? true : item.available,
      unavailableDate: isCurrentlyUnavailableToday ? undefined : today,
      updatedAt: new Date().toISOString(),
    };
    const log = createAuditLog(
      'Menu',
      'UPDATE',
      `Marked ${item.name} (${item.code}) as ${
        nextItem.unavailableDate === today ? `Unavailable Today (${today})` : 'Available Today'
      }`
    );

    const nextMenuItems = db.menuItems.map((m) => (m.id === menuId ? nextItem : m));
    const nextDbState: HotelDatabase = {
      ...db,
      menuItems: nextMenuItems,
      auditLogs: [log, ...db.auditLogs],
    };

    setDb(nextDbState);

    if (authToken && !firebaseUser && !authToken.startsWith('offline-')) {
      fetch('/api/ops/state', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ state: nextDbState }),
      }).catch(() => {});
    }

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'menu_items', sanitizeId(menuId)),
              toMenuItemPayload(nextItem, workspaceOwnerUid)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `menu_items/${menuId}`
      );
      syncPublicMenuCatalog(nextMenuItems, workspaceOwnerUid).catch(() => {});
    }
  };

  // =========================================================================
  // 8-Module Operational Workflows
  // =========================================================================

  const createStorePurchase: HotelContextValue['createStorePurchase'] = (payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const item = db.inventory.find((i) => i.id === payload.itemId);
    if (!item) return { ok: false, error: 'Inventory item not found.' };
    if (payload.quantity <= 0 || payload.unitCost <= 0) {
      return { ok: false, error: 'Quantity and unit cost must be greater than zero.' };
    }
    if (payload.postExpenseToFinance) {
      const dupBank = hasDuplicatePaymentReference(
        payload.invoiceNumber,
        payload.paymentMethod ?? 'Cash',
        db.transactions,
        db.bonoHandoverEntries
      );
      if (dupBank.duplicate) {
        return {
          ok: false,
          error:
            prefs.language === 'am'
              ? `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ ቁጥር (${payload.invoiceNumber?.trim()})፦ ${dupBank.existingSource}`
              : `Duplicate Bank / Telebirr reference "${payload.invoiceNumber?.trim()}" already used in ${dupBank.existingSource}.`,
        };
      }
    }

    const totalCost = round2(payload.quantity * payload.unitCost);
    const nowIso = new Date().toISOString();
    const purchase: StorePurchase = {
      id: nextUniqueId('sp'),
      date: payload.date || getTodayISO(),
      itemId: item.id,
      itemName: item.name,
      unit: item.unit,
      quantity: round2(payload.quantity),
      unitCost: round2(payload.unitCost),
      totalCost,
      supplierName: payload.supplierName.trim() || 'Local Market',
      invoiceNumber: payload.invoiceNumber?.trim() || undefined,
      recordedBy: activeUser.name,
      status: 'Pending Store Receipt',
      notes: payload.notes?.trim() || undefined,
      updatedAt: nowIso,
      createdAt: nowIso,
    };

    const financeTx: FinancialTransaction | null = payload.postExpenseToFinance
      ? {
          id: nextUniqueId('tx-sp'),
          date: purchase.date,
          type: 'expense',
          category: 'Stock Purchase',
          description: `Store Purchase: ${purchase.quantity} ${purchase.unit} of ${purchase.itemName} (${purchase.supplierName})`,
          amount: totalCost,
          paymentMethod: payload.paymentMethod ?? 'Cash',
          referenceNo: purchase.invoiceNumber || purchase.id.toUpperCase(),
          status: permissions.canApproveExpenses ? 'Approved' : 'Pending',
          recordedBy: activeUser.name,
          approvedBy: permissions.canApproveExpenses ? activeUser.name : undefined,
          createdAt: nowIso,
        }
      : null;

    const log = createAuditLog(
      'Owner/Manager',
      'CREATE',
      `${activeUser.name} ordered ${purchase.quantity} ${purchase.unit} of ${purchase.itemName} (${totalCost.toLocaleString()} ETB) -> Pending Store Receipt`
    );

    setDb((prev) => ({
      ...prev,
      storePurchases: [purchase, ...prev.storePurchases],
      transactions: financeTx ? [financeTx, ...prev.transactions] : prev.transactions,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.set(
            doc(firestoreDb, 'store_purchases', purchase.id),
            toStorePurchasePayload(purchase, workspaceOwnerUid, true)
          ),
        (b) =>
          b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
      ];
      if (financeTx) {
        ops.push((b) =>
          b.set(
            doc(firestoreDb, 'transactions', financeTx.id),
            toTransactionPayload(financeTx, workspaceOwnerUid, true)
          )
        );
      }
      persistFirestore(ops, `store_purchases/${purchase.id}`);
    }

    return { ok: true };
  };

  const receiveStorePurchase: HotelContextValue['receiveStorePurchase'] = (purchaseId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const purchase = db.storePurchases.find((p) => p.id === purchaseId);
    if (!purchase || purchase.status !== 'Pending Store Receipt') {
      return { ok: false, error: 'Purchase not found or already received.' };
    }
    const target = db.inventory.find((i) => i.id === purchase.itemId);
    if (!target) return { ok: false, error: 'Inventory item not found.' };

    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const oldVal = target.quantity * target.wacCost;
    const newQty = round2(target.quantity + purchase.quantity);
    const newWac = newQty > 0 ? round2((oldVal + purchase.totalCost) / newQty) : purchase.unitCost;
    const nextLayers: CostLayer[] = [
      ...target.layers,
      {
        id: nextUniqueId('lay-sp'),
        date: today,
        qtyRemaining: purchase.quantity,
        unitCost: purchase.unitCost,
        invoiceNo: purchase.invoiceNumber || purchase.id,
      },
    ].slice(-LIMITS.LAYERS);

    const updatedItem: InventoryItem = {
      ...target,
      quantity: newQty,
      wacCost: newWac,
      layers: nextLayers,
      lastUpdated: today,
      storeUpdatedAt: nowIso,
    };

    const movement: StockMovement = {
      id: nextUniqueId('mov-sp'),
      date: today,
      type: 'stock_in',
      itemId: target.id,
      itemName: target.name,
      unit: target.unit,
      quantity: purchase.quantity,
      unitPrice: purchase.unitCost,
      totalValue: purchase.totalCost,
      supplierName: purchase.supplierName,
      invoiceNumber: purchase.invoiceNumber || purchase.id,
      recordedBy: activeUser.name,
      createdAt: nowIso,
    };

    const log = createAuditLog(
      'Store',
      'APPROVE',
      `Storekeeper (${activeUser.name}) received ${purchase.quantity} ${target.unit} of ${target.name} into Main Store`
    );

    setDb((prev) => ({
      ...prev,
      storePurchases: prev.storePurchases.map((p) =>
        p.id === purchaseId
          ? {
              ...p,
              status: 'Received',
              receivedBy: activeUser.name,
              receivedDate: today,
              updatedAt: nowIso,
            }
          : p
      ),
      inventory: prev.inventory.map((i) => (i.id === target.id ? updatedItem : i)),
      movements: [movement, ...prev.movements],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'store_purchases', sanitizeId(purchaseId)), {
              status: 'Received',
              receivedBy: activeUser.name,
              receivedDate: today,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.update(doc(firestoreDb, 'inventory', sanitizeId(target.id)), {
              quantity: updatedItem.quantity,
              wacCost: updatedItem.wacCost,
              layers: updatedItem.layers,
              lastUpdated: updatedItem.lastUpdated,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'movements', movement.id),
              toMovementPayload(movement, workspaceOwnerUid)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `store_purchases/${purchaseId}`
      );
    }

    return { ok: true };
  };

  const submitStoreReconciliation: HotelContextValue['submitStoreReconciliation'] = ({
    periodLabel,
    physicalStockValue,
    varianceNote,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const today = getTodayISO();
    const totalStockInValue = round2(
      db.movements.filter((m) => m.type === 'stock_in').reduce((s, m) => s + m.totalValue, 0)
    );
    const totalStockOutValue = round2(
      db.movements.filter((m) => m.type === 'stock_out').reduce((s, m) => s + m.totalValue, 0)
    );
    const remainingStoreValue = round2(
      db.inventory.reduce((s, i) => s + i.quantity * i.wacCost, 0)
    );

    const hasPhysical =
      typeof physicalStockValue === 'number' && !Number.isNaN(physicalStockValue) && physicalStockValue >= 0;
    const roundedPhysical = hasPhysical ? round2(physicalStockValue) : undefined;
    const varianceAmount =
      roundedPhysical !== undefined ? round2(roundedPhysical - remainingStoreValue) : undefined;

    const rec: StoreReconciliation = {
      id: sanitizeId(`rec-${Date.now()}`),
      date: today,
      periodLabel: periodLabel.trim() || `Store Settlement (${today})`,
      totalStockInValue,
      totalStockOutValue,
      remainingStoreValue,
      ...(roundedPhysical !== undefined ? { physicalStockValue: roundedPhysical } : {}),
      ...(varianceAmount !== undefined ? { varianceAmount } : {}),
      varianceNote: varianceNote?.trim() || undefined,
      submittedBy: activeUser.name,
      submittedRole: activeUser.role,
      status: 'Pending Confirmation',
      createdAt: new Date().toISOString(),
    };

    const varianceLogPart =
      varianceAmount !== undefined
        ? `, Physical: ${roundedPhysical!.toLocaleString()} ETB, Variance: ${varianceAmount >= 0 ? '+' : ''}${varianceAmount.toLocaleString()} ETB`
        : '';

    const log = createAuditLog(
      'Store',
      'CREATE',
      `${activeUser.name} submitted Store reconciliation (${rec.periodLabel}) — System Stock: ${remainingStoreValue.toLocaleString()} ETB${varianceLogPart}`
    );

    setDb((prev) => ({
      ...prev,
      storeReconciliations: [rec, ...prev.storeReconciliations],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'store_reconciliations', rec.id),
              toStoreReconciliationPayload(rec, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `store_reconciliations/${rec.id}`
      );
    }

    return { ok: true };
  };

  const confirmStoreReconciliation: HotelContextValue['confirmStoreReconciliation'] = (
    reconciliationId
  ) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const rec = db.storeReconciliations.find((r) => r.id === reconciliationId);
    if (!rec || rec.status !== 'Pending Confirmation') {
      return { ok: false, error: 'Reconciliation record not found or already confirmed.' };
    }
    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const log = createAuditLog(
      'Owner/Manager',
      'APPROVE',
      `${activeUser.name} reconciled store accounts (${rec.periodLabel}) — ${rec.remainingStoreValue.toLocaleString()} ETB`
    );

    setDb((prev) => ({
      ...prev,
      storeReconciliations: prev.storeReconciliations.map((r) =>
        r.id === reconciliationId
          ? {
              ...r,
              status: 'Reconciled',
              confirmedBy: activeUser.name,
              confirmedDate: today,
              updatedAt: nowIso,
            }
          : r
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'store_reconciliations', sanitizeId(reconciliationId)), {
              status: 'Reconciled',
              confirmedBy: activeUser.name,
              confirmedDate: today,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `store_reconciliations/${reconciliationId}`
      );
    }

    return { ok: true };
  };

  const confirmRequisitionReceipt: HotelContextValue['confirmRequisitionReceipt'] = (reqId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const req = db.requisitions.find((r) => r.id === reqId);
    if (!req || req.status !== 'Issued') {
      return { ok: false, error: 'Issued handover not found or already confirmed.' };
    }

    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const targetItem = db.inventory.find((i) => i.id === req.itemId);
    if (targetItem?.archivedAt) {
      return { ok: false, error: 'Archived inventory items cannot receive a department handover.' };
    }
    let updatedItem: InventoryItem | null = null;
    if (
      targetItem &&
      (req.department === 'Bar' ||
        req.department === 'Kitchen' ||
        req.department === 'Jebena Buna')
    ) {
      updatedItem = {
        ...targetItem,
        kitchenQty:
          req.department === 'Kitchen'
            ? round2((targetItem.kitchenQty ?? 0) + req.quantity)
            : targetItem.kitchenQty ?? 0,
        barQty:
          req.department === 'Bar'
            ? round2((targetItem.barQty ?? 0) + req.quantity)
            : targetItem.barQty ?? 0,
        jebenaQty:
          req.department === 'Jebena Buna'
            ? round2((targetItem.jebenaQty ?? 0) + req.quantity)
            : targetItem.jebenaQty ?? 0,
        lastUpdated: today,
        ...(req.department === 'Kitchen'
          ? { kitchenUpdatedAt: nowIso }
          : req.department === 'Bar'
          ? { barUpdatedAt: nowIso }
          : { jebenaUpdatedAt: nowIso }),
      };
    }

    const log = createAuditLog(
      req.department === 'Bar' ? 'Bar' : 'Kitchen',
      'APPROVE',
      `${activeUser.name} confirmed receipt of ${req.quantity} ${req.unit} ${req.itemName} in ${req.department}`
    );

    setDb((prev) => ({
      ...prev,
      inventory: updatedItem
        ? prev.inventory.map((i) => (i.id === updatedItem!.id ? updatedItem! : i))
        : prev.inventory,
      requisitions: prev.requisitions.map((r) =>
        r.id === reqId ? { ...r, status: 'Received', updatedAt: nowIso } : r
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.update(doc(firestoreDb, 'requisitions', sanitizeId(reqId)), {
            status: 'Received',
            updatedAt: serverTimestamp(),
          }),
        (b) =>
          b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
      ];
      if (updatedItem) {
        ops.push((b) =>
          b.update(doc(firestoreDb, 'inventory', sanitizeId(updatedItem!.id)), {
            kitchenQty: updatedItem!.kitchenQty ?? 0,
            barQty: updatedItem!.barQty ?? 0,
            jebenaQty: updatedItem!.jebenaQty ?? 0,
            lastUpdated: updatedItem!.lastUpdated,
            updatedAt: serverTimestamp(),
          })
        );
      }
      persistFirestore(ops, `requisitions/${reqId}`);
    }

    return { ok: true };
  };

  const recordBarSale: HotelContextValue['recordBarSale'] = ({
    menuItemId,
    quantity,
    paymentMethod,
    date,
    isCredit,
    creditParty,
    bonoNumber,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const saleDate = date || getTodayISO();
    if (isDateLocked(saleDate)) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ቀኑ (${saleDate}) በፋይናንስ ተቆልፏል። ለመመዝገብ ባለቤት ወይም ኦዲት መክፈት አለበት።`
            : `Date ${saleDate} is locked after Finance handover. Ask Owner or Audit to unlock.`,
      };
    }
    const menu = db.menuItems.find(
      (m) => m.id === menuItemId && m.station === 'bar' && m.category !== 'Coffee Only'
    );
    if (!menu) return { ok: false, error: 'Bar beverage item not found (Jebena Buna is separate).' };
    if (quantity <= 0) return { ok: false, error: 'Quantity must be positive.' };
    if (isCredit && !creditParty?.trim()) {
      return { ok: false, error: 'Customer or corporate name is required for credit sales.' };
    }

    const nowIso = new Date().toISOString();
    const totalAmount = round2(menu.price * quantity);
    const resolvedBono = bonoNumber?.trim() || `BAR-${Date.now().toString().slice(-4)}`;

    // Deduct strictly from Bar Shelf (barQty) — never deduct from Main Store or Kitchen/Jebena stock
    const needMap = new Map<string, number>();
    for (const ing of menu.recipe) {
      needMap.set(
        ing.inventoryItemId,
        round2((needMap.get(ing.inventoryItemId) ?? 0) + ing.quantityPerUnit * quantity)
      );
    }

    const modifiedInventory: InventoryItem[] = [];
    const nextInventory = db.inventory.map((inv) => {
      const needed = needMap.get(inv.id) ?? 0;
      if (needed <= 0) return inv;

      const nextBar = round2(Math.max(0, (inv.barQty ?? 0) - needed));

      const updated: InventoryItem = {
        ...inv,
        barQty: nextBar,
        lastUpdated: saleDate,
        barUpdatedAt: nowIso,
      };
      modifiedInventory.push(updated);
      return updated;
    });

    const primaryInvId = menu.recipe[0]?.inventoryItemId;
    const barSale: BarSale = {
      id: nextUniqueId('bar'),
      bonoNumber: resolvedBono,
      date: saleDate,
      menuItemId: menu.id,
      itemName: menu.name,
      inventoryItemId: primaryInvId,
      quantity: round2(quantity),
      unitPrice: menu.price,
      totalAmount,
      paymentMethod,
      ...(isCredit ? { isCredit: true, creditParty: creditParty?.trim(), creditSettled: false } : {}),
      cashierStatus: 'Pending Cashier',
      recordedBy: activeUser.name,
      updatedAt: nowIso,
      createdAt: nowIso,
    };

    const log = createAuditLog(
      'Bar',
      'CREATE',
      `Bar Bono ${resolvedBono}: ${barSale.quantity}x ${menu.name} (${totalAmount.toLocaleString()} ETB${
        isCredit ? ` on Credit to ${creditParty?.trim()}` : ''
      }) -> Pending Cashier Sync`
    );

    setDb((prev) => ({
      ...prev,
      barSales: [barSale, ...prev.barSales],
      inventory: nextInventory,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'bar_sales', barSale.id),
              toBarSalePayload(barSale, workspaceOwnerUid, true)
            ),
          ...modifiedInventory.map(
            (inv) =>
              (
                b: Parameters<typeof fsWriteBundle>[0][number] extends (x: infer B) => void
                  ? B
                  : never
              ) =>
                b.update(doc(firestoreDb, 'inventory', sanitizeId(inv.id)), {
                  barQty: inv.barQty ?? 0,
                  lastUpdated: inv.lastUpdated,
                  updatedAt: serverTimestamp(),
                })
          ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bar_sales/${barSale.id}`
      );
    }

    return { ok: true };
  };

  const syncBarBonoCashier: HotelContextValue['syncBarBonoCashier'] = ({
    bonoId,
    paymentMethod,
    isCredit,
    creditParty,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (activeUser.role !== 'cashier') {
      return { ok: false, error: 'Only the Cashier may authorize and reconcile a Bar handover.' };
    }
    const sale = db.barSales.find((b) => b.id === bonoId);
    if (!sale || sale.voided || sale.cashierStatus === 'Voided') {
      return { ok: false, error: 'Bar Bono not found or already voided.' };
    }
    if (!sale.handedOverToCashier) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'ይህ ቦኖ በባር ወደ ካሸር ገና አልተረከበም። በባር ቁጥር ማስረከብ መጀመር አለበት።'
            : 'This Bar Bono has not been handed over to Cashier. Barman handover is required first.',
      };
    }
    if (sale.handoverId) {
      return {
        ok: false,
        error: 'This Bono belongs to a shift handover. Authorize the complete handover instead.',
      };
    }
    if (sale.cashierStatus === 'Synced with Cashier') {
      return { ok: false, error: 'Bar Bono already reconciled with Cashier.' };
    }
    const effectiveCredit = Boolean(isCredit ?? sale.isCredit);
    const effectiveParty = (creditParty ?? sale.creditParty ?? '').trim();
    if (effectiveCredit && !effectiveParty) {
      return { ok: false, error: 'Customer or corporate name is required for credit sales.' };
    }

    const txDate = sale.date || getTodayISO();
    if (isDateLocked(txDate)) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ቀኑ (${txDate}) በፋይናንስ ተቆልፏል።`
            : `Date ${txDate} is locked after Finance handover. Ask Owner or Audit to unlock.`,
      };
    }

    const nowIso = new Date().toISOString();
    const bonoRef = sale.bonoNumber || sale.id.toUpperCase();
    const dupRef = hasDuplicatePaymentReference(
      bonoRef,
      paymentMethod,
      db.transactions,
      db.bonoHandoverEntries,
      sale.id
    );
    if (dupRef.duplicate) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ ቁጥር (${bonoRef})፦ ${dupRef.existingSource}`
            : `Duplicate Bank / Telebirr reference "${bonoRef}" already used in ${dupRef.existingSource}.`,
      };
    }
    const txId = nextUniqueId('tx-bar');
    const tx: FinancialTransaction = {
      id: txId,
      date: txDate,
      type: 'income',
      category: 'Bar Sales',
      description: effectiveCredit
        ? `Bar Bono ${bonoRef} Credit (${effectiveParty}): ${sale.quantity}x ${sale.itemName}`
        : `Bar Bono ${bonoRef}: ${sale.quantity}x ${sale.itemName}`,
      amount: Math.max(0.01, sale.totalAmount),
      paymentMethod,
      referenceNo: bonoRef,
      status: 'Approved',
      ...(effectiveCredit ? { isCredit: true, creditParty: effectiveParty, creditSettled: false } : {}),
      recordedBy: activeUser.name,
      approvedBy: activeUser.name,
      updatedAt: nowIso,
      createdAt: nowIso,
    };

    const log = createAuditLog(
      'Cashier',
      'APPROVE',
      `Cashier reconciled Bar Bono ${bonoRef} (${sale.totalAmount.toLocaleString()} ETB ${
        effectiveCredit ? `on Credit to ${effectiveParty}` : `via ${paymentMethod}`
      })`
    );

    setDb((prev) => ({
      ...prev,
      barSales: prev.barSales.map((b) =>
        b.id === bonoId
          ? {
              ...b,
              cashierStatus: 'Synced with Cashier',
              paymentMethod,
              ...(effectiveCredit
                ? { isCredit: true, creditParty: effectiveParty, creditSettled: false }
                : { isCredit: false }),
              syncedBy: activeUser.name,
              syncedAt: nowIso,
              transactionId: txId,
              updatedAt: nowIso,
            }
          : b
      ),
      transactions: [tx, ...prev.transactions],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'bar_sales', sanitizeId(bonoId)), {
              cashierStatus: 'Synced with Cashier',
              paymentMethod,
              isCredit: effectiveCredit,
              ...(effectiveParty ? { creditParty: effectiveParty } : {}),
              ...(effectiveCredit ? { creditSettled: false } : {}),
              syncedBy: activeUser.name,
              syncedAt: nowIso,
              transactionId: txId,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'transactions', tx.id),
              toTransactionPayload(tx, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bar_sales/${bonoId}`
      );
    }

    return { ok: true };
  };

  const handoverBarBonosToCashier: HotelContextValue['handoverBarBonosToCashier'] = async ({
    countedBonoAmount,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!['barman', 'owner', 'manager'].includes(activeUser.role)) {
      return { ok: false, error: 'Only Barman, Owner, or Manager may submit a Bar handover.' };
    }
    if (!Number.isFinite(countedBonoAmount) || countedBonoAmount < 0) {
      return { ok: false, error: 'Enter a valid non-negative counted Bono amount.' };
    }
    const today = getTodayISO();
    if (isDateLocked(today)) return { ok: false, error: `Date ${today} is locked.` };

    const pending = db.barSales.filter(
      (sale) =>
        sale.date === today &&
        !sale.voided &&
        sale.cashierStatus === 'Pending Cashier' &&
        !sale.handedOverToCashier
    );
    if (pending.length === 0) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'ለማስረከብ የሚጠብቅ ያልተረከበ ቦኖ የለም።'
            : 'No unsubmitted Bar Bonos are waiting for handover.',
      };
    }
    if (pending.length > 400) {
      return { ok: false, error: 'Too many Bar Bonos for one atomic shift handover. Submit a smaller shift batch.' };
    }

    const cashierRoleCfg = (db.rolePermissions ?? []).find((rp) => rp.role === 'cashier');
    const cashier = db.users.find((user) => user.active && user.role === 'cashier') ??
      (cashierRoleCfg?.active === false
        ? undefined
        : {
            id: 'usr-cashier',
            name: 'Cashier (Default Role)',
            email: 'cashier@sidamarediethotel.et',
            role: 'cashier' as const,
            active: true,
            username: cashierRoleCfg?.roleUsername || 'cashier',
            phone: '',
          });
    if (!cashier) return { ok: false, error: 'No active Cashier is available to receive the handover.' };

    const pendingIds = pending.map((sale) => sale.id);
    const nowIso = new Date().toISOString();
    const handoverId = nextUniqueId('bar-ho');
    const expectedAmount = round2(pending.reduce((sum, sale) => sum + sale.totalAmount, 0));
    const deductions = new Map<string, { itemId: string; itemName: string; unit: string; quantity: number; totalValue: number }>();
    for (const sale of pending) {
      const menu = db.menuItems.find((item) => item.id === sale.menuItemId);
      for (const recipeLine of menu?.recipe ?? []) {
        const inventory = db.inventory.find((item) => item.id === recipeLine.inventoryItemId);
        if (!inventory) continue;
        const quantity = round2(recipeLine.quantityPerUnit * sale.quantity);
        const current = deductions.get(inventory.id) ?? {
          itemId: inventory.id,
          itemName: inventory.name,
          unit: inventory.unit,
          quantity: 0,
          totalValue: 0,
        };
        current.quantity = round2(current.quantity + quantity);
        current.totalValue = round2(current.totalValue + quantity * inventory.wacCost);
        deductions.set(inventory.id, current);
      }
    }
    const stockDeductions = Array.from(deductions.values()).sort((a, b) =>
      a.itemName.localeCompare(b.itemName)
    );
    if (stockDeductions.length > 60) {
      return { ok: false, error: 'The stock summary is too large for one handover. Split the shift batch.' };
    }
    const entry: BonoHandoverEntry = {
      id: handoverId,
      date: today,
      eventType: 'bar_handover',
      status: 'PENDING_CASHIER_AUTH',
      cashierId: cashier.id,
      cashierName: cashier.name,
      cashierEmail: cashier.email.toLowerCase(),
      bonoQuantity: pending.length,
      bonoValue: pending.length ? round2(expectedAmount / pending.length) : 0,
      sourceSaleIds: pendingIds,
      stockDeductions,
      expectedCash: expectedAmount,
      collectedCash: round2(countedBonoAmount),
      variance: round2(countedBonoAmount - expectedAmount),
      station: 'Bar',
      createdBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const log = createAuditLog(
      'Bar',
      'UPDATE',
      `${activeUser.name} submitted Bar shift handover ${handoverId}: ${pending.length} Bono(s), counted ${formatETB(countedBonoAmount)}, expected ${formatETB(expectedAmount)}. Shelf stock was already reduced at sale time.`
    );

    if (firebaseUser && workspaceOwnerUid) {
      try {
        await runTransaction(firestoreDb, async (transaction) => {
          const lockRef = doc(firestoreDb, 'day_locks', sanitizeId(`lock-${today}`));
          const saleRefs = pendingIds.map((id) => doc(firestoreDb, 'bar_sales', sanitizeId(id)));
          const [lockSnap, ...saleSnaps] = await Promise.all([
            transaction.get(lockRef),
            ...saleRefs.map((ref) => transaction.get(ref)),
          ]);
          if (lockSnap.exists() && lockSnap.data().locked === true) {
            throw new Error(`Date ${today} is locked.`);
          }
          const liveSales = saleSnaps.map((snap) => snap.data());
          if (
            liveSales.some(
              (sale) =>
                !sale ||
                sale.date !== today ||
                sale.voided === true ||
                sale.cashierStatus !== 'Pending Cashier' ||
                sale.handedOverToCashier === true
            )
          ) {
            throw new Error('Some Bar Bonos changed before handover. Refresh and try again.');
          }
          transaction.set(
            doc(firestoreDb, 'bono_handover_entries', sanitizeId(handoverId)),
            toBonoHandoverPayload(entry, workspaceOwnerUid, true)
          );
          saleRefs.forEach((ref) =>
            transaction.update(ref, {
              handedOverToCashier: true,
              handedOverAt: nowIso,
              handedOverBy: activeUser.name,
              handoverId,
              updatedAt: serverTimestamp(),
            })
          );
          transaction.set(
            doc(firestoreDb, 'audit_logs', sanitizeId(log.id)),
            toAuditPayload(log, workspaceOwnerUid)
          );
        });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }

    setDb((prev) => ({
      ...prev,
      barSales: prev.barSales.map((sale) =>
        pendingIds.includes(sale.id)
          ? {
              ...sale,
              handedOverToCashier: true,
              handedOverAt: nowIso,
              handedOverBy: activeUser.name,
              handoverId,
              updatedAt: nowIso,
            }
          : sale
      ),
      bonoHandoverEntries: [entry, ...prev.bonoHandoverEntries],
      auditLogs: [log, ...prev.auditLogs],
    }));
    return {
      ok: true,
      count: pending.length,
      totalAmount: round2(countedBonoAmount),
      expectedAmount,
      handoverId,
    };
  };

  const authorizeBarBonoHandover: HotelContextValue['authorizeBarBonoHandover'] = async (
    handoverId
  ) => {
    if (!isAuthenticated || activeUser.role !== 'cashier') {
      return { ok: false, error: 'Sign in as Cashier to authorize a Bar handover.' };
    }
    const entry = db.bonoHandoverEntries.find(
      (item) => item.id === handoverId && item.eventType === 'bar_handover'
    );
    if (!entry || entry.status !== 'PENDING_CASHIER_AUTH' || !matchesCashierEntry(entry.cashierId)) {
      return { ok: false, error: 'Pending Bar handover not found or assigned to another Cashier.' };
    }
    if (isDateLocked(entry.date)) return { ok: false, error: `Date ${entry.date} is locked.` };
    const saleIds = entry.sourceSaleIds ?? [];
    if (saleIds.length === 0 || saleIds.length > 400) {
      return { ok: false, error: 'Bar handover has no valid Bono details.' };
    }

    const nowIso = new Date().toISOString();
    const transactionId = (entry.collectedCash ?? 0) > 0 ? nextUniqueId('tx-bar-ho') : undefined;
    const receipt: FinancialTransaction | null = transactionId
      ? {
          id: transactionId,
          date: entry.date,
          type: 'income',
          category: 'Bar Sales',
          description: `Bar shift handover ${handoverId} (${saleIds.length} Bono(s); expected ${formatETB(entry.expectedCash ?? 0)})`,
          amount: round2(entry.collectedCash ?? 0),
          paymentMethod: 'Cash',
          referenceNo: `BAR-HO-${sanitizeId(handoverId).slice(-32)}`,
          status: 'Approved',
          recordedBy: activeUser.name,
          approvedBy: activeUser.name,
          createdAt: nowIso,
          updatedAt: nowIso,
        }
      : null;
    const authorizedEntry: BonoHandoverEntry = {
      ...entry,
      status: 'AUTHORIZED',
      acceptedBy: activeUser.name,
      acceptedAt: nowIso,
      ...(transactionId ? { transactionId } : {}),
      availableCash: round2(entry.collectedCash ?? 0),
      updatedAt: nowIso,
    };
    const log = createAuditLog(
      'Cashier',
      'APPROVE',
      `${activeUser.name} authorized Bar handover ${handoverId} for ${formatETB(entry.collectedCash ?? 0)}.`
    );

    if (firebaseUser && workspaceOwnerUid) {
      try {
        await runTransaction(firestoreDb, async (transaction) => {
          const entryRef = doc(firestoreDb, 'bono_handover_entries', sanitizeId(handoverId));
          const lockRef = doc(firestoreDb, 'day_locks', sanitizeId(`lock-${entry.date}`));
          const saleRefs = saleIds.map((id) => doc(firestoreDb, 'bar_sales', sanitizeId(id)));
          const [entrySnap, lockSnap, ...saleSnaps] = await Promise.all([
            transaction.get(entryRef),
            transaction.get(lockRef),
            ...saleRefs.map((ref) => transaction.get(ref)),
          ]);
          if (!entrySnap.exists() || entrySnap.data().status !== 'PENDING_CASHIER_AUTH') {
            throw new Error('This Bar handover has already been authorized or is no longer pending.');
          }
          if (lockSnap.exists() && lockSnap.data().locked === true) {
            throw new Error(`Date ${entry.date} is locked.`);
          }
          if (
            saleSnaps.some((snap) => {
              const sale = snap.data();
              return (
                !sale ||
                sale.handoverId !== handoverId ||
                sale.handedOverToCashier !== true ||
                sale.cashierStatus !== 'Pending Cashier' ||
                sale.voided === true
              );
            })
          ) {
            throw new Error('The handover Bono list changed. Ask the Barman to review and resubmit.');
          }
          transaction.update(entryRef, {
            status: 'AUTHORIZED',
            acceptedBy: activeUser.name,
            acceptedAt: nowIso,
            transactionId,
            availableCash: round2(entry.collectedCash ?? 0),
            updatedAt: serverTimestamp(),
          });
          saleRefs.forEach((ref) =>
            transaction.update(ref, {
              cashierStatus: 'Synced with Cashier',
              syncedBy: activeUser.name,
              syncedAt: nowIso,
              ...(transactionId ? { transactionId } : {}),
              updatedAt: serverTimestamp(),
            })
          );
          if (receipt) {
            transaction.set(
              doc(firestoreDb, 'transactions', sanitizeId(receipt.id)),
              toTransactionPayload(receipt, workspaceOwnerUid, true)
            );
          }
          transaction.set(
            doc(firestoreDb, 'audit_logs', sanitizeId(log.id)),
            toAuditPayload(log, workspaceOwnerUid)
          );
        });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }

    const saleIdSet = new Set(saleIds);
    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: prev.bonoHandoverEntries.map((item) =>
        item.id === handoverId ? authorizedEntry : item
      ),
      barSales: prev.barSales.map((sale) =>
        saleIdSet.has(sale.id)
          ? {
              ...sale,
              cashierStatus: 'Synced with Cashier',
              syncedBy: activeUser.name,
              syncedAt: nowIso,
              ...(transactionId ? { transactionId } : {}),
              updatedAt: nowIso,
            }
          : sale
      ),
      transactions: receipt ? [receipt, ...prev.transactions] : prev.transactions,
      auditLogs: [log, ...prev.auditLogs],
    }));
    return { ok: true };
  };

  const voidBarSale: HotelContextValue['voidBarSale'] = ({ bonoId, reason }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!reason.trim()) return { ok: false, error: 'Void reason is mandatory.' };
    const sale = db.barSales.find((b) => b.id === bonoId);
    if (!sale || sale.voided || sale.cashierStatus === 'Voided') {
      return { ok: false, error: 'Bar Bono not found or already voided.' };
    }
    const txDate = sale.date || getTodayISO();
    if (isDateLocked(txDate)) {
      return {
        ok: false,
        error: `Date ${txDate} is locked after Finance handover. Unlock day first.`,
      };
    }

    const nowIso = new Date().toISOString();
    const bonoRef = sale.bonoNumber || sale.id.toUpperCase();
    const linkedTx = db.transactions.find(
      (tx) =>
        tx.status !== 'Rejected' &&
        (tx.id === sale.transactionId || tx.referenceNo === bonoRef)
    );

    const log = createAuditLog(
      'Bar',
      'VOID',
      `VOIDED Bar Bono ${bonoRef} (${sale.quantity}x ${sale.itemName}, ${sale.totalAmount.toLocaleString()} ETB) — Reason: "${reason.trim()}"`
    );

    setDb((prev) => ({
      ...prev,
      barSales: prev.barSales.map((b) =>
        b.id === bonoId
          ? {
              ...b,
              cashierStatus: 'Voided',
              voided: true,
              voidReason: reason.trim(),
              voidedBy: activeUser.name,
              voidedAt: nowIso,
              updatedAt: nowIso,
            }
          : b
      ),
      transactions: linkedTx
        ? prev.transactions.map((t) =>
            t.id === linkedTx.id
              ? { ...t, status: 'Rejected', approvedBy: activeUser.name, updatedAt: nowIso }
              : t
          )
        : prev.transactions,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.update(doc(firestoreDb, 'bar_sales', sanitizeId(bonoId)), {
            cashierStatus: 'Voided',
            voided: true,
            voidReason: reason.trim(),
            voidedBy: activeUser.name,
            voidedAt: nowIso,
            updatedAt: serverTimestamp(),
          }),
        (b) =>
          b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
      ];
      if (linkedTx) {
        ops.push((b) =>
          b.update(doc(firestoreDb, 'transactions', sanitizeId(linkedTx.id)), {
            status: 'Rejected',
            approvedBy: activeUser.name,
            updatedAt: serverTimestamp(),
          })
        );
      }
      persistFirestore(ops, `bar_sales/${bonoId}`);
    }

    return { ok: true };
  };

  const recordKitchenBono: HotelContextValue['recordKitchenBono'] = ({
    bonoNumber,
    menuItemId,
    quantity,
    ticketType,
    date,
    isCredit,
    creditParty,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const bonoDate = date || getTodayISO();
    if (isDateLocked(bonoDate)) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ቀኑ (${bonoDate}) በፋይናንስ ተቆልፏል።`
            : `Date ${bonoDate} is locked after Finance handover. Ask Owner or Audit to unlock.`,
      };
    }
    const menu = db.menuItems.find(
      (m) => m.id === menuItemId && (m.station === 'kitchen' || m.station === 'jebena_buna')
    );
    if (!menu) return { ok: false, error: 'Kitchen, Butchery, or Jebena Buna item not found.' };
    if (quantity <= 0) return { ok: false, error: 'Quantity must be positive.' };
    if (isCredit && !creditParty?.trim()) {
      return { ok: false, error: 'Customer or corporate name is required for credit sales.' };
    }

    const resolvedType: BonoTicketType =
      ticketType ??
      (menu.station === 'jebena_buna' || menu.category === 'Coffee Only'
        ? 'jebena_buna'
        : menu.category === 'Butchery & Meat'
        ? 'butchery_bono'
        : 'kitchen_ticket');

    const defaultPrefix =
      resolvedType === 'jebena_buna'
        ? 'JB'
        : resolvedType === 'butchery_bono'
        ? 'BT'
        : 'BN';

    const nowIso = new Date().toISOString();
    const totalAmount = round2(menu.price * quantity);
    const bono: KitchenBonoOrder = {
      id: nextUniqueId('bono'),
      bonoNumber: bonoNumber.trim() || `${defaultPrefix}-${Date.now().toString().slice(-4)}`,
      ticketType: resolvedType,
      date: bonoDate,
      menuItemId: menu.id,
      dishName: menu.name,
      quantity: round2(quantity),
      unitPrice: menu.price,
      totalAmount,
      ...(isCredit ? { isCredit: true, creditParty: creditParty?.trim(), creditSettled: false } : {}),
      recordedBy: activeUser.name,
      cashierStatus: 'Pending Cashier',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // Deduct recipe ingredients strictly from jebenaQty (for Jebena Buna) or kitchenQty (for Kitchen/Butchery) — never Main Store or Bar
    const needMap = new Map<string, number>();
    for (const ing of menu.recipe) {
      needMap.set(
        ing.inventoryItemId,
        round2((needMap.get(ing.inventoryItemId) ?? 0) + ing.quantityPerUnit * quantity)
      );
    }

    const isJebena = resolvedType === 'jebena_buna';
    const modifiedInventory: InventoryItem[] = [];
    const nextInventory = db.inventory.map((inv) => {
      const needed = needMap.get(inv.id) ?? 0;
      if (needed <= 0) return inv;

      const nextK = !isJebena
        ? round2(Math.max(0, (inv.kitchenQty ?? 0) - needed))
        : (inv.kitchenQty ?? 0);
      const nextJ = isJebena
        ? round2(Math.max(0, (inv.jebenaQty ?? 0) - needed))
        : (inv.jebenaQty ?? 0);

      const updated: InventoryItem = {
        ...inv,
        kitchenQty: nextK,
        jebenaQty: nextJ,
        lastUpdated: bonoDate,
        ...(isJebena ? { jebenaUpdatedAt: nowIso } : { kitchenUpdatedAt: nowIso }),
      };
      modifiedInventory.push(updated);
      return updated;
    });

    const streamLabel =
      resolvedType === 'jebena_buna'
        ? 'Jebena Buna'
        : resolvedType === 'butchery_bono'
        ? 'Butchery/Meat'
        : 'Kitchen';

    const log = createAuditLog(
      'Kitchen',
      'CREATE',
      `${streamLabel} recorded Bono ${bono.bonoNumber}: ${bono.quantity}x ${bono.dishName} (${totalAmount.toLocaleString()} ETB) -> Pending Cashier Sync`
    );

    setDb((prev) => ({
      ...prev,
      kitchenBonos: [bono, ...prev.kitchenBonos],
      inventory: nextInventory,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'kitchen_bonos', bono.id),
              toKitchenBonoPayload(bono, workspaceOwnerUid, true)
            ),
          ...modifiedInventory.map(
            (inv) =>
              (
                b: Parameters<typeof fsWriteBundle>[0][number] extends (x: infer B) => void
                  ? B
                  : never
              ) =>
                b.update(
                  doc(firestoreDb, 'inventory', sanitizeId(inv.id)),
                  isJebena
                    ? {
                        jebenaQty: inv.jebenaQty ?? 0,
                        lastUpdated: inv.lastUpdated,
                        updatedAt: serverTimestamp(),
                      }
                    : {
                        kitchenQty: inv.kitchenQty ?? 0,
                        lastUpdated: inv.lastUpdated,
                        updatedAt: serverTimestamp(),
                      }
                )
          ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `kitchen_bonos/${bono.id}`
      );
    }

    return { ok: true };
  };

  const syncKitchenBonoCashier: HotelContextValue['syncKitchenBonoCashier'] = ({
    bonoId,
    paymentMethod,
    isCredit,
    creditParty,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const bono = db.kitchenBonos.find((k) => k.id === bonoId);
    if (!bono || bono.voided || bono.cashierStatus === 'Voided') {
      return { ok: false, error: 'Ticket/Bono not found or voided.' };
    }
    if (bono.cashierStatus === 'Synced with Cashier') {
      return { ok: false, error: 'Bono order already synced with Cashier.' };
    }
    const effectiveCredit = Boolean(isCredit ?? bono.isCredit);
    const effectiveParty = (creditParty ?? bono.creditParty ?? '').trim();
    if (effectiveCredit && !effectiveParty) {
      return { ok: false, error: 'Customer or corporate name is required for credit sales.' };
    }

    const today = getTodayISO();
    const txDate = bono.date || today;
    if (isDateLocked(txDate)) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ቀኑ (${txDate}) በፋይናንስ ተቆልፏል።`
            : `Date ${txDate} is locked after Finance handover. Ask Owner or Audit to unlock.`,
      };
    }
    const dupRef = hasDuplicatePaymentReference(
      bono.bonoNumber,
      paymentMethod,
      db.transactions,
      db.bonoHandoverEntries,
      bono.id
    );
    if (dupRef.duplicate) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ ቁጥር (${bono.bonoNumber})፦ ${dupRef.existingSource}`
            : `Duplicate Bank / Telebirr reference "${bono.bonoNumber}" already used in ${dupRef.existingSource}.`,
      };
    }

    const streamTitle =
      bono.ticketType === 'jebena_buna'
        ? 'Jebena Buna Bono'
        : bono.ticketType === 'butchery_bono'
        ? 'Butchery/Meat Bono'
        : 'Kitchen Ticket';

    const nowIso = new Date().toISOString();
    const tx: FinancialTransaction = {
      id: nextUniqueId('tx-bono'),
      date: txDate,
      type: 'income',
      category: 'Food Sales',
      description: effectiveCredit
        ? `${streamTitle} ${bono.bonoNumber} Credit (${effectiveParty}): ${bono.quantity}x ${bono.dishName}`
        : `${streamTitle} ${bono.bonoNumber}: ${bono.quantity}x ${bono.dishName}`,
      amount: Math.max(0.01, bono.totalAmount),
      paymentMethod,
      referenceNo: bono.bonoNumber,
      status: 'Approved',
      ...(effectiveCredit ? { isCredit: true, creditParty: effectiveParty, creditSettled: false } : {}),
      recordedBy: activeUser.name,
      approvedBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      'Cashier',
      'APPROVE',
      `Cashier synced ${streamTitle} ${bono.bonoNumber} (${bono.totalAmount.toLocaleString()} ETB ${
        effectiveCredit ? `on Credit to ${effectiveParty}` : `via ${paymentMethod}`
      })`
    );

    setDb((prev) => ({
      ...prev,
      kitchenBonos: prev.kitchenBonos.map((k) =>
        k.id === bonoId
          ? {
              ...k,
              cashierStatus: 'Synced with Cashier',
              paymentMethod,
              ...(effectiveCredit
                ? { isCredit: true, creditParty: effectiveParty, creditSettled: false }
                : { isCredit: false }),
              syncedBy: activeUser.name,
              syncedAt: nowIso,
              updatedAt: nowIso,
            }
          : k
      ),
      transactions: [tx, ...prev.transactions],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'kitchen_bonos', sanitizeId(bonoId)), {
              cashierStatus: 'Synced with Cashier',
              paymentMethod,
              isCredit: effectiveCredit,
              ...(effectiveParty ? { creditParty: effectiveParty } : {}),
              ...(effectiveCredit ? { creditSettled: false } : {}),
              syncedBy: activeUser.name,
              syncedAt: nowIso,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'transactions', tx.id),
              toTransactionPayload(tx, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `kitchen_bonos/${bonoId}`
      );
    }

    return { ok: true };
  };

  const voidKitchenBono: HotelContextValue['voidKitchenBono'] = ({ bonoId, reason }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!reason.trim()) return { ok: false, error: 'Void reason is mandatory.' };
    const bono = db.kitchenBonos.find((k) => k.id === bonoId);
    if (!bono || bono.voided || bono.cashierStatus === 'Voided') {
      return { ok: false, error: 'Ticket/Bono not found or already voided.' };
    }
    const txDate = bono.date || getTodayISO();
    if (isDateLocked(txDate)) {
      return {
        ok: false,
        error: `Date ${txDate} is locked after Finance handover. Unlock day first.`,
      };
    }

    const nowIso = new Date().toISOString();
    const linkedTx = db.transactions.find(
      (tx) => tx.status !== 'Rejected' && tx.referenceNo === bono.bonoNumber
    );

    const log = createAuditLog(
      'Kitchen',
      'VOID',
      `VOIDED Ticket/Bono ${bono.bonoNumber} (${bono.quantity}x ${bono.dishName}, ${bono.totalAmount.toLocaleString()} ETB) — Reason: "${reason.trim()}"`
    );

    setDb((prev) => ({
      ...prev,
      kitchenBonos: prev.kitchenBonos.map((k) =>
        k.id === bonoId
          ? {
              ...k,
              cashierStatus: 'Voided',
              voided: true,
              voidReason: reason.trim(),
              voidedBy: activeUser.name,
              voidedAt: nowIso,
              updatedAt: nowIso,
            }
          : k
      ),
      transactions: linkedTx
        ? prev.transactions.map((t) =>
            t.id === linkedTx.id
              ? { ...t, status: 'Rejected', approvedBy: activeUser.name, updatedAt: nowIso }
              : t
          )
        : prev.transactions,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.update(doc(firestoreDb, 'kitchen_bonos', sanitizeId(bonoId)), {
            cashierStatus: 'Voided',
            voided: true,
            voidReason: reason.trim(),
            voidedBy: activeUser.name,
            voidedAt: nowIso,
            updatedAt: serverTimestamp(),
          }),
        (b) =>
          b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
      ];
      if (linkedTx) {
        ops.push((b) =>
          b.update(doc(firestoreDb, 'transactions', sanitizeId(linkedTx.id)), {
            status: 'Rejected',
            approvedBy: activeUser.name,
            updatedAt: serverTimestamp(),
          })
        );
      }
      persistFirestore(ops, `kitchen_bonos/${bonoId}`);
    }

    return { ok: true };
  };

  const createBonoAllocation: HotelContextValue['createBonoAllocation'] = ({
    date,
    cashierId,
    bonoQuantity = 0,
    bonoValue = 0,
    lines,
    startingCash,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (activeUser.role !== 'owner' && activeUser.role !== 'manager') {
      return { ok: false, error: 'Only Owner or Manager can allocate cashier float and bonos.' };
    }
    if (isDateLocked(date)) return { ok: false, error: `Date ${date} is locked.` };
    const existingCashier = db.users.find(
      (user) => user.id === cashierId && user.active && user.role === 'cashier'
    );
    const hasAnyActiveCashier = db.users.some((u) => u.active && u.role === 'cashier');
    const cashierRoleCfg = (db.rolePermissions ?? []).find((rp) => rp.role === 'cashier');
    const cashier: SystemUser | undefined =
      existingCashier ??
      (cashierId === 'usr-cashier' && !hasAnyActiveCashier && cashierRoleCfg?.active !== false
        ? {
            id: 'usr-cashier',
            username: cashierRoleCfg?.roleUsername || DEFAULT_ROLE_USERNAMES.cashier,
            name: 'Cashier (Default Role)',
            amharicName: 'ገንዘብ ተቀባይ',
            email: 'cashier@sidamarediethotel.et',
            phone: '',
            role: 'cashier',
            active: true,
          }
        : undefined);
    if (!cashier) return { ok: false, error: 'Select an active cashier.' };
    if (!Number.isFinite(startingCash) || startingCash < 0) {
      return { ok: false, error: 'Enter a valid non-negative starting cash amount.' };
    }

    const rawLines =
      Array.isArray(lines) && lines.length > 0
        ? lines
        : bonoQuantity > 0 || bonoValue > 0
          ? [{ bonoValue, quantity: bonoQuantity }]
          : [];

    for (const raw of rawLines) {
      if (!Number.isInteger(raw.quantity) || raw.quantity <= 0) {
        return { ok: false, error: 'Each bono denomination must have a whole quantity greater than zero.' };
      }
      if (!Number.isFinite(raw.bonoValue) || raw.bonoValue <= 0) {
        return { ok: false, error: 'Each bono value must be greater than zero ETB.' };
      }
    }

    const normalizedLines = normalizeDenominationLines(rawLines);
    const totalQuantity = normalizedLines.reduce((sum, line) => sum + line.quantity, 0);
    if (totalQuantity === 0 && startingCash === 0) {
      return { ok: false, error: 'Add at least one bono denomination or enter a starting cash amount.' };
    }

    const totalFaceValue = round2(
      normalizedLines.reduce((sum, line) => sum + line.quantity * line.bonoValue, 0)
    );
    const averageValue = totalQuantity > 0 ? round2(totalFaceValue / totalQuantity) : 0;
    const nowIso = new Date().toISOString();

    const entry: BonoHandoverEntry = {
      id: nextUniqueId('bho'),
      date,
      eventType: 'allocation',
      status: 'Pending Cashier Acceptance',
      cashierId: cashier.id,
      cashierName: cashier.name,
      cashierEmail: cashier.email.toLowerCase(),
      bonoQuantity: totalQuantity,
      bonoValue: averageValue,
      denominations: normalizedLines.length > 0 ? normalizedLines : undefined,
      startingCash: round2(startingCash),
      highValueAlert: isHighValueBonoEntry(normalizedLines, averageValue),
      createdBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const denomText =
      normalizedLines.length > 0 ? formatDenominationSummary(normalizedLines) : '0 bonos';
    const log = createAuditLog(
      'Cashier',
      'TRANSFER',
      `${activeUser.name} assigned ${denomText} (${formatETB(totalFaceValue)}) and ${formatETB(round2(startingCash))} starting cash to ${cashier.name}; awaiting cashier acceptance.`
    );
    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: [
        entry,
        ...prev.bonoHandoverEntries.map((handover) => {
          const allocation = sourceHandoverAllocations.find(
            (item) => item.handoverId === handover.id
          );
          return allocation
            ? {
                ...handover,
                availableCash: round2(
                  (handover.availableCash ?? handover.collectedCash ?? 0) - allocation.amount
                ),
                updatedAt: nowIso,
              }
            : handover;
        }),
      ],
      auditLogs: [log, ...prev.auditLogs],
    }));
    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (batch) => batch.set(doc(firestoreDb, 'bono_handover_entries', entry.id), toBonoHandoverPayload(entry, workspaceOwnerUid, true)),
          (batch) => batch.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bono_handover_entries/${entry.id}`
      );
    }
    return { ok: true };
  };

  const acceptBonoAllocation: HotelContextValue['acceptBonoAllocation'] = (entryId) => {
    if (!isAuthenticated || activeUser.role !== 'cashier') return { ok: false, error: 'Sign in as the assigned cashier to accept this allocation.' };
    const entry = db.bonoHandoverEntries.find((item) => item.id === entryId);
    if (!entry || entry.eventType !== 'allocation' || entry.status !== 'Pending Cashier Acceptance' || !matchesCashierEntry(entry.cashierId)) {
      return { ok: false, error: 'Allocation not found, already accepted, or assigned to another cashier.' };
    }
    const acceptedAt = new Date().toISOString();
    const denomLines = getEntryDenominations(entry);
    const denomText = denomLines.length > 0 ? formatDenominationSummary(denomLines) : '0 bonos';
    const log = createAuditLog(
      'Cashier',
      'APPROVE',
      `${activeUser.name} accepted ${denomText} and ${formatETB(entry.startingCash ?? 0)} starting cash from ${entry.createdBy}.`
    );
    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: prev.bonoHandoverEntries.map((item) => item.id === entryId
        ? { ...item, status: 'Accepted', acceptedBy: activeUser.name, acceptedAt, updatedAt: acceptedAt }
        : item),
      auditLogs: [log, ...prev.auditLogs],
    }));
    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (batch) => batch.update(doc(firestoreDb, 'bono_handover_entries', sanitizeId(entryId)), {
            status: 'Accepted', acceptedBy: activeUser.name, acceptedAt, updatedAt: serverTimestamp(),
          }),
          (batch) => batch.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bono_handover_entries/${entryId}`
      );
    }
    return { ok: true };
  };

  const issueWaiterBonos: HotelContextValue['issueWaiterBonos'] = ({
    date,
    waiterId,
    bonoValue,
    quantity,
    lines,
  }) => {
    if (!isAuthenticated || activeUser.role !== 'cashier') return { ok: false, error: 'Sign in as Cashier to issue bonos.' };
    if (isDateLocked(date)) return { ok: false, error: `Date ${date} is locked.` };
    const waiter = findActiveWaiterById(waiterId, db.employees, db.users);
    if (!waiter) return { ok: false, error: 'Select an active waiter.' };

    const stockByDenom = computeCashierBonoStockByDenom(db.bonoHandoverEntries, matchesCashierEntry);
    if (stockByDenom.size === 0) {
      return { ok: false, error: 'No bonos available in cashier stock. Accept an allocation first.' };
    }

    let rawLines: Array<{ bonoValue: number; quantity: number }> = [];
    if (Array.isArray(lines) && lines.length > 0) {
      rawLines = lines;
    } else if (typeof quantity === 'number') {
      const targetVal =
        typeof bonoValue === 'number' && bonoValue > 0
          ? bonoValue
          : stockByDenom.size === 1
            ? Array.from(stockByDenom.keys())[0]
            : 0;
      if (targetVal <= 0) {
        return { ok: false, error: 'Select a bono denomination value to issue.' };
      }
      rawLines = [{ bonoValue: targetVal, quantity }];
    }

    if (rawLines.length === 0) {
      return { ok: false, error: 'Select a bono denomination and enter a quantity.' };
    }
    for (const raw of rawLines) {
      if (!Number.isFinite(raw.bonoValue) || raw.bonoValue <= 0) {
        return { ok: false, error: 'Select a valid bono denomination.' };
      }
      if (!Number.isInteger(raw.quantity) || raw.quantity <= 0) {
        return { ok: false, error: 'Enter a whole bono quantity greater than zero.' };
      }
    }

    const normalizedLines = normalizeDenominationLines(rawLines);
    for (const line of normalizedLines) {
      const available = stockByDenom.get(line.bonoValue) ?? 0;
      if (line.quantity > available) {
        return {
          ok: false,
          error: `Cashier stock has only ${available} × ${line.bonoValue} ETB bonos available.`,
        };
      }
    }

    const totalQty = normalizedLines.reduce((sum, line) => sum + line.quantity, 0);
    const totalVal = round2(
      normalizedLines.reduce((sum, line) => sum + line.quantity * line.bonoValue, 0)
    );
    const avgValue = totalQty > 0 ? round2(totalVal / totalQty) : 0;

    const nowIso = new Date().toISOString();
    const entry: BonoHandoverEntry = {
      id: nextUniqueId('bho'),
      date,
      eventType: 'waiter_issue',
      status: 'Issued',
      cashierId: activeUser.id,
      cashierName: activeUser.name,
      waiterId: waiter.id,
      waiterName: waiter.name,
      bonoQuantity: totalQty,
      bonoValue: avgValue,
      denominations: normalizedLines,
      highValueAlert: isHighValueBonoEntry(normalizedLines, avgValue),
      createdBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const log = createAuditLog(
      'Cashier',
      'TRANSFER',
      `${activeUser.name} issued ${formatDenominationSummary(normalizedLines)} (${formatETB(totalVal)}) to waiter ${waiter.name}.`
    );
    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: [entry, ...prev.bonoHandoverEntries],
      auditLogs: [log, ...prev.auditLogs],
    }));
    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (batch) => batch.set(doc(firestoreDb, 'bono_handover_entries', entry.id), toBonoHandoverPayload(entry, workspaceOwnerUid, true)),
          (batch) => batch.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bono_handover_entries/${entry.id}`
      );
    }
    return { ok: true };
  };

  const settleWaiterBonos: HotelContextValue['settleWaiterBonos'] = async ({
    date,
    waiterId,
    returnedByDenomination,
    returnedUnusedQuantity,
    collectedCash,
    varianceReason,
  }) => {
    if (!isAuthenticated || activeUser.role !== 'cashier') return { ok: false, error: 'Sign in as Cashier to settle a waiter.' };
    if (isDateLocked(date)) return { ok: false, error: `Date ${date} is locked.` };
    if (!Number.isFinite(collectedCash) || collectedCash < 0) {
      return { ok: false, error: 'Enter a valid non-negative collected cash amount.' };
    }
    const waiter = findActiveWaiterById(waiterId, db.employees, db.users);
    if (!waiter) return { ok: false, error: 'Select an active waiter.' };

    const heldByDenom = computeWaiterBonoStockByDenom(db.bonoHandoverEntries, matchesCashierEntry, waiterId);
    if (heldByDenom.size === 0) {
      return { ok: false, error: 'This waiter has no bonos to settle.' };
    }

    const settlementLines: BonoDenominationLine[] = [];
    for (const [denomValue, issuedQty] of Array.from(heldByDenom.entries())) {
      let returnedQty = 0;
      if (returnedByDenomination) {
        const rawVal = returnedByDenomination[String(denomValue)];
        returnedQty = rawVal === undefined ? 0 : Number(rawVal);
      } else if (typeof returnedUnusedQuantity === 'number') {
        if (heldByDenom.size === 1) {
          returnedQty = returnedUnusedQuantity;
        } else if (returnedUnusedQuantity === 0) {
          returnedQty = 0;
        } else {
          return { ok: false, error: 'Specify returned unused quantity for each denomination.' };
        }
      }

      if (!Number.isInteger(returnedQty) || returnedQty < 0) {
        return {
          ok: false,
          error: `Returned quantity for ${denomValue} ETB bonos must be a non-negative whole number.`,
        };
      }
      if (returnedQty > issuedQty) {
        return {
          ok: false,
          error: `Returned ${denomValue} ETB bonos (${returnedQty}) cannot exceed ${issuedQty} issued.`,
        };
      }
      const usedBonos = issuedQty - returnedQty;
      const lineExpectedCash = round2(usedBonos * denomValue);
      settlementLines.push({
        bonoValue: denomValue,
        quantity: issuedQty,
        returnedUnusedQuantity: returnedQty,
        usedBonos,
        expectedCash: lineExpectedCash,
      });
    }

    const totalIssued = settlementLines.reduce((sum, l) => sum + l.quantity, 0);
    const totalReturned = settlementLines.reduce((sum, l) => sum + (l.returnedUnusedQuantity ?? 0), 0);
    const totalUsed = settlementLines.reduce((sum, l) => sum + (l.usedBonos ?? 0), 0);
    const totalExpectedCash = round2(
      settlementLines.reduce((sum, l) => sum + (l.expectedCash ?? 0), 0)
    );
    const totalIssuedFace = round2(
      settlementLines.reduce((sum, l) => sum + l.quantity * l.bonoValue, 0)
    );
    const weightedBonoValue = totalIssued > 0 ? round2(totalIssuedFace / totalIssued) : 0;
    const collected = round2(collectedCash);
    const variance = round2(collected - totalExpectedCash);

    if (variance !== 0 && !varianceReason) {
      return { ok: false, error: 'Choose a variance reason before settling.' };
    }

    const allocateAuthorizedHandoverCash = (
      entries: BonoHandoverEntry[]
    ): Array<{ handoverId: string; amount: number }> | null => {
      let remaining = collected;
      const allocations: Array<{ handoverId: string; amount: number }> = [];
      const availableHandovers = entries
        .filter(
          (item) =>
            item.eventType === 'bar_handover' &&
            item.status === 'AUTHORIZED' &&
            item.date === date &&
            matchesCashierEntry(item.cashierId)
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      if (remaining === 0) {
        return availableHandovers.length > 0
          ? [{ handoverId: availableHandovers[0].id, amount: 0 }]
          : null;
      }
      for (const handover of availableHandovers) {
        if (remaining <= 0) break;
        const available = round2(handover.availableCash ?? handover.collectedCash ?? 0);
        const amount = round2(Math.min(remaining, available));
        if (amount > 0) {
          allocations.push({ handoverId: handover.id, amount });
          remaining = round2(remaining - amount);
        }
      }
      return remaining <= 0 ? allocations : null;
    };
    const sourceHandoverAllocations = allocateAuthorizedHandoverCash(db.bonoHandoverEntries);
    if (!sourceHandoverAllocations) {
      return {
        ok: false,
        error: 'Collected cash exceeds the available authorized Bar handover Bono balance.',
      };
    }
    if (sourceHandoverAllocations.length > 60) {
      return { ok: false, error: 'Too many handovers are needed for one atomic waiter settlement.' };
    }

    const nowIso = new Date().toISOString();
    const entryId = nextUniqueId('bho');
    const txId = collected > 0 ? nextUniqueId('tx') : undefined;

    const salesBreakdown = settlementLines
      .filter((l) => (l.usedBonos ?? 0) > 0)
      .map((l) => `${l.usedBonos}×${l.bonoValue}`)
      .join(', ');
    const returnedBreakdown = settlementLines
      .filter((l) => (l.returnedUnusedQuantity ?? 0) > 0)
      .map((l) => `${l.returnedUnusedQuantity}×${l.bonoValue}`)
      .join(', ');

    const settlementTx: FinancialTransaction | null =
      collected > 0 && txId
        ? {
            id: txId,
            date,
            type: 'income',
            category: 'Food Sales',
            description: `Bono Settlement - ${waiter.name}${salesBreakdown ? ` (${salesBreakdown})` : ''}`.slice(0, 280),
            amount: collected,
            paymentMethod: 'Cash',
            referenceNo: `BONO-${date.replace(/-/g, '')}-${entryId.slice(-4).toUpperCase()}`,
            status: 'Approved',
            recordedBy: activeUser.name,
            approvedBy: activeUser.name,
            createdAt: nowIso,
            updatedAt: nowIso,
          }
        : null;

    const entry: BonoHandoverEntry = {
      id: entryId,
      date,
      eventType: 'settlement',
      status: 'Settled',
      cashierId: activeUser.id,
      cashierName: activeUser.name,
      waiterId: waiter.id,
      waiterName: waiter.name,
      bonoQuantity: totalIssued,
      bonoValue: weightedBonoValue,
      denominations: settlementLines,
      sourceHandoverAllocations,
      returnedUnusedQuantity: totalReturned,
      usedBonos: totalUsed,
      expectedCash: totalExpectedCash,
      collectedCash: collected,
      variance,
      varianceReason: variance === 0 ? undefined : varianceReason,
      transactionId: txId,
      highValueAlert: isHighValueBonoEntry(settlementLines, weightedBonoValue),
      createdBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      'Cashier',
      'CREATE',
      `${activeUser.name} settled waiter ${waiter.name}: used [${salesBreakdown || '0'}], returned [${returnedBreakdown || '0'}]; expected ${formatETB(totalExpectedCash)}, collected ${formatETB(collected)}, variance ${formatETB(variance)}${variance !== 0 && varianceReason ? ` (${varianceReason})` : ''}.`
    );

    if (firebaseUser && workspaceOwnerUid) {
      try {
        await runTransaction(firestoreDb, async (transaction) => {
          const lockRef = doc(firestoreDb, 'day_locks', sanitizeId(`lock-${date}`));
          const [lockSnap, ledgerSnap] = await Promise.all([
            transaction.get(lockRef),
            transaction.get(buildScopedQuery('bono_handover_entries', workspaceOwnerUid)),
          ]);
          if (lockSnap.exists() && lockSnap.data().locked === true) {
            throw new Error(`Date ${date} is locked.`);
          }
          const currentEntries: BonoHandoverEntry[] = ledgerSnap.docs.map((snapshot) => {
            const data = snapshot.data();
            return {
              id: String(data.id ?? snapshot.id),
              date: String(data.date ?? ''),
              eventType: data.eventType as BonoHandoverEntry['eventType'],
              status: data.status as BonoHandoverEntry['status'],
              cashierId: String(data.cashierId ?? ''),
              collectedCash:
                typeof data.collectedCash === 'number' ? data.collectedCash : undefined,
              availableCash:
                typeof data.availableCash === 'number' ? data.availableCash : undefined,
              waiterId: data.waiterId ? String(data.waiterId) : undefined,
              targetWaiterId: data.targetWaiterId ? String(data.targetWaiterId) : undefined,
              bonoQuantity: Number(data.bonoQuantity ?? 0),
              bonoValue: Number(data.bonoValue ?? 0),
              denominations: Array.isArray(data.denominations)
                ? normalizeDenominationLines(data.denominations)
                : undefined,
              returnedUnusedQuantity:
                typeof data.returnedUnusedQuantity === 'number'
                  ? data.returnedUnusedQuantity
                  : undefined,
              createdBy: String(data.createdBy ?? ''),
              createdAt:
                data.createdAt && typeof data.createdAt.toDate === 'function'
                  ? data.createdAt.toDate().toISOString()
                  : String(data.createdAt ?? ''),
            } satisfies BonoHandoverEntry;
          });
          const currentHeld = computeWaiterBonoStockByDenom(
            currentEntries,
            matchesCashierEntry,
            waiterId
          );
          if (
            currentHeld.size !== heldByDenom.size ||
            Array.from(heldByDenom.entries()).some(
              ([value, quantity]) => currentHeld.get(value) !== quantity
            )
          ) {
            throw new Error('Waiter Bono balance changed. Refresh the settlement form and try again.');
          }
          const currentAllocations = allocateAuthorizedHandoverCash(currentEntries);
          if (
            !currentAllocations ||
            currentAllocations.length !== sourceHandoverAllocations.length ||
            currentAllocations.some(
              (allocation, index) =>
                allocation.handoverId !== sourceHandoverAllocations[index]?.handoverId ||
                allocation.amount !== sourceHandoverAllocations[index]?.amount
            )
          ) {
            throw new Error('Authorized Bar Bono balance changed. Refresh and retry the settlement.');
          }

          transaction.set(
            doc(firestoreDb, 'bono_handover_entries', sanitizeId(entry.id)),
            toBonoHandoverPayload(entry, workspaceOwnerUid, true)
          );
          transaction.set(
            doc(firestoreDb, 'audit_logs', sanitizeId(log.id)),
            toAuditPayload(log, workspaceOwnerUid)
          );
          if (settlementTx) {
            transaction.set(
              doc(firestoreDb, 'transactions', sanitizeId(settlementTx.id)),
              toTransactionPayload(settlementTx, workspaceOwnerUid, true)
            );
          }
          for (const allocation of currentAllocations ?? []) {
            const handover = currentEntries.find((item) => item.id === allocation.handoverId);
            if (!handover) throw new Error('Authorized Bar handover record is missing.');
            transaction.update(
              doc(firestoreDb, 'bono_handover_entries', sanitizeId(handover.id)),
              {
                availableCash: round2(
                  (handover.availableCash ?? handover.collectedCash ?? 0) - allocation.amount
                ),
                updatedAt: serverTimestamp(),
              }
            );
          }
        });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }

    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: [entry, ...prev.bonoHandoverEntries],
      transactions: settlementTx ? [settlementTx, ...prev.transactions] : prev.transactions,
      auditLogs: [log, ...prev.auditLogs],
    }));

    return { ok: true };
  };

  const replenishWaiterBonos: HotelContextValue['replenishWaiterBonos'] = ({
    date,
    waiterId,
    paymentMethod,
    isCredit,
    creditParty,
    voucherRef,
    collectedAmount,
    lines,
    notes,
  }) => {
    if (!isAuthenticated || (activeUser.role !== 'cashier' && activeUser.role !== 'owner' && activeUser.role !== 'manager')) {
      return { ok: false, error: 'Sign in as Cashier to replenish waiter bonos.' };
    }
    if (isDateLocked(date)) return { ok: false, error: `Date ${date} is locked.` };
    const waiter = findActiveWaiterById(waiterId, db.employees, db.users);
    if (!waiter) return { ok: false, error: 'Select an active waiter.' };

    const normalizedLines = normalizeDenominationLines(lines);
    if (normalizedLines.length === 0) {
      return { ok: false, error: 'Select at least one bono denomination and quantity to replenish.' };
    }
    const faceValue = computeLinesFaceValue(normalizedLines);
    const totalQty = normalizedLines.reduce((s, l) => s + l.quantity, 0);
    const avgValue = totalQty > 0 ? round2(faceValue / totalQty) : 0;
    const settledAmount = round2(
      typeof collectedAmount === 'number' && collectedAmount > 0 ? collectedAmount : faceValue
    );

    const isTransferOrCredit = Boolean(isCredit) || paymentMethod !== 'Cash';
    const eventType: BonoHandoverEntry['eventType'] = isTransferOrCredit
      ? 'replenish_transfer_credit'
      : 'replenish_cash';
    if (isCredit && !creditParty?.trim()) {
      return { ok: false, error: 'Approved Credit Party / Company name is required for Credit Replenishment.' };
    }

    const dupRef = hasDuplicatePaymentReference(
      voucherRef,
      paymentMethod,
      db.transactions,
      db.bonoHandoverEntries
    );
    if (dupRef.duplicate) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ ቁጥር (${voucherRef?.trim()})፦ ${dupRef.existingSource}`
            : `Duplicate Bank / Telebirr reference "${voucherRef?.trim()}" already used in ${dupRef.existingSource}.`,
      };
    }

    const nowIso = new Date().toISOString();
    const entryId = nextUniqueId('bho');
    const txId = nextUniqueId('tx');
    const denomText = formatDenominationSummary(normalizedLines);

    const tx: FinancialTransaction = {
      id: txId,
      date,
      type: 'income',
      category: 'Food Sales',
      description: isCredit
        ? `Approved Credit Bono Replenishment - ${waiter.name} (${creditParty?.trim()}) [${denomText}]`.slice(0, 280)
        : `${paymentMethod} Bono Replenishment - ${waiter.name}${voucherRef ? ` Ref:${voucherRef.trim()}` : ''} [${denomText}]`.slice(0, 280),
      amount: settledAmount,
      paymentMethod,
      referenceNo:
        voucherRef?.trim() || `REP-${date.replace(/-/g, '')}-${entryId.slice(-4).toUpperCase()}`,
      status: 'Approved',
      isCredit: Boolean(isCredit),
      creditParty: isCredit ? creditParty?.trim() : undefined,
      creditSettled: isCredit ? false : undefined,
      recordedBy: activeUser.name,
      approvedBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const entry: BonoHandoverEntry = {
      id: entryId,
      date,
      eventType,
      status: 'Replenished',
      cashierId: activeUser.id,
      cashierName: activeUser.name,
      waiterId: waiter.id,
      waiterName: waiter.name,
      bonoQuantity: totalQty,
      bonoValue: avgValue,
      denominations: normalizedLines,
      expectedCash: faceValue,
      collectedCash: settledAmount,
      variance: round2(settledAmount - faceValue),
      paymentMethod,
      creditParty: isCredit ? creditParty?.trim() : undefined,
      voucherRef: voucherRef?.trim() || undefined,
      notes: notes?.trim() || undefined,
      transactionId: txId,
      highValueAlert: isHighValueBonoEntry(normalizedLines, avgValue),
      createdBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      'Cashier',
      'TRANSFER',
      `${activeUser.name} replenished ${denomText} (${formatETB(settledAmount)}) for ${waiter.name} via ${isCredit ? `Credit (${creditParty})` : paymentMethod}`
    );

    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: [entry, ...prev.bonoHandoverEntries],
      transactions: [tx, ...prev.transactions],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'bono_handover_entries', entry.id),
              toBonoHandoverPayload(entry, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'transactions', tx.id), toTransactionPayload(tx, workspaceOwnerUid, true)),
          (b) => b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bono_handover_entries/${entry.id}`
      );
    }

    return { ok: true };
  };

  const rolloverWaiterBonos: HotelContextValue['rolloverWaiterBonos'] = ({
    date,
    fromWaiterId,
    toWaiterId,
    lines,
    notes,
  }) => {
    if (!isAuthenticated || (activeUser.role !== 'cashier' && activeUser.role !== 'owner' && activeUser.role !== 'manager')) {
      return { ok: false, error: 'Sign in as Cashier to execute a shift bono rollover.' };
    }
    if (isDateLocked(date)) return { ok: false, error: `Date ${date} is locked.` };
    if (fromWaiterId === toWaiterId) {
      return { ok: false, error: 'Select a different incoming shift waiter for rollover.' };
    }
    const fromWaiter = findActiveWaiterById(fromWaiterId, db.employees, db.users);
    const toWaiter = findActiveWaiterById(toWaiterId, db.employees, db.users);
    if (!fromWaiter || !toWaiter) {
      return { ok: false, error: 'Both outgoing and incoming waiters must be active.' };
    }

    const normalizedLines = normalizeDenominationLines(lines);
    if (normalizedLines.length === 0) {
      return { ok: false, error: 'Enter at least one bono denomination to roll over.' };
    }
    const heldByDenom = computeWaiterBonoStockByDenom(db.bonoHandoverEntries, matchesCashierEntry, fromWaiterId);
    for (const l of normalizedLines) {
      const avail = heldByDenom.get(l.bonoValue) ?? 0;
      if (l.quantity > avail) {
        return {
          ok: false,
          error: `${fromWaiter.name} holds only ${avail} × ${l.bonoValue} ETB bonos to roll over.`,
        };
      }
    }

    const faceValue = computeLinesFaceValue(normalizedLines);
    const totalQty = normalizedLines.reduce((s, l) => s + l.quantity, 0);
    const avgValue = totalQty > 0 ? round2(faceValue / totalQty) : 0;
    const nowIso = new Date().toISOString();
    const entryId = nextUniqueId('bho');

    const entry: BonoHandoverEntry = {
      id: entryId,
      date,
      eventType: 'shift_rollover',
      status: 'Rolled Over',
      cashierId: activeUser.id,
      cashierName: activeUser.name,
      waiterId: fromWaiter.id,
      waiterName: fromWaiter.name,
      targetWaiterId: toWaiter.id,
      targetWaiterName: toWaiter.name,
      bonoQuantity: totalQty,
      bonoValue: avgValue,
      denominations: normalizedLines,
      expectedCash: faceValue,
      carryover: true,
      carryoverAccepted: false,
      highValueAlert: isHighValueBonoEntry(normalizedLines, avgValue),
      notes: notes?.trim() || 'Carryover: Unpaid table open order bono rollover',
      createdBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      'Cashier',
      'TRANSFER',
      `Shift Carryover: ${fromWaiter.name} transferred ${formatDenominationSummary(normalizedLines)} (${formatETB(faceValue)}) to ${toWaiter.name} (Pending incoming confirmation)`
    );

    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: [entry, ...prev.bonoHandoverEntries],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'bono_handover_entries', entry.id),
              toBonoHandoverPayload(entry, workspaceOwnerUid, true)
            ),
          (b) => b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bono_handover_entries/${entry.id}`
      );
    }

    return { ok: true };
  };

  const acceptCarryoverRollover: HotelContextValue['acceptCarryoverRollover'] = (entryId) => {
    if (
      !isAuthenticated ||
      !['cashier', 'owner', 'manager', 'audit', 'itadmin'].includes(activeUser.role)
    ) {
      return { ok: false, error: 'Sign in as Cashier or Management to confirm carryover receipt.' };
    }
    const entry = db.bonoHandoverEntries.find((item) => item.id === entryId);
    if (!entry || entry.eventType !== 'shift_rollover' || entry.carryoverAccepted) {
      return { ok: false, error: 'Carryover entry not found or already confirmed.' };
    }
    const acceptedAt = new Date().toISOString();
    const denomText = formatDenominationSummary(getEntryDenominations(entry));
    const log = createAuditLog(
      'Cashier',
      'APPROVE',
      `${activeUser.name} confirmed Carryover receipt from ${entry.waiterName} -> ${entry.targetWaiterName} (${denomText})`
    );

    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: prev.bonoHandoverEntries.map((item) =>
        item.id === entryId
          ? { ...item, carryoverAccepted: true, acceptedBy: activeUser.name, acceptedAt, updatedAt: acceptedAt }
          : item
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'bono_handover_entries', sanitizeId(entryId)), {
              carryoverAccepted: true,
              acceptedBy: activeUser.name,
              acceptedAt,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bono_handover_entries/${entryId}`
      );
    }

    return { ok: true };
  };

  const recordDropBoxCount: HotelContextValue['recordDropBoxCount'] = ({
    date,
    station,
    lines,
    openedBy,
    notes,
  }) => {
    if (
      !isAuthenticated ||
      !['owner', 'manager', 'audit', 'cashier', 'itadmin'].includes(activeUser.role)
    ) {
      return { ok: false, error: 'Only Administration, Owner, Manager, or Cashier can record Locked Drop Box counts.' };
    }
    const resolvedOpenedBy = (openedBy || activeUser.name).trim();
    if (!resolvedOpenedBy) {
      return { ok: false, error: 'Enter who opened the Drop Box seal ("Opened By").' };
    }
    const normalizedLines = normalizeDenominationLines(lines);
    if (normalizedLines.length === 0) {
      return { ok: false, error: 'Enter at least one bono denomination counted from the Locked Drop Box.' };
    }
    const faceValue = computeLinesFaceValue(normalizedLines);
    const totalQty = normalizedLines.reduce((s, l) => s + l.quantity, 0);
    const avgValue = totalQty > 0 ? round2(faceValue / totalQty) : 0;
    const entryId = nextUniqueId('bho');
    const primaryCashier = db.users.find((u) => u.active && u.role === 'cashier') ?? activeUser;
    const openedAt = new Date().toISOString();

    const entry: BonoHandoverEntry = {
      id: entryId,
      date,
      eventType: 'dropbox_count',
      status: 'Verified',
      cashierId: primaryCashier.id,
      cashierName: primaryCashier.name,
      bonoQuantity: totalQty,
      bonoValue: avgValue,
      denominations: normalizedLines,
      expectedCash: faceValue,
      collectedCash: faceValue,
      station,
      openedBy: resolvedOpenedBy,
      openedAt,
      highValueAlert: isHighValueBonoEntry(normalizedLines, avgValue),
      notes: notes?.trim() || `${station} Locked Drop Box Physical Count`,
      createdBy: activeUser.name,
      createdAt: openedAt,
      updatedAt: openedAt,
    };

    const log = createAuditLog(
      'Audit',
      'CREATE',
      `Drop Box Seal Count [${station}]: ${formatDenominationSummary(normalizedLines)} (${formatETB(faceValue)}) opened by ${resolvedOpenedBy} @ ${openedAt}`
    );

    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: [entry, ...prev.bonoHandoverEntries],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'bono_handover_entries', entry.id),
              toBonoHandoverPayload(entry, workspaceOwnerUid, true)
            ),
          (b) => b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bono_handover_entries/${entry.id}`
      );
    }

    return { ok: true };
  };

  const recordJebenaBatch: HotelContextValue['recordJebenaBatch'] = ({
    date,
    batchCount,
    cupsEstimated,
    coffeeKgUsed,
    notes,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const cleanBatches = Math.floor(Number(batchCount) || 0);
    if (cleanBatches <= 0) {
      return { ok: false, error: 'Enter at least 1 brewed Jebena pot/batch.' };
    }
    const batchDate = date || getTodayISO();
    const entry: JebenaBatchEntry = {
      id: nextUniqueId('jbn'),
      date: batchDate,
      batchCount: cleanBatches,
      cupsEstimated:
        typeof cupsEstimated === 'number' && cupsEstimated > 0
          ? Math.floor(cupsEstimated)
          : cleanBatches * 8,
      coffeeKgUsed:
        typeof coffeeKgUsed === 'number' && coffeeKgUsed > 0 ? round2(coffeeKgUsed) : undefined,
      notes: notes?.trim() || undefined,
      recordedBy: activeUser.name,
      createdAt: new Date().toISOString(),
    };
    const log = createAuditLog(
      'Kitchen',
      'CREATE',
      `Jebena Buna Batch Log (${batchDate}): ${entry.batchCount} Jebena pot(s), est. ${entry.cupsEstimated ?? 0} cups${entry.coffeeKgUsed ? `, ${entry.coffeeKgUsed} kg coffee` : ''}`
    );

    setDb((prev) => ({
      ...prev,
      jebenaBatches: [entry, ...(prev.jebenaBatches ?? [])],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'jebena_batches', entry.id),
              toJebenaBatchPayload(entry, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `jebena_batches/${entry.id}`
      );
    }

    return { ok: true };
  };

  const recordBonoException: HotelContextValue['recordBonoException'] = ({
    date,
    exceptionType,
    waiterId,
    station,
    amount,
    lines,
    notes,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!notes.trim()) return { ok: false, error: 'Exception notes / explanation are required.' };

    const normalizedLines = lines && lines.length > 0 ? normalizeDenominationLines(lines) : [];
    const totalQty = normalizedLines.reduce((s, l) => s + l.quantity, 0);
    const faceValue =
      typeof amount === 'number' && amount > 0
        ? round2(amount)
        : computeLinesFaceValue(normalizedLines);
    const avgValue = totalQty > 0 ? round2(faceValue / totalQty) : faceValue;
    const waiter = waiterId ? findActiveWaiterById(waiterId, db.employees, db.users) : undefined;
    const primaryCashier = db.users.find((u) => u.active && u.role === 'cashier') ?? activeUser;
    const nowIso = new Date().toISOString();
    const entryId = nextUniqueId('bho');

    const entry: BonoHandoverEntry = {
      id: entryId,
      date,
      eventType: 'bono_exception',
      status: 'Flagged',
      cashierId: primaryCashier.id,
      cashierName: primaryCashier.name,
      waiterId: waiter?.id,
      waiterName: waiter?.name,
      bonoQuantity: totalQty,
      bonoValue: avgValue,
      denominations: normalizedLines.length > 0 ? normalizedLines : undefined,
      expectedCash: faceValue,
      variance: faceValue,
      station,
      exceptionType,
      highValueAlert: isHighValueBonoEntry(normalizedLines, avgValue),
      notes: notes.trim(),
      createdBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      'Audit',
      'CREATE',
      `Bono Exception [${exceptionType}]${station ? ` (${station})` : ''}${waiter ? ` — ${waiter.name}` : ''}: ${formatETB(faceValue)} · ${notes.trim()}`
    );

    setDb((prev) => ({
      ...prev,
      bonoHandoverEntries: [entry, ...prev.bonoHandoverEntries],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'bono_handover_entries', entry.id),
              toBonoHandoverPayload(entry, workspaceOwnerUid, true)
            ),
          (b) => b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bono_handover_entries/${entry.id}`
      );
    }

    return { ok: true };
  };

  const submitCashierHandover: HotelContextValue['submitCashierHandover'] = ({
    date,
    notes,
    overrideReason,
    overrideBy,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (
      db.cashierHandovers.some(
        (handover) => handover.date === date && handover.cashierName === activeUser.name
      )
    ) {
      return { ok: false, error: 'A handover for this cashier and date has already been submitted.' };
    }
    if (isDateLocked(date)) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ቀኑ (${date}) ተቆልፏል።`
            : `Date ${date} is already locked after Finance handover acceptance.`,
      };
    }

    const activeWaiters = resolveActiveWaiters(db.employees, db.users);
    const scopeCashierMatcher = activeUser.role === 'cashier' ? matchesCashierEntry : '';
    const unsettledWaiterFloats = activeWaiters.filter(
      (w) => computeWaiterBonoStockByDenom(db.bonoHandoverEntries, scopeCashierMatcher, w.id).size > 0
    );
    const unconfirmedCarryovers = db.bonoHandoverEntries.filter(
      (e) => e.eventType === 'shift_rollover' && e.carryover && !e.carryoverAccepted
    );
    const openBonoCount = unsettledWaiterFloats.length + unconfirmedCarryovers.length;

    if (openBonoCount > 0 && (!overrideReason?.trim() || !overrideBy?.trim())) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ያልተዘጉ የአስተናጋጅ ቦኖዎች (${unsettledWaiterFloats.length}) ወይም ያልተረጋገጡ ካሪኦቨር (${unconfirmedCarryovers.length}) ስላሉ ያለ ባለቤት / ሥራ አስኪያጅ / አድሚኒስትሬሽን ማረጋገጫ ቀኑን መዝጋት አይቻልም።`
            : `Shift Close Gate: ${unsettledWaiterFloats.length} waiter(s) still hold open bonos and ${unconfirmedCarryovers.length} carryover(s) are unconfirmed. Settle first or log an Owner/Manager/Admin override.`,
      };
    }

    const dayTx = db.transactions.filter((tx) => tx.date === date && tx.status !== 'Rejected');
    const totalIncome = round2(
      dayTx.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0)
    );
    const totalExpense = round2(
      dayTx.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0)
    );
    const netHandoverAmount = round2(totalIncome - totalExpense);
    const creditTotal = round2(
      dayTx
        .filter((t) => t.type === 'income' && t.isCredit && !t.creditSettled)
        .reduce((s, t) => s + t.amount, 0)
    );
    const cashDigitalTotal = round2(netHandoverAmount - creditTotal);

    const handover: CashierHandover = {
      id: nextUniqueId('ch'),
      date,
      totalIncome,
      totalExpense,
      netHandoverAmount,
      creditTotal,
      cashDigitalTotal,
      cashierName: activeUser.name,
      openBonoCount,
      ...(overrideReason?.trim() ? { overrideReason: overrideReason.trim() } : {}),
      ...(overrideBy?.trim() ? { overrideBy: overrideBy.trim() } : {}),
      notes: notes?.trim() || undefined,
      status: 'Submitted to Finance',
      createdAt: new Date().toISOString(),
    };

    const log = createAuditLog(
      'Cashier',
      'CREATE',
      `Cashier (${activeUser.name}) submitted daily balance (${netHandoverAmount.toLocaleString()} ETB · Cash/Digital: ${cashDigitalTotal.toLocaleString()} ETB, Credit: ${creditTotal.toLocaleString()} ETB) to Finance${
        openBonoCount > 0 && overrideBy
          ? ` [OVERRIDE by ${overrideBy.trim()}: "${overrideReason?.trim()}" · ${openBonoCount} open item(s)]`
          : ''
      }`
    );

    setDb((prev) => ({
      ...prev,
      cashierHandovers: [handover, ...prev.cashierHandovers],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'cashier_handovers', handover.id),
              toCashierHandoverPayload(handover, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `cashier_handovers/${handover.id}`
      );
    }

    return { ok: true };
  };

  const receiveCashierHandover: HotelContextValue['receiveCashierHandover'] = (handoverId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const handover = db.cashierHandovers.find((h) => h.id === handoverId);
    if (!handover || handover.status === 'Received by Finance') {
      return { ok: false, error: 'Handover not found or already received.' };
    }
    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const lockId = sanitizeId(`lock-${handover.date}`);
    const existingLock = db.dayLocks.some((d) => d.id === lockId);
    const nextDayLock: DayLock = {
      id: lockId,
      date: handover.date,
      locked: true,
      lockedBy: activeUser.name,
      lockedAt: nowIso,
      handoverId: handover.id,
    };

    const log = createAuditLog(
      'Finance',
      'APPROVE',
      `Finance (${activeUser.name}) received ${handover.netHandoverAmount.toLocaleString()} ETB handover from ${handover.cashierName} and LOCKED date ${handover.date}`
    );

    setDb((prev) => ({
      ...prev,
      cashierHandovers: prev.cashierHandovers.map((h) =>
        h.id === handoverId
          ? {
              ...h,
              status: 'Received by Finance',
              receivedBy: activeUser.name,
              receivedDate: today,
            }
          : h
      ),
      dayLocks: existingLock
        ? prev.dayLocks.map((dl) => (dl.id === lockId ? nextDayLock : dl))
        : [nextDayLock, ...prev.dayLocks],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'cashier_handovers', sanitizeId(handoverId)), {
              status: 'Received by Finance',
              receivedBy: activeUser.name,
              receivedDate: today,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            existingLock
              ? b.update(doc(firestoreDb, 'day_locks', lockId), {
                  locked: true,
                  lockedBy: activeUser.name,
                  lockedAt: nowIso,
                  handoverId: handover.id,
                  updatedAt: serverTimestamp(),
                })
              : b.set(
                  doc(firestoreDb, 'day_locks', lockId),
                  toDayLockPayload(nextDayLock, workspaceOwnerUid, true)
                ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `cashier_handovers/${handoverId}`
      );
    }

    return { ok: true };
  };

  const submitFinanceToOwner: HotelContextValue['submitFinanceToOwner'] = ({
    periodLabel,
    totalIncome,
    totalExpense,
    notes,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const today = getTodayISO();
    if (
      db.financeSubmissions.some(
        (submission) =>
          submission.date === today && submission.submittedBy === activeUser.name
      )
    ) {
      return { ok: false, error: 'A Finance summary has already been submitted today.' };
    }
    const submissionPeriod = periodLabel.trim() || `Daily Finance Summary (${today})`;
    const nowIso = new Date().toISOString();
    const netBalance = round2(totalIncome - totalExpense);
    const sub: FinanceOwnerSubmission = {
      id: nextUniqueId('fsub'),
      date: today,
      periodLabel: submissionPeriod,
      totalIncome: round2(totalIncome),
      totalExpense: round2(totalExpense),
      netBalance,
      submittedBy: activeUser.name,
      notes: notes?.trim() || undefined,
      status: 'Submitted to Owner',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      'Finance',
      'CREATE',
      `Finance (${activeUser.name}) submitted summary "${sub.periodLabel}" (Net: ${netBalance.toLocaleString()} ETB) to Owner`
    );

    setDb((prev) => ({
      ...prev,
      financeSubmissions: [sub, ...prev.financeSubmissions],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'finance_submissions', sub.id),
              toFinanceSubmissionPayload(sub, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `finance_submissions/${sub.id}`
      );
    }

    return { ok: true };
  };

  const acknowledgeFinanceSubmission: HotelContextValue['acknowledgeFinanceSubmission'] = (
    submissionId
  ) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const sub = db.financeSubmissions.find((f) => f.id === submissionId);
    if (!sub || sub.status === 'Acknowledged by Owner') {
      return { ok: false, error: 'Submission not found or already acknowledged.' };
    }
    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const log = createAuditLog(
      'Owner/Manager',
      'APPROVE',
      `Owner (${activeUser.name}) acknowledged Finance handover "${sub.periodLabel}" (${sub.netBalance.toLocaleString()} ETB)`
    );

    setDb((prev) => ({
      ...prev,
      financeSubmissions: prev.financeSubmissions.map((f) =>
        f.id === submissionId
          ? {
              ...f,
              status: 'Acknowledged by Owner',
              acknowledgedBy: activeUser.name,
              acknowledgedDate: today,
              updatedAt: nowIso,
            }
          : f
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'finance_submissions', sanitizeId(submissionId)), {
              status: 'Acknowledged by Owner',
              acknowledgedBy: activeUser.name,
              acknowledgedDate: today,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `finance_submissions/${submissionId}`
      );
    }

    return { ok: true };
  };

  const approvePayrollRun: HotelContextValue['approvePayrollRun'] = (runId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!permissions.canApproveOwnerRequests) {
      return { ok: false, error: 'Only Owner or Manager can approve staff salaries.' };
    }
    const run = db.payrollRuns.find((r) => r.id === runId);
    if (!run || run.approvalStatus === 'Approved') {
      return { ok: false, error: 'Payroll run not found or already approved.' };
    }
    const today = getTodayISO();
    const linkedTx = db.transactions.find(
      (tx) =>
        tx.category === 'Payroll & Benefits' &&
        tx.referenceNo === `PAY-${run.monthKey}` &&
        tx.status === 'Pending'
    );

    const log = createAuditLog(
      'Owner/Manager',
      'APPROVE',
      `${activeUser.name} approved ${run.monthLabel} payroll (${run.totalNetPay.toLocaleString()} ETB net pay)`
    );

    const nowIso = new Date().toISOString();
    setDb((prev) => ({
      ...prev,
      payrollRuns: prev.payrollRuns.map((r) =>
        r.id === runId
          ? {
              ...r,
              approvalStatus: 'Approved',
              approvedBy: activeUser.name,
              approvedDate: today,
              updatedAt: nowIso,
            }
          : r
      ),
      transactions: linkedTx
        ? prev.transactions.map((t) =>
            t.id === linkedTx.id
              ? { ...t, status: 'Approved', approvedBy: activeUser.name, updatedAt: nowIso }
              : t
          )
        : prev.transactions,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.update(doc(firestoreDb, 'payroll_runs', sanitizeId(runId)), {
            approvalStatus: 'Approved',
            approvedBy: activeUser.name,
            approvedDate: today,
            updatedAt: serverTimestamp(),
          }),
        (b) =>
          b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
      ];
      if (linkedTx) {
        ops.push((b) =>
          b.update(doc(firestoreDb, 'transactions', sanitizeId(linkedTx.id)), {
            status: 'Approved',
            approvedBy: activeUser.name,
            updatedAt: serverTimestamp(),
          })
        );
      }
      persistFirestore(ops, `payroll_runs/${runId}`);
    }

    return { ok: true };
  };

  const recordBottleReturn: HotelContextValue['recordBottleReturn'] = ({
    date,
    itemId,
    partyType,
    partyName,
    direction,
    quantity,
    unit,
    notes,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const item = db.inventory.find((i) => i.id === itemId);
    if (!item) return { ok: false, error: 'Beverage item not found.' };
    if (quantity <= 0) return { ok: false, error: 'Quantity must be positive.' };
    if (!partyName.trim()) return { ok: false, error: 'Party / Counter name is required.' };

    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const entryDate = date || today;
    const isBarSelfReturn =
      activeUser.role === 'barman' && direction === 'Returned' && partyType === 'Bar';

    const entry: BottleReturnEntry = {
      id: nextUniqueId('br'),
      date: entryDate,
      itemId: item.id,
      itemName: item.name,
      partyType,
      partyName: partyName.trim(),
      direction,
      quantity: Math.round(quantity),
      returnedQty: direction === 'Returned' ? Math.round(quantity) : 0,
      returnStatus: direction === 'Returned' ? 'Full Return' : 'Pending',
      unit,
      notes: notes?.trim() || undefined,
      recordedBy: activeUser.name,
      status: isBarSelfReturn ? 'Pending Store Confirmation' : 'Confirmed',
      ...(isBarSelfReturn ? {} : { confirmedBy: activeUser.name, confirmedDate: today }),
      lastUpdated: today,
      updatedBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      isBarSelfReturn || partyType === 'Customer' ? 'Bar' : 'Store',
      'CREATE',
      `Bottle Ledger (${entry.partyType}): ${entry.quantity} ${entry.unit} of ${entry.itemName} (${entry.partyName}) [${entry.returnStatus}]`
    );

    setDb((prev) => ({
      ...prev,
      bottleReturns: [entry, ...prev.bottleReturns],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'bottle_returns', entry.id),
              toBottleReturnPayload(entry, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bottle_returns/${entry.id}`
      );
    }

    return { ok: true };
  };

  const confirmBottleReturn: HotelContextValue['confirmBottleReturn'] = (entryId) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!permissions.canManageInventory) {
      return { ok: false, error: 'Only Storekeeper or Management can confirm bottle returns.' };
    }
    const entry = db.bottleReturns.find((e) => e.id === entryId);
    if (!entry || entry.status !== 'Pending Store Confirmation') {
      return { ok: false, error: 'Bottle return entry not found or already confirmed.' };
    }
    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const log = createAuditLog(
      'Store',
      'APPROVE',
      `Storekeeper (${activeUser.name}) confirmed return of ${entry.quantity} ${entry.unit} (${entry.itemName}) from ${entry.partyName}`
    );

    setDb((prev) => ({
      ...prev,
      bottleReturns: prev.bottleReturns.map((e) =>
        e.id === entryId
          ? {
              ...e,
              status: 'Confirmed',
              returnedQty: e.quantity,
              returnStatus: 'Full Return',
              confirmedBy: activeUser.name,
              confirmedDate: today,
              lastUpdated: today,
              updatedBy: activeUser.name,
              updatedAt: nowIso,
            }
          : e
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'bottle_returns', sanitizeId(entryId)), {
              status: 'Confirmed',
              returnedQty: entry.quantity,
              returnStatus: 'Full Return',
              confirmedBy: activeUser.name,
              confirmedDate: today,
              lastUpdated: today,
              updatedBy: activeUser.name,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bottle_returns/${entryId}`
      );
    }

    return { ok: true };
  };

  const updateBottleReturnProgress: HotelContextValue['updateBottleReturnProgress'] = ({
    entryId,
    action,
    returnedIncrement,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const entry = db.bottleReturns.find((e) => e.id === entryId);
    if (!entry) return { ok: false, error: 'Bottle ledger entry not found.' };

    const total = Math.max(1, entry.quantity);
    const currentReturned = entry.returnedQty ?? 0;
    const remaining = Math.max(0, total - currentReturned);
    if (remaining <= 0 && entry.returnStatus === 'Full Return') {
      return { ok: false, error: 'All bottles/crates on this row are already returned.' };
    }

    let nextReturned = total;
    if (action === 'partial') {
      const inc =
        typeof returnedIncrement === 'number' && returnedIncrement > 0
          ? Math.round(returnedIncrement)
          : Math.max(1, Math.floor(remaining / 2));
      nextReturned = Math.min(total, currentReturned + inc);
    }
    const nextProgress: BottleReturnProgress =
      nextReturned >= total ? 'Full Return' : nextReturned > 0 ? 'Partial Return' : 'Pending';
    const today = getTodayISO();
    const nowIso = new Date().toISOString();

    const log = createAuditLog(
      entry.partyType === 'Customer' ? 'Bar' : 'Store',
      'UPDATE',
      `Bottle Return [${nextProgress}]: ${nextReturned}/${total} ${entry.unit} of ${entry.itemName} (${entry.partyType}: ${entry.partyName})`
    );

    setDb((prev) => ({
      ...prev,
      bottleReturns: prev.bottleReturns.map((e) =>
        e.id === entryId
          ? {
              ...e,
              returnedQty: nextReturned,
              returnStatus: nextProgress,
              status: 'Confirmed',
              confirmedBy: e.confirmedBy ?? activeUser.name,
              confirmedDate: e.confirmedDate ?? today,
              lastUpdated: today,
              updatedBy: activeUser.name,
              updatedAt: nowIso,
            }
          : e
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'bottle_returns', sanitizeId(entryId)), {
              returnedQty: nextReturned,
              returnStatus: nextProgress,
              status: 'Confirmed',
              confirmedBy: entry.confirmedBy ?? activeUser.name,
              confirmedDate: entry.confirmedDate ?? today,
              lastUpdated: today,
              updatedBy: activeUser.name,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `bottle_returns/${entryId}`
      );
    }

    return { ok: true };
  };

  const settleCreditTransaction: HotelContextValue['settleCreditTransaction'] = (
    txId,
    paymentMethod
  ) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const tx = db.transactions.find((t) => t.id === txId);
    if (!tx || !tx.isCredit || tx.creditSettled) {
      return { ok: false, error: 'Credit transaction not found or already settled.' };
    }
    const today = getTodayISO();
    const nowIso = new Date().toISOString();
    const log = createAuditLog(
      'Cashier',
      'APPROVE',
      `Settled credit sale (${tx.creditParty || tx.referenceNo}): ${tx.amount.toLocaleString()} ETB collected via ${paymentMethod}`
    );

    setDb((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) =>
        t.id === txId
          ? { ...t, creditSettled: true, settledDate: today, paymentMethod, updatedAt: nowIso }
          : t
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'transactions', sanitizeId(txId)), {
              creditSettled: true,
              settledDate: today,
              paymentMethod,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `transactions/${txId}`
      );
    }

    return { ok: true };
  };

  const unlockDay: HotelContextValue['unlockDay'] = (date, reason) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (
      activeUser.role !== 'owner' &&
      activeUser.role !== 'itadmin' &&
      activeUser.role !== 'audit' &&
      activeUser.role !== 'manager' &&
      activeUser.role !== 'finance'
    ) {
      return { ok: false, error: 'Only Owner, Manager, IT Admin, or Audit can unlock a closed day.' };
    }
    if (!reason.trim()) {
      return { ok: false, error: 'Unlock reason is required for audit trail.' };
    }
    const lock = db.dayLocks.find((d) => d.date === date && d.locked);
    if (!lock) {
      return { ok: false, error: `Date ${date} is not currently locked.` };
    }

    const nowIso = new Date().toISOString();
    const log = createAuditLog(
      'Audit',
      'UPDATE',
      `${activeUser.name} UNLOCKED date ${date} — Reason: "${reason.trim()}"`
    );

    setDb((prev) => ({
      ...prev,
      dayLocks: prev.dayLocks.map((dl) =>
        dl.id === lock.id
          ? {
              ...dl,
              locked: false,
              unlockedBy: activeUser.name,
              unlockedAt: nowIso,
              unlockReason: reason.trim(),
            }
          : dl
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'day_locks', sanitizeId(lock.id)), {
              locked: false,
              unlockedBy: activeUser.name,
              unlockedAt: nowIso,
              unlockReason: reason.trim(),
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `day_locks/${lock.id}`
      );
    }

    return { ok: true };
  };

  // =========================================================================
  // HR & Payroll
  // =========================================================================

  const addEmployee: HotelContextValue['addEmployee'] = async (emp) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const created: Employee = {
      ...emp,
      id: nextUniqueId('emp'),
    };
    const log = createAuditLog(
      'Payroll',
      'CREATE',
      `Added staff member ${created.name} (${created.employeeCode}) — Basic Salary ${created.basicSalary.toLocaleString()} ETB`
    );

    if (firebaseUser && workspaceOwnerUid) {
      const fsRes = await commitFirestoreStrict(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'employees', created.id),
              toEmployeePayload(created, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `employees/${created.id}`
      );
      if (!fsRes.ok) {
        return { ok: false, error: fsRes.error || 'Failed to save employee to Firestore.' };
      }
    }

    const nextState: HotelDatabase = {
      ...dbRef.current,
      employees: [created, ...dbRef.current.employees],
      deletedEmployeeIds: (dbRef.current.deletedEmployeeIds ?? []).filter((d) => d !== created.id),
      auditLogs: [log, ...dbRef.current.auditLogs],
    };
    setDb(nextState);
    await flushOpsStateToServer(nextState, false);
    return { ok: true, employee: created };
  };

  const updateEmployeeStatus: HotelContextValue['updateEmployeeStatus'] = async (id, status) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const emp = dbRef.current.employees.find((e) => e.id === id);
    if (!emp) return { ok: false, error: 'Employee not found.' };
    const log = createAuditLog('Payroll', 'UPDATE', `Updated ${emp.name} status to ${status}`);

    if (firebaseUser && workspaceOwnerUid) {
      const empRef = doc(firestoreDb, 'employees', sanitizeId(id));
      const updatedEmp = { ...emp, status };
      const fsRes = await commitFirestoreStrict(
        [
          (b) => b.set(empRef, toEmployeePayload(updatedEmp, workspaceOwnerUid, false), { merge: true }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `employees/${id}`
      );
      if (!fsRes.ok) {
        return { ok: false, error: fsRes.error || 'Failed to update employee status in Firestore.' };
      }
    }

    const nextState: HotelDatabase = {
      ...dbRef.current,
      employees: dbRef.current.employees.map((e) => (e.id === id ? { ...e, status } : e)),
      auditLogs: [log, ...dbRef.current.auditLogs],
    };
    setDb(nextState);
    await flushOpsStateToServer(nextState, false);
    return { ok: true };
  };

  const deleteEmployee: HotelContextValue['deleteEmployee'] = async (id) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (!permissions.canRunPayroll && !permissions.canApproveOwnerRequests) {
      return { ok: false, error: 'Only Owner, Manager, or Finance can delete staff records.' };
    }
    const emp = dbRef.current.employees.find((e) => e.id === id);
    if (!emp) return { ok: false, error: 'Employee not found.' };

    const hasActiveLoan = dbRef.current.loans.some(
      (l) => l.employeeId === id && l.status === 'Active' && l.remainingBalance > 0
    );
    if (hasActiveLoan) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'ያልተከፈለ ብድር ያለበትን ሰራተኛ መሰረዝ አይቻልም።'
            : 'Cannot delete an employee with an active unpaid loan balance.',
      };
    }

    const log = createAuditLog(
      'Payroll',
      'DELETE',
      `Deleted employee ${emp.name} (${emp.employeeCode})`
    );

    if (firebaseUser && workspaceOwnerUid) {
      const fsRes = await commitFirestoreStrict(
        [
          (b) => b.delete(doc(firestoreDb, 'employees', sanitizeId(id))),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `employees/${id}`
      );
      if (!fsRes.ok) {
        return { ok: false, error: fsRes.error || 'Failed to delete employee from Firestore.' };
      }
    }

    replaceAllPendingRef.current = true;
    const nextState: HotelDatabase = {
      ...dbRef.current,
      employees: dbRef.current.employees.filter((e) => e.id !== id),
      deletedEmployeeIds: Array.from(new Set([...(dbRef.current.deletedEmployeeIds ?? []), id])),
      auditLogs: [log, ...dbRef.current.auditLogs],
    };
    setDb(nextState);
    await flushOpsStateToServer(nextState, true);

    return { ok: true };
  };

  const addStaffLoan: HotelContextValue['addStaffLoan'] = (payload) => {
    if (!isAuthenticated) return;
    const emp = db.employees.find((e) => e.id === payload.employeeId);
    if (!emp) return;

    const newLoan: StaffLoan = {
      id: nextUniqueId('loan'),
      employeeId: emp.id,
      employeeName: emp.name,
      type: payload.type,
      principalAmount: round2(payload.principalAmount),
      monthlyInstallment: round2(
        payload.type === 'Salary Advance'
          ? Math.min(payload.monthlyInstallment || payload.principalAmount, payload.principalAmount)
          : payload.monthlyInstallment
      ),
      remainingBalance: round2(payload.principalAmount),
      issuedDate: payload.issuedDate,
      reason: payload.reason,
      status: 'Active',
      installmentsPaid: 0,
    };

    const log = createAuditLog(
      'Loans',
      'CREATE',
      `Issued ${newLoan.type} of ${newLoan.principalAmount.toLocaleString()} ETB to ${emp.name} (${newLoan.monthlyInstallment.toLocaleString()} ETB/month)`
    );

    setDb((prev) => ({
      ...prev,
      loans: [newLoan, ...prev.loans],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'loans', newLoan.id),
              toLoanPayload(newLoan, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `loans/${newLoan.id}`
      );
    }
  };

  const recordLoanRepayment: HotelContextValue['recordLoanRepayment'] = (loanId, amount) => {
    if (!isAuthenticated) return;
    const loan = db.loans.find((l) => l.id === loanId);
    if (!loan || loan.status === 'Paid Off') return;
    const applied = round2(Math.min(amount, loan.remainingBalance));
    const newBalance = round2(loan.remainingBalance - applied);
    const updated: StaffLoan = {
      ...loan,
      remainingBalance: newBalance,
      installmentsPaid: loan.installmentsPaid + 1,
      status: newBalance <= 0 ? 'Paid Off' : 'Active',
    };
    const log = createAuditLog(
      'Loans',
      'UPDATE',
      `Recorded direct loan repayment of ${applied.toLocaleString()} ETB for ${loan.employeeName} (Remaining: ${newBalance.toLocaleString()} ETB)`
    );

    setDb((prev) => ({
      ...prev,
      loans: prev.loans.map((l) => (l.id === loanId ? updated : l)),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'loans', sanitizeId(loanId)), {
              remainingBalance: updated.remainingBalance,
              installmentsPaid: updated.installmentsPaid,
              status: updated.status,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `loans/${loanId}`
      );
    }
  };

  const finalizePayrollRun: HotelContextValue['finalizePayrollRun'] = ({
    monthKey,
    adjustments,
    globalPensionEnabled,
  }) => {
    const activeEmployees = db.employees.filter((e) => e.status === 'Active');
    const lines = activeEmployees.map((emp) =>
      computePayrollLine(emp, db.loans, adjustments[emp.id], globalPensionEnabled)
    );

    const nowIso = new Date().toISOString();
    const run: PayrollRun = {
      id: nextUniqueId('pay'),
      monthKey,
      monthLabel: monthKey,
      processedDate: getTodayISO(),
      processedBy: activeUser.name,
      totalGross: round2(lines.reduce((s, l) => s + l.grossSalary, 0)),
      totalTax: round2(lines.reduce((s, l) => s + l.incomeTax, 0)),
      totalEmployeePension: round2(lines.reduce((s, l) => s + l.employeePension, 0)),
      totalEmployerPension: round2(lines.reduce((s, l) => s + l.employerPension, 0)),
      totalLoanDeductions: round2(lines.reduce((s, l) => s + l.loanDeduction, 0)),
      totalNetPay: round2(lines.reduce((s, l) => s + l.netPay, 0)),
      approvalStatus: 'Pending Owner Approval',
      lines: lines.slice(0, LIMITS.PAYROLL_LINES),
      updatedAt: nowIso,
    };

    const loanUpdates: StaffLoan[] = [];
    const updatedLoans: StaffLoan[] = db.loans.map((loan) => {
      if (loan.status !== 'Active' || loan.remainingBalance <= 0) return loan;
      const isEmployeePaid = activeEmployees.some((e) => e.id === loan.employeeId);
      if (!isEmployeePaid) return loan;
      const deducted = round2(Math.min(loan.monthlyInstallment, loan.remainingBalance));
      const newBal = round2(loan.remainingBalance - deducted);
      const next: StaffLoan = {
        ...loan,
        remainingBalance: newBal,
        installmentsPaid: loan.installmentsPaid + 1,
        status: newBal <= 0 ? 'Paid Off' : 'Active',
      };
      loanUpdates.push(next);
      return next;
    });

    const totalPayrollExpense = round2(run.totalGross + run.totalEmployerPension);
    const payrollExpenseTx: FinancialTransaction = {
      id: nextUniqueId('tx-pay'),
      date: getTodayISO(),
      type: 'expense',
      category: 'Payroll & Benefits',
      description: `Monthly Payroll Run (${monthKey}) — ${lines.length} staff + 11% Employer Pension`,
      amount: Math.max(0.01, totalPayrollExpense),
      paymentMethod: 'Bank Transfer',
      referenceNo: `PAY-${monthKey}`,
      status: 'Pending',
      recordedBy: activeUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      'Payroll',
      'PAYROLL_RUN',
      `Submitted ${monthKey} payroll for Owner Approval (${lines.length} employees, Net Pay ${run.totalNetPay.toLocaleString()} ETB)`
    );

    setDb((prev) => ({
      ...prev,
      loans: updatedLoans,
      payrollRuns: [run, ...prev.payrollRuns],
      transactions: [payrollExpenseTx, ...prev.transactions],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      const ops: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.set(
            doc(firestoreDb, 'payroll_runs', run.id),
            toPayrollRunPayload(run, workspaceOwnerUid, true)
          ),
        (b) =>
          b.set(
            doc(firestoreDb, 'transactions', payrollExpenseTx.id),
            toTransactionPayload(payrollExpenseTx, workspaceOwnerUid, true)
          ),
        (b) =>
          b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
      ];

      loanUpdates.forEach((lu) => {
        ops.push((b) =>
          b.update(doc(firestoreDb, 'loans', sanitizeId(lu.id)), {
            remainingBalance: lu.remainingBalance,
            installmentsPaid: lu.installmentsPaid,
            status: lu.status,
            updatedAt: serverTimestamp(),
          })
        );
      });

      persistFirestore(ops, `payroll_runs/${run.id}`);
    }

    return run;
  };

  // =========================================================================
  // Finance
  // =========================================================================

  const addTransaction: HotelContextValue['addTransaction'] = (payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    if (isDateLocked(payload.date)) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ቀኑ (${payload.date}) በፋይናንስ ተቆልፏል።`
            : `Date ${payload.date} is locked after Finance handover. Ask Owner or Audit to unlock.`,
      };
    }
    const dupRef = hasDuplicatePaymentReference(
      payload.referenceNo,
      payload.paymentMethod,
      db.transactions,
      db.bonoHandoverEntries
    );
    if (dupRef.duplicate) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ ቁጥር (${payload.referenceNo})፦ ${dupRef.existingSource}`
            : `Duplicate Bank / Telebirr reference "${payload.referenceNo}" already used in ${dupRef.existingSource}.`,
      };
    }
    const isAutoApproved =
      payload.type === 'income' ||
      permissions.canApproveExpenses ||
      (payload.category === 'Petty Cash' && payload.amount <= 2000);

    const nowIso = new Date().toISOString();
    const newTx: FinancialTransaction = {
      ...payload,
      id: nextUniqueId('tx'),
      status: isAutoApproved ? 'Approved' : 'Pending',
      ...(payload.isCredit ? { creditSettled: payload.creditSettled ?? false } : {}),
      recordedBy: activeUser.name,
      approvedBy: isAutoApproved ? activeUser.name : undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const log = createAuditLog(
      'Finance',
      'CREATE',
      `Recorded ${payload.type.toUpperCase()} (${payload.category}): ${payload.amount.toLocaleString()} ETB ${
        payload.isCredit ? `on Credit (${payload.creditParty || 'Customer'})` : `via ${payload.paymentMethod}`
      } [${newTx.status}]`
    );

    setDb((prev) => ({
      ...prev,
      transactions: [newTx, ...prev.transactions],
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'transactions', newTx.id),
              toTransactionPayload(newTx, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `transactions/${newTx.id}`
      );
    }

    return { ok: true };
  };

  const updateTransactionStatus: HotelContextValue['updateTransactionStatus'] = (id, status) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const tx = db.transactions.find((t) => t.id === id);
    if (!tx) return { ok: false, error: 'Transaction not found.' };
    if (isDateLocked(tx.date)) {
      return {
        ok: false,
        error: `Date ${tx.date} is locked after Finance handover. Unlock day first.`,
      };
    }
    const log = createAuditLog(
      'Finance',
      status === 'Approved' ? 'APPROVE' : 'REJECT',
      `${status} expense ${tx.referenceNo} (${tx.amount.toLocaleString()} ETB — ${tx.description})`
    );

    const nowIso = new Date().toISOString();
    setDb((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) =>
        t.id === id ? { ...t, status, approvedBy: activeUser.name, updatedAt: nowIso } : t
      ),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) =>
            b.update(doc(firestoreDb, 'transactions', sanitizeId(id)), {
              status,
              approvedBy: activeUser.name,
              updatedAt: serverTimestamp(),
            }),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `transactions/${id}`
      );
    }
    return { ok: true };
  };

  const deleteTransaction: HotelContextValue['deleteTransaction'] = (id) => {
    if (!isAuthenticated) return { ok: false, error: 'Not signed in.' };
    const tx = db.transactions.find((t) => t.id === id);
    if (!tx) return { ok: false, error: 'Transaction not found.' };
    if (isDateLocked(tx.date)) {
      return {
        ok: false,
        error: `Date ${tx.date} is locked after Finance handover. Unlock day first.`,
      };
    }
    const log = createAuditLog(
      'Finance',
      'DELETE',
      `Deleted ${tx.type} record ${tx.referenceNo} (${tx.amount.toLocaleString()} ETB)`
    );

    setDb((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => t.id !== id),
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (workspaceOwnerUid) {
      persistFirestore(
        [
          (b) => b.delete(doc(firestoreDb, 'transactions', sanitizeId(id))),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `transactions/${id}`
      );
    }
    return { ok: true };
  };

  // =========================================================================
  // Users & Admin
  // =========================================================================

  const getAdminApiHeaders = async (): Promise<Record<string, string> | null> => {
    if (authToken && !authToken.startsWith('offline-')) {
      return {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
        'X-Requested-With': 'XMLHttpRequest',
      };
    }
    if (firebaseUser) {
      try {
        const idToken = await firebaseUser.getIdToken();
        return {
          'Content-Type': 'application/json',
          Authorization: `Firebase ${idToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        };
      } catch {
        return null;
      }
    }
    return null;
  };

  const addSystemUser: HotelContextValue['addSystemUser'] = async (user) => {
    if (!isAuthenticated) return { ok: false, error: 'Not authenticated.' };
    const newId = sanitizeId(`usr-${Date.now()}`);
    const cleanUsername = (user.username || user.name.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .trim()
      .toLowerCase()
      .slice(0, 60);

    const apiHeaders = await getAdminApiHeaders();
    if (apiHeaders) {
      try {
        const res = await fetch('/api/auth/users', {
          method: 'POST',
          credentials: 'include',
          headers: apiHeaders,
          body: JSON.stringify({
            id: newId,
            username: cleanUsername,
            password: user.password || user.pinCode || '1234',
            ...(user.pinCode ? { pinCode: user.pinCode } : {}),
            name: user.name,
            amharicName: user.amharicName,
            email: user.email,
            phone: user.phone,
            role: user.role,
            active: user.active,
            ...(Array.isArray(user.customModules) && user.customModules.length > 0
              ? { customModules: user.customModules }
              : {}),
            ...(user.customPermissions ? { customPermissions: user.customPermissions } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (authToken && !authToken.startsWith('offline-')) {
            return { ok: false, error: data.error || 'Failed to create login credentials.' };
          }
          console.warn('Server credential sync deferred in Google session:', data.error || res.status);
        }
      } catch {
        if (authToken && !authToken.startsWith('offline-')) {
          return { ok: false, error: 'Server error while creating user.' };
        }
      }
    }

    const effectivePassword = (user.password || user.pinCode || UNIFIED_DEFAULT_PASSWORD).trim();
    const cleanEmail = normalizeEmail(user.email) || `${cleanUsername || newId}@sidamarediethotel.et`;
    const newUser: SystemUser = {
      id: newId,
      username: cleanUsername,
      name: user.name,
      amharicName: user.amharicName,
      email: cleanEmail,
      role: user.role,
      phone: user.phone,
      pinCode: user.pinCode,
      mustChangePassword: effectivePassword === UNIFIED_DEFAULT_PASSWORD,
      ...(Array.isArray(user.customModules) && user.customModules.length > 0
        ? { customModules: user.customModules }
        : {}),
      ...(user.customPermissions ? { customPermissions: user.customPermissions } : {}),
      active: user.active,
    };

    const log = createAuditLog(
      'System',
      'CREATE',
      `Added system user ${newUser.name} (${cleanUsername || newUser.email}) with role ${newUser.role}`
    );

    if (firebaseUser && workspaceOwnerUid) {
      const fsRes = await commitFirestoreStrict(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'system_users', newUser.id),
              toSystemUserPayload(newUser, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `system_users/${newUser.id}`
      );
      if (!fsRes.ok) {
        return { ok: false, error: fsRes.error || 'Failed to save staff account to Firestore.' };
      }
      if (isValidEmailFormat(newUser.email) && !newUser.email.endsWith('@sidamarediethotel.et')) {
        await syncUserGrantToFirestore(newUser, workspaceOwnerUid, firebaseUser.uid).catch((err) => {
          console.warn('Grant sync deferred:', err);
        });
      }
    }

    const nextState: HotelDatabase = {
      ...dbRef.current,
      users: [...dbRef.current.users, newUser],
      deletedUserIds: (dbRef.current.deletedUserIds ?? []).filter((d) => d !== newUser.id),
      auditLogs: [log, ...dbRef.current.auditLogs],
    };
    setDb(nextState);
    await flushOpsStateToServer(nextState, false);

    return { ok: true };
  };

  const updateSystemUser: HotelContextValue['updateSystemUser'] = async (id, updates) => {
    if (!isAuthenticated) return { ok: false, error: 'Not authenticated.' };
    const target = db.users.find((u) => u.id === id);
    if (!target) return { ok: false, error: 'User not found.' };

    if (target.role === 'owner' && updates.role !== undefined && updates.role !== 'owner') {
      return { ok: false, error: 'The Owner role cannot be changed.' };
    }
    if ((target.role === 'owner' || target.id === activeUser.id) && updates.active === false) {
      return { ok: false, error: 'The Owner or active session user cannot be deactivated.' };
    }
    if (target.id === activeUser.id && updates.role !== undefined && updates.role !== target.role) {
      return { ok: false, error: 'Cannot change the role of your currently signed-in account.' };
    }
    if (activeUser.role !== 'owner' && (target.role === 'owner' || target.role === 'itadmin')) {
      return { ok: false, error: 'Only Owner can modify the Owner or System Admin account.' };
    }
    if (activeUser.role !== 'owner' && (updates.role === 'owner' || updates.role === 'itadmin')) {
      return { ok: false, error: 'Only the Owner can assign Owner or System Admin roles.' };
    }

    const hasCustomModulesUpdate = updates.customModules !== undefined;
    const normalizedCustomModules = hasCustomModulesUpdate
      ? (updates.customModules ?? []).length > 0
        ? [...(updates.customModules ?? [])]
        : undefined
      : target.customModules;

    const cleanEmailUpdate =
      updates.email !== undefined
        ? normalizeEmail(updates.email) || target.email || 'staff@sidamarediethotel.et'
        : target.email;

    const apiHeaders = await getAdminApiHeaders();
    if (apiHeaders) {
      try {
        const res = await fetch(`/api/auth/users/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: apiHeaders,
          body: JSON.stringify({
            username: updates.username ?? target.username,
            name: updates.name,
            amharicName: updates.amharicName,
            email: cleanEmailUpdate,
            phone: updates.phone,
            role: updates.role,
            active: updates.active,
            ...(updates.pinCode !== undefined ? { pinCode: updates.pinCode } : {}),
            ...(hasCustomModulesUpdate ? { customModules: updates.customModules ?? [] } : {}),
            ...(updates.customPermissions !== undefined
              ? { customPermissions: updates.customPermissions }
              : {}),
            ...(updates.password ? { password: updates.password } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 404 && firebaseUser && updates.password) {
            await fetch('/api/auth/users', {
              method: 'POST',
              credentials: 'include',
              headers: apiHeaders,
              body: JSON.stringify({
                id,
                username: updates.username ?? target.username ?? id,
                password: updates.password,
                name: updates.name ?? target.name,
                amharicName: updates.amharicName ?? target.amharicName,
                email: cleanEmailUpdate,
                phone: updates.phone ?? target.phone,
                role: updates.role ?? target.role,
                active: updates.active ?? target.active,
                ...(updates.pinCode !== undefined ? { pinCode: updates.pinCode } : {}),
              }),
            }).catch(() => {});
          } else if (authToken && !authToken.startsWith('offline-')) {
            return { ok: false, error: data.error || 'Failed to update user.' };
          }
        }
      } catch {
        if (authToken && !authToken.startsWith('offline-')) {
          return { ok: false, error: 'Server error while updating user.' };
        }
      }
    }

    const updatedUser: SystemUser = {
      ...target,
      username: updates.username !== undefined ? updates.username : target.username,
      name: updates.name !== undefined ? updates.name : target.name,
      amharicName: updates.amharicName !== undefined ? updates.amharicName : target.amharicName,
      email: cleanEmailUpdate,
      phone: updates.phone !== undefined ? updates.phone : target.phone,
      role: updates.role !== undefined ? updates.role : target.role,
      pinCode: updates.pinCode !== undefined ? updates.pinCode : target.pinCode,
      ...(updates.password
        ? { mustChangePassword: updates.password.trim() === UNIFIED_DEFAULT_PASSWORD }
        : updates.mustChangePassword !== undefined
        ? { mustChangePassword: updates.mustChangePassword }
        : {}),
      active: updates.active !== undefined ? updates.active : target.active,
      customModules: normalizedCustomModules,
      customPermissions:
        updates.customPermissions !== undefined
          ? updates.customPermissions
          : target.customPermissions,
    };

    const log = createAuditLog(
      'System',
      'UPDATE',
      `Updated user ${updatedUser.name} (${updatedUser.username || updatedUser.email}) -> Role: ${updatedUser.role}, Active: ${updatedUser.active}`
    );

    if (firebaseUser && workspaceOwnerUid) {
      const userDocRef = doc(firestoreDb, 'system_users', sanitizeId(id));
      const firestoreUpdates: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (updates.username !== undefined) firestoreUpdates.username = updatedUser.username;
      if (updates.name !== undefined) firestoreUpdates.name = updatedUser.name;
      if (updates.amharicName !== undefined) firestoreUpdates.amharicName = updatedUser.amharicName;
      if (updates.email !== undefined) firestoreUpdates.email = updatedUser.email;
      if (updates.phone !== undefined) firestoreUpdates.phone = updatedUser.phone;
      if (updates.role !== undefined) firestoreUpdates.role = updatedUser.role;
      if (updates.pinCode !== undefined) firestoreUpdates.pinCode = updatedUser.pinCode;
      if (updates.password || updates.mustChangePassword !== undefined) {
        firestoreUpdates.mustChangePassword = Boolean(updatedUser.mustChangePassword);
      }
      if (updates.active !== undefined) firestoreUpdates.active = updatedUser.active;
      if (hasCustomModulesUpdate)
        firestoreUpdates.customModules = normalizedCustomModules ?? [];
      if (updates.customPermissions !== undefined)
        firestoreUpdates.customPermissions = updatedUser.customPermissions;

      let existsInFirestore = true;
      try {
        const snap = await getDoc(userDocRef);
        existsInFirestore = snap.exists();
      } catch {
        existsInFirestore = false;
      }

      const fsRes = await commitFirestoreStrict(
        [
          (b) =>
            existsInFirestore
              ? b.update(userDocRef, firestoreUpdates)
              : b.set(userDocRef, toSystemUserPayload(updatedUser, workspaceOwnerUid, true)),
          (b) =>
            b.set(
              doc(firestoreDb, 'audit_logs', log.id),
              toAuditPayload(log, workspaceOwnerUid)
            ),
        ],
        `system_users/${id}`
      );
      if (!fsRes.ok) {
        return { ok: false, error: fsRes.error || 'Failed to update staff account in Firestore.' };
      }
      if (isValidEmailFormat(updatedUser.email) && !updatedUser.email.endsWith('@sidamarediethotel.et')) {
        await syncUserGrantToFirestore(updatedUser, workspaceOwnerUid, firebaseUser.uid, target.email).catch(
          (err) => {
            console.warn('Grant update deferred:', err);
          }
        );
      }
    }

    const nextState: HotelDatabase = {
      ...dbRef.current,
      users: dbRef.current.users.map((u) => (u.id === id ? updatedUser : u)),
      auditLogs: [log, ...dbRef.current.auditLogs],
    };
    setDb(nextState);
    if (serverUser && serverUser.id === id) {
      setServerUser(updatedUser);
      setAuthRole(updatedUser.role);
    }
    await flushOpsStateToServer(nextState, false);

    return { ok: true };
  };

  const deleteSystemUser: HotelContextValue['deleteSystemUser'] = async (id) => {
    if (!isAuthenticated) return { ok: false, error: 'Not authenticated.' };
    if (!permissions.canManageUsers) {
      return { ok: false, error: 'Only Owner, Manager, or Administration can remove staff accounts.' };
    }
    const target = dbRef.current.users.find((u) => u.id === id);
    if (!target) return { ok: false, error: 'User not found.' };
    if (target.role === 'owner' || target.id === activeUser.id) {
      return { ok: false, error: 'Cannot delete the Owner or active session user.' };
    }

    const apiHeaders = await getAdminApiHeaders();
    if (apiHeaders) {
      try {
        const res = await fetch(`/api/auth/users/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: apiHeaders,
        });
        if (!res.ok && res.status !== 404) {
          const data = await res.json().catch(() => ({}));
          if (authToken && !authToken.startsWith('offline-')) {
            return { ok: false, error: data.error || 'Failed to delete user.' };
          }
        }
      } catch {
        if (authToken && !authToken.startsWith('offline-')) {
          return { ok: false, error: 'Server error while deleting user.' };
        }
      }
    }

    const log = createAuditLog(
      'System',
      'DELETE',
      `Removed system account ${target.name} (${target.role})`
    );

    if (firebaseUser && workspaceOwnerUid) {
      const fsRes = await commitFirestoreStrict(
        [
          (b) => b.delete(doc(firestoreDb, 'system_users', sanitizeId(id))),
          (b) => b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `system_users/${id}`
      );
      if (!fsRes.ok) {
        return { ok: false, error: fsRes.error || 'Failed to delete staff account from Firestore.' };
      }
      if (isValidEmailFormat(target.email)) {
        await removeUserGrantFromFirestore(target.email).catch((err) => {
          console.warn('Grant delete deferred:', err);
        });
      }
    }

    replaceAllPendingRef.current = true;
    const nextState: HotelDatabase = {
      ...dbRef.current,
      users: dbRef.current.users.filter((u) => u.id !== id),
      deletedUserIds: Array.from(new Set([...(dbRef.current.deletedUserIds ?? []), id])),
      auditLogs: [log, ...dbRef.current.auditLogs],
    };
    setDb(nextState);
    await flushOpsStateToServer(nextState, true);

    return { ok: true };
  };

  const onboardStaffMember: HotelContextValue['onboardStaffMember'] = async (payload) => {
    if (!isAuthenticated) return { ok: false, error: 'Not authenticated.' };
    if (!permissions.canManageUsers && !isAdminAccount) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'አዲስ ሰራተኛ መመዝገብ የሚችሉት ባለቤት ወይም ሥራ አስኪያጅ ብቻ ናቸው።'
            : 'Only Owner or Manager can onboard new staff.',
      };
    }

    const role = payload.role;
    if (activeUser.role !== 'owner' && (role === 'owner' || role === 'itadmin')) {
      return { ok: false, error: 'Only the Owner can create Owner or System Admin accounts.' };
    }

    const cleanName = payload.name.trim();
    if (!cleanName) {
      return {
        ok: false,
        error: prefs.language === 'am' ? 'ሙሉ ስም ያስፈልጋል።' : 'Staff full name is required.',
      };
    }

    const cleanUsername = payload.username
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, 60);
    if (cleanUsername.length < 2) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'Username ቢያንስ 2 ፊደል ወይም ቁጥር መሆን አለበት።'
            : 'Username must be at least 2 characters (letters/numbers).',
      };
    }
    if (db.users.some((u) => (u.username ?? '').trim().toLowerCase() === cleanUsername)) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? `Username "${cleanUsername}" ቀደም ብሎ ተይዟል። ሌላ ይምረጡ።`
            : `Username "${cleanUsername}" is already taken. Please choose a unique username.`,
      };
    }

    const effectivePassword = (payload.password?.trim() || UNIFIED_DEFAULT_PASSWORD).slice(0, 128);
    if (effectivePassword.length < 4) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'የይለፍ ቃል ቢያንስ 4 ቁምፊ መሆን አለበት።'
            : 'Initial password must be at least 4 characters.',
      };
    }

    const cleanPin = payload.pinCode?.trim() || '';
    if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'PIN ከ4 እስከ 6 አሃዝ (ቁጥር ብቻ) መሆን አለበት።'
            : 'Staff PIN must be 4 to 6 digits.',
      };
    }

    const nowToken = Date.now().toString(36);
    const newUserId = sanitizeId(`usr-${nowToken}`);
    const newEmpId = sanitizeId(`emp-${nowToken}`);
    const cleanPhone = payload.phone?.trim() || '+251 916 000 000';
    const cleanEmail =
      normalizeEmail(payload.email ?? '') ||
      `${cleanUsername}-${nowToken}@sidamarediethotel.et`;
    const cleanAmharicName = payload.amharicName?.trim() || cleanName;

    const apiHeaders = await getAdminApiHeaders();
    if (apiHeaders) {
      try {
        const res = await fetch('/api/auth/users', {
          method: 'POST',
          credentials: 'include',
          headers: apiHeaders,
          body: JSON.stringify({
            id: newUserId,
            username: cleanUsername,
            password: effectivePassword,
            ...(cleanPin ? { pinCode: cleanPin } : {}),
            name: cleanName,
            amharicName: cleanAmharicName,
            email: cleanEmail,
            phone: cleanPhone,
            role,
            active: true,
            ...(Array.isArray(payload.customModules) && payload.customModules.length > 0
              ? { customModules: payload.customModules }
              : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (authToken && !authToken.startsWith('offline-')) {
            return { ok: false, error: data.error || 'Failed to register staff credentials.' };
          }
          console.warn('Server staff onboarding deferred in Google session:', data.error || res.status);
        }
      } catch {
        if (authToken && !authToken.startsWith('offline-')) {
          return { ok: false, error: 'Server error while onboarding staff.' };
        }
      }
    }

    const newUser: SystemUser = {
      id: newUserId,
      username: cleanUsername,
      name: cleanName,
      amharicName: cleanAmharicName,
      email: cleanEmail,
      role,
      phone: cleanPhone,
      ...(cleanPin ? { pinCode: cleanPin } : {}),
      mustChangePassword: effectivePassword === UNIFIED_DEFAULT_PASSWORD,
      ...(Array.isArray(payload.customModules) && payload.customModules.length > 0
        ? { customModules: payload.customModules }
        : {}),
      active: true,
    };

    const roleToHrMap: Record<
      UserRole,
      { roleTitle: string; department: Employee['department'] }
    > = {
      owner: { roleTitle: 'Owner', department: 'Management' },
      manager: { roleTitle: 'Hotel Manager', department: 'Management' },
      cashier: { roleTitle: 'Cashier', department: 'Finance & Store' },
      storekeeper: { roleTitle: 'Storekeeper', department: 'Finance & Store' },
      barman: { roleTitle: 'Barman', department: 'Bar & Restaurant' },
      kitchen: { roleTitle: 'Cook', department: 'Kitchen' },
      finance: { roleTitle: 'Finance Officer', department: 'Finance & Store' },
      waiter: { roleTitle: 'Waiter', department: 'Bar & Restaurant' },
      audit: { roleTitle: 'Administrator', department: 'Management' },
      itadmin: { roleTitle: 'Administrator', department: 'Management' },
    };

    const maxCodeNum = db.employees.reduce((max, emp) => {
      const m = /^SRH-(\d+)$/i.exec(emp.employeeCode.trim());
      return m ? Math.max(max, Number(m[1]) || 0) : max;
    }, 0);
    const nextEmpCode = `SRH-${String(maxCodeNum + 1).padStart(3, '0')}`;
    const basicSalary = Math.max(0, Number(payload.basicSalary) || 0);
    const hrMeta = roleToHrMap[role];

    const newEmployee: Employee = {
      id: newEmpId,
      employeeCode: nextEmpCode,
      name: cleanName,
      amharicName: cleanAmharicName,
      roleTitle: hrMeta.roleTitle,
      department: hrMeta.department,
      basicSalary,
      transportAllowance: basicSalary > 0 ? 600 : 0,
      positionAllowance: 0,
      bankOrTelebirr:
        payload.bankOrTelebirr?.trim() ||
        (cleanPhone !== '+251 916 000 000' ? `Telebirr ${cleanPhone}` : 'Cash / Telebirr'),
      hireDate: getTodayISO(),
      status: 'Active',
    };

    const log = createAuditLog(
      'System',
      'CREATE',
      `Onboarded ${cleanName} (@${cleanUsername}) as ${ROLE_DISPLAY_META[role].label} (${nextEmpCode})`
    );

    if (firebaseUser && workspaceOwnerUid) {
      const fsRes = await commitFirestoreStrict(
        [
          (b) =>
            b.set(
              doc(firestoreDb, 'system_users', newUser.id),
              toSystemUserPayload(newUser, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(
              doc(firestoreDb, 'employees', newEmployee.id),
              toEmployeePayload(newEmployee, workspaceOwnerUid, true)
            ),
          (b) =>
            b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
        ],
        `onboard-staff/${newUser.id}`
      );
      if (!fsRes.ok) {
        return {
          ok: false,
          error: fsRes.error || 'Failed to persist new staff record to Firebase Firestore.',
        };
      }
      if (isValidEmailFormat(newUser.email) && !newUser.email.endsWith('@sidamarediethotel.et')) {
        await syncUserGrantToFirestore(newUser, workspaceOwnerUid, firebaseUser.uid).catch((err) => {
          console.warn('Grant sync deferred:', err);
        });
      }
    }

    const nextState: HotelDatabase = {
      ...dbRef.current,
      users: [...dbRef.current.users, newUser],
      employees: [newEmployee, ...dbRef.current.employees],
      deletedUserIds: (dbRef.current.deletedUserIds ?? []).filter((d) => d !== newUser.id),
      deletedEmployeeIds: (dbRef.current.deletedEmployeeIds ?? []).filter((d) => d !== newEmployee.id),
      auditLogs: [log, ...dbRef.current.auditLogs],
      staffPurgedV3: true,
    };
    setDb(nextState);
    await flushOpsStateToServer(nextState, false);

    return {
      ok: true,
      user: newUser,
      employee: newEmployee,
      initialPassword: effectivePassword,
    };
  };

  const purgeNonOwnerStaff: HotelContextValue['purgeNonOwnerStaff'] = async () => {
    if (!isAuthenticated) return { ok: false, error: 'Not authenticated.', removedCount: 0 };
    if (activeUser.role !== 'owner' && activeUser.role !== 'manager') {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'ሁሉንም ሰራተኞች ማጽዳት የሚችሉት ባለቤት ወይም ሥራ አስኪያጅ ብቻ ናቸው።'
            : 'Only Owner or Manager can purge non-Owner staff accounts.',
        removedCount: 0,
      };
    }

    let removedCount = dbRef.current.users.filter((u) => u.role !== 'owner').length;
    const apiHeaders = await getAdminApiHeaders();
    if (apiHeaders) {
      try {
        const res = await fetch('/api/auth/purge-staff', {
          method: 'POST',
          credentials: 'include',
          headers: apiHeaders,
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          removedCount?: number;
        };
        if (!res.ok) {
          if (authToken && !authToken.startsWith('offline-')) {
            return {
              ok: false,
              error: data.error || 'Failed to purge non-Owner staff.',
              removedCount: 0,
            };
          }
        } else if (typeof data.removedCount === 'number') {
          removedCount = data.removedCount;
        }
      } catch {
        if (authToken && !authToken.startsWith('offline-')) {
          return { ok: false, error: 'Server error while purging staff.', removedCount: 0 };
        }
      }
    }

    const keptEmployees = dbRef.current.employees.filter((emp) => {
      const title = String(emp.roleTitle || '').trim().toLowerCase();
      return emp.id !== 'emp-samuel' && title === 'owner';
    });
    const keptEmpIds = new Set(keptEmployees.map((e) => e.id));
    const purgedUserIds = dbRef.current.users
      .filter((u) => u.role !== 'owner')
      .map((u) => u.id);
    const purgedEmployeeIds = dbRef.current.employees
      .filter((emp) => !keptEmpIds.has(emp.id))
      .map((emp) => emp.id);

    const keptLoans = dbRef.current.loans.filter(
      (l) => l.id !== 'loan-seed-1' && keptEmpIds.has(l.employeeId)
    );
    const keptPayrollRuns = dbRef.current.payrollRuns.filter(
      (pr) =>
        pr.id !== 'pay-seed-1' &&
        !pr.lines.some((line) => line.employeeId && !keptEmpIds.has(line.employeeId))
    );

    const resetRolePerms = loadRolePermissionsCache().map((rp) => {
      if (rp.role === 'owner') return rp;
      return {
        ...rp,
        passwordCustomized: false,
        passwordHash: undefined,
        updatedAt: undefined,
        updatedBy: undefined,
      };
    });
    saveRolePermissionsCache(resetRolePerms);
    const sanitizedRPs = resetRolePerms.map(({ passwordHash: _ph, ...rest }) => rest);

    const log = createAuditLog(
      'System',
      'DELETE',
      `Purged ${removedCount} non-Owner staff accounts to start clean staff onboarding`
    );

    if (firebaseUser && workspaceOwnerUid) {
      try {
        await purgeNonOwnerStaffFromFirestore(workspaceOwnerUid);
        await updateDoc(doc(firestoreDb, 'hotel_meta', getMetaDocId()), {
          staffPurgedV3: true,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        await commitFirestoreStrict(
          [(b) => b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid))],
          `audit_logs/${log.id}`
        );
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to purge staff from Firestore.',
          removedCount: 0,
        };
      }
    }

    replaceAllPendingRef.current = true;
    const nextState: HotelDatabase = {
      ...dbRef.current,
      staffPurgedV3: true,
      users: dbRef.current.users.filter((u) => u.role === 'owner'),
      employees: keptEmployees,
      deletedUserIds: Array.from(
        new Set([...(dbRef.current.deletedUserIds ?? []), ...purgedUserIds, 'usr-manager'])
      ),
      deletedEmployeeIds: Array.from(
        new Set([...(dbRef.current.deletedEmployeeIds ?? []), ...purgedEmployeeIds, 'emp-samuel'])
      ),
      loans: keptLoans,
      payrollRuns: keptPayrollRuns,
      rolePermissions: sanitizedRPs,
      auditLogs: [log, ...dbRef.current.auditLogs],
    };
    setDb(nextState);
    await flushOpsStateToServer(nextState, true);

    return { ok: true, removedCount };
  };

  const updateUserRole: HotelContextValue['updateUserRole'] = (id, role) => {
    void updateSystemUser(id, { role });
  };

  const saveRolePermissionConfig: HotelContextValue['saveRolePermissionConfig'] = async ({
    role,
    active,
    modules,
    capabilities,
    newPassword,
    roleUsername,
    resetToDefault,
  }) => {
    if (!isAuthenticated) return { ok: false, error: 'Not authenticated.' };
    if (!permissions.canManageUsers && !isAdminAccount) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'የስራ ድርሻ መብቶችን ማስተካከል የሚችሉት ባለቤት፣ ሥራ አስኪያጅ ወይም አድሚኒስትሬሽን ብቻ ናቸው።'
            : 'Only Owner, Manager, or Administration can update role rights and passwords.',
      };
    }
    if (activeUser.role !== 'owner' && (role === 'owner' || role === 'itadmin')) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'የባለቤት እና የሲስተም አድሚን መግቢያን መቀየር የሚችለው ባለቤቱ ብቻ ነው።'
            : 'Only Owner can modify Owner or System Admin login credentials.',
      };
    }
    if (role === 'owner' && !active && !resetToDefault) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'የባለቤት (Owner) መዳረሻን ማጥፋት አይቻልም።'
            : 'Owner role access cannot be disabled.',
      };
    }

    const cleanRoleUsername =
      typeof roleUsername === 'string' && roleUsername.trim().length > 0
        ? roleUsername
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_.-]/g, '')
            .slice(0, 60)
        : undefined;

    if (!resetToDefault && typeof roleUsername === 'string' && roleUsername.trim().length > 0) {
      if (!cleanRoleUsername || cleanRoleUsername.length < 2) {
        return {
          ok: false,
          error:
            prefs.language === 'am'
              ? 'የተጠቃሚ ስም (Username) ቢያንስ 2 ፊደል ወይም ቁጥር መሆን አለበት።'
              : 'Role username must be at least 2 letters or numbers.',
        };
      }
      if (
        db.users.some(
          (u) => u.role !== role && (u.username ?? '').trim().toLowerCase() === cleanRoleUsername
        )
      ) {
        return {
          ok: false,
          error:
            prefs.language === 'am'
              ? `ይህ Username ("${cleanRoleUsername}") ለሌላ ሚና ተይዟል።`
              : `Username "${cleanRoleUsername}" is already assigned to another role.`,
        };
      }
    }

    if (resetToDefault) {
      const defUsername = DEFAULT_ROLE_USERNAMES[role];
      if (
        db.users.some(
          (u) => u.role !== role && (u.username ?? '').trim().toLowerCase() === defUsername
        )
      ) {
        return {
          ok: false,
          error:
            prefs.language === 'am'
              ? `መነሻ Username ("${defUsername}") በሌላ ሚና ተይዟል።`
              : `Default username "${defUsername}" is currently used by another role.`,
        };
      }
    }

    const trimmedPwd = !resetToDefault && typeof newPassword === 'string' ? newPassword.trim() : '';
    if (trimmedPwd.length > 0 && trimmedPwd.length < 4) {
      return {
        ok: false,
        error:
          prefs.language === 'am'
            ? 'አዲሱ የይለፍ ቃል ቢያንስ 4 ቁምፊዎች መሆን አለበት።'
            : 'Role password must be at least 4 characters.',
      };
    }

    const apiHeaders = await getAdminApiHeaders();
    let serverReturnedUsername: string | undefined;
    if (apiHeaders) {
      try {
        const res = await fetch('/api/auth/role-permissions', {
          method: 'PUT',
          credentials: 'include',
          headers: apiHeaders,
          body: JSON.stringify({
            role,
            active: resetToDefault ? true : active,
            modules,
            capabilities,
            ...(cleanRoleUsername && !resetToDefault ? { roleUsername: cleanRoleUsername } : {}),
            ...(trimmedPwd ? { newPassword: trimmedPwd } : {}),
            ...(resetToDefault ? { resetToDefault: true } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (authToken && !authToken.startsWith('offline-')) {
            return { ok: false, error: data.error || 'Failed to update role rights.' };
          }
          console.warn('Server role permission sync deferred in Google session:', data.error || res.status);
        } else if (typeof data.roleUsername === 'string') {
          serverReturnedUsername = data.roleUsername;
        }
      } catch {
        if (authToken && !authToken.startsWith('offline-')) {
          return { ok: false, error: 'Server error while saving role permissions.' };
        }
      }
    }

    const existingList = loadRolePermissionsCache();
    const existingCfg =
      (db.rolePermissions ?? []).find((r) => r.role === role) ??
      existingList.find((r) => r.role === role);
    const nextVerifier = resetToDefault
      ? undefined
      : trimmedPwd
      ? await hashPasswordSaltedSha256(trimmedPwd)
      : existingCfg?.passwordHash;
    const nextCustomized = resetToDefault
      ? false
      : trimmedPwd
      ? true
      : Boolean(existingCfg?.passwordCustomized);

    const primaryExistingUser = db.users.find((u) => u.role === role);
    const targetUsername = resetToDefault
      ? DEFAULT_ROLE_USERNAMES[role]
      : serverReturnedUsername ??
        cleanRoleUsername ??
        primaryExistingUser?.username ??
        existingCfg?.roleUsername ??
        DEFAULT_ROLE_USERNAMES[role];

    const updatedCfg: RolePermissionConfig = {
      id: role,
      role,
      label: existingCfg?.label ?? ROLE_DISPLAY_META[role].label,
      amharicLabel: existingCfg?.amharicLabel ?? ROLE_DISPLAY_META[role].amharicLabel,
      roleUsername: targetUsername,
      active: resetToDefault ? true : active,
      modules: modules.length > 0 ? [...modules] : existingCfg?.modules ?? ROLE_DISPLAY_META[role].defaultModules,
      capabilities: { ...capabilities },
      passwordHash: nextVerifier,
      passwordCustomized: nextCustomized,
      updatedAt: new Date().toISOString(),
      updatedBy: activeUser.name,
    };

    const nextCachedList = mergeRolePermissionLists(existingList, [updatedCfg]);
    saveRolePermissionsCache(nextCachedList);

    let updatedRoleUser: SystemUser | null = null;
    let nextUsersList: SystemUser[] = db.users;
    const allowRoleBootstrapUser = ACTIVE_UI_ROLES.includes(role);
    if (resetToDefault || cleanRoleUsername || trimmedPwd || (!primaryExistingUser && allowRoleBootstrapUser)) {
      if (primaryExistingUser) {
        let updatedFirst = false;
        nextUsersList = db.users.map((u) => {
          if (u.role === role && !updatedFirst) {
            updatedFirst = true;
            updatedRoleUser = {
              ...u,
              username: targetUsername,
              ...(resetToDefault ? { active: true, mustChangePassword: true } : {}),
              ...(trimmedPwd
                ? { mustChangePassword: trimmedPwd === UNIFIED_DEFAULT_PASSWORD }
                : {}),
            };
            return updatedRoleUser;
          }
          return u;
        });
      } else if (allowRoleBootstrapUser) {
        const meta = ROLE_DISPLAY_META[role];
        updatedRoleUser = {
          id: `usr-${role}`,
          username: targetUsername,
          name: meta.label,
          amharicName: meta.amharicLabel,
          email:
            role === 'owner'
              ? 'misganalead28@gmail.com'
              : `${targetUsername}@sidamarediethotel.et`,
          phone: '+251 916 821 004',
          role,
          mustChangePassword: resetToDefault || !trimmedPwd || trimmedPwd === UNIFIED_DEFAULT_PASSWORD,
          active: true,
        };
        nextUsersList = [...db.users, updatedRoleUser];
      }
    }

    const sanitizedList = nextCachedList.map(({ passwordHash: _ph, ...rest }) => rest);
    const log = createAuditLog(
      'System',
      'UPDATE',
      resetToDefault
        ? `Reset ${updatedCfg.label} role username (@${targetUsername}) & password to default`
        : `Updated role rights for ${updatedCfg.label} (@${targetUsername}): Active=${updatedCfg.active}, Modules=[${updatedCfg.modules.join(', ')}]${trimmedPwd ? ' (Password updated)' : ''}`
    );

    setDb((prev) => ({
      ...prev,
      users: nextUsersList,
      rolePermissions: sanitizedList,
      auditLogs: [log, ...prev.auditLogs],
    }));

    if (serverUser && updatedRoleUser && serverUser.id === updatedRoleUser.id) {
      setServerUser(updatedRoleUser);
    }

    if (firebaseUser && workspaceOwnerUid) {
      const firestoreOps: Parameters<typeof fsWriteBundle>[0] = [
        (b) =>
          b.set(
            doc(firestoreDb, 'role_permissions', sanitizeId(role)),
            toRolePermissionPayload(updatedCfg, workspaceOwnerUid, true),
            { merge: true }
          ),
        (b) =>
          b.set(doc(firestoreDb, 'audit_logs', log.id), toAuditPayload(log, workspaceOwnerUid)),
      ];
      if (updatedRoleUser) {
        const syncedUser = updatedRoleUser;
        firestoreOps.push((b) =>
          b.set(
            doc(firestoreDb, 'system_users', sanitizeId(syncedUser.id)),
            toSystemUserPayload(syncedUser, workspaceOwnerUid, !primaryExistingUser),
            { merge: true }
          )
        );
      }
      persistFirestore(firestoreOps, `role_permissions/${role}`);
    }

    return {
      ok: true,
      username: targetUsername,
      ...(resetToDefault ? { resetPasswordHint: DEFAULT_ROLE_PASSWORDS[role] } : {}),
    };
  };

  const restoreBackup: HotelContextValue['restoreBackup'] = (backup) => {
    if (!isAuthenticated) return;
    const log = createAuditLog(
      'System',
      'BACKUP_RESTORE',
      `Restored full database backup (${backup.inventory.length} items, ${backup.transactions.length} transactions)`
    );
    const nextDb: HotelDatabase = {
      ...backup,
      tables: [],
      menuItems:
        Array.isArray(backup.menuItems) && backup.menuItems.length > 0
          ? normalizeStrictMenuItems(backup.menuItems)
          : db.menuItems,
      orders: Array.isArray(backup.orders) ? backup.orders : [],
      bills: Array.isArray(backup.bills) ? backup.bills : [],
      requisitions: Array.isArray(backup.requisitions) ? backup.requisitions : [],
      storePurchases: Array.isArray(backup.storePurchases) ? backup.storePurchases : [],
      storeReconciliations: Array.isArray(backup.storeReconciliations)
        ? backup.storeReconciliations
        : [],
      barSales: Array.isArray(backup.barSales) ? backup.barSales : [],
      kitchenBonos: Array.isArray(backup.kitchenBonos) ? backup.kitchenBonos : [],
      cashierHandovers: Array.isArray(backup.cashierHandovers) ? backup.cashierHandovers : [],
      bonoHandoverEntries: Array.isArray(backup.bonoHandoverEntries) ? backup.bonoHandoverEntries : [],
      financeSubmissions: Array.isArray(backup.financeSubmissions)
        ? backup.financeSubmissions
        : [],
      bottleReturns: Array.isArray(backup.bottleReturns) ? backup.bottleReturns : [],
      dayLocks: Array.isArray(backup.dayLocks) ? backup.dayLocks : [],
      catalogHydrated: true,
      auditLogs: [log, ...(backup.auditLogs ?? [])],
    };
    replaceAllPendingRef.current = true;
    setDb(nextDb);
    if (firebaseUser && workspaceOwnerUid) {
      runAsyncFirestore(seedDatabaseToFirestore(nextDb, workspaceOwnerUid, firebaseUser.uid, true));
    }
  };

  const wipeTestData: HotelContextValue['wipeTestData'] = async (scope) => {
    if (!isAuthenticated) throw new Error('Sign in before resetting demo/test data.');
    if (activeUser.role !== 'owner' || !permissions.canCleanTestData) {
      throw new Error('Only the Owner can reset demo/test data.');
    }
    replaceAllPendingRef.current = true;
    let deletedDocs = 0;

    if (firebaseUser && workspaceOwnerUid) {
      const res = await wipeTestDataFromFirestore(
        scope,
        workspaceOwnerUid,
        db.inventory,
        []
      );
      deletedDocs = res.deletedDocs;
    } else {
      if (scope === 'pos_orders_bills')
        deletedDocs = db.orders.length + db.bills.length + db.barSales.length + db.kitchenBonos.length;
      else if (scope === 'transactions')
        deletedDocs =
          db.transactions.length +
          db.cashierHandovers.length +
          db.financeSubmissions.length +
          db.dayLocks.length;
      else if (scope === 'audit_logs') deletedDocs = db.auditLogs.length;
      else if (scope === 'staff_payroll')
        deletedDocs = db.employees.length + db.loans.length + db.payrollRuns.length;
      else if (scope === 'movements_requisitions')
        deletedDocs =
          db.movements.length +
          db.requisitions.length +
          db.storePurchases.length +
          db.storeReconciliations.length +
          db.bottleReturns.length;
      else if (scope === 'inventory_all')
        deletedDocs =
          db.inventory.length +
          db.movements.length +
          db.requisitions.length +
          db.storePurchases.length +
          db.storeReconciliations.length +
          db.bottleReturns.length;
      else
        deletedDocs =
          db.orders.length +
          db.bills.length +
          db.barSales.length +
          db.kitchenBonos.length +
          db.storePurchases.length +
          db.storeReconciliations.length +
          db.bottleReturns.length +
          db.cashierHandovers.length +
          db.financeSubmissions.length +
          db.dayLocks.length +
          db.inventory.length +
          db.movements.length +
          db.requisitions.length +
          db.employees.length +
          db.loans.length +
          db.payrollRuns.length +
          db.transactions.length +
          db.auditLogs.length;
    }

    setDb((prev) => {
      if (scope === 'pos_orders_bills') {
        return { ...prev, tables: [], orders: [], bills: [], barSales: [], kitchenBonos: [] };
      }
      if (scope === 'transactions') {
        return {
          ...prev,
          transactions: [],
          cashierHandovers: [],
          financeSubmissions: [],
          dayLocks: [],
        };
      }
      if (scope === 'audit_logs') {
        return { ...prev, auditLogs: [] };
      }
      if (scope === 'staff_payroll') {
        return { ...prev, employees: [], loans: [], payrollRuns: [] };
      }
      if (scope === 'movements_requisitions') {
        const today = getTodayISO();
        const nowIso = new Date().toISOString();
        return {
          ...prev,
          movements: [],
          requisitions: [],
          storePurchases: [],
          storeReconciliations: [],
          bottleReturns: [],
          inventory: prev.inventory.map((item) => ({
            ...item,
            quantity: 0,
            kitchenQty: 0,
            barQty: 0,
            jebenaQty: 0,
            wacCost: 0,
            layers: [],
            lastUpdated: today,
            storeUpdatedAt: nowIso,
            kitchenUpdatedAt: nowIso,
            barUpdatedAt: nowIso,
            jebenaUpdatedAt: nowIso,
          })),
        };
      }
      if (scope === 'inventory_all') {
        return {
          ...prev,
          catalogHydrated: false,
          inventory: [],
          movements: [],
          requisitions: [],
          storePurchases: [],
          storeReconciliations: [],
          bottleReturns: [],
        };
      }
      return {
        ...prev,
        catalogHydrated: false,
        tables: [],
        orders: [],
        bills: [],
        barSales: [],
        kitchenBonos: [],
        storePurchases: [],
        storeReconciliations: [],
        bottleReturns: [],
        cashierHandovers: [],
        financeSubmissions: [],
        dayLocks: [],
        inventory: [],
        movements: [],
        requisitions: [],
        employees: [],
        loans: [],
        payrollRuns: [],
        transactions: [],
        auditLogs: [],
      };
    });

    return { deletedDocs };
  };

  return (
    <HotelContext.Provider
      value={{
        db,
        firebaseUser,
        authToken,
        isPasswordSession,
        requiresPasswordChange,
        needsAdminSetup,
        authReady,
        workspaceLoading: Boolean(
          (firebaseUser && !workspaceReady && !authError) ||
            (isPasswordSession && !workspaceReady && !authError)
        ),
        authError,
        retryWorkspaceConnection,
        refreshWorkspaceState,
  loginWithPassword,
  changePassword,
  signInWithGoogle,
        setupAdminPassword,
        verifyManagerOverride,
        isAdminUser,
        isAdminAccount,
        isTerminalRoleLocked,
        signOutUser,
        language: prefs.language,
        setLanguage,
        t: TRANSLATIONS[prefs.language],
        calendarMode: prefs.calendarMode,
        setCalendarMode,
        activeUser,
        setActiveUserId,
        signInWithStaffPin,
        clearTerminalRoleLock,
        permissions,
        activeModule,
        setActiveModule,
        headerTasks,
        activeTaskId,
        setActiveTaskId,
        registerHeaderTasks,
        quickActionModal,
        setQuickActionModal,
        addInventoryItem,
        updateInventoryPricing,
        archiveInventoryItem,
        updateFixedAsset,
        recordStockIn,
        recordStockOut,
        recordWastage,
        createRequisition,
        fulfillRequisition,
        rejectRequisition,
        reloadCatalogFromCsv,
        placeTableOrder,
        updateOrderItemStatus,
        requestTableBill,
        voidOrderItem,
        applyBillDiscount,
        settleTableBill,
        upsertMenuItem,
        toggleMenuAvailability,
        markMenuUnavailableToday,
        isDateLocked,
        createStorePurchase,
        receiveStorePurchase,
        submitStoreReconciliation,
        confirmStoreReconciliation,
        confirmRequisitionReceipt,
        recordBarSale,
        syncBarBonoCashier,
        handoverBarBonosToCashier,
        authorizeBarBonoHandover,
        voidBarSale,
        recordKitchenBono,
        syncKitchenBonoCashier,
        voidKitchenBono,
        submitCashierHandover,
        receiveCashierHandover,
        createBonoAllocation,
        acceptBonoAllocation,
        issueWaiterBonos,
        settleWaiterBonos,
        replenishWaiterBonos,
        rolloverWaiterBonos,
        acceptCarryoverRollover,
        recordDropBoxCount,
        recordJebenaBatch,
        recordBonoException,
        submitFinanceToOwner,
        acknowledgeFinanceSubmission,
        approvePayrollRun,
        recordBottleReturn,
        confirmBottleReturn,
        updateBottleReturnProgress,
        settleCreditTransaction,
        unlockDay,
        addEmployee,
        updateEmployeeStatus,
        deleteEmployee,
        addStaffLoan,
        recordLoanRepayment,
        finalizePayrollRun,
        addTransaction,
        updateTransactionStatus,
        deleteTransaction,
        addSystemUser,
        updateSystemUser,
        deleteSystemUser,
        onboardStaffMember,
        purgeNonOwnerStaff,
        updateUserRole,
        saveRolePermissionConfig,
        restoreBackup,
        wipeTestData,
      }}
    >
      {children}
    </HotelContext.Provider>
  );
};

export function useHotel(): HotelContextValue {
  const ctx = useContext(HotelContext);
  if (!ctx) throw new Error('useHotel must be used inside HotelProvider');
  return ctx;
}
