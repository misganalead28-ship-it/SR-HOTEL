import { User } from 'firebase/auth';
import {
  collection,
  CollectionReference,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  WriteBatch,
} from 'firebase/firestore';
import { createSeedDatabase } from '../data/seedData';
import {
  db,
  ensureFirestoreNetwork,
  handleFirestoreError,
  isBootstrappedAdminEmail,
  isTransientFirestoreError,
  OperationType,
} from '../firebase';
import {
  AuditLogEntry,
  BarSale,
  BonoHandoverEntry,
  BottleReturnEntry,
  CashierHandover,
  DayLock,
  DiningTable,
  Employee,
  FinanceOwnerSubmission,
  FinancialTransaction,
  HotelDatabase,
  InventoryItem,
  JebenaBatchEntry,
  KitchenBonoOrder,
  MenuItem,
  PayrollRun,
  PosBill,
  PosOrder,
  RolePermissionConfig,
  StaffLoan,
  StockMovement,
  StockRequisition,
  StorePurchase,
  StoreReconciliation,
  SystemUser,
  UserGrant,
  UserRole,
} from '../types/hotel';
import {
  isExcludedCatalogItem,
  isExcludedMenuItem,
  loadHotelCatalogFromCsvs,
} from './catalogLoader';

// Length limits mirrored from firebase-blueprint.json and firestore.rules
export const LIMITS = {
  ID: 128,
  USERNAME: 60,
  NAME: 120,
  ITEM_NAME: 160,
  LONG_NAME: 200,
  EMAIL: 160,
  PHONE: 40,
  PIN: 20,
  SKU: 40,
  DATE: 20,
  UNIT: 80,
  SUBCAT: 120,
  DESC: 300,
  NOTES: 400,
  SUMMARY: 500,
  REASON: 250,
  LAYERS: 50,
  PAYROLL_LINES: 200,
  RECIPE: 30,
  ORDER_ITEMS: 100,
};

export type TestWipeScope =
  | 'pos_orders_bills'
  | 'transactions'
  | 'movements_requisitions'
  | 'inventory_all'
  | 'staff_payroll'
  | 'audit_logs'
  | 'all_test_data';

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, LIMITS.ID);
  return cleaned || `id-${Date.now()}`;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase().slice(0, LIMITS.EMAIL);
}

export function isValidEmailFormat(raw: string): boolean {
  const cleaned = normalizeEmail(raw);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned);
}

function clip(val: string | null | undefined, max: number, fallback = ''): string {
  const s = (val ?? fallback).trim();
  return s.length > max ? s.slice(0, max) : s;
}

export function getMetaDocId(): string {
  return 'workspace';
}

export function getSystemUserDocId(baseId: string, workspaceOwnerUid: string): string {
  void workspaceOwnerUid;
  return sanitizeId(baseId);
}

