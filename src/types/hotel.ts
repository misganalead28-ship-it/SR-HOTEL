export type Language = 'en' | 'am';

export type CalendarMode = 'dual' | 'ethiopian' | 'gregorian';

export type UserRole =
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

export interface SystemUser {
  id: string;
  username?: string;
  name: string;
  amharicName: string;
  email: string;
  role: UserRole;
  phone: string;
  pinCode?: string;
  active: boolean;
  mustChangePassword?: boolean;
  customModules?: AppModule[];
  customPermissions?: Partial<Record<PermissionCapabilityKey, boolean>>;
}

export type PermissionCapabilityKey =
  | 'canManageUsers'
  | 'canCleanTestData'
  | 'canApproveExpenses'
  | 'canApproveOwnerRequests'
  | 'canDeleteFinancial'
  | 'canRunPayroll'
  | 'canManageInventory'
  | 'canRequestStock'
  | 'canLogWastage'
  | 'canRecordSales'
  | 'canRecordBarSalesOnly'
  | 'canRecordFullExpenses'
  | 'canRecordPettyCash'
  | 'canViewFullPL'
  | 'canTakeOrders'
  | 'canProcessPosPayment'
  | 'canManageMenu'
  | 'canUpdateKdsKitchen'
  | 'canUpdateKdsBar'
  | 'canVoidOrDiscountWithoutApproval';

export interface RolePermissionConfig {
  id: UserRole;
  role: UserRole;
  label: string;
  amharicLabel: string;
  active: boolean;
  modules: AppModule[];
  capabilities: Record<PermissionCapabilityKey, boolean>;
  passwordHash?: string; // Stored only in server/offline salted verifier, stripped from UI DTO
  passwordCustomized?: boolean;
  roleUsername?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface UserGrant {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  workspaceOwnerUid: string;
  grantedByUid: string;
}

export type InventoryCategory =
  | 'food_kitchen'
  | 'beverages_bar'
  | 'housekeeping'
  | 'fixed_assets';

export type ValuationMethod = 'wac' | 'fifo';

export interface CostLayer {
  id: string;
  date: string; // YYYY-MM-DD
  qtyRemaining: number;
  unitCost: number;
  invoiceNo?: string;
}

export interface InventoryItem {
  id: string;
  archivedAt?: string;
  sku: string;
  name: string;
  amharicName: string;
  category: InventoryCategory;
  subCategory?: string;
  brandOrLocation?: string;
  unit: string; // Issuance / Selling unit
  stockInUnit?: string; // Purchase / Stock-In unit
  lifespan?: string; // For Fixed Assets
  assetStatus?: string; // For Fixed Assets
  quantity: number; // Main Store balance
  kitchenQty?: number; // Transferred Kitchen department stock
  barQty?: number; // Transferred Bar department stock
  jebenaQty?: number; // Transferred Jebena Buna standalone coffee stock
  minThreshold: number;
  wacCost: number; // Weighted average cost in ETB
  layers: CostLayer[]; // For FIFO valuation
  lastUpdated: string;
  storeUpdatedAt?: string;
  barUpdatedAt?: string;
  kitchenUpdatedAt?: string;
  jebenaUpdatedAt?: string;
}

export type StockMovementType = 'stock_in' | 'stock_out' | 'wastage';

export type IssueDepartment =
  | 'Main Store'
  | 'Kitchen'
  | 'Jebena Buna'
  | 'Bar'
  | 'Housekeeping'
  | 'Cleaning & Facility'
  | 'Maintenance';

export interface StockMovement {
  id: string;
  date: string; // YYYY-MM-DD
  type: StockMovementType;
  itemId: string;
  itemName: string;
  unit: string;
  quantity: number;
  unitPrice: number; // ETB
  totalValue: number; // ETB
  supplierName?: string;
  invoiceNumber?: string;
  expiryDate?: string;
  department?: IssueDepartment;
  staffName?: string;
  wastageReason?: string;
  notes?: string;
  recordedBy: string;
  createdAt: string;
}

export type RequisitionStatus = 'Pending' | 'Issued' | 'Received' | 'Rejected';

export type RequisitionTarget = 'owner' | 'storekeeper';

export interface StockRequisition {
  id: string;
  date: string; // YYYY-MM-DD
  itemId: string;
  itemName: string;
  unit: string;
  quantity: number;
  estimatedValue: number; // ETB
  department: IssueDepartment;
  requestTarget?: RequisitionTarget;
  requestedBy: string;
  requestedRole: UserRole;
  notes?: string;
  status: RequisitionStatus;
  handledBy?: string;
  handledDate?: string;
  updatedAt?: string;
  createdAt: string;
}

// =========================================================================
// 8-Module Operational Workflows (Owner -> Store -> Bar/Kitchen -> Cashier -> Finance)
// =========================================================================

export interface StorePurchase {
  id: string;
  date: string; // YYYY-MM-DD
  itemId: string;
  itemName: string;
  unit: string;
  quantity: number;
  unitCost: number; // ETB
  totalCost: number; // ETB
  supplierName: string;
  invoiceNumber?: string;
  recordedBy: string; // Owner / Manager
  status: 'Pending Store Receipt' | 'Received';
  receivedBy?: string; // Storekeeper
  receivedDate?: string;
  notes?: string;
  updatedAt?: string;
  createdAt: string;
}

export interface StoreReconciliation {
  id: string;
  date: string; // YYYY-MM-DD
  periodLabel: string;
  totalStockInValue: number; // ETB
  totalStockOutValue: number; // ETB
  remainingStoreValue: number; // ETB
  physicalStockValue?: number; // ETB counted physically
  varianceAmount?: number; // physicalStockValue - remainingStoreValue
  varianceNote?: string;
  submittedBy: string;
  submittedRole: UserRole;
  status: 'Pending Confirmation' | 'Reconciled';
  confirmedBy?: string;
  confirmedDate?: string;
  updatedAt?: string;
  createdAt: string;
}

export type BonoTicketType = 'kitchen_ticket' | 'butchery_bono' | 'jebena_buna';

export interface BarSale {
  id: string;
  bonoNumber?: string;
  date: string; // YYYY-MM-DD
  menuItemId: string;
  itemName: string;
  inventoryItemId?: string;
  waiterId?: string;
  waiterName?: string;
  quantity: number;
  unitPrice: number; // ETB
  totalAmount: number; // ETB
  paymentMethod: PaymentMethod;
  isCredit?: boolean;
  creditParty?: string;
  creditSettled?: boolean;
  cashierStatus?: 'Pending Cashier' | 'Synced with Cashier' | 'Voided';
  handedOverToCashier?: boolean;
  handedOverAt?: string;
  handedOverBy?: string;
  handoverId?: string;
  syncedBy?: string;
  syncedAt?: string;
  voided?: boolean;
  voidReason?: string;
  voidedBy?: string;
  voidedAt?: string;
  transactionId?: string;
  recordedBy: string;
  updatedAt?: string;
  createdAt: string;
}

export interface KitchenBonoOrder {
  id: string;
  bonoNumber: string;
  ticketType?: BonoTicketType;
  date: string; // YYYY-MM-DD
  menuItemId: string;
  dishName: string;
  quantity: number;
  unitPrice: number; // ETB
  totalAmount: number; // ETB
  paymentMethod?: PaymentMethod;
  isCredit?: boolean;
  creditParty?: string;
  creditSettled?: boolean;
  recordedBy: string; // Kitchen / Butchery / Jebena Buna staff
  cashierStatus: 'Pending Cashier' | 'Synced with Cashier' | 'Voided';
  syncedBy?: string;
  syncedAt?: string;
  voided?: boolean;
  voidReason?: string;
  voidedBy?: string;
  voidedAt?: string;
  updatedAt?: string;
  createdAt: string;
}

export type BonoHandoverEventType =
  | 'allocation'
  | 'waiter_issue'
  | 'replenish_cash'
  | 'replenish_transfer_credit'
  | 'shift_rollover'
  | 'dropbox_count'
  | 'bono_exception'
  | 'settlement'
  | 'bar_handover';

export type BonoHandoverStatus =
  | 'Pending Cashier Acceptance'
  | 'Accepted'
  | 'Issued'
  | 'Replenished'
  | 'Rolled Over'
  | 'Verified'
  | 'Flagged'
  | 'Settled'
  | 'PENDING_CASHIER_AUTH'
  | 'AUTHORIZED';

export type BonoVarianceReason = 'Voided/Cancelled' | 'Shortage' | 'Over' | 'Pending Return';
export type BonoStation = 'Bar' | 'Kitchen' | 'Jebena Buna';
export type BonoExceptionType =
  | 'Customer Walk-Out'
  | 'Excess Cash/Bono'
  | 'Improper Bono Handling'
  | 'Order/Void Error';

export interface HeaderTaskItem {
  id: string;
  label: string;
  badge?: string | number;
}

export interface BonoDenominationLine {
  bonoValue: number; // ETB per bono
  quantity: number;
  returnedUnusedQuantity?: number;
  usedBonos?: number;
  expectedCash?: number;
}

export interface BonoHandoverEntry {
  id: string;
  date: string; // YYYY-MM-DD
  eventType: BonoHandoverEventType;
  status: BonoHandoverStatus;
  cashierId: string;
  cashierName: string;
  cashierEmail?: string;
  waiterId?: string;
  waiterName?: string;
  targetWaiterId?: string;
  targetWaiterName?: string;
  bonoQuantity: number;
  bonoValue: number; // ETB per bono (or weighted average when multi-denomination)
  denominations?: BonoDenominationLine[];
  sourceSaleIds?: string[];
  sourceHandoverAllocations?: Array<{ handoverId: string; amount: number }>;
  availableCash?: number;
  stockDeductions?: Array<{
    itemId: string;
    itemName: string;
    unit: string;
    quantity: number;
    totalValue: number;
  }>;
  startingCash?: number;
  returnedUnusedQuantity?: number;
  usedBonos?: number;
  expectedCash?: number;
  collectedCash?: number;
  variance?: number;
  varianceReason?: BonoVarianceReason;
  paymentMethod?: PaymentMethod;
  creditParty?: string;
  voucherRef?: string;
  station?: BonoStation;
  exceptionType?: BonoExceptionType;
  notes?: string;
  remarks?: string;
  signatureConfirmed?: boolean;
  transactionId?: string;
  carryover?: boolean;
  carryoverAccepted?: boolean;
  highValueAlert?: boolean;
  openedBy?: string;
  openedAt?: string;
  createdBy: string;
  acceptedBy?: string;
  acceptedAt?: string;
  updatedAt?: string;
  createdAt: string;
}

export interface JebenaBatchEntry {
  id: string;
  date: string; // YYYY-MM-DD
  batchCount: number;
  cupsEstimated?: number;
  coffeeKgUsed?: number;
  notes?: string;
  recordedBy: string;
  createdAt: string;
}

export interface CashierHandover {
  id: string;
  date: string; // YYYY-MM-DD
  totalIncome: number; // ETB
  totalExpense: number; // ETB
  netHandoverAmount: number; // ETB
  creditTotal?: number; // ETB credit / corporate unpaid portion
  cashDigitalTotal?: number; // ETB cash + digital portion
  cashierName: string;
  notes?: string;
  openBonoCount?: number;
  overrideReason?: string;
  overrideBy?: string;
  status: 'Submitted to Finance' | 'Received by Finance';
  receivedBy?: string;
  receivedDate?: string;
  createdAt: string;
}

export interface FinanceOwnerSubmission {
  id: string;
  date: string; // YYYY-MM-DD
  periodLabel: string;
  totalIncome: number; // ETB
  totalExpense: number; // ETB
  netBalance: number; // ETB
  submittedBy: string;
  notes?: string;
  status: 'Submitted to Owner' | 'Acknowledged by Owner';
  acknowledgedBy?: string;
  acknowledgedDate?: string;
  updatedAt?: string;
  createdAt: string;
}

export type BottleReturnDirection = 'Issued Out' | 'Returned' | 'Owed';
export type BottleReturnPartyType = 'Customer' | 'Beer Distributor' | 'Bar' | 'Supplier';
export type BottleReturnProgress = 'Pending' | 'Partial Return' | 'Full Return';

export interface BottleReturnEntry {
  id: string;
  date: string; // YYYY-MM-DD
  itemId: string;
  itemName: string;
  partyType: BottleReturnPartyType;
  partyName: string;
  direction: BottleReturnDirection;
  quantity: number;
  returnedQty?: number;
  returnStatus?: BottleReturnProgress;
  unit: 'Bottle' | 'Crate';
  notes?: string;
  recordedBy: string;
  status: 'Confirmed' | 'Pending Store Confirmation';
  confirmedBy?: string;
  confirmedDate?: string;
  lastUpdated?: string;
  updatedBy?: string;
  updatedAt?: string;
  createdAt: string;
}

export interface DayLock {
  id: string;
  date: string; // YYYY-MM-DD
  locked: boolean;
  lockedBy: string;
  lockedAt: string;
  handoverId?: string;
  unlockedBy?: string;
  unlockedAt?: string;
  unlockReason?: string;
}

// =========================================================================
// Menu & Legacy POS Types (Kept minimal for Bar/Kitchen item catalog & compatibility)
// =========================================================================

export type OrderStation = 'kitchen' | 'bar' | 'jebena_buna';

export type TableStatus = 'Available' | 'Occupied' | 'Bill Requested';

export interface DiningTable {
  id: string;
  code: string;
  name: string;
  amharicName: string;
  area: 'Main Dining' | 'Terrace' | 'VIP Lounge';
  seats: number;
  status: TableStatus;
  activeBillId?: string;
  waiterName?: string;
  occupiedSince?: string;
}

export type MenuCategory =
  | 'Non-Fasting & Meat Dishes'
  | 'Butchery & Meat'
  | 'Fasting Dishes'
  | 'Beers'
  | 'Spirits & Wines'
  | 'Soft Drinks & Water'
  | 'Coffee Only';

export interface RecipeIngredient {
  inventoryItemId: string;
  quantityPerUnit: number;
}

export interface MenuItem {
  id: string;
  code: string;
  name: string;
  amharicName: string;
  category: MenuCategory;
  station: OrderStation;
  price: number; // Selling price in ETB
  available: boolean;
  unavailableDate?: string; // YYYY-MM-DD for same-day "Unavailable Today" toggle
  recipe: RecipeIngredient[];
  updatedAt?: string;
}

export type TicketItemStatus = 'Pending' | 'Preparing' | 'Ready' | 'Voided';

export interface OrderTicketItem {
  id: string;
  menuItemId: string;
  code: string;
  name: string;
  amharicName: string;
  station: OrderStation;
  quantity: number;
  unitPrice: number;
  notes?: string;
  status: TicketItemStatus;
  voidReason?: string;
  voidedBy?: string;
}

export interface PosOrder {
  id: string;
  billId: string;
  tableId: string;
  tableName: string;
  waiterName: string;
  createdAt: string;
  items: OrderTicketItem[];
}

export type BillStatus = 'Open' | 'Bill Requested' | 'Paid' | 'Voided';

export interface PosBill {
  id: string;
  billNumber: string;
  tableId: string;
  tableName: string;
  waiterName: string;
  status: BillStatus;
  subtotal: number;
  discountAmount: number;
  discountReason?: string;
  approvedBy?: string;
  totalAmount: number;
  paymentMethod?: PaymentMethod;
  paidAt?: string;
  cashierName?: string;
  createdAt: string;
  updatedAt: string;
}

// =========================================================================
// HR / Payroll / Finance / Audit
// =========================================================================

export interface Employee {
  id: string;
  employeeCode: string;
  name: string;
  amharicName: string;
  roleTitle: string;
  department:
    | 'Management'
    | 'Kitchen'
    | 'Bar & Restaurant'
    | 'Finance & Store'
    | 'Cleaning & Facility'
    | 'Security'
    | 'IT & Admin';
  basicSalary: number;
  transportAllowance: number;
  positionAllowance: number;
  bankOrTelebirr: string;
  hireDate: string; // YYYY-MM-DD
  status: 'Active' | 'On Leave' | 'Terminated';
  pensionExempt?: boolean;
}

export type LoanType = 'Loan' | 'Salary Advance';

export interface StaffLoan {
  id: string;
  employeeId: string;
  employeeName: string;
  type: LoanType;
  principalAmount: number;
  monthlyInstallment: number;
  remainingBalance: number;
  issuedDate: string; // YYYY-MM-DD
  reason: string;
  status: 'Active' | 'Paid Off';
  installmentsPaid: number;
}

export interface PayrollAdjustment {
  employeeId: string;
  overtimeBonus: number;
  penaltiesAbsences: number;
  includePension: boolean;
}

export interface PayrollLine {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  amharicName: string;
  department: string;
  roleTitle: string;
  bankOrTelebirr: string;
  basicSalary: number;
  allowances: number;
  overtimeBonus: number;
  grossSalary: number;
  incomeTax: number;
  employeePension: number; // 7%
  employerPension: number; // 11%
  loanDeduction: number;
  penaltiesAbsences: number;
  totalDeductions: number;
  netPay: number;
  remainingLoanAfter: number;
}

export interface PayrollRun {
  id: string;
  monthKey: string; // YYYY-MM
  monthLabel: string;
  processedDate: string;
  processedBy: string;
  totalGross: number;
  totalTax: number;
  totalEmployeePension: number;
  totalEmployerPension: number;
  totalLoanDeductions: number;
  totalNetPay: number;
  approvalStatus?: 'Pending Owner Approval' | 'Approved';
  approvedBy?: string;
  approvedDate?: string;
  updatedAt?: string;
  lines: PayrollLine[];
}

export type IncomeCategory =
  | 'Bar Sales'
  | 'Food Sales'
  | 'Restaurant / Food Sales'
  | 'Bar / Beverage Sales'
  | 'Catering'
  | 'Takeaway & Delivery';

export type ExpenseCategory =
  | 'Stock Purchase'
  | 'Utilities'
  | 'Maintenance'
  | 'Petty Cash'
  | 'Supplies'
  | 'Raw Material Purchases'
  | 'Utilities (Electric, Water, Wi-Fi)'
  | 'Maintenance & Repairs'
  | 'Marketing'
  | 'Taxes & Licenses'
  | 'Payroll & Benefits';

export type PaymentMethod = 'Cash' | 'Bank Transfer' | 'Telebirr' | 'CBE Birr' | 'POS';

export type ApprovalStatus = 'Approved' | 'Pending' | 'Rejected';

export interface FinancialTransaction {
  id: string;
  date: string; // YYYY-MM-DD
  type: 'income' | 'expense';
  category: IncomeCategory | ExpenseCategory;
  description: string;
  amount: number; // ETB
  paymentMethod: PaymentMethod;
  referenceNo: string;
  status: ApprovalStatus;
  isCredit?: boolean;
  creditParty?: string;
  creditSettled?: boolean;
  settledDate?: string;
  recordedBy: string;
  approvedBy?: string;
  updatedAt?: string;
  createdAt: string;
}

export type AuditAction =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'APPROVE'
  | 'REJECT'
  | 'VOID'
  | 'DISCOUNT'
  | 'TRANSFER'
  | 'PAYROLL_RUN'
  | 'BACKUP_RESTORE';

export type AuditModule =
  | 'POS'
  | 'Kitchen'
  | 'Bar'
  | 'Inventory'
  | 'Menu'
  | 'Payroll'
  | 'Loans'
  | 'Finance'
  | 'Workflow'
  | 'System'
  | 'Owner/Manager'
  | 'Cashier'
  | 'Store'
  | 'Audit';

export interface AuditLogEntry {
  id: string;
  timestamp: string; // ISO string
  userName: string;
  userRole: UserRole;
  module: AuditModule;
  action: AuditAction;
  summary: string;
}

export interface HotelDatabase {
  catalogHydrated?: boolean;
  staffPurgedV3?: boolean;
  users: SystemUser[];
  tables: DiningTable[];
  menuItems: MenuItem[];
  orders: PosOrder[];
  bills: PosBill[];
  inventory: InventoryItem[];
  movements: StockMovement[];
  requisitions: StockRequisition[];
  storePurchases: StorePurchase[];
  storeReconciliations: StoreReconciliation[];
  barSales: BarSale[];
  kitchenBonos: KitchenBonoOrder[];
  cashierHandovers: CashierHandover[];
  bonoHandoverEntries: BonoHandoverEntry[];
  financeSubmissions: FinanceOwnerSubmission[];
  bottleReturns: BottleReturnEntry[];
  dayLocks: DayLock[];
  employees: Employee[];
  deletedEmployeeIds?: string[];
  deletedUserIds?: string[];
  loans: StaffLoan[];
  payrollRuns: PayrollRun[];
  transactions: FinancialTransaction[];
  auditLogs: AuditLogEntry[];
  rolePermissions?: RolePermissionConfig[];
  jebenaBatches?: JebenaBatchEntry[];
}

export type AppModule =
  | 'owner_manager'
  | 'cashier'
  | 'store'
  | 'bar'
  | 'kitchen'
  | 'finance'
  | 'audit';