export function buildScopedQuery(colName: string, workspaceOwnerUid: string) {
  const colRef: CollectionReference<DocumentData> = collection(db, colName);
  return query(colRef, where('ownerUid', '==', sanitizeId(workspaceOwnerUid)));
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

export function toSystemUserPayload(u: SystemUser, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(u.id),
    ownerUid: sanitizeId(ownerUid),
    ...(u.username ? { username: clip(u.username, LIMITS.USERNAME) } : {}),
    name: clip(u.name, LIMITS.NAME, 'Staff Member'),
    amharicName: clip(u.amharicName, LIMITS.NAME, u.name),
    email: normalizeEmail(u.email) || 'staff@sidamarediethotel.et',
    phone: clip(u.phone, LIMITS.PHONE, ''),
    role: u.role,
    ...(u.pinCode !== undefined ? { pinCode: clip(u.pinCode, LIMITS.PIN, '') } : {}),
    ...(typeof u.mustChangePassword === 'boolean'
      ? { mustChangePassword: u.mustChangePassword }
      : {}),
    active: Boolean(u.active),
    ...(Array.isArray(u.customModules) ? { customModules: u.customModules.slice(0, 10) } : {}),
    ...(u.customPermissions ? { customPermissions: u.customPermissions } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toRolePermissionPayload(
  rp: RolePermissionConfig,
  ownerUid: string,
  includeVerifier = false
) {
  return stripUndefined({
    id: sanitizeId(rp.role),
    ownerUid: sanitizeId(ownerUid),
    role: rp.role,
    label: clip(rp.label, LIMITS.NAME, rp.role),
    amharicLabel: clip(rp.amharicLabel, LIMITS.NAME, rp.label),
    active: Boolean(rp.active),
    modules: Array.isArray(rp.modules) ? rp.modules.slice(0, 10) : [],
    capabilities: rp.capabilities ?? {},
    ...(includeVerifier && rp.passwordHash
      ? { passwordHash: rp.passwordHash }
      : includeVerifier && rp.passwordCustomized === false
      ? { passwordHash: '' }
      : {}),
    passwordCustomized: Boolean(rp.passwordCustomized),
    ...(rp.updatedBy ? { updatedBy: clip(rp.updatedBy, LIMITS.NAME) } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toJebenaBatchPayload(
  batch: JebenaBatchEntry,
  ownerUid: string,
  isCreate = true
) {
  return stripUndefined({
    id: sanitizeId(batch.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(batch.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    batchCount: Math.max(1, Math.floor(Number(batch.batchCount) || 1)),
    ...(typeof batch.cupsEstimated === 'number'
      ? { cupsEstimated: Math.max(0, Math.floor(batch.cupsEstimated)) }
      : {}),
    ...(typeof batch.coffeeKgUsed === 'number'
      ? { coffeeKgUsed: Math.max(0, Number(batch.coffeeKgUsed)) }
      : {}),
    ...(batch.notes ? { notes: clip(batch.notes, LIMITS.NOTES) } : {}),
    recordedBy: clip(batch.recordedBy, LIMITS.NAME, 'Jebena Staff'),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toUserGrantPayload(grant: UserGrant, isCreate = true) {
  const emailLower = normalizeEmail(grant.email);
  return stripUndefined({
    id: emailLower,
    email: emailLower,
    name: clip(grant.name, LIMITS.NAME, 'Hotel Staff'),
    role: grant.role,
    active: Boolean(grant.active),
    workspaceOwnerUid: sanitizeId(grant.workspaceOwnerUid),
    grantedByUid: sanitizeId(grant.grantedByUid),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toInventoryPayload(item: InventoryItem, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(item.id),
    ownerUid: sanitizeId(ownerUid),
    ...(item.archivedAt ? { archivedAt: item.archivedAt } : {}),
    sku: clip(item.sku, LIMITS.SKU, 'SKU-001'),
    name: clip(item.name, LIMITS.ITEM_NAME, 'Item'),
    amharicName: clip(item.amharicName, LIMITS.ITEM_NAME, item.name),
    category: item.category,
    ...(item.subCategory ? { subCategory: clip(item.subCategory, LIMITS.SUBCAT) } : {}),
    ...(item.brandOrLocation ? { brandOrLocation: clip(item.brandOrLocation, LIMITS.SUBCAT) } : {}),
    unit: clip(item.unit, LIMITS.UNIT, 'Unit'),
    ...(item.stockInUnit ? { stockInUnit: clip(item.stockInUnit, LIMITS.UNIT) } : {}),
    ...(item.lifespan ? { lifespan: clip(item.lifespan, 60) } : {}),
    ...(item.assetStatus ? { assetStatus: clip(item.assetStatus, 60) } : {}),
    quantity: Math.max(0, Number(item.quantity) || 0),
    kitchenQty: Math.max(0, Number(item.kitchenQty) || 0),
    barQty: Math.max(0, Number(item.barQty) || 0),
    jebenaQty: Math.max(0, Number(item.jebenaQty) || 0),
    minThreshold: Math.max(0, Number(item.minThreshold) || 0),
    wacCost: Math.max(0, Number(item.wacCost) || 0),
    layers: (item.layers ?? []).slice(-LIMITS.LAYERS),
    lastUpdated: clip(item.lastUpdated, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toMovementPayload(m: StockMovement, ownerUid: string) {
  return stripUndefined({
    id: sanitizeId(m.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(m.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    type: m.type,
    itemId: sanitizeId(m.itemId),
    itemName: clip(m.itemName, LIMITS.LONG_NAME, 'Item'),
    unit: clip(m.unit, LIMITS.UNIT, 'Unit'),
    quantity: Math.max(0.01, Number(m.quantity) || 0.01),
    unitPrice: Math.max(0, Number(m.unitPrice) || 0),
    totalValue: Math.max(0, Number(m.totalValue) || 0),
    ...(m.supplierName ? { supplierName: clip(m.supplierName, LIMITS.ITEM_NAME) } : {}),
    ...(m.invoiceNumber ? { invoiceNumber: clip(m.invoiceNumber, 80) } : {}),
    ...(m.expiryDate ? { expiryDate: clip(m.expiryDate, LIMITS.DATE) } : {}),
    ...(m.department ? { department: clip(m.department, 60) } : {}),
    ...(m.staffName ? { staffName: clip(m.staffName, LIMITS.NAME) } : {}),
    ...(m.wastageReason ? { wastageReason: clip(m.wastageReason, LIMITS.LONG_NAME) } : {}),
    ...(m.notes ? { notes: clip(m.notes, LIMITS.NOTES) } : {}),
    recordedBy: clip(m.recordedBy, LIMITS.NAME, 'System'),
    createdAt: serverTimestamp(),
  });
}

export function toRequisitionPayload(r: StockRequisition, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(r.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(r.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    itemId: sanitizeId(r.itemId),
    itemName: clip(r.itemName, LIMITS.LONG_NAME, 'Item'),
    unit: clip(r.unit, LIMITS.UNIT, 'Unit'),
    quantity: Math.max(0.01, Number(r.quantity) || 0.01),
    estimatedValue: Math.max(0, Number(r.estimatedValue) || 0),
    department: r.department,
    ...(r.requestTarget ? { requestTarget: r.requestTarget } : {}),
    requestedBy: clip(r.requestedBy, LIMITS.NAME, 'Staff'),
    requestedRole: r.requestedRole,
    ...(r.notes ? { notes: clip(r.notes, LIMITS.NOTES) } : {}),
    status: r.status,
    ...(r.handledBy ? { handledBy: clip(r.handledBy, LIMITS.NAME) } : {}),
    ...(r.handledDate ? { handledDate: clip(r.handledDate, LIMITS.DATE) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toDiningTablePayload(t: DiningTable, ownerUid: string) {
  return stripUndefined({
    id: sanitizeId(t.id),
    ownerUid: sanitizeId(ownerUid),
    code: clip(t.code, 20, 'T-01'),
    name: clip(t.name, 80, 'Table'),
    amharicName: clip(t.amharicName, 80, t.name),
    area: t.area,
    seats: Math.min(30, Math.max(1, Number(t.seats) || 4)),
    status: t.status,
    ...(t.activeBillId ? { activeBillId: sanitizeId(t.activeBillId) } : {}),
    ...(t.waiterName ? { waiterName: clip(t.waiterName, LIMITS.NAME) } : {}),
    ...(t.occupiedSince ? { occupiedSince: clip(t.occupiedSince, 40) } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toMenuItemPayload(item: MenuItem, ownerUid: string) {
  return stripUndefined({
    id: sanitizeId(item.id),
    ownerUid: sanitizeId(ownerUid),
    code: clip(item.code, LIMITS.SKU, 'MNU-01'),
    name: clip(item.name, LIMITS.ITEM_NAME, 'Menu Item'),
    amharicName: clip(item.amharicName, LIMITS.ITEM_NAME, item.name),
    category: clip(item.category, 80, 'Non-Fasting & Meat Dishes'),
    station: item.station === 'bar' ? 'bar' : item.station === 'jebena_buna' ? 'jebena_buna' : 'kitchen',
    price: Math.max(0.01, Number(item.price) || 1),
    available: Boolean(item.available),
    ...(item.unavailableDate ? { unavailableDate: clip(item.unavailableDate, LIMITS.DATE) } : {}),
    recipe: (item.recipe ?? []).slice(0, LIMITS.RECIPE).map((r) => ({
      inventoryItemId: sanitizeId(r.inventoryItemId),
      quantityPerUnit: Math.max(0.001, Number(r.quantityPerUnit) || 0.001),
    })),
    updatedAt: serverTimestamp(),
  });
}

export function toPosOrderPayload(order: PosOrder, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(order.id),
    ownerUid: sanitizeId(ownerUid),
    billId: sanitizeId(order.billId),
    tableId: sanitizeId(order.tableId),
    tableName: clip(order.tableName, 80, 'Table'),
    waiterName: clip(order.waiterName, LIMITS.NAME, 'Waiter'),
    items: (order.items ?? []).slice(0, LIMITS.ORDER_ITEMS).map((it) =>
      stripUndefined({
        id: sanitizeId(it.id),
        menuItemId: sanitizeId(it.menuItemId),
        code: clip(it.code, LIMITS.SKU, 'MNU'),
        name: clip(it.name, LIMITS.ITEM_NAME, 'Item'),
        amharicName: clip(it.amharicName, LIMITS.ITEM_NAME, it.name),
        station: it.station === 'bar' ? 'bar' : it.station === 'jebena_buna' ? 'jebena_buna' : 'kitchen',
        quantity: Math.max(1, Number(it.quantity) || 1),
        unitPrice: Math.max(0, Number(it.unitPrice) || 0),
        ...(it.notes ? { notes: clip(it.notes, 200) } : {}),
        status: it.status,
        ...(it.voidReason ? { voidReason: clip(it.voidReason, LIMITS.REASON) } : {}),
        ...(it.voidedBy ? { voidedBy: clip(it.voidedBy, LIMITS.NAME) } : {}),
      })
    ),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toPosBillPayload(bill: PosBill, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(bill.id),
    ownerUid: sanitizeId(ownerUid),
    billNumber: clip(bill.billNumber, 40, `BILL-${Date.now().toString().slice(-4)}`),
    tableId: sanitizeId(bill.tableId),
    tableName: clip(bill.tableName, 80, 'Table'),
    waiterName: clip(bill.waiterName, LIMITS.NAME, 'Waiter'),
    status: bill.status,
    subtotal: Math.max(0, Number(bill.subtotal) || 0),
    discountAmount: Math.max(0, Number(bill.discountAmount) || 0),
    ...(bill.discountReason ? { discountReason: clip(bill.discountReason, LIMITS.REASON) } : {}),
    ...(bill.approvedBy ? { approvedBy: clip(bill.approvedBy, LIMITS.NAME) } : {}),
    totalAmount: Math.max(0, Number(bill.totalAmount) || 0),
    ...(bill.paymentMethod ? { paymentMethod: bill.paymentMethod } : {}),
    ...(bill.paidAt ? { paidAt: clip(bill.paidAt, 40) } : {}),
    ...(bill.cashierName ? { cashierName: clip(bill.cashierName, LIMITS.NAME) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toEmployeePayload(e: Employee, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(e.id),
    ownerUid: sanitizeId(ownerUid),
    employeeCode: clip(e.employeeCode, LIMITS.SKU, 'SRH-001'),
    name: clip(e.name, LIMITS.NAME, 'Employee'),
    amharicName: clip(e.amharicName, LIMITS.NAME, e.name),
    roleTitle: clip(e.roleTitle, LIMITS.NAME, 'Staff'),
    department: e.department,
    basicSalary: Math.max(0, Number(e.basicSalary) || 0),
    transportAllowance: Math.max(0, Number(e.transportAllowance) || 0),
    positionAllowance: Math.max(0, Number(e.positionAllowance) || 0),
    bankOrTelebirr: clip(e.bankOrTelebirr, LIMITS.ITEM_NAME, ''),
    hireDate: clip(e.hireDate, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    status: e.status,
    ...(typeof e.pensionExempt === 'boolean' ? { pensionExempt: e.pensionExempt } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toLoanPayload(l: StaffLoan, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(l.id),
    ownerUid: sanitizeId(ownerUid),
    employeeId: sanitizeId(l.employeeId),
    employeeName: clip(l.employeeName, LIMITS.NAME, 'Employee'),
    type: l.type,
    principalAmount: Math.max(0.01, Number(l.principalAmount) || 0.01),
    monthlyInstallment: Math.max(0, Number(l.monthlyInstallment) || 0),
    remainingBalance: Math.max(0, Number(l.remainingBalance) || 0),
    issuedDate: clip(l.issuedDate, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    reason: clip(l.reason, LIMITS.REASON, 'Staff advance'),
    status: l.status,
    installmentsPaid: Math.max(0, Number(l.installmentsPaid) || 0),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toPayrollRunPayload(r: PayrollRun, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(r.id),
    ownerUid: sanitizeId(ownerUid),
    monthKey: clip(r.monthKey, LIMITS.DATE, '2026-01'),
    monthLabel: clip(r.monthLabel, LIMITS.PHONE, r.monthKey),
    processedDate: clip(r.processedDate, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    processedBy: clip(r.processedBy, LIMITS.NAME, 'Finance'),
    totalGross: Math.max(0, Number(r.totalGross) || 0),
    totalTax: Math.max(0, Number(r.totalTax) || 0),
    totalEmployeePension: Math.max(0, Number(r.totalEmployeePension) || 0),
    totalEmployerPension: Math.max(0, Number(r.totalEmployerPension) || 0),
    totalLoanDeductions: Math.max(0, Number(r.totalLoanDeductions) || 0),
    totalNetPay: Math.max(0, Number(r.totalNetPay) || 0),
    approvalStatus: r.approvalStatus ?? 'Pending Owner Approval',
    ...(r.approvedBy ? { approvedBy: clip(r.approvedBy, LIMITS.NAME) } : {}),
    ...(r.approvedDate ? { approvedDate: clip(r.approvedDate, LIMITS.DATE) } : {}),
    lines: (r.lines ?? []).slice(0, LIMITS.PAYROLL_LINES),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toStorePurchasePayload(p: StorePurchase, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(p.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(p.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    itemId: sanitizeId(p.itemId),
    itemName: clip(p.itemName, LIMITS.LONG_NAME, 'Item'),
    unit: clip(p.unit, LIMITS.UNIT, 'Unit'),
    quantity: Math.max(0.01, Number(p.quantity) || 0.01),
    unitCost: Math.max(0, Number(p.unitCost) || 0),
    totalCost: Math.max(0, Number(p.totalCost) || 0),
    supplierName: clip(p.supplierName, LIMITS.ITEM_NAME, 'Local Market'),
    ...(p.invoiceNumber ? { invoiceNumber: clip(p.invoiceNumber, 80) } : {}),
    recordedBy: clip(p.recordedBy, LIMITS.NAME, 'Owner'),
    status: p.status,
    ...(p.receivedBy ? { receivedBy: clip(p.receivedBy, LIMITS.NAME) } : {}),
    ...(p.receivedDate ? { receivedDate: clip(p.receivedDate, LIMITS.DATE) } : {}),
    ...(p.notes ? { notes: clip(p.notes, LIMITS.NOTES) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toStoreReconciliationPayload(
  r: StoreReconciliation,
  ownerUid: string,
  isCreate = true
) {
  return stripUndefined({
    id: sanitizeId(r.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(r.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    periodLabel: clip(r.periodLabel, LIMITS.NAME, 'Daily Reconciliation'),
    totalStockInValue: Math.max(0, Number(r.totalStockInValue) || 0),
    totalStockOutValue: Math.max(0, Number(r.totalStockOutValue) || 0),
    remainingStoreValue: Math.max(0, Number(r.remainingStoreValue) || 0),
    ...(typeof r.physicalStockValue === 'number'
      ? { physicalStockValue: Math.max(0, Number(r.physicalStockValue) || 0) }
      : {}),
    ...(typeof r.varianceAmount === 'number'
      ? { varianceAmount: Number(r.varianceAmount) || 0 }
      : {}),
    ...(r.varianceNote ? { varianceNote: clip(r.varianceNote, LIMITS.NOTES) } : {}),
    submittedBy: clip(r.submittedBy, LIMITS.NAME, 'Storekeeper'),
    submittedRole: r.submittedRole,
    status: r.status,
    ...(r.confirmedBy ? { confirmedBy: clip(r.confirmedBy, LIMITS.NAME) } : {}),
    ...(r.confirmedDate ? { confirmedDate: clip(r.confirmedDate, LIMITS.DATE) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toBarSalePayload(s: BarSale, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(s.id),
    ownerUid: sanitizeId(ownerUid),
    ...(s.bonoNumber ? { bonoNumber: clip(s.bonoNumber, 40) } : {}),
    date: clip(s.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    menuItemId: sanitizeId(s.menuItemId),
    itemName: clip(s.itemName, LIMITS.LONG_NAME, 'Beverage'),
    ...(s.inventoryItemId ? { inventoryItemId: sanitizeId(s.inventoryItemId) } : {}),
    ...(s.waiterId ? { waiterId: sanitizeId(s.waiterId) } : {}),
    ...(s.waiterName ? { waiterName: clip(s.waiterName, LIMITS.NAME) } : {}),
    quantity: Math.max(0.01, Number(s.quantity) || 1),
    unitPrice: Math.max(0, Number(s.unitPrice) || 0),
    totalAmount: Math.max(0, Number(s.totalAmount) || 0),
    paymentMethod: s.paymentMethod,
    ...(typeof s.isCredit === 'boolean' ? { isCredit: s.isCredit } : {}),
    ...(s.creditParty ? { creditParty: clip(s.creditParty, LIMITS.NAME) } : {}),
    ...(typeof s.creditSettled === 'boolean' ? { creditSettled: s.creditSettled } : {}),
    ...(s.cashierStatus ? { cashierStatus: s.cashierStatus } : {}),
    ...(typeof s.handedOverToCashier === 'boolean' ? { handedOverToCashier: s.handedOverToCashier } : {}),
    ...(s.handedOverAt ? { handedOverAt: clip(s.handedOverAt, 40) } : {}),
    ...(s.handedOverBy ? { handedOverBy: clip(s.handedOverBy, LIMITS.NAME) } : {}),
    ...(s.handoverId ? { handoverId: sanitizeId(s.handoverId) } : {}),
    ...(s.syncedBy ? { syncedBy: clip(s.syncedBy, LIMITS.NAME) } : {}),
    ...(s.syncedAt ? { syncedAt: clip(s.syncedAt, 40) } : {}),
    ...(typeof s.voided === 'boolean' ? { voided: s.voided } : {}),
    ...(s.voidReason ? { voidReason: clip(s.voidReason, LIMITS.REASON) } : {}),
    ...(s.voidedBy ? { voidedBy: clip(s.voidedBy, LIMITS.NAME) } : {}),
    ...(s.voidedAt ? { voidedAt: clip(s.voidedAt, 40) } : {}),
    ...(s.transactionId ? { transactionId: sanitizeId(s.transactionId) } : {}),
    recordedBy: clip(s.recordedBy, LIMITS.NAME, 'Bar Staff'),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toKitchenBonoPayload(k: KitchenBonoOrder, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(k.id),
    ownerUid: sanitizeId(ownerUid),
    bonoNumber: clip(k.bonoNumber, 40, `BN-${Date.now().toString().slice(-4)}`),
    ...(k.ticketType ? { ticketType: k.ticketType } : {}),
    date: clip(k.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    menuItemId: sanitizeId(k.menuItemId),
    dishName: clip(k.dishName, LIMITS.LONG_NAME, 'Dish'),
    quantity: Math.max(0.01, Number(k.quantity) || 1),
    unitPrice: Math.max(0, Number(k.unitPrice) || 0),
    totalAmount: Math.max(0, Number(k.totalAmount) || 0),
    ...(k.paymentMethod ? { paymentMethod: k.paymentMethod } : {}),
    ...(typeof k.isCredit === 'boolean' ? { isCredit: k.isCredit } : {}),
    ...(k.creditParty ? { creditParty: clip(k.creditParty, LIMITS.NAME) } : {}),
    ...(typeof k.creditSettled === 'boolean' ? { creditSettled: k.creditSettled } : {}),
    recordedBy: clip(k.recordedBy, LIMITS.NAME, 'Kitchen'),
    cashierStatus: k.cashierStatus,
    ...(k.syncedBy ? { syncedBy: clip(k.syncedBy, LIMITS.NAME) } : {}),
    ...(k.syncedAt ? { syncedAt: clip(k.syncedAt, 40) } : {}),
    ...(typeof k.voided === 'boolean' ? { voided: k.voided } : {}),
    ...(k.voidReason ? { voidReason: clip(k.voidReason, LIMITS.REASON) } : {}),
    ...(k.voidedBy ? { voidedBy: clip(k.voidedBy, LIMITS.NAME) } : {}),
    ...(k.voidedAt ? { voidedAt: clip(k.voidedAt, 40) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toBonoHandoverPayload(entry: BonoHandoverEntry, ownerUid: string, isCreate = true) {
  const sanitizedDenoms = Array.isArray(entry.denominations)
    ? entry.denominations.slice(0, 30).map((line) =>
        stripUndefined({
          bonoValue: Math.max(0, Number(line.bonoValue) || 0),
          quantity: Math.max(0, Math.floor(Number(line.quantity) || 0)),
          returnedUnusedQuantity:
            typeof line.returnedUnusedQuantity === 'number'
              ? Math.max(0, Math.floor(line.returnedUnusedQuantity))
              : undefined,
          usedBonos:
            typeof line.usedBonos === 'number'
              ? Math.max(0, Math.floor(line.usedBonos))
              : undefined,
          expectedCash:
            typeof line.expectedCash === 'number' ? line.expectedCash : undefined,
        })
      )
    : undefined;

  return stripUndefined({
    id: sanitizeId(entry.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(entry.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    eventType: entry.eventType,
    status: entry.status,
    cashierId: sanitizeId(entry.cashierId),
    cashierName: clip(entry.cashierName, LIMITS.NAME, 'Cashier'),
    cashierEmail: entry.cashierEmail ? normalizeEmail(entry.cashierEmail) : undefined,
    waiterId: entry.waiterId ? sanitizeId(entry.waiterId) : undefined,
    waiterName: entry.waiterName ? clip(entry.waiterName, LIMITS.NAME) : undefined,
    targetWaiterId: entry.targetWaiterId ? sanitizeId(entry.targetWaiterId) : undefined,
    targetWaiterName: entry.targetWaiterName ? clip(entry.targetWaiterName, LIMITS.NAME) : undefined,
    bonoQuantity: Math.max(0, Math.floor(Number(entry.bonoQuantity) || 0)),
    bonoValue: Math.max(0, Number(entry.bonoValue) || 0),
    denominations: sanitizedDenoms && sanitizedDenoms.length > 0 ? sanitizedDenoms : undefined,
    ...(entry.sourceSaleIds
      ? { sourceSaleIds: entry.sourceSaleIds.slice(0, 400).map(sanitizeId) }
      : {}),
    ...(entry.sourceHandoverAllocations
      ? {
          sourceHandoverAllocations: entry.sourceHandoverAllocations.slice(0, 60).map((allocation) => ({
            handoverId: sanitizeId(allocation.handoverId),
            amount: Math.max(0, Number(allocation.amount) || 0),
          })),
        }
      : {}),
    ...(typeof entry.availableCash === 'number'
      ? { availableCash: Math.max(0, Number(entry.availableCash) || 0) }
      : {}),
    ...(entry.stockDeductions
      ? {
          stockDeductions: entry.stockDeductions.slice(0, 60).map((line) => ({
            itemId: sanitizeId(line.itemId),
            itemName: clip(line.itemName, LIMITS.LONG_NAME, 'Bar stock item'),
            unit: clip(line.unit, 40, 'Unit'),
            quantity: Math.max(0, Number(line.quantity) || 0),
            totalValue: Math.max(0, Number(line.totalValue) || 0),
          })),
        }
      : {}),
    startingCash: typeof entry.startingCash === 'number' ? Math.max(0, entry.startingCash) : undefined,
    returnedUnusedQuantity:
      typeof entry.returnedUnusedQuantity === 'number' ? Math.max(0, entry.returnedUnusedQuantity) : undefined,
    usedBonos: typeof entry.usedBonos === 'number' ? Math.max(0, entry.usedBonos) : undefined,
    expectedCash: typeof entry.expectedCash === 'number' ? entry.expectedCash : undefined,
    collectedCash: typeof entry.collectedCash === 'number' ? Math.max(0, entry.collectedCash) : undefined,
    variance: typeof entry.variance === 'number' ? entry.variance : undefined,
    varianceReason: entry.varianceReason,
    paymentMethod: entry.paymentMethod,
    creditParty: entry.creditParty ? clip(entry.creditParty, LIMITS.NAME) : undefined,
    voucherRef: entry.voucherRef ? clip(entry.voucherRef, 80) : undefined,
    station: entry.station,
    exceptionType: entry.exceptionType,
    notes: entry.notes ? clip(entry.notes, LIMITS.NOTES) : undefined,
    remarks: entry.remarks ? clip(entry.remarks, LIMITS.NOTES) : undefined,
    ...(typeof entry.signatureConfirmed === 'boolean'
      ? { signatureConfirmed: entry.signatureConfirmed }
      : {}),
    transactionId: entry.transactionId ? sanitizeId(entry.transactionId) : undefined,
    ...(typeof entry.carryover === 'boolean' ? { carryover: entry.carryover } : {}),
    ...(typeof entry.carryoverAccepted === 'boolean'
      ? { carryoverAccepted: entry.carryoverAccepted }
      : {}),
    ...(typeof entry.highValueAlert === 'boolean'
      ? { highValueAlert: entry.highValueAlert }
      : {}),
    ...(entry.openedBy ? { openedBy: clip(entry.openedBy, LIMITS.NAME) } : {}),
    ...(entry.openedAt ? { openedAt: clip(entry.openedAt, 40) } : {}),
    createdBy: clip(entry.createdBy, LIMITS.NAME, 'Staff'),
    acceptedBy: entry.acceptedBy ? clip(entry.acceptedBy, LIMITS.NAME) : undefined,
    acceptedAt: entry.acceptedAt,
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toCashierHandoverPayload(h: CashierHandover, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(h.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(h.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    totalIncome: Math.max(0, Number(h.totalIncome) || 0),
    totalExpense: Math.max(0, Number(h.totalExpense) || 0),
    netHandoverAmount: Number(h.netHandoverAmount) || 0,
    ...(typeof h.creditTotal === 'number'
      ? { creditTotal: Math.max(0, Number(h.creditTotal) || 0) }
      : {}),
    ...(typeof h.cashDigitalTotal === 'number'
      ? { cashDigitalTotal: Number(h.cashDigitalTotal) || 0 }
      : {}),
    cashierName: clip(h.cashierName, LIMITS.NAME, 'Cashier'),
    ...(h.notes ? { notes: clip(h.notes, LIMITS.NOTES) } : {}),
    ...(typeof h.openBonoCount === 'number'
      ? { openBonoCount: Math.max(0, Math.floor(h.openBonoCount)) }
      : {}),
    ...(h.overrideReason ? { overrideReason: clip(h.overrideReason, LIMITS.NOTES) } : {}),
    ...(h.overrideBy ? { overrideBy: clip(h.overrideBy, LIMITS.NAME) } : {}),
    status: h.status,
    ...(h.receivedBy ? { receivedBy: clip(h.receivedBy, LIMITS.NAME) } : {}),
    ...(h.receivedDate ? { receivedDate: clip(h.receivedDate, LIMITS.DATE) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toFinanceSubmissionPayload(
  f: FinanceOwnerSubmission,
  ownerUid: string,
  isCreate = true
) {
  return stripUndefined({
    id: sanitizeId(f.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(f.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    periodLabel: clip(f.periodLabel, LIMITS.NAME, 'Daily Summary'),
    totalIncome: Math.max(0, Number(f.totalIncome) || 0),
    totalExpense: Math.max(0, Number(f.totalExpense) || 0),
    netBalance: Number(f.netBalance) || 0,
    submittedBy: clip(f.submittedBy, LIMITS.NAME, 'Finance'),
    ...(f.notes ? { notes: clip(f.notes, LIMITS.NOTES) } : {}),
    status: f.status,
    ...(f.acknowledgedBy ? { acknowledgedBy: clip(f.acknowledgedBy, LIMITS.NAME) } : {}),
    ...(f.acknowledgedDate ? { acknowledgedDate: clip(f.acknowledgedDate, LIMITS.DATE) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toBottleReturnPayload(
  b: BottleReturnEntry,
  ownerUid: string,
  isCreate = true
) {
  return stripUndefined({
    id: sanitizeId(b.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(b.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    itemId: sanitizeId(b.itemId),
    itemName: clip(b.itemName, LIMITS.LONG_NAME, 'Bottled Beverage'),
    partyType: b.partyType,
    partyName: clip(b.partyName, LIMITS.NAME, 'Bar Counter'),
    direction: b.direction,
    quantity: Math.max(1, Number(b.quantity) || 1),
    ...(typeof b.returnedQty === 'number'
      ? { returnedQty: Math.max(0, Number(b.returnedQty) || 0) }
      : {}),
    ...(b.returnStatus ? { returnStatus: b.returnStatus } : {}),
    unit: b.unit === 'Crate' ? 'Crate' : 'Bottle',
    ...(b.notes ? { notes: clip(b.notes, LIMITS.NOTES) } : {}),
    recordedBy: clip(b.recordedBy, LIMITS.NAME, 'Staff'),
    status: b.status,
    ...(b.confirmedBy ? { confirmedBy: clip(b.confirmedBy, LIMITS.NAME) } : {}),
    ...(b.confirmedDate ? { confirmedDate: clip(b.confirmedDate, LIMITS.DATE) } : {}),
    ...(b.lastUpdated ? { lastUpdated: clip(b.lastUpdated, LIMITS.DATE) } : {}),
    ...(b.updatedBy ? { updatedBy: clip(b.updatedBy, LIMITS.NAME) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toDayLockPayload(d: DayLock, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(d.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(d.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    locked: Boolean(d.locked),
    lockedBy: clip(d.lockedBy, LIMITS.NAME, 'Finance'),
    lockedAt: clip(d.lockedAt, 40, new Date().toISOString()),
    ...(d.handoverId ? { handoverId: sanitizeId(d.handoverId) } : {}),
    ...(d.unlockedBy ? { unlockedBy: clip(d.unlockedBy, LIMITS.NAME) } : {}),
    ...(d.unlockedAt ? { unlockedAt: clip(d.unlockedAt, 40) } : {}),
    ...(d.unlockReason ? { unlockReason: clip(d.unlockReason, LIMITS.DESC) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toTransactionPayload(tx: FinancialTransaction, ownerUid: string, isCreate = true) {
  return stripUndefined({
    id: sanitizeId(tx.id),
    ownerUid: sanitizeId(ownerUid),
    date: clip(tx.date, LIMITS.DATE, new Date().toISOString().slice(0, 10)),
    type: tx.type,
    category: clip(tx.category, 100, 'Other'),
    description: clip(tx.description, LIMITS.DESC, 'Hotel transaction'),
    amount: Math.max(0.01, Number(tx.amount) || 0.01),
    paymentMethod: tx.paymentMethod,
    referenceNo: clip(tx.referenceNo, 80, `REF-${Date.now().toString().slice(-5)}`),
    status: tx.status,
    ...(typeof tx.isCredit === 'boolean' ? { isCredit: tx.isCredit } : {}),
    ...(tx.creditParty ? { creditParty: clip(tx.creditParty, LIMITS.NAME) } : {}),
    ...(typeof tx.creditSettled === 'boolean' ? { creditSettled: tx.creditSettled } : {}),
    ...(tx.settledDate ? { settledDate: clip(tx.settledDate, LIMITS.DATE) } : {}),
    recordedBy: clip(tx.recordedBy, LIMITS.NAME, 'Staff'),
    ...(tx.approvedBy ? { approvedBy: clip(tx.approvedBy, LIMITS.NAME) } : {}),
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function toAuditPayload(a: AuditLogEntry, ownerUid: string) {
  return stripUndefined({
    id: sanitizeId(a.id),
    ownerUid: sanitizeId(ownerUid),
    timestamp: clip(a.timestamp, 40, new Date().toISOString()),
    userName: clip(a.userName, LIMITS.NAME, 'System'),
    userRole: a.userRole,
    module: a.module,
    action: a.action,
    summary: clip(a.summary, LIMITS.SUMMARY, 'Activity'),
    createdAt: serverTimestamp(),
  });
}

async function withTransientFirestoreRetry<T>(
  fn: () => Promise<T>,
  label: string
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isTransientFirestoreError(err)) throw err;
    console.warn(`Transient Firestore error during ${label}; retrying connection...`, err);
    await ensureFirestoreNetwork();
    await new Promise((resolve) => window.setTimeout(resolve, 450));
    return await fn();
  }
}

async function commitBatchedOps(
  ops: Array<(batch: WriteBatch) => void>,
  pathLabel: string
): Promise<void> {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    slice.forEach((fn) => fn(batch));
    try {
      await batch.commit();
    } catch (err) {
      if (isTransientFirestoreError(err)) {
        console.warn(
          `Firestore write queued offline for ${pathLabel}; will sync once connected.`,
          err
        );
        void ensureFirestoreNetwork();
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, pathLabel);
    }
  }
}

async function deleteCollectionDocs(colNames: string[], workspaceOwnerUid: string): Promise<number> {
  const deleteOps: Array<(batch: WriteBatch) => void> = [];
  for (const c of colNames) {
    try {
      const snap = await getDocs(buildScopedQuery(c, workspaceOwnerUid));
      snap.docs.forEach((d) => {
        deleteOps.push((batch) => batch.delete(d.ref));
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, c);
    }
  }
  if (deleteOps.length > 0) {
    await commitBatchedOps(deleteOps, `delete-${colNames.join(',')}`);
  }
  return deleteOps.length;
}

export async function purgeNonOwnerStaffFromFirestore(
  workspaceOwnerUid: string
): Promise<{ deletedDocs: number }> {
  const uid = sanitizeId(workspaceOwnerUid);
  const ops: Array<(batch: WriteBatch) => void> = [];

  try {
    const usersSnap = await getDocs(buildScopedQuery('system_users', uid));
    for (const d of usersSnap.docs) {
      const role = String(d.data()?.role ?? '');
      if (role !== 'owner') {
        ops.push((batch) => batch.delete(d.ref));
      }
    }
  } catch (err) {
    if (!isTransientFirestoreError(err)) {
      handleFirestoreError(err, OperationType.DELETE, 'system_users');
    }
  }

  try {
    const grantsSnap = await getDocs(
      query(collection(db, 'user_grants'), where('workspaceOwnerUid', '==', uid))
    );
    for (const d of grantsSnap.docs) {
      const role = String(d.data()?.role ?? '');
      const email = String(d.data()?.email ?? d.id ?? '');
      if (role !== 'owner' && !isBootstrappedAdminEmail(email)) {
        ops.push((batch) => batch.delete(d.ref));
      }
    }
  } catch (err) {
    if (!isTransientFirestoreError(err)) {
      handleFirestoreError(err, OperationType.DELETE, 'user_grants');
    }
  }

  const keptEmployeeIds = new Set<string>();
  try {
    const empSnap = await getDocs(buildScopedQuery('employees', uid));
    for (const d of empSnap.docs) {
      const id = String(d.data()?.id ?? d.id);
      const title = String(d.data()?.roleTitle ?? '').trim().toLowerCase();
      if (id !== 'emp-samuel' && title === 'owner') {
        keptEmployeeIds.add(id);
      } else {
        ops.push((batch) => batch.delete(d.ref));
      }
    }
  } catch (err) {
    if (!isTransientFirestoreError(err)) {
      handleFirestoreError(err, OperationType.DELETE, 'employees');
    }
  }

  try {
    const loansSnap = await getDocs(buildScopedQuery('loans', uid));
    for (const d of loansSnap.docs) {
      const empId = String(d.data()?.employeeId ?? '');
      if (d.id === 'loan-seed-1' || !keptEmployeeIds.has(empId)) {
        ops.push((batch) => batch.delete(d.ref));
      }
    }
  } catch {
    // Non-fatal
  }

  try {
    const paySnap = await getDocs(buildScopedQuery('payroll_runs', uid));
    for (const d of paySnap.docs) {
      const lines = Array.isArray(d.data()?.lines)
        ? (d.data()?.lines as Array<{ employeeId?: string }>)
        : [];
      const hasRemovedEmployee = lines.some(
        (l) => l?.employeeId && !keptEmployeeIds.has(String(l.employeeId))
      );
      if (d.id === 'pay-seed-1' || hasRemovedEmployee) {
        ops.push((batch) => batch.delete(d.ref));
      }
    }
  } catch {
    // Non-fatal
  }

  try {
    const rpSnap = await getDocs(buildScopedQuery('role_permissions', uid));
    for (const d of rpSnap.docs) {
      const role = String(d.data()?.role ?? d.id);
      if (role !== 'owner') {
        ops.push((batch) =>
          batch.update(d.ref, {
            passwordCustomized: false,
            passwordHash: '',
            updatedAt: serverTimestamp(),
          })
        );
      }
    }
  } catch {
    // Non-fatal
  }

  if (ops.length > 0) {
    await commitBatchedOps(ops, 'purge-non-owner-staff');
  }
  return { deletedDocs: ops.length };
}

export async function syncUserGrantToFirestore(
  su: SystemUser,
  workspaceOwnerUid: string,
  grantedByUid: string,
  previousEmail?: string
): Promise<void> {
  const emailLower = normalizeEmail(su.email);
  if (!isValidEmailFormat(emailLower)) return;

  if (previousEmail) {
    const prevLower = normalizeEmail(previousEmail);
    if (prevLower && prevLower !== emailLower && !isBootstrappedAdminEmail(prevLower)) {
      try {
        await deleteDoc(doc(db, 'user_grants', prevLower));
      } catch {
        // Ignore if previous email had no grant doc
      }
    }
  }

  const grantRef = doc(db, 'user_grants', emailLower);
  const existing = await getDoc(grantRef);
  const grantModel: UserGrant = {
    id: emailLower,
    email: emailLower,
    name: su.name,
    role: su.role,
    active: Boolean(su.active),
    workspaceOwnerUid: sanitizeId(workspaceOwnerUid),
    grantedByUid: sanitizeId(grantedByUid),
  };

  if (!existing.exists()) {
    await setDoc(grantRef, toUserGrantPayload(grantModel, true));
  } else {
    await updateDoc(grantRef, {
      name: clip(grantModel.name, LIMITS.NAME, 'Hotel Staff'),
      role: grantModel.role,
      active: grantModel.active,
      grantedByUid: grantModel.grantedByUid,
      updatedAt: serverTimestamp(),
    });
  }
}

export async function removeUserGrantFromFirestore(email?: string | null): Promise<void> {
  const emailLower = normalizeEmail(email ?? '');
  if (!isValidEmailFormat(emailLower) || isBootstrappedAdminEmail(emailLower)) return;
  try {
    await deleteDoc(doc(db, 'user_grants', emailLower));
  } catch {
    // Non-fatal if grant doc does not exist
  }
}

export async function wipeTestDataFromFirestore(
  scope: TestWipeScope,
  workspaceOwnerUid: string,
  currentInventory: InventoryItem[],
  _currentTables: DiningTable[] = []
): Promise<{ deletedDocs: number }> {
  const metaId = getMetaDocId();
  let deletedDocs = 0;

  if (scope === 'pos_orders_bills') {
    deletedDocs = await deleteCollectionDocs(
      ['pos_orders', 'pos_bills', 'dining_tables', 'bar_sales', 'kitchen_bonos', 'jebena_batches'],
      workspaceOwnerUid
    );
  } else if (scope === 'transactions') {
    deletedDocs = await deleteCollectionDocs(
      ['transactions', 'cashier_handovers', 'bono_handover_entries', 'finance_submissions', 'day_locks'],
      workspaceOwnerUid
    );
  } else if (scope === 'audit_logs') {
    deletedDocs = await deleteCollectionDocs(['audit_logs'], workspaceOwnerUid);
  } else if (scope === 'staff_payroll') {
    deletedDocs = await deleteCollectionDocs(['loans', 'payroll_runs', 'employees'], workspaceOwnerUid);
  } else if (scope === 'movements_requisitions') {
    deletedDocs = await deleteCollectionDocs(
      ['movements', 'requisitions', 'store_purchases', 'store_reconciliations', 'bottle_returns'],
      workspaceOwnerUid
    );
    if (currentInventory.length > 0) {
      const today = new Date().toISOString().slice(0, 10);
      const resetOps = currentInventory.map((item) => (batch: WriteBatch) =>
        batch.update(doc(db, 'inventory', sanitizeId(item.id)), {
          quantity: 0,
          kitchenQty: 0,
          barQty: 0,
          jebenaQty: 0,
          wacCost: 0,
          layers: [],
          lastUpdated: today,
          updatedAt: serverTimestamp(),
        })
      );
      await commitBatchedOps(resetOps, 'inventory-reset-qty');
    }
  } else if (scope === 'inventory_all') {
    deletedDocs = await deleteCollectionDocs(
      ['movements', 'requisitions', 'store_purchases', 'store_reconciliations', 'bottle_returns', 'inventory'],
      workspaceOwnerUid
    );
    await updateDoc(doc(db, 'hotel_meta', metaId), {
      catalogHydrated: false,
      catalogAutoSeededV1: true,
      updatedAt: serverTimestamp(),
    });
  } else if (scope === 'all_test_data') {
    deletedDocs = await deleteCollectionDocs(
      [
        'pos_orders',
        'pos_bills',
        'dining_tables',
        'bar_sales',
        'kitchen_bonos',
        'jebena_batches',
        'store_purchases',
        'store_reconciliations',
        'bottle_returns',
        'cashier_handovers',
        'bono_handover_entries',
        'finance_submissions',
        'day_locks',
        'movements',
        'requisitions',
        'loans',
        'payroll_runs',
        'transactions',
        'audit_logs',
        'employees',
        'inventory',
      ],
      workspaceOwnerUid
    );
    await updateDoc(doc(db, 'hotel_meta', metaId), {
      catalogHydrated: false,
      catalogAutoSeededV1: true,
      demoPurgedV2: true,
      updatedAt: serverTimestamp(),
    });
  }

  return { deletedDocs };
}

const inFlightWorkspaceInit = new Map<
  string,
  Promise<{ authRole: UserRole; catalogHydrated: boolean; workspaceOwnerUid: string }>
>();

export async function ensureUserProfileAndWorkspace(
  user: User
): Promise<{ authRole: UserRole; catalogHydrated: boolean; workspaceOwnerUid: string }> {
  const existing = inFlightWorkspaceInit.get(user.uid);
  if (existing) {
    return existing;
  }

  const run = runEnsureUserProfileAndWorkspace(user).finally(() => {
    inFlightWorkspaceInit.delete(user.uid);
  });
  inFlightWorkspaceInit.set(user.uid, run);
  return run;
}

async function seedPosMenuIfEmpty(workspaceOwnerUid: string): Promise<void> {
  const seed = createSeedDatabase();
  const menuSnap = await getDocs(buildScopedQuery('menu_items', workspaceOwnerUid));
  if (menuSnap.empty) {
    const cleanMenus = seed.menuItems.filter(
      (m) => !isExcludedMenuItem(m.name, m.amharicName, m.category)
    );
    const menuOps = cleanMenus.map((m) => (batch: WriteBatch) =>
      batch.set(doc(db, 'menu_items', sanitizeId(m.id)), toMenuItemPayload(m, workspaceOwnerUid))
    );
    await commitBatchedOps(menuOps, 'menu_items-seed');
  }
}

async function seedCleanCatalogIfEmpty(
  workspaceOwnerUid: string,
  metaRef: ReturnType<typeof doc>
): Promise<boolean> {
  const invSnap = await getDocs(buildScopedQuery('inventory', workspaceOwnerUid));
  const existingIds = new Set(invSnap.docs.map((d) => d.id));
  const seed = createSeedDatabase();
  const csvItems = await loadHotelCatalogFromCsvs(true);

  const combined: InventoryItem[] = [];
  const seen = new Set<string>();
  for (const item of [...seed.inventory, ...csvItems]) {
    if (isExcludedCatalogItem(item.name, item.subCategory, item.brandOrLocation)) continue;
    const sid = sanitizeId(item.id);
    if (!existingIds.has(sid) && !seen.has(sid)) {
      seen.add(sid);
      combined.push(item);
    }
  }

  if (combined.length > 0) {
    const ops = combined.map((item) => (batch: WriteBatch) =>
      batch.set(
        doc(db, 'inventory', sanitizeId(item.id)),
        toInventoryPayload(item, workspaceOwnerUid, true)
      )
    );
    await commitBatchedOps(ops, 'inventory-auto-catalog-seed');
  }

  await seedPosMenuIfEmpty(workspaceOwnerUid);

  await updateDoc(metaRef, {
    catalogHydrated: true,
    catalogAutoSeededV1: true,
    updatedAt: serverTimestamp(),
  });
  return true;
}

async function runEnsureUserProfileAndWorkspace(
  user: User
): Promise<{ authRole: UserRole; catalogHydrated: boolean; workspaceOwnerUid: string }> {
  if (!user.emailVerified) {
    throw new Error('EMAIL_NOT_VERIFIED');
  }

  const isBootAdmin = isBootstrappedAdminEmail(user.email);
  const emailLower = normalizeEmail(user.email ?? '');

  let assignedRole: UserRole = isBootAdmin ? 'owner' : 'cashier';
  let workspaceOwnerUid = user.uid;

  if (!isBootAdmin) {
    let grantSnap;
    try {
      grantSnap = emailLower
        ? await withTransientFirestoreRetry(
            () => getDoc(doc(db, 'user_grants', emailLower)),
            `user_grants/${emailLower}`
          )
        : null;
    } catch (err) {
      if (isTransientFirestoreError(err)) {
        throw new Error('Could not reach Cloud Firestore backend. Check your connection and retry.');
      }
      handleFirestoreError(err, OperationType.GET, `user_grants/${emailLower}`);
    }

    const grantData = grantSnap?.exists() ? grantSnap.data() : null;
    if (grantData && grantData.active === true) {
      assignedRole = (grantData.role as UserRole) || 'cashier';
      workspaceOwnerUid = String(grantData.workspaceOwnerUid || user.uid);
    } else {
      let isExistingAdminDoc = false;
      try {
        const adminSnap = await withTransientFirestoreRetry(
          () => getDoc(doc(db, 'admins', user.uid)),
          `admins/${user.uid}`
        );
        isExistingAdminDoc = adminSnap.exists();
      } catch {
        isExistingAdminDoc = false;
      }

      if (!isExistingAdminDoc) {
        throw new Error('ACCESS_PENDING_ADMIN');
      }
      assignedRole = 'owner';
      workspaceOwnerUid = user.uid;
    }
  }

  const userDocRef = doc(db, 'users', user.uid);
  try {
    const userSnap = await withTransientFirestoreRetry(
      () => getDoc(userDocRef),
      `users/${user.uid}`
    );
    if (!userSnap.exists()) {
      await setDoc(userDocRef, {
        uid: user.uid,
        displayName: clip(user.displayName || user.email?.split('@')[0], LIMITS.NAME, 'Hotel User'),
        email: clip(user.email, LIMITS.EMAIL, 'user@sidamarediethotel.et'),
        role: assignedRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = userSnap.data();
      if (existingData?.role !== assignedRole) {
        await updateDoc(userDocRef, {
          role: assignedRole,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    if (isTransientFirestoreError(err)) {
      console.warn('User profile sync queued while offline:', err);
      void ensureFirestoreNetwork();
    } else {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
    }
  }

  if (isBootAdmin) {
    const adminRef = doc(db, 'admins', user.uid);
    try {
      const adminSnap = await withTransientFirestoreRetry(
        () => getDoc(adminRef),
        `admins/${user.uid}`
      );
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: user.uid,
          email: clip(user.email, LIMITS.EMAIL, 'misganalead28@gmail.com'),
          grantedBy: 'bootstrap',
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      if (isTransientFirestoreError(err)) {
        console.warn('Admin doc sync queued while offline:', err);
        void ensureFirestoreNetwork();
      } else {
        handleFirestoreError(err, OperationType.WRITE, `admins/${user.uid}`);
      }
    }
  }

  const metaId = getMetaDocId();
  const metaRef = doc(db, 'hotel_meta', metaId);
  let catalogHydrated = false;

  try {
    const metaSnap = await withTransientFirestoreRetry(
      () => getDoc(metaRef),
      `hotel_meta/${metaId}`
    );
    if (!metaSnap.exists()) {
      const cleanSeed = createSeedDatabase();
      await seedDatabaseToFirestore(cleanSeed, workspaceOwnerUid, user.uid, false);
      catalogHydrated = await seedCleanCatalogIfEmpty(workspaceOwnerUid, metaRef);
    } else {
      const metaData = metaSnap.data();
      if (metaData?.ownerUid) {
        workspaceOwnerUid = String(metaData.ownerUid);
      }
      catalogHydrated = Boolean(metaData?.catalogHydrated);

      if (isBootAdmin || assignedRole === 'owner' || assignedRole === 'itadmin') {
        if (!metaData?.demoPurgedV2) {
          await deleteCollectionDocs(
            [
              'movements',
              'requisitions',
              'loans',
              'payroll_runs',
              'transactions',
              'audit_logs',
              'employees',
              'inventory',
              'system_users',
            ],
            workspaceOwnerUid
          );

          const cleanUsers = createSeedDatabase().users;
          const userOps: Array<(batch: WriteBatch) => void> = cleanUsers.map((su) => {
            const sid = getSystemUserDocId(su.id, workspaceOwnerUid);
            return (batch) =>
              batch.set(
                doc(db, 'system_users', sid),
                toSystemUserPayload({ ...su, id: sid }, workspaceOwnerUid, true)
              );
          });
          await commitBatchedOps(userOps, 'system_users-clean-sync');

          await updateDoc(metaRef, {
            catalogHydrated: false,
            demoPurgedV2: true,
            staffPurgedV3: true,
            updatedAt: serverTimestamp(),
          });
          catalogHydrated = await seedCleanCatalogIfEmpty(workspaceOwnerUid, metaRef);
        } else {
          if (!metaData?.catalogAutoSeededV1) {
            catalogHydrated = await seedCleanCatalogIfEmpty(workspaceOwnerUid, metaRef);
          } else {
            await seedPosMenuIfEmpty(workspaceOwnerUid);
          }
          if (!metaData?.staffPurgedV3) {
            await purgeNonOwnerStaffFromFirestore(workspaceOwnerUid);
            await updateDoc(metaRef, {
              staffPurgedV3: true,
              updatedAt: serverTimestamp(),
            });
          }
        }

        // Ensure all system_users with valid emails have active/synced user_grants
        try {
          const usersSnap = await getDocs(buildScopedQuery('system_users', workspaceOwnerUid));
          for (const d of usersSnap.docs) {
            const uData = d.data();
            const suEmail = String(uData.email ?? '');
            if (isValidEmailFormat(suEmail) && !suEmail.endsWith('@sidamarediethotel.et')) {
              await syncUserGrantToFirestore(
                {
                  id: String(uData.id ?? d.id),
                  username: uData.username ? String(uData.username) : undefined,
                  name: String(uData.name ?? 'Staff'),
                  amharicName: String(uData.amharicName ?? ''),
                  email: suEmail,
                  role: (uData.role as UserRole) ?? 'cashier',
                  phone: String(uData.phone ?? ''),
                  pinCode: uData.pinCode ? String(uData.pinCode) : undefined,
                  active: Boolean(uData.active ?? true),
                },
                workspaceOwnerUid,
                user.uid
              );
            }
          }
        } catch {
          // Non-fatal sync
        }
      }
    }
  } catch (err) {
    if (isTransientFirestoreError(err)) {
      console.warn(`Hotel meta bootstrap deferred offline for hotel_meta/${metaId}:`, err);
      void ensureFirestoreNetwork();
    } else {
      handleFirestoreError(err, OperationType.WRITE, `hotel_meta/${metaId}`);
    }
  }

  return { authRole: assignedRole, catalogHydrated, workspaceOwnerUid };
}

export async function seedDatabaseToFirestore(
  dataset: HotelDatabase,
  workspaceOwnerUid: string,
  grantedByUid: string,
  clearExisting = false
): Promise<void> {
  const uid = sanitizeId(workspaceOwnerUid);

  if (clearExisting) {
    await deleteCollectionDocs(
      [
        'pos_orders',
        'pos_bills',
        'dining_tables',
        'menu_items',
        'bar_sales',
        'kitchen_bonos',
        'store_purchases',
        'store_reconciliations',
        'bottle_returns',
        'cashier_handovers',
        'bono_handover_entries',
        'finance_submissions',
        'day_locks',
        'movements',
        'requisitions',
        'loans',
        'payroll_runs',
        'transactions',
        'audit_logs',
        'system_users',
        'inventory',
        'employees',
      ],
      uid
    );
  }

  // Step 1: Write parent collections (inventory, employees, dining_tables, menu_items, pos_bills)
  const parentOps: Array<(batch: WriteBatch) => void> = [];
  const validItemIds = new Set<string>();
  const validEmployeeIds = new Set<string>();

  dataset.inventory.forEach((item) => {
    if (
      item.id === 'inv-mango' ||
      isExcludedCatalogItem(item.name, item.subCategory, item.brandOrLocation)
    ) {
      return;
    }
    const sid = sanitizeId(item.id);
    validItemIds.add(sid);
    parentOps.push((batch) =>
      batch.set(doc(db, 'inventory', sid), toInventoryPayload(item, uid, true))
    );
  });

  dataset.employees.forEach((emp) => {
    const sid = sanitizeId(emp.id);
    validEmployeeIds.add(sid);
    parentOps.push((batch) =>
      batch.set(doc(db, 'employees', sid), toEmployeePayload(emp, uid, true))
    );
  });

  (dataset.menuItems ?? []).forEach((m) => {
    if (isExcludedMenuItem(m.name, m.amharicName, m.category)) {
      return;
    }
    const sid = sanitizeId(m.id);
    parentOps.push((batch) =>
      batch.set(doc(db, 'menu_items', sid), toMenuItemPayload(m, uid))
    );
  });

  (dataset.bills ?? []).forEach((b) => {
    const sid = sanitizeId(b.id);
    parentOps.push((batch) =>
      batch.set(doc(db, 'pos_bills', sid), toPosBillPayload(b, uid, true))
    );
  });

  await commitBatchedOps(parentOps, 'inventory-menu-bills');

  // Step 2: Write dependent collections + meta
  const childOps: Array<(batch: WriteBatch) => void> = [];

  dataset.users.forEach((su) => {
    const sid = getSystemUserDocId(su.id, uid);
    childOps.push((batch) =>
      batch.set(
        doc(db, 'system_users', sid),
        toSystemUserPayload({ ...su, id: sid }, uid, true)
      )
    );
  });

  (dataset.orders ?? []).forEach((ord) => {
    const sid = sanitizeId(ord.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'pos_orders', sid), toPosOrderPayload(ord, uid, true))
    );
  });

  dataset.movements.forEach((m) => {
    const itemKey = sanitizeId(m.itemId);
    if (!validItemIds.has(itemKey)) return;
    const sid = sanitizeId(m.id);
    childOps.push((batch) => batch.set(doc(db, 'movements', sid), toMovementPayload(m, uid)));
  });

  dataset.requisitions.forEach((r) => {
    const itemKey = sanitizeId(r.itemId);
    if (!validItemIds.has(itemKey)) return;
    const sid = sanitizeId(r.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'requisitions', sid), toRequisitionPayload(r, uid, true))
    );
  });

  (dataset.storePurchases ?? []).forEach((sp) => {
    const sid = sanitizeId(sp.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'store_purchases', sid), toStorePurchasePayload(sp, uid, true))
    );
  });

  (dataset.storeReconciliations ?? []).forEach((sr) => {
    const sid = sanitizeId(sr.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'store_reconciliations', sid), toStoreReconciliationPayload(sr, uid, true))
    );
  });

  (dataset.barSales ?? []).forEach((bs) => {
    const sid = sanitizeId(bs.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'bar_sales', sid), toBarSalePayload(bs, uid))
    );
  });

  (dataset.kitchenBonos ?? []).forEach((kb) => {
    const sid = sanitizeId(kb.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'kitchen_bonos', sid), toKitchenBonoPayload(kb, uid, true))
    );
  });

  (dataset.cashierHandovers ?? []).forEach((ch) => {
    const sid = sanitizeId(ch.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'cashier_handovers', sid), toCashierHandoverPayload(ch, uid, true))
    );
  });

  (dataset.bonoHandoverEntries ?? []).forEach((entry) => {
    const sid = sanitizeId(entry.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'bono_handover_entries', sid), toBonoHandoverPayload(entry, uid, true))
    );
  });

  (dataset.financeSubmissions ?? []).forEach((fs) => {
    const sid = sanitizeId(fs.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'finance_submissions', sid), toFinanceSubmissionPayload(fs, uid, true))
    );
  });

  (dataset.bottleReturns ?? []).forEach((br) => {
    const sid = sanitizeId(br.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'bottle_returns', sid), toBottleReturnPayload(br, uid, true))
    );
  });

  (dataset.dayLocks ?? []).forEach((dl) => {
    const sid = sanitizeId(dl.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'day_locks', sid), toDayLockPayload(dl, uid, true))
    );
  });

  dataset.loans.forEach((l) => {
    const empKey = sanitizeId(l.employeeId);
    if (!validEmployeeIds.has(empKey)) return;
    const sid = sanitizeId(l.id);
    childOps.push((batch) => batch.set(doc(db, 'loans', sid), toLoanPayload(l, uid, true)));
  });

  dataset.payrollRuns.forEach((pr) => {
    const sid = sanitizeId(pr.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'payroll_runs', sid), toPayrollRunPayload(pr, uid, true))
    );
  });

  dataset.transactions.forEach((tx) => {
    if (String(tx.category) === 'Hall Rental') return;
    const sid = sanitizeId(tx.id);
    childOps.push((batch) =>
      batch.set(doc(db, 'transactions', sid), toTransactionPayload(tx, uid, true))
    );
  });

  dataset.auditLogs.forEach((a) => {
    const sid = sanitizeId(a.id);
    childOps.push((batch) => batch.set(doc(db, 'audit_logs', sid), toAuditPayload(a, uid)));
  });

  const metaId = getMetaDocId();
  childOps.push((batch) =>
    batch.set(doc(db, 'hotel_meta', metaId), {
      ownerUid: uid,
      catalogHydrated: Boolean(dataset.catalogHydrated),
      catalogAutoSeededV1: true,
      demoPurgedV2: true,
      staffPurgedV3: true,
      hotelName: 'Sidama Rediet Hotel',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  await commitBatchedOps(childOps, 'hotel-workspace-seed');

  try {
    await syncPublicMenuCatalog(dataset.menuItems ?? [], uid);
  } catch {
    // Non-fatal public menu sync
  }

  for (const su of dataset.users) {
    if (isValidEmailFormat(su.email) && !su.email.endsWith('@sidamarediethotel.et')) {
      try {
        await syncUserGrantToFirestore(su, uid, grantedByUid);
      } catch {
        // Non-fatal
      }
    }
  }
}

export async function fsWriteBundle(
  ops: Array<(batch: WriteBatch) => void>,
  pathLabel: string
): Promise<void> {
  await commitBatchedOps(ops, pathLabel);
}

export async function syncPublicMenuCatalog(
  menuItems: MenuItem[],
  ownerUid: string
): Promise<void> {
  const todayISO = new Date().toISOString().slice(0, 10);
  const sanitizedItems = menuItems
    .filter((item) => !isExcludedMenuItem(item.name, item.amharicName, item.category))
    .slice(0, 200)
    .map((item) => {
      const unavailableToday =
        !Boolean(item.available) || item.unavailableDate === todayISO;
      return stripUndefined({
        id: sanitizeId(item.id),
        code: clip(item.code, LIMITS.SKU, 'MNU'),
        name: clip(item.name, LIMITS.ITEM_NAME, 'Menu Item'),
        amharicName: clip(item.amharicName, LIMITS.ITEM_NAME, item.name),
        category: clip(item.category, 80, 'Non-Fasting & Meat Dishes'),
        station:
          item.station === 'bar'
            ? 'bar'
            : item.station === 'jebena_buna'
            ? 'jebena_buna'
            : 'kitchen',
        price: Math.max(0.01, Number(item.price) || 1),
        available: !unavailableToday,
        unavailableToday,
        ...(item.unavailableDate
          ? { unavailableDate: clip(item.unavailableDate, LIMITS.DATE) }
          : {}),
      });
    });

  await setDoc(doc(db, 'public_menu', 'catalog'), {
    id: 'catalog',
    ownerUid: sanitizeId(ownerUid),
    isPublic: true,
    items: sanitizedItems,
    updatedAt: serverTimestamp(),
  });
}

export function tsToIso(val: unknown, fallback = new Date().toISOString()): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val.length > 0) return val;
  return fallback;
}
