import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  BarChart3,
  Box,
  Boxes,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  FileWarning,
  KeyRound,
  Lock,
  PackagePlus,
  Plus,
  QrCode,
  RotateCcw,
  Scale,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import {
  AppModule,
  BonoExceptionType,
  BonoStation,
  Employee,
  PaymentMethod,
  PermissionCapabilityKey,
  UserRole,
} from '../../types/hotel';
import {
  STANDARD_BONO_VALUES,
  computeDropBoxTotalsByStation,
  computeThreeWayAuditSummary,
  formatDenominationSummary,
} from '../../utils/bonoUtils';
import {
  formatDisplayDate,
  formatETB,
  formatMonthLabel,
  getTodayISO,
  toEthiopianDate,
} from '../../utils/ethiopianCalendar';
import {
  exportDatabaseJSON,
  exportToCSV,
  parseDatabaseBackupJSON,
} from '../../utils/exportUtils';
import { TestWipeScope } from '../../utils/firestoreSync';
import {
  ACTIVE_APP_MODULES,
  ACTIVE_UI_ROLES,
  DEFAULT_ROLE_USERNAMES,
  ROLE_DISPLAY_META,
  ROLE_PERMISSION_DEFAULTS,
  UNIFIED_DEFAULT_PASSWORD,
  hasDuplicatePaymentReference,
  isDigitalBankMethod,
  resolveActiveWaiters,
} from '../../utils/staffHelpers';
import { PrintHeader } from '../common/PrintHeader';
import { TableExportBar } from '../common/TableExportBar';
import { BonoHandoverPanel } from '../common/BonoHandoverPanel';
import { QrMenuModal } from '../menu/PublicQrMenu';

type PeriodGranularity = 'day' | 'month' | 'year';
type InfoDomain =
  | 'all'
  | 'income'
  | 'expenses'
  | 'bonos'
  | 'store'
  | 'crates'
  | 'assets'
  | 'credit_handovers'
  | 'payroll_loans';

const SUPPLIER_PRESETS = [
  'Local Market (Aleta Wondo)',
  'BGI Ethiopia',
  'East Africa Bottling',
  'Habesha Breweries',
  'Sidama Coffee Cooperative',
  'Hawassa Wholesale',
];

const PAYMENT_OPTIONS: PaymentMethod[] = ['Cash', 'Bank Transfer', 'Telebirr', 'CBE Birr'];

const DROPBOX_STATIONS: BonoStation[] = ['Bar', 'Kitchen', 'Jebena Buna'];
const EXCEPTION_TYPES: BonoExceptionType[] = [
  'Customer Walk-Out',
  'Excess Cash/Bono',
  'Improper Bono Handling',
  'Order/Void Error',
];

interface PendingWipeAction {
  scope: TestWipeScope;
  titleEn: string;
  titleAm: string;
  detailEn: string;
  detailAm: string;
}

export const OwnerManagerModule: React.FC = () => {
  const {
    db,
    t,
    language,
    calendarMode,
    permissions,
    activeUser,
    registerHeaderTasks,
    activeTaskId,
    setActiveTaskId,
    createStorePurchase,
    confirmStoreReconciliation,
    fulfillRequisition,
    rejectRequisition,
    approvePayrollRun,
    acknowledgeFinanceSubmission,
    markMenuUnavailableToday,
    saveRolePermissionConfig,
    updateSystemUser,
    deleteSystemUser,
    onboardStaffMember,
    purgeNonOwnerStaff,
    updateEmployeeStatus,
    deleteEmployee,
    recordDropBoxCount,
    recordBonoException,
    restoreBackup,
    wipeTestData,
    reloadCatalogFromCsv,
    unlockDay,
    updateBottleReturnProgress,
  } = useHotel();

  const todayISO = getTodayISO();

  // Complete Info Center LOV State (Day / Month / Year + Domain)
  const [granularity, setGranularity] = useState<PeriodGranularity>('day');
  const [selectedPeriod, setSelectedPeriod] = useState<string>(todayISO);
  const [infoDomain, setInfoDomain] = useState<InfoDomain>('all');

  // Stock-In Purchase form state (LOV + buttons)
  const [selectedItemId, setSelectedItemId] = useState(db.inventory[0]?.id ?? '');
  const [qty, setQty] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [supplier, setSupplier] = useState(SUPPLIER_PRESETS[0]);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [postExpense, setPostExpense] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');

  // Feedback, locks & single-view sub-tabs
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [busyScope, setBusyScope] = useState<string | null>(null);
  const [stockSubView, setStockSubView] = useState<'purchase' | 'monitor' | 'qr_avail'>('purchase');
  const [auditSubView, setAuditSubView] = useState<
    | 'three_way'
    | 'dropbox'
    | 'exceptions'
    | 'bonos_voids'
    | 'bottles'
    | 'locks_trail'
    | 'store'
    | 'finance'
  >('three_way');
  const [auditDate, setAuditDate] = useState<string>(todayISO);
  const [auditSearch, setAuditSearch] = useState('');
  const [bonoStreamFilter, setBonoStreamFilter] = useState<
    'ALL' | 'kitchen_ticket' | 'bar_bono' | 'butchery_bono' | 'jebena_buna' | 'VOIDED'
  >('ALL');
  const [bottleSideFilter, setBottleSideFilter] = useState<'ALL' | 'Customer' | 'Beer Distributor'>(
    'ALL'
  );
  const [bottleUnitFilter, setBottleUnitFilter] = useState<'ALL' | 'Crate' | 'Bottle'>('ALL');
  const [dropStation, setDropStation] = useState<BonoStation>('Bar');
  const [dropOpenedBy, setDropOpenedBy] = useState(activeUser.name);
  const [dropDenomQtys, setDropDenomQtys] = useState<Record<number, string>>({
    50: '',
    100: '',
    200: '',
    500: '',
  });
  const [customDenomValue, setCustomDenomValue] = useState('');
  const [customDenomQty, setCustomDenomQty] = useState('');
  const [customLines, setCustomLines] = useState<Array<{ bonoValue: number; quantity: number }>>([]);
  const [dropNotes, setDropNotes] = useState('');
  const [excType, setExcType] = useState<BonoExceptionType>('Customer Walk-Out');
  const [excWaiterId, setExcWaiterId] = useState('');
  const [excStation, setExcStation] = useState<'' | BonoStation>('');
  const [excAmount, setExcAmount] = useState('');
  const [excNotes, setExcNotes] = useState('');
  const [unlockTargetDate, setUnlockTargetDate] = useState<string | null>(null);
  const [unlockReason, setUnlockReason] = useState('');
  const [pendingWipe, setPendingWipe] = useState<PendingWipeAction | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [qrMenuSearch, setQrMenuSearch] = useState('');
  const [stockSearch, setStockSearch] = useState('');
  const [staffSubTab, setStaffSubTab] = useState<
    'onboarding' | 'rights' | 'qr_menu' | 'backup'
  >('onboarding');
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [confirmPurgeStaff, setConfirmPurgeStaff] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editPin, setEditPin] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('cashier');
  const [editUserName, setEditUserName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editCustomModules, setEditCustomModules] = useState<AppModule[]>([]);
  const [staffModalFeedback, setStaffModalFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  const suggestUsernameForRole = (role: UserRole): string => {
    const base = DEFAULT_ROLE_USERNAMES[role] || role;
    const taken = new Set(db.users.map((u) => (u.username || '').trim().toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    let idx = 2;
    while (taken.has(`${base}${idx}`.toLowerCase())) {
      idx += 1;
    }
    return `${base}${idx}`;
  };

  // Guided One-Step Staff Onboarding State
  const [onboardRole, setOnboardRole] = useState<UserRole>('cashier');
  const [onboardName, setOnboardName] = useState('');
  const [onboardAmharicName, setOnboardAmharicName] = useState('');
  const [onboardUsername, setOnboardUsername] = useState(() => suggestUsernameForRole('cashier'));
  const [onboardPhone, setOnboardPhone] = useState('');
  const [onboardSalary, setOnboardSalary] = useState('');
  const [onboardBank, setOnboardBank] = useState('');
  const [onboardEmail, setOnboardEmail] = useState('');
  const [onboardUseCustomPass, setOnboardUseCustomPass] = useState(false);
  const [onboardCustomPass, setOnboardCustomPass] = useState('');
  const [onboardCreatedCard, setOnboardCreatedCard] = useState<{
    name: string;
    roleLabel: string;
    username: string;
    initialPassword: string;
    empCode?: string;
  } | null>(null);

  useEffect(() => {
    setStockSubView('purchase');
    setAuditSubView('three_way');
    setAuditDate(todayISO);
    setAuditSearch('');
    setBonoStreamFilter('ALL');
    setBottleSideFilter('ALL');
    setBottleUnitFilter('ALL');
    setUnlockTargetDate(null);
    setPendingWipe(null);
    setStaffSubTab('onboarding');
    setInfoDomain('all');
    setEditingUserId(null);
    setConfirmDeleteUserId(null);
    setConfirmPurgeStaff(false);
    setConfirmDeleteEmp(null);
    setFeedback(null);
    setStaffModalFeedback(null);
    setOnboardCreatedCard(null);
  }, [activeTaskId, todayISO]);

  // Role Rights & Passwords Matrix State
  const getCurrentRoleUsername = (role: UserRole): string =>
    db.users.find((u) => u.role === role)?.username?.trim() ||
    db.rolePermissions?.find((r) => r.role === role)?.roleUsername?.trim() ||
    DEFAULT_ROLE_USERNAMES[role];

  const [quickUsernames, setQuickUsernames] = useState<Partial<Record<UserRole, string>>>({});
  const [quickPasswords, setQuickPasswords] = useState<Partial<Record<UserRole, string>>>({});
  const [quickShowPwd, setQuickShowPwd] = useState<Partial<Record<UserRole, boolean>>>({});
  const [matrixRole, setMatrixRole] = useState<UserRole>('cashier');
  const [matrixActive, setMatrixActive] = useState(true);
  const [matrixRoleUsername, setMatrixRoleUsername] = useState(() =>
    getCurrentRoleUsername('cashier')
  );
  const [matrixModules, setMatrixModules] = useState<AppModule[]>(
    ROLE_DISPLAY_META.cashier.defaultModules
  );
  const [matrixCaps, setMatrixCaps] = useState<Record<PermissionCapabilityKey, boolean>>(
    ROLE_PERMISSION_DEFAULTS.cashier
  );
  const [matrixNewPassword, setMatrixNewPassword] = useState('');

  const [confirmDeleteEmp, setConfirmDeleteEmp] = useState<{
    id: string;
    name: string;
    code: string;
  } | null>(null);

  const runLocked = (key: string, fn: () => void) => {
    if (busyKey !== null) return;
    setBusyKey(key);
    try {
      fn();
    } finally {
      window.setTimeout(() => {
        setBusyKey((curr) => (curr === key ? null : curr));
      }, 350);
    }
  };

  const runAsyncLocked = async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (busyKey !== null) return undefined;
    setBusyKey(key);
    try {
      return await fn();
    } finally {
      setBusyKey((curr) => (curr === key ? null : curr));
    }
  };

  const loadRoleIntoMatrix = (role: UserRole) => {
    setMatrixRole(role);
    const existing = db.rolePermissions?.find((r) => r.role === role);
    setMatrixActive(existing ? existing.active : true);
    setMatrixRoleUsername(getCurrentRoleUsername(role));
    setMatrixModules(
      existing?.modules?.length ? [...existing.modules] : [...ROLE_DISPLAY_META[role].defaultModules]
    );
    setMatrixCaps({
      ...ROLE_PERMISSION_DEFAULTS[role],
      ...(existing?.capabilities ?? {}),
    });
    setMatrixNewPassword('');
  };

  useEffect(() => {
    const existing = db.rolePermissions?.find((r) => r.role === matrixRole);
    const syncedUsername =
      db.users.find((u) => u.role === matrixRole)?.username?.trim() ||
      existing?.roleUsername?.trim() ||
      DEFAULT_ROLE_USERNAMES[matrixRole];
    setMatrixRoleUsername(syncedUsername);
    if (existing) {
      setMatrixActive(existing.active);
      setMatrixModules(
        existing.modules?.length ? [...existing.modules] : [...ROLE_DISPLAY_META[matrixRole].defaultModules]
      );
      setMatrixCaps({
        ...ROLE_PERMISSION_DEFAULTS[matrixRole],
        ...(existing.capabilities ?? {}),
      });
    }
  }, [db.rolePermissions, db.users, matrixRole]);

  const selectedItem = useMemo(
    () => db.inventory.find((i) => i.id === selectedItemId) ?? db.inventory[0],
    [db.inventory, selectedItemId]
  );

  const pendingReconciliations = useMemo(
    () => db.storeReconciliations.filter((r) => r.status === 'Pending Confirmation'),
    [db.storeReconciliations]
  );

  const pendingOwnerReqs = useMemo(
    () =>
      db.requisitions.filter(
        (r) => r.status === 'Pending' && (r.requestTarget === 'owner' || r.department === 'Main Store')
      ),
    [db.requisitions]
  );

  const pendingPayrolls = useMemo(
    () => db.payrollRuns.filter((p) => p.approvalStatus !== 'Approved'),
    [db.payrollRuns]
  );

  const pendingFinanceSubs = useMemo(
    () => db.financeSubmissions.filter((f) => f.status === 'Submitted to Owner'),
    [db.financeSubmissions]
  );

  const pendingPurchasesCount = useMemo(
    () => db.storePurchases.filter((p) => p.status === 'Pending Store Receipt').length,
    [db.storePurchases]
  );

  const threeWayToday = useMemo(
    () =>
      computeThreeWayAuditSummary({
        date: todayISO,
        bonoHandoverEntries: db.bonoHandoverEntries,
        barSales: db.barSales,
        kitchenBonos: db.kitchenBonos,
        transactions: db.transactions,
      }),
    [todayISO, db.bonoHandoverEntries, db.barSales, db.kitchenBonos, db.transactions]
  );

  const threeWaySelected = useMemo(
    () =>
      computeThreeWayAuditSummary({
        date: auditDate,
        bonoHandoverEntries: db.bonoHandoverEntries,
        barSales: db.barSales,
        kitchenBonos: db.kitchenBonos,
        transactions: db.transactions,
      }),
    [auditDate, db.bonoHandoverEntries, db.barSales, db.kitchenBonos, db.transactions]
  );

  const dropBoxByStationEntries = useMemo(
    () => computeDropBoxTotalsByStation(db.bonoHandoverEntries, auditDate),
    [db.bonoHandoverEntries, auditDate]
  );

  const dayDropBoxLogs = useMemo(
    () =>
      db.bonoHandoverEntries.filter(
        (e) => e.eventType === 'dropbox_count' && e.date === auditDate
      ),
    [db.bonoHandoverEntries, auditDate]
  );

  const bonoExceptions = useMemo(
    () => db.bonoHandoverEntries.filter((e) => e.eventType === 'bono_exception'),
    [db.bonoHandoverEntries]
  );

  const highValueAlerts = useMemo(
    () => db.bonoHandoverEntries.filter((e) => e.highValueAlert),
    [db.bonoHandoverEntries]
  );

  const waiterOptions = useMemo(
    () => resolveActiveWaiters(db.employees, db.users),
    [db.employees, db.users]
  );

  const aq = auditSearch.trim().toLowerCase();

  const unifiedAuditBonos = useMemo(() => {
    const kitchenFamily = db.kitchenBonos.map((b) => ({
      id: `k-${b.id}`,
      bonoNumber: b.bonoNumber,
      stream: (b.ticketType ?? 'kitchen_ticket') as
        | 'kitchen_ticket'
        | 'butchery_bono'
        | 'jebena_buna'
        | 'bar_bono',
      date: b.date,
      itemName: b.dishName,
      quantity: b.quantity,
      totalAmount: b.totalAmount,
      status: b.cashierStatus,
      voided: Boolean(b.voided || b.cashierStatus === 'Voided'),
      voidReason: b.voidReason ?? '',
      voidedBy: b.voidedBy ?? '',
      recordedBy: b.recordedBy,
      creditParty: b.isCredit ? b.creditParty ?? 'Credit' : '',
    }));

    const barRows = db.barSales.map((b) => ({
      id: `b-${b.id}`,
      bonoNumber: b.bonoNumber || b.id.slice(-6).toUpperCase(),
      stream: 'bar_bono' as const,
      date: b.date,
      itemName: b.itemName,
      quantity: b.quantity,
      totalAmount: b.totalAmount,
      status: b.cashierStatus ?? 'Synced with Cashier',
      voided: Boolean(b.voided || b.cashierStatus === 'Voided'),
      voidReason: b.voidReason ?? '',
      voidedBy: b.voidedBy ?? '',
      recordedBy: b.recordedBy,
      creditParty: b.isCredit ? b.creditParty ?? 'Credit' : '',
    }));

    return [...kitchenFamily, ...barRows]
      .filter((row) => {
        if (bonoStreamFilter === 'VOIDED' && !row.voided) return false;
        if (
          bonoStreamFilter !== 'ALL' &&
          bonoStreamFilter !== 'VOIDED' &&
          row.stream !== bonoStreamFilter
        ) {
          return false;
        }
        if (!aq) return true;
        return (
          row.bonoNumber.toLowerCase().includes(aq) ||
          row.itemName.toLowerCase().includes(aq) ||
          row.voidReason.toLowerCase().includes(aq) ||
          row.recordedBy.toLowerCase().includes(aq)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [db.kitchenBonos, db.barSales, bonoStreamFilter, aq]);

  const filteredBottleLedger = useMemo(() => {
    return db.bottleReturns.filter((b) => {
      if (bottleSideFilter === 'Customer' && b.partyType !== 'Customer') return false;
      if (
        bottleSideFilter === 'Beer Distributor' &&
        b.partyType !== 'Beer Distributor' &&
        b.partyType !== 'Supplier'
      ) {
        return false;
      }
      if (bottleUnitFilter !== 'ALL' && b.unit !== bottleUnitFilter) {
        return false;
      }
      if (!aq) return true;
      return (
        b.itemName.toLowerCase().includes(aq) ||
        b.partyName.toLowerCase().includes(aq) ||
        b.partyType.toLowerCase().includes(aq)
      );
    });
  }, [db.bottleReturns, bottleSideFilter, bottleUnitFilter, aq]);

  const filteredAuditLogs = useMemo(
    () =>
      db.auditLogs.filter(
        (l) =>
          !aq ||
          l.summary.toLowerCase().includes(aq) ||
          l.userName.toLowerCase().includes(aq) ||
          l.module.toLowerCase().includes(aq)
      ),
    [db.auditLogs, aq]
  );

  const totalOperationalRecords =
    db.orders.length +
    db.bills.length +
    db.barSales.length +
    db.kitchenBonos.length +
    db.storePurchases.length +
    db.storeReconciliations.length +
    db.cashierHandovers.length +
    db.financeSubmissions.length +
    db.transactions.length +
    db.inventory.length +
    db.movements.length +
    db.requisitions.length +
    db.employees.length +
    db.loans.length +
    db.payrollRuns.length +
    db.auditLogs.length;

  const pendingApprovalsCount =
    pendingReconciliations.length + pendingOwnerReqs.length + pendingFinanceSubs.length;

  useEffect(() => {
    const tasks = [
      {
        id: 'stock_in',
        label: language === 'am' ? 'ዕቃ ማስገባት (Stock-In)' : 'Stock-In & Purchases',
      },
      {
        id: 'issue_bono',
        label: language === 'am' ? 'የቦኖ ፍሎት መስጠት' : 'Issue Bono Float',
      },
      {
        id: 'audit_reconcile',
        label: language === 'am' ? 'ኦዲት፣ ማረጋገጫ እና ርክክብ' : 'Audit, Approvals & Reconciliations',
      },
      {
        id: 'payroll',
        label: language === 'am' ? 'ደሞዝ ማጽደቅ' : 'Approve Payroll',
      },
      {
        id: 'complete_info',
        label: language === 'am' ? 'የተሟላ መረጃ (ቀን/ወር/ዓመት)' : 'Complete Info (Day/Month/Year)',
      },
      ...(permissions.canManageUsers
        ? [
            {
              id: 'staff_passwords',
              label: language === 'am' ? 'ሰራተኞች፣ ሚና እና መሣሪያዎች' : 'Staff, Roles & Admin Tools',
            },
          ]
        : []),
    ];
    registerHeaderTasks('owner_manager', tasks, 'stock_in');
  }, [registerHeaderTasks, language, permissions.canManageUsers]);

  const currentTask = activeTaskId || 'stock_in';

  const stockMonitorRows = useMemo(() => {
    const inMap = new Map<string, number>();
    const outMap = new Map<string, number>();
    db.movements.forEach((m) => {
      if (m.type === 'stock_in') {
        inMap.set(m.itemId, (inMap.get(m.itemId) ?? 0) + m.quantity);
      } else {
        outMap.set(m.itemId, (outMap.get(m.itemId) ?? 0) + m.quantity);
      }
    });

    return db.inventory
      .filter((item) => {
        if (!stockSearch.trim()) return true;
        const q = stockSearch.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.amharicName.toLowerCase().includes(q) ||
          item.sku.toLowerCase().includes(q)
        );
      })
      .map((item) => ({
        ...item,
        totalIn: inMap.get(item.id) ?? 0,
        totalOut: outMap.get(item.id) ?? 0,
      }));
  }, [db.inventory, db.movements, stockSearch]);

  // =========================================================================
  // OWNER COMPLETE INFORMATION CENTER (LOV: BY DAY / BY MONTH / BY YEAR)
  // =========================================================================
  const periodOptions = useMemo(() => {
    const dateSet = new Set<string>([todayISO]);
    db.transactions.forEach((t) => t.date && dateSet.add(t.date.slice(0, 10)));
    db.storePurchases.forEach((p) => p.date && dateSet.add(p.date.slice(0, 10)));
    db.movements.forEach((m) => m.date && dateSet.add(m.date.slice(0, 10)));
    db.barSales.forEach((b) => b.date && dateSet.add(b.date.slice(0, 10)));
    db.kitchenBonos.forEach((k) => k.date && dateSet.add(k.date.slice(0, 10)));
    db.bottleReturns.forEach((br) => br.date && dateSet.add(br.date.slice(0, 10)));
    db.cashierHandovers.forEach((ch) => ch.date && dateSet.add(ch.date.slice(0, 10)));
    db.financeSubmissions.forEach((fs) => fs.date && dateSet.add(fs.date.slice(0, 10)));
    db.storeReconciliations.forEach((sr) => sr.date && dateSet.add(sr.date.slice(0, 10)));
    db.payrollRuns.forEach((pr) => pr.processedDate && dateSet.add(pr.processedDate.slice(0, 10)));
    db.loans.forEach((ln) => ln.issuedDate && dateSet.add(ln.issuedDate.slice(0, 10)));

    const days = Array.from(dateSet)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort((a, b) => b.localeCompare(a));

    const months = Array.from(
      new Set([
        todayISO.slice(0, 7),
        ...days.map((d) => d.slice(0, 7)),
        ...db.payrollRuns.map((pr) => pr.monthKey).filter((m) => /^\d{4}-\d{2}$/.test(m)),
      ])
    ).sort((a, b) => b.localeCompare(a));

    const years = Array.from(
      new Set([todayISO.slice(0, 4), ...months.map((m) => m.slice(0, 4))])
    ).sort((a, b) => b.localeCompare(a));

    return { days, months, years };
  }, [db, todayISO]);

  const handleGranularityChange = (next: PeriodGranularity) => {
    setGranularity(next);
    if (next === 'day') setSelectedPeriod(todayISO);
    else if (next === 'month') setSelectedPeriod(todayISO.slice(0, 7));
    else setSelectedPeriod(todayISO.slice(0, 4));
  };

  const matchesSelectedPeriod = useMemo(() => {
    return (dateStr?: string) => {
      if (!dateStr) return selectedPeriod === 'ALL';
      if (selectedPeriod === 'ALL') return true;
      if (granularity === 'day') return dateStr.slice(0, 10) === selectedPeriod;
      if (granularity === 'month') return dateStr.slice(0, 7) === selectedPeriod;
      return dateStr.slice(0, 4) === selectedPeriod;
    };
  }, [granularity, selectedPeriod]);

  const selectedPeriodLabel = useMemo(() => {
    if (selectedPeriod === 'ALL') {
      return language === 'am' ? 'ሁሉም የተመዘገቡ ጊዜያት' : 'All Recorded Periods';
    }
    if (granularity === 'day') {
      return formatDisplayDate(selectedPeriod, calendarMode, language);
    }
    if (granularity === 'month') {
      return formatMonthLabel(selectedPeriod, calendarMode, language);
    }
    const et = toEthiopianDate(`${selectedPeriod}-06-01`);
    return `${selectedPeriod} (${et.year} ${language === 'am' ? 'ዓ.ም' : 'E.C.'})`;
  }, [selectedPeriod, granularity, calendarMode, language]);

  const completeReportData = useMemo(() => {
    const txs = db.transactions.filter((t) => matchesSelectedPeriod(t.date));
    const incomeTxs = txs.filter((t) => t.type === 'income' && t.status !== 'Rejected');
    const expenseTxs = txs.filter((t) => t.type === 'expense' && t.status !== 'Rejected');

    const totalIncome = incomeTxs.reduce((s, t) => s + t.amount, 0);
    const unsettledCredit = incomeTxs
      .filter((t) => t.isCredit && !t.creditSettled)
      .reduce((s, t) => s + t.amount, 0);
    const cashDigitalIncome = totalIncome - unsettledCredit;

    const totalExpenses = expenseTxs.reduce((s, t) => s + t.amount, 0);
    const netBalance = totalIncome - totalExpenses;

    const purchases = db.storePurchases.filter((p) => matchesSelectedPeriod(p.date));
    const purchasesTotal = purchases.reduce((s, p) => s + p.totalCost, 0);

    const periodBarSales = db.barSales.filter((b) => matchesSelectedPeriod(b.date));
    const periodKitchenBonos = db.kitchenBonos.filter((k) => matchesSelectedPeriod(k.date));

    const validBar = periodBarSales.filter((b) => !b.voided && b.cashierStatus !== 'Voided');
    const validKitchen = periodKitchenBonos.filter(
      (k) => !k.voided && k.cashierStatus !== 'Voided'
    );
    const barTotal = validBar.reduce((s, b) => s + b.totalAmount, 0);
    const kitchenTicketTotal = validKitchen
      .filter((k) => (k.ticketType ?? 'kitchen_ticket') === 'kitchen_ticket')
      .reduce((s, k) => s + k.totalAmount, 0);
    const butcheryTotal = validKitchen
      .filter((k) => k.ticketType === 'butchery_bono')
      .reduce((s, k) => s + k.totalAmount, 0);
    const jebenaTotal = validKitchen
      .filter((k) => k.ticketType === 'jebena_buna')
      .reduce((s, k) => s + k.totalAmount, 0);
    const voidedCount =
      periodBarSales.filter((b) => b.voided || b.cashierStatus === 'Voided').length +
      periodKitchenBonos.filter((k) => k.voided || k.cashierStatus === 'Voided').length;

    const movements = db.movements.filter((m) => matchesSelectedPeriod(m.date));
    const stockInVal = movements
      .filter((m) => m.type === 'stock_in')
      .reduce((s, m) => s + m.totalValue, 0);
    const stockOutVal = movements
      .filter((m) => m.type === 'stock_out')
      .reduce((s, m) => s + m.totalValue, 0);

    const consumableItems = db.inventory.filter(
      (i) => i.category !== 'fixed_assets' && !i.archivedAt
    );
    const consumableStockValue = consumableItems.reduce((s, i) => s + i.quantity * i.wacCost, 0);

    const fixedAssets = db.inventory.filter(
      (i) => i.category === 'fixed_assets' && !i.archivedAt
    );
    const fixedAssetsValue = fixedAssets.reduce((s, a) => s + a.quantity * a.wacCost, 0);
    const fixedAssetsRepair = fixedAssets.filter(
      (a) => (a.assetStatus ?? 'Active') === 'Under Repair'
    ).length;

    const bottleEntries = db.bottleReturns.filter((b) => matchesSelectedPeriod(b.date));
    const openCrates = db.bottleReturns
      .filter((b) => b.unit === 'Crate' && (b.returnStatus ?? 'Pending') !== 'Full Return')
      .reduce((s, b) => s + Math.max(0, b.quantity - (b.returnedQty ?? 0)), 0);
    const openBottles = db.bottleReturns
      .filter((b) => b.unit === 'Bottle' && (b.returnStatus ?? 'Pending') !== 'Full Return')
      .reduce((s, b) => s + Math.max(0, b.quantity - (b.returnedQty ?? 0)), 0);

    const handovers = db.cashierHandovers.filter((h) => matchesSelectedPeriod(h.date));
    const financeSubs = db.financeSubmissions.filter((f) => matchesSelectedPeriod(f.date));
    const reconciliations = db.storeReconciliations.filter((r) => matchesSelectedPeriod(r.date));

    const payrolls = db.payrollRuns.filter(
      (p) => matchesSelectedPeriod(p.processedDate) || matchesSelectedPeriod(p.monthKey)
    );
    const payrollNetTotal = payrolls.reduce((s, p) => s + p.totalNetPay, 0);

    const periodLoans = db.loans.filter((l) => matchesSelectedPeriod(l.issuedDate));
    const activeLoanBalance = db.loans
      .filter((l) => l.status === 'Active')
      .reduce((s, l) => s + l.remainingBalance, 0);

    return {
      incomeTxs,
      expenseTxs,
      totalIncome,
      cashDigitalIncome,
      unsettledCredit,
      totalExpenses,
      netBalance,
      purchases,
      purchasesTotal,
      periodBarSales,
      periodKitchenBonos,
      barTotal,
      kitchenTicketTotal,
      butcheryTotal,
      jebenaTotal,
      totalBonoValue: barTotal + kitchenTicketTotal + butcheryTotal + jebenaTotal,
      totalBonoCount: validBar.length + validKitchen.length,
      voidedCount,
      movements,
      stockInVal,
      stockOutVal,
      consumableItems,
      consumableStockValue,
      fixedAssets,
      fixedAssetsValue,
      fixedAssetsRepair,
      bottleEntries,
      openCrates,
      openBottles,
      handovers,
      financeSubs,
      reconciliations,
      payrolls,
      payrollNetTotal,
      periodLoans,
      activeLoanBalance,
    };
  }, [db, matchesSelectedPeriod]);

  const handleSelectItem = (id: string) => {
    setSelectedItemId(id);
    const found = db.inventory.find((i) => i.id === id);
    if (found && found.wacCost > 0) {
      setUnitCost(String(found.wacCost));
    }
  };

  const purchaseDupCheck = useMemo(() => {
    if (!postExpense) return { duplicate: false };
    return hasDuplicatePaymentReference(
      invoiceNo,
      paymentMethod,
      db.transactions,
      db.bonoHandoverEntries
    );
  }, [postExpense, invoiceNo, paymentMethod, db.transactions, db.bonoHandoverEntries]);

  const handleStockInPurchase = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    if (purchaseDupCheck.duplicate) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? `የባንክ/ቴሌብር ሪፈረንስ "${invoiceNo.trim()}" ቀደም ብሎ ተመዝግቧል (${purchaseDupCheck.existingSource ?? ''})።`
            : `Duplicate Bank/Telebirr reference "${invoiceNo.trim()}" already used (${purchaseDupCheck.existingSource ?? ''}).`,
      });
      return;
    }
    runLocked('stock_in_purchase', () => {
      const qNum = Number(qty);
      const cNum = Number(unitCost || selectedItem.wacCost || 0);
      const res = createStorePurchase({
        itemId: selectedItem.id,
        quantity: qNum,
        unitCost: cNum,
        supplierName: supplier,
        invoiceNumber: invoiceNo.trim() || undefined,
        date: todayISO,
        postExpenseToFinance: postExpense,
        paymentMethod,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record purchase.' });
        return;
      }
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `${qNum} ${selectedItem.unit} ${selectedItem.amharicName || selectedItem.name} ወደ ስቶር ርክክብ ተልኳል።`
            : `Sent ${qNum} ${selectedItem.unit} of ${selectedItem.name} to Storekeeper for receipt.`,
      });
      setQty('');
      setUnitCost('');
      setInvoiceNo('');
    });
  };

  const handleAddCustomDenom = () => {
    const val = Number(customDenomValue);
    const qNum = Math.floor(Number(customDenomQty));
    if (!Number.isFinite(val) || val <= 0 || !Number.isFinite(qNum) || qNum <= 0) {
      setFeedback({
        ok: false,
        text: 'Enter a positive custom bono value (ETB) and quantity.',
      });
      return;
    }
    setCustomLines((prev) => [...prev, { bonoValue: val, quantity: qNum }]);
    setCustomDenomValue('');
    setCustomDenomQty('');
  };

  const handleSaveDropBox = (e: React.FormEvent) => {
    e.preventDefault();
    runLocked('save_dropbox', () => {
      const standardLines = STANDARD_BONO_VALUES.map((val) => ({
        bonoValue: val,
        quantity: Math.floor(Number(dropDenomQtys[val] || 0)),
      })).filter((l) => l.quantity > 0);
      const allLines = [...standardLines, ...customLines];
      const openedByVal = dropOpenedBy.trim() || activeUser.name;
      const res = recordDropBoxCount({
        date: auditDate,
        station: dropStation,
        lines: allLines,
        openedBy: openedByVal,
        notes: dropNotes.trim() || undefined,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record Drop Box count.' });
        return;
      }
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `የ${dropStation} ድሮፕ ቦክስ ቆጠራ (${openedByVal}) ተመዝግቧል።`
            : `Locked Drop Box count recorded for ${dropStation} (Opened By: ${openedByVal}).`,
      });
      setDropDenomQtys({ 50: '', 100: '', 200: '', 500: '' });
      setCustomLines([]);
      setCustomDenomValue('');
      setCustomDenomQty('');
      setDropNotes('');
    });
  };

  const handleSaveException = (e: React.FormEvent) => {
    e.preventDefault();
    runLocked('save_bono_exception', () => {
      const res = recordBonoException({
        date: auditDate,
        exceptionType: excType,
        waiterId: excWaiterId || undefined,
        station: excStation || undefined,
        amount: excAmount ? Number(excAmount) : undefined,
        notes: excNotes,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record bono exception.' });
        return;
      }
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? 'የቦኖ ልዩነት ወደ ኦዲት መዝገብ ተመዝግቧል።'
            : `Bono exception (${excType}) logged to audit trail.`,
      });
      setExcWaiterId('');
      setExcStation('');
      setExcAmount('');
      setExcNotes('');
    });
  };

  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseDatabaseBackupJSON(String(reader.result ?? ''));
      if (!parsed) {
        setStaffModalFeedback({ ok: false, text: 'Invalid JSON backup file.' });
        return;
      }
      restoreBackup(parsed);
      setStaffModalFeedback({ ok: true, text: 'Database backup restored successfully.' });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleLoadCleanCatalog = async () => {
    setBusyScope('catalog');
    try {
      const count = await reloadCatalogFromCsv();
      setStaffModalFeedback({
        ok: true,
        text: `Loaded ${count} clean hotel items with 0 opening stock.`,
      });
    } catch (err) {
      setStaffModalFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to reload CSV catalog.',
      });
    } finally {
      setBusyScope(null);
    }
  };

  const handleConfirmWipe = async () => {
    if (!pendingWipe) return;
    if (activeUser.role !== 'owner' || !permissions.canCleanTestData) {
      setPendingWipe(null);
      setStaffModalFeedback({ ok: false, text: 'Only the Owner can reset demo/test data.' });
      return;
    }
    const target = pendingWipe;
    setPendingWipe(null);
    setBusyScope(target.scope);
    try {
      const { deletedDocs } = await wipeTestData(target.scope);
      setStaffModalFeedback({
        ok: true,
        text: `${target.titleEn} complete — ${deletedDocs} records removed.`,
      });
    } catch (err) {
      setStaffModalFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to wipe records.',
      });
    } finally {
      setBusyScope(null);
    }
  };

  const exportCompletePeriodCsv = () => {
    exportToCSV(
      `owner-complete-report-${granularity}-${selectedPeriod}`,
      ['Section', 'Record Count', 'Total Value / Balance (ETB)', 'Details'],
      [
        [
          'Income & Collected Sales',
          completeReportData.incomeTxs.length,
          completeReportData.totalIncome,
          `Cash/Digital: ${completeReportData.cashDigitalIncome} · Unsettled Credit: ${completeReportData.unsettledCredit}`,
        ],
        [
          'Expenses',
          completeReportData.expenseTxs.length,
          completeReportData.totalExpenses,
          `Net Balance: ${completeReportData.netBalance}`,
        ],
        [
          'Store Purchases',
          completeReportData.purchases.length,
          completeReportData.purchasesTotal,
          'Owner purchases sent to Store',
        ],
        [
          '4-Stream Bonos (Bar, Kitchen, Butchery, Jebena)',
          completeReportData.totalBonoCount,
          completeReportData.totalBonoValue,
          `Bar: ${completeReportData.barTotal} | Kitchen: ${completeReportData.kitchenTicketTotal} | Butchery: ${completeReportData.butcheryTotal} | Jebena: ${completeReportData.jebenaTotal} | Voids: ${completeReportData.voidedCount}`,
        ],
        [
          'Store Stock Movements & Balance',
          completeReportData.movements.length,
          completeReportData.consumableStockValue,
          `Period In: ${completeReportData.stockInVal} | Period Out: ${completeReportData.stockOutVal}`,
        ],
        [
          'Empty Crates & Bottles',
          completeReportData.bottleEntries.length,
          0,
          `Open Crates: ${completeReportData.openCrates} | Open Bottles: ${completeReportData.openBottles}`,
        ],
        [
          'Fixed Assets Register',
          completeReportData.fixedAssets.length,
          completeReportData.fixedAssetsValue,
          `Under Repair: ${completeReportData.fixedAssetsRepair}`,
        ],
        [
          'Payroll Runs',
          completeReportData.payrolls.length,
          completeReportData.payrollNetTotal,
          `Active Staff Loan Balance: ${completeReportData.activeLoanBalance}`,
        ],
      ]
    );
  };

  return (
    <div className="space-y-6">
      <PrintHeader
        reportTitle={
          currentTask === 'complete_info'
            ? 'Sidama Rediet Hotel — Owner Complete Information Report'
            : 'Sidama Rediet Hotel — Owner & Manager Operations'
        }
        reportSubtitle={
          currentTask === 'complete_info'
            ? `${granularity.toUpperCase()}: ${selectedPeriodLabel}`
            : `As of ${formatDisplayDate(todayISO, calendarMode, language)}`
        }
      />

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 no-print ${
            feedback.ok
              ? 'bg-[#ECFDF5] border-emerald-200 text-[#2E5A3D]'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {currentTask === '__summary__' && (
        <div className="bg-white border border-amber-200 rounded-xl p-6 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-amber-100">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {language === 'am' ? 'የባለቤት / ሥራ አስኪያጅ ማጠቃለያ' : 'Owner & Manager Workspace Summary'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {language === 'am'
                  ? 'ከላይ ያሉትን ቁልፎች ወይም ከታች ያሉትን አቋራጮች በመጫን አንድ ተግባር ይክፈቱ።'
                  : 'Select a Header button or quick action below to focus on a single task.'}
              </p>
            </div>
            <span className="font-mono text-xs font-bold text-[#4D7C5B]">
              {formatDisplayDate(todayISO, calendarMode, language)}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5">
              <div className="text-[11px] font-semibold text-amber-900">
                {language === 'am' ? 'የሚጠብቁ ግዢዎች' : 'Pending Purchases'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900">
                {pendingPurchasesCount}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5">
              <div className="text-[11px] font-semibold text-slate-600">
                {language === 'am' ? 'ማረጋገጫ የሚጠብቁ' : 'Pending Approvals'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#D97706]">
                {pendingApprovalsCount}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5">
              <div className="text-[11px] font-semibold text-slate-600">
                {language === 'am' ? 'ደሞዝ ማጽደቅ' : 'Pending Payrolls'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900">
                {pendingPayrolls.length}
              </div>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-[#ECFDF5] p-3.5">
              <div className="text-[11px] font-semibold text-[#2E5A3D]">
                {language === 'am' ? 'የዛሬ 3-መንገድ ኦዲት' : 'Today 3-Way Audit'}
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900">
                {threeWayToday.isBalanced
                  ? language === 'am'
                    ? 'ሚዛኑ ትክክል ነው'
                    : 'Balanced'
                  : formatETB(threeWayToday.discrepancyRevenueVsDropBox)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {(
              [
                { id: 'stock_in', label: language === 'am' ? 'ዕቃ ማስገባት (Stock-In)' : 'Stock-In & Purchases' },
                { id: 'issue_bono', label: language === 'am' ? 'የቦኖ ፍሎት መስጠት' : 'Issue Bono Float' },
                { id: 'audit_reconcile', label: language === 'am' ? 'ማረጋገጫ እና ርክክብ' : 'Approvals & Reconciliations' },
                { id: 'payroll', label: language === 'am' ? 'ደሞዝ ማጽደቅ' : 'Approve Payroll' },
                { id: 'complete_info', label: language === 'am' ? 'የተሟላ መረጃ' : 'Complete Info' },
                ...(permissions.canManageUsers
                  ? [{ id: 'staff_passwords', label: language === 'am' ? 'ሰራተኞች እና ይለፍ ቃል' : 'Staff, Roles & Passwords' }]
                  : []),
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setActiveTaskId(btn.id)}
                className="px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50/70 hover:bg-amber-100 text-xs font-bold text-amber-950 cursor-pointer"
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TASK 1: STOCK-IN & PURCHASES (SINGLE-VIEW IN-PLACE REPLACEMENT)     */}
      {/* =================================================================== */}
      {currentTask === 'stock_in' && (
        <div className="space-y-4">
          <div className="bg-white border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setStockSubView('purchase')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                  stockSubView === 'purchase'
                    ? 'bg-[#D97706] text-white border-[#D97706]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                }`}
              >
                <PackagePlus className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'ወደ ስቶር ዕቃ ማስገባት' : 'Stock-In Purchase'}</span>
              </button>
              <button
                type="button"
                onClick={() => setStockSubView('monitor')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                  stockSubView === 'monitor'
                    ? 'bg-[#D97706] text-white border-[#D97706]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                }`}
              >
                <Boxes className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'የስቶር ስቶክ ክትትል' : 'Monitor Store Stock'}</span>
              </button>
              <button
                type="button"
                onClick={() => setStockSubView('qr_avail')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                  stockSubView === 'qr_avail'
                    ? 'bg-[#4D7C5B] text-white border-[#4D7C5B]'
                    : 'bg-[#ECFDF5] text-[#2E5A3D] border-emerald-200 hover:bg-emerald-100'
                }`}
              >
                <span>{language === 'am' ? 'የዛሬ QR ሜኑ ሁኔታ' : 'QR Menu Availability Today'}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  exportToCSV(
                    `store-purchases-${todayISO}`,
                    ['Date', 'Item', 'Quantity', 'Unit', 'Total Cost (ETB)', 'Supplier', 'Status'],
                    db.storePurchases.map((p) => [
                      p.date,
                      p.itemName,
                      p.quantity,
                      p.unit,
                      p.totalCost,
                      p.supplierName,
                      p.status,
                    ])
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-amber-200 hover:bg-amber-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-[#D97706]" />
                <span>{language === 'am' ? 'ግዢዎች CSV' : 'Purchases CSV'}</span>
              </button>
            </div>
          </div>

          {stockSubView === 'qr_avail' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-100">
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {language === 'am'
                      ? 'የዛሬ QR ሜኑ አቅርቦት መቆጣጠሪያ'
                      : 'QR Menu "Unavailable Today" Quick Toggles'}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {language === 'am'
                      ? 'ዋጋና ስም ሳይቀይሩ የጨረሱ ምግቦችን ወይም መጠጦችን ለዛሬ ብቻ ያጥፉ።'
                      : 'Temporarily mark sold-out QR menu items as unavailable for today without altering prices.'}
                  </p>
                </div>
                <input
                  type="text"
                  value={qrMenuSearch}
                  onChange={(e) => setQrMenuSearch(e.target.value)}
                  placeholder={language === 'am' ? 'ሜኑ ፈልግ...' : 'Search menu item...'}
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-56"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-96 overflow-y-auto text-xs">
                {db.menuItems
                  .filter((m) => {
                    const s = qrMenuSearch.trim().toLowerCase();
                    if (!s) return true;
                    return (
                      m.name.toLowerCase().includes(s) ||
                      m.amharicName.toLowerCase().includes(s) ||
                      m.code.toLowerCase().includes(s)
                    );
                  })
                  .map((item) => {
                    const isOutToday = !item.available || item.unavailableDate === todayISO;
                    return (
                      <div
                        key={item.id}
                        className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 ${
                          isOutToday
                            ? 'bg-rose-50/70 border-rose-200'
                            : 'bg-slate-50/60 border-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {language === 'am' ? item.amharicName || item.name : item.name}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {item.code} · {formatETB(item.price, false)} ETB
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            runLocked(`qr-toggle-${item.id}`, () => {
                              markMenuUnavailableToday(item.id);
                            })
                          }
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer shrink-0 disabled:opacity-50 ${
                            isOutToday
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-rose-700 border-rose-300 hover:bg-rose-50'
                          }`}
                        >
                          {isOutToday
                            ? language === 'am'
                              ? 'አለ / አብራ'
                              : 'Available'
                            : language === 'am'
                            ? 'ለዛሬ አልቋል'
                            : 'Out Today'}
                        </button>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {stockSubView === 'monitor' && (
            <div className="bg-white border border-amber-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-5 py-3.5 bg-amber-50/60 border-b border-amber-100 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Boxes className="w-5 h-5 text-[#D97706]" />
                  <h2 className="text-sm font-bold text-slate-900">
                    {language === 'am'
                      ? 'የስቶር ስቶክ ገቢ፣ ወጪ እና ቀሪ (Store Stock Monitor)'
                      : 'Store Stock Monitoring (Stock-In · Stock-Out · Remaining)'}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={stockSearch}
                      onChange={(e) => setStockSearch(e.target.value)}
                      placeholder={language === 'am' ? 'እቃ ፈልግ...' : 'Search item...'}
                      className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <TableExportBar
                    onExportCsv={() =>
                      exportToCSV(
                        `store-stock-monitor-${todayISO}`,
                        ['Item', 'Unit', 'Stock-In', 'Stock-Out', 'Main Store Bal', 'Value (ETB)'],
                        stockMonitorRows.map((r) => [
                          r.name,
                          r.unit,
                          r.totalIn,
                          r.totalOut,
                          r.quantity,
                          r.quantity * r.wacCost,
                        ])
                      )
                    }
                  />
                </div>
              </div>
              <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Item</th>
                      <th className="py-2.5 px-4 text-right">Stock-In</th>
                      <th className="py-2.5 px-4 text-right">Stock-Out</th>
                      <th className="py-2.5 px-4 text-right">Main Store Bal</th>
                      <th className="py-2.5 px-4 text-right">Value (ETB)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stockMonitorRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {language === 'am' ? row.amharicName || row.name : row.name}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                          +{row.totalIn} {row.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-700">
                          -{row.totalOut} {row.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-950">
                          {row.quantity} {row.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                          {formatETB(row.quantity * row.wacCost)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {stockSubView === 'purchase' && (
            <form
              onSubmit={handleStockInPurchase}
              className="bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] max-w-3xl"
            >
              <div className="flex items-center gap-2.5 pb-3 border-b border-amber-100">
                <PackagePlus className="w-5 h-5 text-[#D97706]" />
                <h2 className="text-base font-bold text-slate-900">
                  {language === 'am'
                    ? 'ወደ ስቶር ዕቃ ማስገባት (Stock-In)'
                    : 'Stock-In Purchase to Store'}
                </h2>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'እቃ ይምረጡ (LOV)' : 'Select Item (LOV)'}
                  </label>
                  <select
                    value={selectedItem?.id ?? ''}
                    onChange={(e) => handleSelectItem(e.target.value)}
                    className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    {db.inventory.map((item) => (
                      <option key={item.id} value={item.id}>
                        {language === 'am' ? item.amharicName || item.name : item.name} ({item.unit}) —
                        Bal: {item.quantity}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'ብዛት (Qty)' : 'Quantity'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      placeholder="1"
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'መለኪያ' : 'Unit'}
                    </label>
                    <div className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm font-semibold text-slate-700 truncate">
                      {selectedItem?.unit ?? 'Unit'}
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'የአንዱ ዋጋ (ETB)' : 'Unit Cost (ETB)'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={unitCost}
                      onChange={(e) => setUnitCost(e.target.value)}
                      placeholder={String(selectedItem?.wacCost || 100)}
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'አቅራቢ (Supplier)' : 'Supplier (LOV)'}
                  </label>
                  <select
                    value={supplier}
                    onChange={(e) => setSupplier(e.target.value)}
                    className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm"
                  >
                    {SUPPLIER_PRESETS.map((sup) => (
                      <option key={sup} value={sup}>
                        {sup}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3 items-center">
                  <input
                    type="text"
                    value={invoiceNo}
                    onChange={(e) => setInvoiceNo(e.target.value)}
                    placeholder={language === 'am' ? 'ደረሰኝ ቁጥር (አማራጭ)' : 'Invoice # (Optional)'}
                    className="px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                  <label className="inline-flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={postExpense}
                      onChange={(e) => setPostExpense(e.target.checked)}
                      className="rounded border-slate-300 text-[#D97706] focus:ring-amber-500"
                    />
                    <span>{language === 'am' ? 'ወደ ወጪ መዝግብ' : 'Record Expense in Finance'}</span>
                  </label>
                </div>

                {postExpense && (
                  <div className="flex flex-wrap gap-1.5">
                    {PAYMENT_OPTIONS.map((pm) => (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setPaymentMethod(pm)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                          paymentMethod === pm
                            ? 'bg-amber-50 text-amber-900 border-[#D97706]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {pm}
                      </button>
                    ))}
                  </div>
                )}

                {postExpense && isDigitalBankMethod(paymentMethod) && purchaseDupCheck.duplicate && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {language === 'am'
                        ? `ይህ የ${paymentMethod} ሪፈረንስ (${invoiceNo.trim()}) ቀደም ብሎ ተመዝግቧል።`
                        : `Duplicate ${paymentMethod} reference "${invoiceNo.trim()}" already logged (${purchaseDupCheck.existingSource ?? ''}).`}
                    </span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busyKey !== null || purchaseDupCheck.duplicate}
                  className="w-full py-3 bg-[#D97706] hover:bg-amber-700 disabled:opacity-50 text-white text-sm font-bold rounded-xl transition-colors cursor-pointer"
                >
                  {language === 'am' ? 'ግዢውን ለስቶር ኪፐር ላክ' : 'Confirm Purchase & Send to Store'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TASK 2: ISSUE BONO FLOAT (OWNER -> CASHIER)                         */}
      {/* =================================================================== */}
      {currentTask === 'issue_bono' && <BonoHandoverPanel mode="owner" />}

      {/* =================================================================== */}
      {/* TASK 3: AUDIT, RECONCILIATIONS & APPROVALS (SINGLE-VIEW)            */}
      {/* =================================================================== */}
      {currentTask === 'audit_reconcile' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-2.5 no-print">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'three_way', en: '3-Way Audit', am: 'ባለ 3-መንገድ ኦዲት' },
                  { id: 'dropbox', en: 'Drop Box Count', am: 'የሣጥን ቆጠራ' },
                  { id: 'exceptions', en: 'Exceptions & Alerts', am: 'ልዩነቶች እና ማስጠንቀቂያ' },
                  { id: 'bonos_voids', en: '4-Stream Bonos & Voids', am: 'ቦኖዎች እና የተሰረዙ' },
                  { id: 'bottles', en: 'Empty Bottles', am: 'የጠርሙስ ሚዛን' },
                  { id: 'locks_trail', en: 'Day Locks & Trail', am: 'የተዘጉ ቀናት እና መዝገብ' },
                  { id: 'store', en: 'Store Reconciliations', am: 'የስቶር ማተሳሰቢያ' },
                  { id: 'finance', en: 'Finance Submissions', am: 'ከፋይናንስ የቀረበ ርክክብ' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setAuditSubView(tab.id);
                    setAuditSearch('');
                  }}
                  className={`px-3 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                    auditSubView === tab.id
                      ? 'bg-[#D97706] text-white border-[#D97706]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                  }`}
                >
                  {language === 'am' ? tab.am : tab.en}
                </button>
              ))}
            </div>

            {(auditSubView === 'three_way' || auditSubView === 'dropbox' || auditSubView === 'exceptions') && (
              <div className="flex items-center gap-1.5 shrink-0">
                <Calendar className="w-3.5 h-3.5 text-[#D97706]" />
                <input
                  type="date"
                  value={auditDate}
                  onChange={(e) => setAuditDate(e.target.value || todayISO)}
                  className="px-2.5 py-1.5 text-xs font-mono font-semibold bg-white border border-amber-200 rounded-lg"
                />
              </div>
            )}
          </div>

          {auditSubView === 'three_way' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-amber-100">
                <div className="flex items-center gap-2.5">
                  <Scale className="w-5 h-5 text-[#D97706]" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      {language === 'am'
                        ? 'የቦኖ ሣጥን እና ባለ 3-መንገድ ኦዲት ማጠቃለያ'
                        : 'Drop Box & 3-Way Audit Comparison'}
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      {language === 'am'
                        ? 'የካሸር ገቢ = የድሮፕ ቦክስ ቆጠራ = የባር፣ ኪችን እና ጀበና ቡና ዕቃ'
                        : 'Cashier Collected Revenue vs Locked Drop Box Physical Count vs Bar/Kitchen/Jebena Issued Goods'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTaskId('complete_info')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#2E5A3D] bg-[#ECFDF5] hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>{language === 'am' ? 'ሙሉ ዘገባ እይ' : 'Open Full Reports'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-emerald-200">
                  <div className="text-[11px] font-semibold text-[#2E5A3D] uppercase">
                    {language === 'am' ? '1. የካሸር ገቢ' : '1. Cashier Revenue'}
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {formatETB(threeWaySelected.cashierTotalRevenue)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                    Replenish {formatETB(threeWaySelected.cashReplenishTotal + threeWaySelected.transferCreditReplenishTotal, false)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                  <div className="text-[11px] font-semibold text-[#D97706] uppercase">
                    {language === 'am' ? '2. የድሮፕ ቦክስ ቆጠራ' : '2. Drop Box Physical'}
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {formatETB(threeWaySelected.dropBoxPhysicalTotal)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                    Bar {formatETB(threeWaySelected.dropBoxByStation.Bar, false)} · Kit {formatETB(threeWaySelected.dropBoxByStation.Kitchen, false)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-semibold text-slate-600 uppercase">
                    {language === 'am' ? '3. የተሰጡ ዕቃዎች' : '3. Issued Goods'}
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {formatETB(threeWaySelected.issuedGoodsTotal)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                    Jebena {formatETB(threeWaySelected.issuedByStation['Jebena Buna'], false)}
                  </div>
                </div>
                <div
                  className={`p-3.5 rounded-xl border ${
                    threeWaySelected.isBalanced
                      ? 'bg-[#ECFDF5] border-emerald-200'
                      : 'bg-rose-50 border-rose-200'
                  }`}
                >
                  <div className="text-[11px] font-semibold uppercase text-slate-700">
                    {language === 'am' ? 'ሚዛን እና ልዩነት' : '3-Way Status'}
                  </div>
                  <div
                    className={`mt-1 text-sm font-bold ${
                      threeWaySelected.isBalanced ? 'text-[#2E5A3D]' : 'text-rose-700'
                    }`}
                  >
                    {threeWaySelected.isBalanced
                      ? language === 'am'
                        ? 'ሚዛኑ ትክክል ነው'
                        : 'Balanced (0 Variance)'
                      : language === 'am'
                      ? `ልዩነት: ${formatETB(threeWaySelected.discrepancyRevenueVsDropBox)}`
                      : `Variance: ${formatETB(threeWaySelected.discrepancyRevenueVsDropBox)}`}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                    Rev vs Box: {formatETB(threeWaySelected.discrepancyRevenueVsDropBox)} · Box vs Goods: {formatETB(threeWaySelected.discrepancyDropBoxVsIssued)}
                  </div>
                </div>
              </div>
            </div>
          )}

          {auditSubView === 'dropbox' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 no-print">
              <form
                onSubmit={handleSaveDropBox}
                className="bg-white border border-amber-200 rounded-xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <div className="flex items-center gap-2.5 pb-3 border-b border-amber-100">
                  <Box className="w-5 h-5 text-[#D97706]" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {language === 'am'
                        ? 'የተቆለፈ የቦኖ ሣጥን ቆጠራ መዝግብ'
                        : 'Record Locked Drop Box Physical Count'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {language === 'am'
                        ? 'ከባር፣ ኪችን ወይም ጀበና ቡና ሣጥን የተቆጠሩ ቦኖዎችን ይመዝግቡ።'
                        : 'Count plastic bonos recovered from Bar, Kitchen, or Jebena Buna drop box.'}
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {language === 'am' ? 'ክፍል ይምረጡ (Station LOV)' : 'Select Station (LOV)'}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {DROPBOX_STATIONS.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setDropStation(st)}
                        className={`py-2 px-3 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                          dropStation === st
                            ? 'bg-[#D97706] text-white border-[#D97706]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  {STANDARD_BONO_VALUES.map((val) => (
                    <div key={val} className="p-2.5 rounded-lg bg-amber-50/50 border border-amber-200">
                      <div className="font-mono font-bold text-[#D97706] mb-1">{val} ETB</div>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={dropDenomQtys[val] ?? ''}
                        onChange={(e) =>
                          setDropDenomQtys((prev) => ({ ...prev, [val]: e.target.value }))
                        }
                        placeholder="Qty"
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono tabular-nums"
                      />
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-end gap-2 text-xs">
                  <div className="flex-1 min-w-[110px]">
                    <label className="block font-semibold text-slate-600 mb-1">Custom ETB</label>
                    <input
                      type="number"
                      min="1"
                      value={customDenomValue}
                      onChange={(e) => setCustomDenomValue(e.target.value)}
                      placeholder="150"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div className="w-24">
                    <label className="block font-semibold text-slate-600 mb-1">Qty</label>
                    <input
                      type="number"
                      min="1"
                      value={customDenomQty}
                      onChange={(e) => setCustomDenomQty(e.target.value)}
                      placeholder="Qty"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddCustomDenom}
                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-[#D97706] border border-amber-200 font-bold rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                {customLines.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {customLines.map((cl, idx) => (
                      <span
                        key={`${cl.bonoValue}-${idx}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 border border-amber-200 rounded-lg font-mono"
                      >
                        {cl.quantity}×{cl.bonoValue} ETB
                        <button
                          type="button"
                          onClick={() =>
                            setCustomLines((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'የከፈተው ሰው' : 'Opened By'}
                    </label>
                    <input
                      type="text"
                      required
                      value={dropOpenedBy}
                      onChange={(e) => setDropOpenedBy(e.target.value)}
                      placeholder={activeUser.name}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'ማስታወሻ (አማራጭ)' : 'Notes (Optional)'}
                    </label>
                    <input
                      type="text"
                      value={dropNotes}
                      onChange={(e) => setDropNotes(e.target.value)}
                      placeholder={language === 'am' ? 'የምሽት ፈረቃ ቆጠራ' : 'Shift box count note'}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="w-full py-2.5 bg-[#D97706] hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl cursor-pointer transition-colors"
                >
                  {language === 'am'
                    ? `የ${dropStation} ድሮፕ ቦክስ ቆጠራ አስቀምጥ`
                    : `Save ${dropStation} Drop Box Count`}
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="px-5 py-3.5 border-b border-slate-200 bg-amber-50/70 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">
                    {language === 'am' ? 'የተመዘገቡ የድሮፕ ቦክስ ቆጠራዎች' : 'Recorded Drop Box Counts'}
                  </span>
                  <span className="text-xs font-mono font-bold text-[#D97706] tabular-nums">
                    {formatETB(threeWaySelected.dropBoxPhysicalTotal)} · Bar {dropBoxByStationEntries.Bar.count} · Kit {dropBoxByStationEntries.Kitchen.count}
                  </span>
                </div>
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto text-xs">
                  {dayDropBoxLogs.length === 0 ? (
                    <div className="py-10 text-center text-slate-500">
                      {language === 'am'
                        ? 'ለተመረጠው ቀን የተመዘገበ የድሮፕ ቦክስ ቆጠራ የለም።'
                        : 'No physical Drop Box counts recorded for this date yet.'}
                    </div>
                  ) : (
                    dayDropBoxLogs.map((entry) => (
                      <div key={entry.id} className="p-4 flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="font-bold text-slate-900">
                            {entry.station} Box · Opened by {entry.openedBy || entry.createdBy}
                          </div>
                          <div className="font-mono text-slate-600">
                            {formatDenominationSummary(entry.denominations ?? [])}
                          </div>
                          {entry.notes && <div className="text-slate-500">{entry.notes}</div>}
                        </div>
                        <div className="font-mono font-bold text-[#2E5A3D] tabular-nums shrink-0">
                          {formatETB(entry.collectedCash ?? entry.expectedCash ?? 0)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {auditSubView === 'exceptions' && (
            <div className="space-y-4 no-print">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleSaveException}
                  className="bg-white border border-amber-200 rounded-xl p-5 space-y-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-xs"
                >
                  <div className="flex items-center gap-2.5 pb-2.5 border-b border-amber-100">
                    <FileWarning className="w-5 h-5 text-[#D97706]" />
                    <h3 className="text-sm font-bold text-slate-900">
                      {language === 'am' ? 'የቦኖ ልዩነት መመዝገቢያ' : 'Bono Exception Logger'}
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Exception Type</label>
                      <select
                        value={excType}
                        onChange={(e) => setExcType(e.target.value as BonoExceptionType)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {EXCEPTION_TYPES.map((et) => (
                          <option key={et} value={et}>
                            {et}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Station</label>
                      <select
                        value={excStation}
                        onChange={(e) => setExcStation(e.target.value as '' | BonoStation)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">All / Unspecified</option>
                        {DROPBOX_STATIONS.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Waiter / Staff</label>
                      <select
                        value={excWaiterId}
                        onChange={(e) => setExcWaiterId(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">No specific waiter</option>
                        {waiterOptions.map((w) => (
                          <option key={w.id} value={w.id}>
                            {language === 'am' ? w.amharicName || w.name : w.badgeLabel}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Variance (ETB)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={excAmount}
                        onChange={(e) => setExcAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  <input
                    type="text"
                    required
                    value={excNotes}
                    onChange={(e) => setExcNotes(e.target.value)}
                    placeholder="Explain incident, table #, or bono serial variance..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />

                  <button
                    type="submit"
                    disabled={busyKey !== null}
                    className="w-full py-2.5 bg-[#D97706] hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-xl cursor-pointer transition-colors"
                  >
                    {language === 'am' ? 'ልዩነቱን መዝግብ' : 'Log Bono Exception'}
                  </button>
                </form>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="px-5 py-3.5 border-b border-slate-200 bg-amber-50/70">
                    <span className="text-sm font-bold text-slate-900">
                      {language === 'am' ? 'የተመዘገቡ የቦኖ ልዩነቶች' : 'Logged Bono Exceptions'}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto text-xs">
                    {bonoExceptions.length === 0 ? (
                      <div className="py-10 text-center text-slate-500">
                        {language === 'am' ? 'ምንም የተመዘገበ ልዩነት የለም።' : 'No bono exceptions flagged.'}
                      </div>
                    ) : (
                      bonoExceptions.map((ex) => (
                        <div key={ex.id} className="p-4 flex items-start justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="font-bold text-rose-700">
                              {ex.exceptionType ?? 'Exception'}
                              {ex.station ? ` · ${ex.station}` : ''}
                              {ex.waiterName ? ` · ${ex.waiterName}` : ''}
                            </div>
                            <div className="text-slate-700">{ex.notes}</div>
                            <div className="text-[11px] text-slate-500">
                              {formatDisplayDate(ex.date, calendarMode, language)} · {ex.createdBy}
                            </div>
                          </div>
                          <div className="font-mono font-bold text-rose-700 tabular-nums shrink-0">
                            {formatETB(ex.expectedCash ?? 0)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-amber-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="px-5 py-3.5 border-b border-amber-100 bg-amber-50/70 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                    <span className="text-sm font-bold text-slate-900">
                      {language === 'am'
                        ? 'ከፍተኛ ዋጋ ያላቸው የቦኖ እንቅስቃሴዎች (>= 200 ብር)'
                        : 'High-Value Bono Alerts (>= 200 ETB)'}
                    </span>
                  </div>
                  <TableExportBar
                    onExportCsv={() =>
                      exportToCSV(
                        `high-value-bono-alerts-${auditDate}`,
                        ['Date', 'Event Type', 'Waiter / Cashier', 'Denominations', 'Expected (ETB)', 'Collected (ETB)', 'Recorded By'],
                        highValueAlerts.map((e) => [
                          e.date,
                          e.eventType,
                          e.waiterName || e.cashierName || '-',
                          formatDenominationSummary(e.denominations ?? []),
                          e.expectedCash ?? 0,
                          e.collectedCash ?? 0,
                          e.createdBy,
                        ])
                      )
                    }
                  />
                </div>
                {highValueAlerts.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    {language === 'am'
                      ? 'ምንም ከፍተኛ ዋጋ ያለው እንቅስቃሴ የለም።'
                      : 'No high-value (>= 200 ETB) bono issuances or settlements logged yet.'}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
                    {highValueAlerts.slice(0, 50).map((entry) => (
                      <div key={entry.id} className="px-5 py-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="font-bold text-slate-900">
                            {entry.eventType} · {entry.waiterName || entry.cashierName}
                          </div>
                          <div className="text-slate-600 font-mono">
                            {formatDisplayDate(entry.date, calendarMode, language)} ·{' '}
                            {formatDenominationSummary(entry.denominations ?? [])}
                          </div>
                        </div>
                        <div className="font-mono font-bold text-[#D97706] tabular-nums shrink-0">
                          {formatETB(entry.collectedCash ?? entry.expectedCash ?? 0)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {auditSubView === 'bonos_voids' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 no-print">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder={t.common.search}
                      className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-52"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: 'ALL', label: 'All' },
                        { id: 'kitchen_ticket', label: 'Kitchen' },
                        { id: 'bar_bono', label: 'Bar' },
                        { id: 'butchery_bono', label: 'Butchery' },
                        { id: 'jebena_buna', label: 'Jebena Buna' },
                        { id: 'VOIDED', label: 'Voided Only' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setBonoStreamFilter(f.id)}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border cursor-pointer ${
                          bonoStreamFilter === f.id
                            ? 'bg-[#D97706] text-white border-[#D97706]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      'owner-bonos-and-voids',
                      ['Date', 'Bono #', 'Stream', 'Item', 'Qty', 'Total (ETB)', 'Status', 'Void Reason', 'Voided By', 'Recorded By'],
                      unifiedAuditBonos.map((b) => [
                        b.date,
                        b.bonoNumber,
                        b.stream,
                        b.itemName,
                        b.quantity,
                        b.totalAmount,
                        b.status,
                        b.voidReason,
                        b.voidedBy,
                        b.recordedBy,
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Bono # & Stream</th>
                      <th className="py-2.5 px-4">Item</th>
                      <th className="py-2.5 px-4 text-right">Qty</th>
                      <th className="py-2.5 px-4 text-right">Amount (ETB)</th>
                      <th className="py-2.5 px-4">Status / Void Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {unifiedAuditBonos.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">
                          {t.common.noData}
                        </td>
                      </tr>
                    ) : (
                      unifiedAuditBonos.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 tabular-nums">
                            {formatDisplayDate(b.date, calendarMode, language)}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-mono font-bold text-slate-900">{b.bonoNumber}</div>
                            <div className="text-[11px] text-slate-500">{b.stream}</div>
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-900">
                            {b.itemName}
                            {b.creditParty && (
                              <span className="ml-1.5 text-[11px] font-normal text-amber-800">
                                · Credit ({b.creditParty})
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">{b.quantity}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                            {formatETB(b.totalAmount)}
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                b.voided
                                  ? 'text-rose-700'
                                  : b.status === 'Synced with Cashier'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {b.voided && <Ban className="w-3 h-3" />}
                              {b.status}
                            </span>
                            {b.voided && b.voidReason && (
                              <div className="text-[11px] text-rose-700">
                                {b.voidReason} {b.voidedBy ? `(${b.voidedBy})` : ''}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {auditSubView === 'bottles' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 no-print">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder={t.common.search}
                      className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-48"
                    />
                  </div>
                  {(
                    [
                      { id: 'ALL', label: language === 'am' ? 'ሁሉም' : 'All Sides' },
                      { id: 'Customer', label: language === 'am' ? 'ለደንበኛ የተሰጠ' : 'Given to Customer' },
                      {
                        id: 'Beer Distributor',
                        label: language === 'am' ? 'ከቢራ አከፋፋዮች' : 'From Beer Distributors',
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setBottleSideFilter(f.id)}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border cursor-pointer ${
                        bottleSideFilter === f.id
                          ? 'bg-[#D97706] text-white border-[#D97706]'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  {(
                    [
                      { id: 'ALL', label: language === 'am' ? 'ሁሉም መለኪያ' : 'All Units' },
                      { id: 'Bottle', label: language === 'am' ? 'ነጠላ ጠርሙስ' : 'Single Bottles' },
                      { id: 'Crate', label: language === 'am' ? 'ሳጥን' : 'Crates' },
                    ] as const
                  ).map((uTab) => (
                    <button
                      key={uTab.id}
                      type="button"
                      onClick={() => setBottleUnitFilter(uTab.id)}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border cursor-pointer ${
                        bottleUnitFilter === uTab.id
                          ? 'bg-[#4D7C5B] text-white border-[#4D7C5B]'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {uTab.label}
                    </button>
                  ))}
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      'owner-empty-bottle-ledger',
                      ['Date', 'Side', 'Party Name', 'Item', 'Returned', 'Total', 'Unit', 'Status', 'Recorded By'],
                      filteredBottleLedger.map((b) => [
                        b.date,
                        b.partyType,
                        b.partyName,
                        b.itemName,
                        b.returnedQty ?? 0,
                        b.quantity,
                        b.unit,
                        b.returnStatus ?? 'Pending',
                        b.recordedBy,
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Side & Party</th>
                      <th className="py-2.5 px-4">Beverage Item</th>
                      <th className="py-2.5 px-4 text-right">Returned / Total</th>
                      <th className="py-2.5 px-4">Return Status</th>
                      <th className="py-2.5 px-4 text-right no-print">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredBottleLedger.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">
                          {t.common.noData}
                        </td>
                      </tr>
                    ) : (
                      filteredBottleLedger.map((b) => {
                        const returned = b.returnedQty ?? 0;
                        const progress = b.returnStatus ?? 'Pending';
                        return (
                          <tr key={b.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 tabular-nums">
                              {formatDisplayDate(b.date, calendarMode, language)}
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="font-bold text-slate-900">{b.partyName}</div>
                              <div className="text-[11px] text-slate-500">
                                {b.partyType === 'Customer'
                                  ? language === 'am'
                                    ? 'ለደንበኛ የተሰጠ'
                                    : 'Given to Customer'
                                  : b.partyType === 'Beer Distributor' || b.partyType === 'Supplier'
                                  ? language === 'am'
                                    ? 'ከቢራ አከፋፋዮች'
                                    : 'From Beer Distributors'
                                  : b.partyType}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-900">{b.itemName}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                              {returned}/{b.quantity} {b.unit}
                            </td>
                            <td className="py-2.5 px-4 font-semibold">
                              <span
                                className={
                                  progress === 'Full Return'
                                    ? 'text-emerald-700'
                                    : progress === 'Partial Return'
                                    ? 'text-amber-700'
                                    : 'text-rose-700'
                                }
                              >
                                {progress}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right no-print">
                              {progress === 'Full Return' ? (
                                <span className="text-emerald-700 font-semibold">
                                  {language === 'am' ? 'ተጠናቋል' : 'Completed'}
                                </span>
                              ) : (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busyKey !== null}
                                    onClick={() =>
                                      runLocked(`owner-part-${b.id}`, () => {
                                        updateBottleReturnProgress({ entryId: b.id, action: 'partial' });
                                      })
                                    }
                                    className="px-2.5 py-1 bg-white border border-amber-300 text-amber-800 hover:bg-amber-50 disabled:opacity-50 font-bold rounded cursor-pointer whitespace-nowrap"
                                  >
                                    {language === 'am' ? 'ተመለሰ በከፊል' : 'Partial Return'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyKey !== null}
                                    onClick={() =>
                                      runLocked(`owner-full-${b.id}`, () => {
                                        updateBottleReturnProgress({ entryId: b.id, action: 'full' });
                                      })
                                    }
                                    className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded cursor-pointer whitespace-nowrap"
                                  >
                                    {language === 'am' ? 'ተመለሰ በሙሉ' : 'Full Return'}
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {auditSubView === 'locks_trail' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 no-print">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                    <Lock className="w-4 h-4 text-[#D97706]" />
                    <span>{language === 'am' ? 'የተዘጉ ቀናት (Day Locks)' : 'Day Locks Control'}</span>
                  </div>
                  <TableExportBar
                    onExportCsv={() =>
                      exportToCSV(
                        'owner-day-locks',
                        ['Date', 'Locked', 'Locked By', 'Locked At', 'Handover ID', 'Unlocked By', 'Unlock Reason'],
                        db.dayLocks.map((d) => [
                          d.date,
                          d.locked ? 'Locked' : 'Unlocked',
                          d.lockedBy,
                          d.lockedAt,
                          d.handoverId ?? '',
                          d.unlockedBy ?? '',
                          d.unlockReason ?? '',
                        ])
                      )
                    }
                  />
                </div>
                <div className="overflow-x-auto max-h-64 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                      <tr>
                        <th className="py-2.5 px-4">Date</th>
                        <th className="py-2.5 px-4">Lock Status</th>
                        <th className="py-2.5 px-4">Locked By</th>
                        <th className="py-2.5 px-4">Unlock Audit</th>
                        <th className="py-2.5 px-4 text-right no-print">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {db.dayLocks.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-500">
                            {language === 'am' ? 'ምንም የተዘጋ ቀን የለም።' : 'No day lock records yet.'}
                          </td>
                        </tr>
                      ) : (
                        db.dayLocks.map((lock) => (
                          <tr key={lock.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-mono font-bold tabular-nums">
                              {formatDisplayDate(lock.date, calendarMode, language)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold">
                              <span className={lock.locked ? 'text-amber-800' : 'text-emerald-700'}>
                                {lock.locked ? 'Day Locked' : 'Unlocked'}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-slate-600">{lock.lockedBy}</td>
                            <td className="py-2.5 px-4 text-slate-600">
                              {lock.unlockedBy
                                ? `${lock.unlockedBy} · ${lock.unlockReason || ''}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-right no-print">
                              {lock.locked ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setUnlockTargetDate(lock.date);
                                    setUnlockReason('');
                                  }}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#D97706] hover:bg-amber-700 text-white font-bold rounded-lg cursor-pointer"
                                >
                                  <Unlock className="w-3.5 h-3.5" />
                                  <span>{language === 'am' ? 'ቀኑን ክፈት' : 'Unlock Day'}</span>
                                </button>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 no-print">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder={t.common.search}
                      className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-60"
                    />
                  </div>
                  <TableExportBar
                    onExportCsv={() =>
                      exportToCSV(
                        'owner-system-audit-trail',
                        ['Timestamp', 'User', 'Role', 'Module', 'Action', 'Summary'],
                        filteredAuditLogs.map((l) => [
                          l.timestamp,
                          l.userName,
                          t.roles[l.userRole],
                          l.module,
                          l.action,
                          l.summary,
                        ])
                      )
                    }
                  />
                </div>
                <div className="overflow-x-auto max-h-80 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                      <tr>
                        <th className="py-2.5 px-4">Date</th>
                        <th className="py-2.5 px-4">User & Role</th>
                        <th className="py-2.5 px-4">Module</th>
                        <th className="py-2.5 px-4">Action</th>
                        <th className="py-2.5 px-4">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredAuditLogs.map((l) => (
                        <tr key={l.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 tabular-nums whitespace-nowrap">
                            {formatDisplayDate(l.timestamp.slice(0, 10), calendarMode, language)}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-slate-900">{l.userName}</div>
                            <div className="text-[11px] text-slate-500">{t.roles[l.userRole]}</div>
                          </td>
                          <td className="py-2.5 px-4 font-medium">{l.module}</td>
                          <td className="py-2.5 px-4 font-mono">{l.action}</td>
                          <td className="py-2.5 px-4 text-slate-700">{l.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {auditSubView === 'store' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-amber-600" />
                  <h2 className="text-sm font-bold text-slate-950">
                    {language === 'am'
                      ? 'ከስቶር ኪፐር ጋር ሂሳብ መተሳሰብ እና ጥያቄዎች'
                      : 'Storekeeper Reconciliation & Requests'}
                  </h2>
                </div>
              </div>

              {pendingReconciliations.length === 0 && pendingOwnerReqs.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  {language === 'am'
                    ? 'ምንም ያልተረጋገጠ የስቶር ማተሳሰቢያ ወይም ጥያቄ የለም።'
                    : 'No pending storekeeper reconciliations or replenishment requests.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {pendingReconciliations.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3.5 rounded-lg bg-amber-50/60 border border-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="space-y-0.5 text-xs">
                        <div className="font-bold text-slate-950">{rec.periodLabel}</div>
                        <div className="text-slate-600 tabular-nums">
                          {rec.submittedBy} · In {formatETB(rec.totalStockInValue)} · Out{' '}
                          {formatETB(rec.totalStockOutValue)} · System Rem{' '}
                          <strong className="text-slate-950">
                            {formatETB(rec.remainingStoreValue)}
                          </strong>
                        </div>
                        {rec.physicalStockValue !== undefined && (() => {
                          const variance =
                            rec.varianceAmount ?? rec.physicalStockValue - rec.remainingStoreValue;
                          return (
                            <div className="tabular-nums text-slate-700">
                              {language === 'am' ? 'የተቆጠረ ስቶክ' : 'Physical Count'}:{' '}
                              <strong className="font-mono text-slate-950">
                                {formatETB(rec.physicalStockValue)}
                              </strong>{' '}
                              · {language === 'am' ? 'ልዩነት' : 'Variance'}:{' '}
                              <strong
                                className={`font-mono ${
                                  variance >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {variance > 0 ? `+${formatETB(variance)}` : formatETB(variance)}
                              </strong>
                            </div>
                          );
                        })()}
                        {rec.varianceNote && (
                          <div className="text-slate-500">{rec.varianceNote}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          runLocked(`confirm-rec-${rec.id}`, () => {
                            const r = confirmStoreReconciliation(rec.id);
                            setFeedback({
                              ok: r.ok,
                              text: r.ok
                                ? language === 'am'
                                  ? 'የስቶር ሂሳብ ተተሳስቧል።'
                                  : 'Store reconciliation confirmed.'
                                : r.error ?? 'Error',
                            });
                          })
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg cursor-pointer shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{language === 'am' ? 'ሂሳቡን አጽድቅ' : 'Confirm Reconciliation'}</span>
                      </button>
                    </div>
                  ))}

                  {pendingOwnerReqs.map((req) => (
                    <div
                      key={req.id}
                      className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-bold text-slate-900">
                          {req.quantity} {req.unit} · {req.itemName}
                        </div>
                        <div className="text-slate-500">
                          {req.requestedBy} · {formatDisplayDate(req.date, calendarMode, language)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            runLocked(`owner-fulfill-${req.id}`, () => {
                              fulfillRequisition(req.id);
                            })
                          }
                          className="px-3 py-1.5 bg-[#4D7C5B] hover:bg-[#3d6349] disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer"
                        >
                          {language === 'am' ? 'ፍቀድ' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            runLocked(`owner-reject-${req.id}`, () => {
                              rejectRequisition(req.id);
                            })
                          }
                          className="px-2.5 py-1.5 bg-white border border-slate-300 disabled:opacity-50 text-rose-700 font-semibold rounded-lg cursor-pointer"
                        >
                          {language === 'am' ? 'ተው' : 'Reject'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {auditSubView === 'finance' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-sm font-bold text-slate-900 pb-2 border-b border-amber-100">
                {language === 'am' ? 'ከፋይናንስ የቀረበ ርክክብ' : 'Finance Submissions to Owner'}
              </div>
              {pendingFinanceSubs.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  {language === 'am' ? 'ከፋይናንስ የቀረበ ርክክብ የለም።' : 'No pending Finance submissions.'}
                </p>
              ) : (
                pendingFinanceSubs.map((sub) => (
                  <div
                    key={sub.id}
                    className="p-3 rounded-lg bg-amber-50/50 border border-amber-200 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="tabular-nums">
                      <div className="font-bold text-slate-900">{sub.periodLabel}</div>
                      <div className="text-slate-600">
                        Net Balance: <strong>{formatETB(sub.netBalance)}</strong> · By{' '}
                        {sub.submittedBy}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        runLocked(`ack-fin-${sub.id}`, () => {
                          acknowledgeFinanceSubmission(sub.id);
                        })
                      }
                      className="px-3.5 py-2 bg-[#D97706] hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer shrink-0"
                    >
                      {language === 'am' ? 'ተረክቤያለሁ' : 'Acknowledge'}
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TASK 4: APPROVE PAYROLL                                             */}
      {/* =================================================================== */}
      {currentTask === 'payroll' && (
        <div className="bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between pb-3 border-b border-amber-100">
            <div className="flex items-center gap-2.5">
              <FileCheck2 className="w-5 h-5 text-[#4D7C5B]" />
              <h2 className="text-base font-bold text-slate-900">
                {language === 'am' ? 'የሰራተኞችን ደሞዝ መፍቀድ (Payroll)' : 'Staff Payroll Approval'}
              </h2>
            </div>
          </div>

          {pendingPayrolls.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-[#2E5A3D] bg-[#ECFDF5] border border-emerald-200 rounded-xl p-4">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {language === 'am'
                  ? 'ሁሉም የቀረቡ ደሞዞች ጸድቀዋል።'
                  : 'All submitted payroll runs are approved.'}
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              {pendingPayrolls.map((run) => (
                <div
                  key={run.id}
                  className="p-4 rounded-xl bg-amber-50/50 border border-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="text-xs space-y-1">
                    <div className="text-sm font-bold text-slate-900">
                      {run.monthLabel} · {run.lines.length} Staff
                    </div>
                    <div className="text-slate-600 tabular-nums">
                      Gross {formatETB(run.totalGross)} · Net Pay{' '}
                      <strong className="text-[#2E5A3D]">{formatETB(run.totalNetPay)}</strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() =>
                      runLocked(`approve-payroll-${run.id}`, () => {
                        const r = approvePayrollRun(run.id);
                        setFeedback({
                          ok: r.ok,
                          text: r.ok
                            ? language === 'am'
                              ? `የ${run.monthLabel} ደሞዝ ጸድቋል።`
                              : `Payroll for ${run.monthLabel} approved.`
                            : r.error ?? 'Error',
                        });
                      })
                    }
                    className="px-4 py-2.5 bg-[#4D7C5B] hover:bg-[#3d6349] disabled:opacity-50 text-white text-xs font-bold rounded-lg cursor-pointer shrink-0"
                  >
                    {language === 'am' ? 'ደሞዙን ፍቀድ' : 'Approve Payroll'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TASK 5: COMPLETE INFORMATION CENTER (BY DAY / MONTH / YEAR LOV)     */}
      {/* =================================================================== */}
      {currentTask === 'complete_info' && (
        <div className="space-y-6">
          {/* Period Granularity & LOV Selection Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4 no-print">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Calendar className="w-5 h-5 text-amber-600" />
                <div>
                  <h2 className="text-base font-bold text-slate-950">
                    {language === 'am'
                      ? 'የባለቤት የተሟላ መረጃ (በቀናት / በወር / በዓመት LOV)'
                      : 'Owner Complete Information Viewer (By Day / Month / Year LOV)'}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {language === 'am'
                      ? `የተመረጠ ጊዜ: ${selectedPeriodLabel}`
                      : `Showing complete records for: ${selectedPeriodLabel}`}
                  </p>
                </div>
              </div>
              <TableExportBar onExportCsv={exportCompletePeriodCsv} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
              {/* Step 1: Day / Month / Year Switch */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  {language === 'am' ? '1. የጊዜ መለኪያ ይምረጡ' : '1. Period View (Day / Month / Year)'}
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'day', en: 'By Day', am: 'በቀናት' },
                      { id: 'month', en: 'By Month', am: 'በወር' },
                      { id: 'year', en: 'By Year', am: 'በዓመት' },
                    ] as const
                  ).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleGranularityChange(g.id)}
                      className={`py-2.5 px-3 rounded-lg font-bold border cursor-pointer whitespace-nowrap transition-colors ${
                        granularity === g.id
                          ? 'bg-[#D97706] text-white border-[#D97706]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                      }`}
                    >
                      {language === 'am' ? g.am : g.en}
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 2: Period Value LOV */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  {granularity === 'day'
                    ? language === 'am'
                      ? '2. ቀን ይምረጡ (Day LOV)'
                      : '2. Select Date (Day LOV)'
                    : granularity === 'month'
                    ? language === 'am'
                      ? '2. ወር ይምረጡ (Month LOV)'
                      : '2. Select Month (Month LOV)'
                    : language === 'am'
                    ? '2. ዓመት ይምረጡ (Year LOV)'
                    : '2. Select Year (Year LOV)'}
                </label>
                <select
                  value={selectedPeriod}
                  onChange={(e) => setSelectedPeriod(e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="ALL">
                    {granularity === 'day'
                      ? language === 'am'
                        ? 'ሁሉም ቀናት (All Recorded Days)'
                        : 'All Recorded Days'
                      : granularity === 'month'
                      ? language === 'am'
                        ? 'ሁሉም ወራት (All Recorded Months)'
                        : 'All Recorded Months'
                      : language === 'am'
                      ? 'ሁሉም ዓመታት (All Recorded Years)'
                      : 'All Recorded Years'}
                  </option>
                  {granularity === 'day' &&
                    periodOptions.days.map((d) => (
                      <option key={d} value={d}>
                        {formatDisplayDate(d, calendarMode, language)}
                        {d === todayISO ? (language === 'am' ? ' (ዛሬ)' : ' (Today)') : ''}
                      </option>
                    ))}
                  {granularity === 'month' &&
                    periodOptions.months.map((m) => (
                      <option key={m} value={m}>
                        {formatMonthLabel(m, calendarMode, language)}
                      </option>
                    ))}
                  {granularity === 'year' &&
                    periodOptions.years.map((y) => {
                      const etYear = toEthiopianDate(`${y}-06-01`).year;
                      return (
                        <option key={y} value={y}>
                          {y} ({etYear} {language === 'am' ? 'ዓ.ም' : 'E.C.'})
                        </option>
                      );
                    })}
                </select>
              </div>

              {/* Step 3: Complete Information Category LOV */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  {language === 'am'
                    ? '3. የመረጃ ዓይነት ይምረጡ (Information LOV)'
                    : '3. Select Information Area (LOV)'}
                </label>
                <select
                  value={infoDomain}
                  onChange={(e) => setInfoDomain(e.target.value as InfoDomain)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="all">
                    {language === 'am'
                      ? 'ሁሉም የተሟላ መረጃ (All Complete Information)'
                      : 'All Complete Information'}
                  </option>
                  <option value="income">
                    {language === 'am' ? 'ገቢ እና ሽያጭ (Income & Sales)' : 'Income & Collected Sales'}
                  </option>
                  <option value="expenses">
                    {language === 'am'
                      ? 'ወጪ እና የስቶር ግዢዎች (Expenses & Purchases)'
                      : 'Expenses & Store Purchases'}
                  </option>
                  <option value="bonos">
                    {language === 'am'
                      ? 'ባር፣ ኪችን፣ ስጋ ቤት እና ጀበና ቡና ቦኖዎች + ስረዛ'
                      : '4-Stream Bonos & Voids'}
                  </option>
                  <option value="store">
                    {language === 'am'
                      ? 'የስቶር ስቶክ እና እንቅስቃሴ (Store Stock & Movements)'
                      : 'Store Stock & Movements'}
                  </option>
                  <option value="crates">
                    {language === 'am'
                      ? 'ባዶ ሳጥኖች እና ጠርሙሶች (Empty Crates & Bottles)'
                      : 'Empty Crates & Bottles'}
                  </option>
                  <option value="assets">
                    {language === 'am'
                      ? 'ቋሚ ንብረቶች መዝገብ (Fixed Assets Register)'
                      : 'Fixed Assets Register'}
                  </option>
                  <option value="credit_handovers">
                    {language === 'am'
                      ? 'ዱቤ፣ ርክክብ እና ፋይናንስ (Credit & Handovers)'
                      : 'Credit, Handovers & Finance'}
                  </option>
                  <option value="payroll_loans">
                    {language === 'am'
                      ? 'ደሞዝ እና የሰራተኞች ብድር (Payroll & Staff Loans)'
                      : 'Payroll & Staff Loans'}
                  </option>
                </select>
              </div>
            </div>
          </div>

          {/* Comprehensive 8-Card KPI Strip (Visible ONLY in All Summary mode) */}
          {infoDomain === 'all' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'am' ? 'ጠቅላላ ገቢ' : 'Total Period Income'}
              </div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-emerald-700">
                {formatETB(completeReportData.totalIncome)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                Cash/Dig: {formatETB(completeReportData.cashDigitalIncome, false)} ·{' '}
                {completeReportData.incomeTxs.length} tx
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'am' ? 'ጠቅላላ ወጪ እና ግዢ' : 'Period Expenses & Purchases'}
              </div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-rose-700">
                {formatETB(completeReportData.totalExpenses)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {language === 'am' ? 'ግዢ' : 'Store POs'}:{' '}
                {formatETB(completeReportData.purchasesTotal, false)} (
                {completeReportData.purchases.length})
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'am' ? 'የተጣራ ቀሪ (Net Balance)' : 'Net Period Balance'}
              </div>
              <div
                className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${
                  completeReportData.netBalance >= 0 ? 'text-slate-950' : 'text-rose-700'
                }`}
              >
                {formatETB(completeReportData.netBalance)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {language === 'am' ? 'ያልተከፈለ ዱቤ' : 'Unsettled Credit'}:{' '}
                {formatETB(completeReportData.unsettledCredit, false)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'am' ? 'የ4ቱ ክፍሎች ቦኖ ሽያጭ' : '4-Stream Bonos Total'}
              </div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-950">
                {formatETB(completeReportData.totalBonoValue)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {completeReportData.totalBonoCount} {language === 'am' ? 'ቦኖ' : 'bonos'} ·{' '}
                <span className={completeReportData.voidedCount > 0 ? 'text-rose-700 font-semibold' : ''}>
                  {completeReportData.voidedCount} {language === 'am' ? 'የተሰረዙ' : 'voids'}
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'am' ? 'የስቶር ስቶክ እና እንቅስቃሴ' : 'Store Stock & Movements'}
              </div>
              <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-950">
                {formatETB(completeReportData.consumableStockValue)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                In {formatETB(completeReportData.stockInVal, false)} · Out{' '}
                {formatETB(completeReportData.stockOutVal, false)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'am' ? 'ባዶ ሳጥኖች እና ጠርሙሶች' : 'Open Empty Crates / Bottles'}
              </div>
              <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-amber-700">
                {completeReportData.openCrates} {language === 'am' ? 'ሳጥን' : 'Crates'} ·{' '}
                {completeReportData.openBottles} {language === 'am' ? 'ጠርሙስ' : 'Bottles'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {completeReportData.bottleEntries.length}{' '}
                {language === 'am' ? 'የተመዘገቡ በዚህ ጊዜ' : 'entries in period'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'am' ? 'የቋሚ ንብረቶች ዋጋ' : 'Fixed Assets Register'}
              </div>
              <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-950">
                {formatETB(completeReportData.fixedAssetsValue)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {completeReportData.fixedAssets.length} {language === 'am' ? 'ዓይነት' : 'assets'} ·{' '}
                {completeReportData.fixedAssetsRepair} {language === 'am' ? 'በጥገና' : 'under repair'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'am' ? 'ደሞዝ እና ብድር' : 'Payroll & Active Loans'}
              </div>
              <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-950">
                {formatETB(completeReportData.payrollNetTotal)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {completeReportData.payrolls.length} {language === 'am' ? 'ደሞዝ' : 'runs'} ·{' '}
                {language === 'am' ? 'ቀሪ ብድር' : 'Loans'}:{' '}
                {formatETB(completeReportData.activeLoanBalance, false)}
              </div>
            </div>
          </div>
          )}

          {/* All-in-One Executive Matrix when infoDomain === 'all' */}
          {infoDomain === 'all' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-950">
                  {language === 'am'
                    ? `የተሟላ የባለቤት መረጃ ማጠቃለያ — ${selectedPeriodLabel}`
                    : `Complete Operational & Financial Breakdown — ${selectedPeriodLabel}`}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="py-2.5 px-4">Domain / Department</th>
                      <th className="py-2.5 px-4 text-right">Records</th>
                      <th className="py-2.5 px-4 text-right">Amount / Value (ETB)</th>
                      <th className="py-2.5 px-4">Summary Details</th>
                      <th className="py-2.5 px-4 text-right no-print">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {language === 'am' ? 'ገቢ እና ሽያጭ (Income)' : 'Income & Collected Sales'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {completeReportData.incomeTxs.length}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-emerald-700">
                        {formatETB(completeReportData.totalIncome)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 tabular-nums">
                        Cash/Digital {formatETB(completeReportData.cashDigitalIncome, false)} ·
                        Unsettled Credit {formatETB(completeReportData.unsettledCredit, false)}
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setInfoDomain('income')}
                          className="text-amber-700 hover:underline font-bold cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {language === 'am'
                          ? 'ወጪ እና የስቶር ግዢዎች (Expenses)'
                          : 'Expenses & Store Purchases'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {completeReportData.expenseTxs.length + completeReportData.purchases.length}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-rose-700">
                        {formatETB(completeReportData.totalExpenses)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 tabular-nums">
                        Store Purchase Orders: {completeReportData.purchases.length} (
                        {formatETB(completeReportData.purchasesTotal, false)})
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setInfoDomain('expenses')}
                          className="text-amber-700 hover:underline font-bold cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {language === 'am'
                          ? 'ባር፣ ኪችን፣ ስጋ ቤት እና ጀበና ቡና ቦኖዎች'
                          : '4-Stream Bonos (Bar, Kitchen, Butchery, Jebena)'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {completeReportData.totalBonoCount}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-950">
                        {formatETB(completeReportData.totalBonoValue)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 tabular-nums">
                        Bar {formatETB(completeReportData.barTotal, false)} · Kitchen{' '}
                        {formatETB(completeReportData.kitchenTicketTotal, false)} · Butchery{' '}
                        {formatETB(completeReportData.butcheryTotal, false)} · Jebena{' '}
                        {formatETB(completeReportData.jebenaTotal, false)}
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setInfoDomain('bonos')}
                          className="text-amber-700 hover:underline font-bold cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {language === 'am'
                          ? 'የስቶር ስቶክ እና እንቅስቃሴ (Store)'
                          : 'Store Stock & Movements'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {completeReportData.movements.length}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-950">
                        {formatETB(completeReportData.consumableStockValue)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 tabular-nums">
                        Period Stock-In {formatETB(completeReportData.stockInVal, false)} · Stock-Out{' '}
                        {formatETB(completeReportData.stockOutVal, false)}
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setInfoDomain('store')}
                          className="text-amber-700 hover:underline font-bold cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {language === 'am'
                          ? 'ባዶ ሳጥኖች እና ጠርሙሶች'
                          : 'Empty Crates & Bottles'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {completeReportData.bottleEntries.length}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-amber-700">
                        {completeReportData.openCrates} Crates · {completeReportData.openBottles}{' '}
                        Bottles
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        Open Customer & Beer Distributor Crates/Bottles
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setInfoDomain('crates')}
                          className="text-amber-700 hover:underline font-bold cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {language === 'am' ? 'ቋሚ ንብረቶች መዝገብ' : 'Fixed Assets Register'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {completeReportData.fixedAssets.length}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-950">
                        {formatETB(completeReportData.fixedAssetsValue)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 tabular-nums">
                        Under Repair: {completeReportData.fixedAssetsRepair}
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setInfoDomain('assets')}
                          className="text-amber-700 hover:underline font-bold cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {language === 'am'
                          ? 'ርክክብ፣ ዱቤ እና ፋይናንስ'
                          : 'Credit, Handovers & Reconciliations'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {completeReportData.handovers.length +
                          completeReportData.financeSubs.length +
                          completeReportData.reconciliations.length}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-950">
                        {formatETB(
                          completeReportData.handovers.reduce((s, h) => s + h.netHandoverAmount, 0)
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 tabular-nums">
                        {completeReportData.handovers.length} Cashier ·{' '}
                        {completeReportData.reconciliations.length} Store ·{' '}
                        {completeReportData.financeSubs.length} Finance
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setInfoDomain('credit_handovers')}
                          className="text-amber-700 hover:underline font-bold cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {language === 'am' ? 'ደሞዝ እና የሰራተኞች ብድር' : 'Payroll & Staff Loans'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {completeReportData.payrolls.length}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-950">
                        {formatETB(completeReportData.payrollNetTotal)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 tabular-nums">
                        Active Loans Remaining: {formatETB(completeReportData.activeLoanBalance)}
                      </td>
                      <td className="py-2.5 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setInfoDomain('payroll_loans')}
                          className="text-amber-700 hover:underline font-bold cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Detailed Table per Selected Domain ONLY (Single-View Replacement) */}
          {infoDomain === 'income' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInfoDomain('all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer no-print"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ማጠቃለያ' : 'Summary'}</span>
                  </button>
                  <span className="text-sm font-bold text-slate-950">
                    {language === 'am' ? 'የገቢ እና ሽያጭ ዝርዝር' : 'Income & Collected Sales'} (
                    {completeReportData.incomeTxs.length})
                  </span>
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `owner-income-${selectedPeriod}`,
                      ['Date', 'Category', 'Description', 'Payment Method', 'Credit', 'Amount (ETB)'],
                      completeReportData.incomeTxs.map((t) => [
                        t.date,
                        t.category,
                        t.description,
                        t.paymentMethod,
                        t.isCredit ? (t.creditSettled ? 'Credit Settled' : 'Unsettled Credit') : 'Paid',
                        t.amount,
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-4">Description</th>
                      <th className="py-2.5 px-4">Payment</th>
                      <th className="py-2.5 px-4 text-right">Amount (ETB)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completeReportData.incomeTxs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          {language === 'am'
                            ? 'በዚህ ጊዜ ውስጥ የተመዘገበ ገቢ የለም።'
                            : 'No income transactions recorded for this period.'}
                        </td>
                      </tr>
                    ) : (
                      completeReportData.incomeTxs.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 tabular-nums">
                            {formatDisplayDate(t.date, calendarMode, language)}
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-800">{t.category}</td>
                          <td className="py-2.5 px-4 text-slate-700">{t.description}</td>
                          <td className="py-2.5 px-4 text-slate-600">
                            {t.paymentMethod}
                            {t.isCredit && !t.creditSettled ? ' (Credit Unpaid)' : ''}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-emerald-700">
                            {formatETB(t.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {infoDomain === 'expenses' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInfoDomain('all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer no-print"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ማጠቃለያ' : 'Summary'}</span>
                  </button>
                  <span className="text-sm font-bold text-slate-950">
                    {language === 'am' ? 'ወጪዎች እና የስቶር ግዢዎች' : 'Expenses & Store Purchases'} (
                    {completeReportData.expenseTxs.length} / {completeReportData.purchases.length} POs)
                  </span>
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `owner-expenses-${selectedPeriod}`,
                      ['Date', 'Category', 'Description', 'Method', 'Amount (ETB)'],
                      completeReportData.expenseTxs.map((t) => [
                        t.date,
                        t.category,
                        t.description,
                        t.paymentMethod,
                        t.amount,
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-4">Description</th>
                      <th className="py-2.5 px-4">Payment</th>
                      <th className="py-2.5 px-4 text-right">Amount (ETB)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completeReportData.expenseTxs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          {language === 'am'
                            ? 'በዚህ ጊዜ ውስጥ የተመዘገበ ወጪ የለም።'
                            : 'No expense records found for this period.'}
                        </td>
                      </tr>
                    ) : (
                      completeReportData.expenseTxs.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 tabular-nums">
                            {formatDisplayDate(t.date, calendarMode, language)}
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-800">{t.category}</td>
                          <td className="py-2.5 px-4 text-slate-700">{t.description}</td>
                          <td className="py-2.5 px-4 text-slate-600">{t.paymentMethod}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-rose-700">
                            {formatETB(t.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {infoDomain === 'bonos' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInfoDomain('all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer no-print"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ማጠቃለያ' : 'Summary'}</span>
                  </button>
                  <span className="text-sm font-bold text-slate-950">
                    {language === 'am'
                      ? 'የባር፣ የኪችን፣ የስጋ ቤት እና የጀበና ቡና ቦኖዎች'
                      : '4-Stream Bonos, Tickets & Voids'}{' '}
                    ({completeReportData.periodBarSales.length + completeReportData.periodKitchenBonos.length})
                  </span>
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `owner-bonos-${selectedPeriod}`,
                      ['Date', 'Stream', 'Bono #', 'Item / Dish', 'Qty', 'Total (ETB)', 'Status', 'Void Reason'],
                      [
                        ...completeReportData.periodBarSales.map((b) => [
                          b.date,
                          'Bar Bono',
                          b.bonoNumber ?? b.id,
                          b.itemName,
                          b.quantity,
                          b.totalAmount,
                          b.cashierStatus ?? 'Synced with Cashier',
                          b.voidReason ?? '',
                        ]),
                        ...completeReportData.periodKitchenBonos.map((k) => [
                          k.date,
                          k.ticketType === 'butchery_bono'
                            ? 'Butchery Bono'
                            : k.ticketType === 'jebena_buna'
                            ? 'Jebena Buna'
                            : 'Kitchen Ticket',
                          k.bonoNumber,
                          k.dishName,
                          k.quantity,
                          k.totalAmount,
                          k.cashierStatus,
                          k.voidReason ?? '',
                        ]),
                      ]
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Stream</th>
                      <th className="py-2.5 px-4">Bono #</th>
                      <th className="py-2.5 px-4">Item / Dish</th>
                      <th className="py-2.5 px-4 text-right">Qty</th>
                      <th className="py-2.5 px-4 text-right">Total (ETB)</th>
                      <th className="py-2.5 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completeReportData.periodBarSales.length === 0 &&
                    completeReportData.periodKitchenBonos.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-500">
                          {language === 'am'
                            ? 'በዚህ ጊዜ ውስጥ የተመዘገበ ቦኖ የለም።'
                            : 'No bonos or tickets recorded for this period.'}
                        </td>
                      </tr>
                    ) : (
                      <>
                        {completeReportData.periodBarSales.map((b) => (
                          <tr key={b.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 tabular-nums">
                              {formatDisplayDate(b.date, calendarMode, language)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-700">Bar Bono</td>
                            <td className="py-2.5 px-4 font-mono">{b.bonoNumber ?? b.id}</td>
                            <td className="py-2.5 px-4 font-semibold text-slate-900">
                              {b.itemName}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                              {b.quantity}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                              {formatETB(b.totalAmount)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold">
                              <span
                                className={
                                  b.voided || b.cashierStatus === 'Voided'
                                    ? 'text-rose-700'
                                    : b.cashierStatus === 'Pending Cashier'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }
                              >
                                {b.cashierStatus ?? 'Synced with Cashier'}
                                {b.voidReason ? ` (${b.voidReason})` : ''}
                              </span>
                            </td>
                          </tr>
                        ))}
                        {completeReportData.periodKitchenBonos.map((k) => (
                          <tr key={k.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 tabular-nums">
                              {formatDisplayDate(k.date, calendarMode, language)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-700">
                              {k.ticketType === 'butchery_bono'
                                ? 'Butchery Bono'
                                : k.ticketType === 'jebena_buna'
                                ? 'Jebena Buna'
                                : 'Kitchen Ticket'}
                            </td>
                            <td className="py-2.5 px-4 font-mono">{k.bonoNumber}</td>
                            <td className="py-2.5 px-4 font-semibold text-slate-900">
                              {k.dishName}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                              {k.quantity}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                              {formatETB(k.totalAmount)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold">
                              <span
                                className={
                                  k.voided || k.cashierStatus === 'Voided'
                                    ? 'text-rose-700'
                                    : k.cashierStatus === 'Pending Cashier'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }
                              >
                                {k.cashierStatus}
                                {k.voidReason ? ` (${k.voidReason})` : ''}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {infoDomain === 'store' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInfoDomain('all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer no-print"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ማጠቃለያ' : 'Summary'}</span>
                  </button>
                  <span className="text-sm font-bold text-slate-950">
                    {language === 'am' ? 'የስቶር እንቅስቃሴ (Stock Movements)' : 'Store Stock Movements'} (
                    {completeReportData.movements.length})
                  </span>
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `owner-store-movements-${selectedPeriod}`,
                      ['Date', 'Type', 'Item', 'Qty', 'Unit', 'Total Value (ETB)', 'Dept / Supplier'],
                      completeReportData.movements.map((m) => [
                        m.date,
                        m.type,
                        m.itemName,
                        m.quantity,
                        m.unit,
                        m.totalValue,
                        m.department || m.supplierName || 'Main Store',
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4">Item</th>
                      <th className="py-2.5 px-4 text-right">Qty</th>
                      <th className="py-2.5 px-4 text-right">Value (ETB)</th>
                      <th className="py-2.5 px-4">Dept / Supplier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completeReportData.movements.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-500">
                          {language === 'am'
                            ? 'በዚህ ጊዜ ውስጥ የስቶር እንቅስቃሴ የለም።'
                            : 'No store movements recorded for this period.'}
                        </td>
                      </tr>
                    ) : (
                      completeReportData.movements.map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 tabular-nums">
                            {formatDisplayDate(m.date, calendarMode, language)}
                          </td>
                          <td className="py-2.5 px-4 font-semibold">
                            <span
                              className={
                                m.type === 'stock_in' ? 'text-emerald-700' : 'text-rose-700'
                              }
                            >
                              {m.type === 'stock_in'
                                ? 'Stock-In'
                                : m.type === 'stock_out'
                                ? 'Issued'
                                : 'Wastage'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-900">{m.itemName}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {m.quantity} {m.unit}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                            {formatETB(m.totalValue)}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">
                            {m.department || m.supplierName || 'Main Store'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {infoDomain === 'crates' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInfoDomain('all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer no-print"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ማጠቃለያ' : 'Summary'}</span>
                  </button>
                  <span className="text-sm font-bold text-slate-950">
                    {language === 'am'
                      ? 'ባዶ ሳጥኖች እና ጠርሙሶች'
                      : 'Empty Crates & Bottles Ledger'}{' '}
                    ({completeReportData.bottleEntries.length})
                  </span>
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `owner-empty-crates-${selectedPeriod}`,
                      ['Date', 'Side', 'Party', 'Item', 'Returned', 'Total', 'Unit', 'Status'],
                      completeReportData.bottleEntries.map((b) => [
                        b.date,
                        b.partyType,
                        b.partyName,
                        b.itemName,
                        b.returnedQty ?? 0,
                        b.quantity,
                        b.unit,
                        b.returnStatus ?? 'Pending',
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Side & Party</th>
                      <th className="py-2.5 px-4">Item</th>
                      <th className="py-2.5 px-4 text-right">Returned / Total</th>
                      <th className="py-2.5 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completeReportData.bottleEntries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          {language === 'am'
                            ? 'በዚህ ጊዜ ውስጥ የባዶ ሳጥን/ጠርሙስ መዝገብ የለም።'
                            : 'No empty crate or bottle entries recorded for this period.'}
                        </td>
                      </tr>
                    ) : (
                      completeReportData.bottleEntries.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 tabular-nums">
                            {formatDisplayDate(b.date, calendarMode, language)}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="font-bold text-slate-900">{b.partyName}</span>{' '}
                            <span className="text-slate-500">({b.partyType})</span>
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-800">{b.itemName}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                            {b.returnedQty ?? 0}/{b.quantity} {b.unit}
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-700">
                            {b.returnStatus ?? 'Pending'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {infoDomain === 'assets' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInfoDomain('all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer no-print"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ማጠቃለያ' : 'Summary'}</span>
                  </button>
                  <span className="text-sm font-bold text-slate-950">
                    {language === 'am'
                      ? 'የሆቴሉ ቋሚ ንብረቶች መዝገብ (Fixed Assets Register)'
                      : 'Fixed Assets Register'}{' '}
                    ({completeReportData.fixedAssets.length})
                  </span>
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `owner-fixed-assets-${todayISO}`,
                      ['Code', 'Asset Name', 'Category', 'Location', 'Qty', 'Lifespan', 'Status', 'Total Value (ETB)'],
                      completeReportData.fixedAssets.map((a) => [
                        a.sku,
                        a.name,
                        a.subCategory ?? 'Fixed Asset',
                        a.brandOrLocation ?? 'Main Store',
                        a.quantity,
                        a.lifespan ?? '-',
                        a.assetStatus ?? 'Active',
                        a.quantity * a.wacCost,
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Code</th>
                      <th className="py-2.5 px-4">Asset</th>
                      <th className="py-2.5 px-4">Location</th>
                      <th className="py-2.5 px-4 text-right">Qty</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Total Value (ETB)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completeReportData.fixedAssets.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-500">{a.sku}</td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {language === 'am' ? a.amharicName || a.name : a.name}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">
                          {a.brandOrLocation ?? 'Main Store'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {a.quantity} {a.unit}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">
                          <span
                            className={
                              (a.assetStatus ?? 'Active') === 'Under Repair'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }
                          >
                            {a.assetStatus ?? 'Active'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                          {formatETB(a.quantity * a.wacCost)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {infoDomain === 'credit_handovers' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInfoDomain('all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer no-print"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ማጠቃለያ' : 'Summary'}</span>
                  </button>
                  <span className="text-sm font-bold text-slate-950">
                    {language === 'am'
                      ? 'የካሸር፣ የስቶር እና የፋይናንስ ርክክቦች'
                      : 'Cashier Handovers, Store Reconciliations & Finance Submissions'}
                  </span>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Workflow</th>
                      <th className="py-2.5 px-4">Submitted By</th>
                      <th className="py-2.5 px-4 text-right">Amount (ETB)</th>
                      <th className="py-2.5 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completeReportData.handovers.length === 0 &&
                    completeReportData.reconciliations.length === 0 &&
                    completeReportData.financeSubs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          {language === 'am'
                            ? 'በዚህ ጊዜ ውስጥ የተመዘገበ ርክክብ የለም።'
                            : 'No handovers or reconciliations recorded for this period.'}
                        </td>
                      </tr>
                    ) : (
                      <>
                        {completeReportData.handovers.map((h) => (
                          <tr key={h.id}>
                            <td className="py-2.5 px-4 tabular-nums">
                              {formatDisplayDate(h.date, calendarMode, language)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-900">
                              Cashier → Finance Handover
                            </td>
                            <td className="py-2.5 px-4 text-slate-700">{h.cashierName}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                              {formatETB(h.netHandoverAmount)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-emerald-700">
                              {h.status}
                            </td>
                          </tr>
                        ))}
                        {completeReportData.reconciliations.map((r) => (
                          <tr key={r.id}>
                            <td className="py-2.5 px-4 tabular-nums">
                              {formatDisplayDate(r.date, calendarMode, language)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-900">
                              Store → Owner Reconciliation
                            </td>
                            <td className="py-2.5 px-4 text-slate-700">{r.submittedBy}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                              {formatETB(r.remainingStoreValue)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-amber-700">
                              {r.status}
                            </td>
                          </tr>
                        ))}
                        {completeReportData.financeSubs.map((f) => (
                          <tr key={f.id}>
                            <td className="py-2.5 px-4 tabular-nums">
                              {formatDisplayDate(f.date, calendarMode, language)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-900">
                              Finance → Owner Summary
                            </td>
                            <td className="py-2.5 px-4 text-slate-700">{f.submittedBy}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                              {formatETB(f.netBalance)}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-800">
                              {f.status}
                            </td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {infoDomain === 'payroll_loans' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInfoDomain('all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer no-print"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ማጠቃለያ' : 'Summary'}</span>
                  </button>
                  <span className="text-sm font-bold text-slate-950">
                    {language === 'am' ? 'ደሞዝ እና የሰራተኞች ብድር' : 'Payroll Runs & Staff Loans'}
                  </span>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Period / Employee</th>
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4 text-right">Gross / Principal</th>
                      <th className="py-2.5 px-4 text-right">Net / Remaining</th>
                      <th className="py-2.5 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completeReportData.payrolls.map((run) => (
                      <tr key={run.id}>
                        <td className="py-2.5 px-4 font-bold text-slate-900">
                          {run.monthLabel} ({run.lines.length} Staff)
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">Payroll Run</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatETB(run.totalGross)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-emerald-700">
                          {formatETB(run.totalNetPay)}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">
                          {run.approvalStatus ?? 'Pending Owner Approval'}
                        </td>
                      </tr>
                    ))}
                    {db.loans.map((loan) => (
                      <tr key={loan.id}>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {loan.employeeName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{loan.type}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatETB(loan.principalAmount)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-amber-700">
                          {formatETB(loan.remainingBalance)}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">{loan.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TASK 6: STAFF, ROLES & PASSWORDS (3 SINGLE-VIEW TABS IN PLACE)      */}
      {/* =================================================================== */}
      {currentTask === 'staff_passwords' && permissions.canManageUsers && (
        <div className="bg-white border border-amber-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden no-print">
          <div className="px-6 py-4 bg-amber-50/80 text-slate-900 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-[#D97706]" />
              <h2 className="text-base font-bold">
                {language === 'am'
                  ? 'የሚና መብቶች፣ ይለፍ ቃል እና የሰራተኛ መመዝገቢያ'
                  : 'Role Rights, Passwords & Staff Directory'}
              </h2>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setStaffSubTab('onboarding')}
                className={`px-3.5 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
                  staffSubTab === 'onboarding'
                    ? 'bg-[#D97706] text-white border-[#D97706]'
                    : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'የሰራተኛ ምዝገባ (Onboarding)' : 'Staff Onboarding & Directory'}
              </button>
              <button
                type="button"
                onClick={() => setStaffSubTab('rights')}
                className={`px-3.5 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
                  staffSubTab === 'rights'
                    ? 'bg-[#D97706] text-white border-[#D97706]'
                    : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'የሚና መብቶች እና ይለፍ ቃል' : 'Role Rights & Passwords'}
              </button>
              <button
                type="button"
                onClick={() => setStaffSubTab('qr_menu')}
                className={`px-3.5 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
                  staffSubTab === 'qr_menu'
                    ? 'bg-[#D97706] text-white border-[#D97706]'
                    : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'QR ሜኑ ማተሚያ' : 'QR Menu & Print'}
              </button>
              <button
                type="button"
                onClick={() => setStaffSubTab('backup')}
                className={`px-3.5 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
                  staffSubTab === 'backup'
                    ? 'bg-[#D97706] text-white border-[#D97706]'
                    : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'ባክአፕ እና ዳታ ማጽጃ' : 'Backup & Data Clean'}
              </button>
            </div>
          </div>

            {staffModalFeedback && (
              <div
                className={`mx-5 mt-3 px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between ${
                  staffModalFeedback.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                <span>{staffModalFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setStaffModalFeedback(null)}
                  className="cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs">
              {staffSubTab === 'rights' && (
                <div className="space-y-4">
                  {/* Simple Quick Role Username, Password & 1-Click Reset Table */}
                  <div className="rounded-xl bg-white border border-amber-200 overflow-hidden">
                    <div className="px-4 py-3 bg-[#FFFBEB] border-b border-amber-100 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        <KeyRound className="w-4 h-4 text-[#D97706]" />
                        <span>
                          {language === 'am'
                            ? 'ቀላል የሚና Username እና ፓስወርድ መስጫ / Reset'
                            : 'Simple Role Username, Password & Reset'}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-600">
                        {language === 'am'
                          ? `መነሻ ፓስወርድ ${UNIFIED_DEFAULT_PASSWORD} ነው · በመጀመሪያ መግቢያ የግል ፓስወርድ ይጠይቃል`
                          : `Unified default password is ${UNIFIED_DEFAULT_PASSWORD} · Staff set personal password on first login`}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase">
                            <th className="py-2.5 px-3">{language === 'am' ? 'ሚና (Role)' : 'Role'}</th>
                            <th className="py-2.5 px-3">{language === 'am' ? 'ትክክለኛ Username' : 'Role Username'}</th>
                            <th className="py-2.5 px-3">{language === 'am' ? 'አዲስ ፓስወርድ' : 'Set Password'}</th>
                            <th className="py-2.5 px-3 text-right">{language === 'am' ? 'እርምጃ' : 'Save / Reset'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {ACTIVE_UI_ROLES
                            .filter((r) => activeUser.role === 'owner' || r !== 'owner')
                            .map((r) => {
                              const rp = db.rolePermissions?.find((item) => item.role === r);
                              const liveUsername = getCurrentRoleUsername(r);
                              const draftUsername = quickUsernames[r] ?? liveUsername;
                              const draftPassword = quickPasswords[r] ?? '';
                              const showPwd = Boolean(quickShowPwd[r]);
                              const isCustomPwd = Boolean(rp?.passwordCustomized);
                              return (
                                <tr key={r} className="hover:bg-amber-50/30">
                                  <td className="py-2.5 px-3 align-middle">
                                    <div className="font-bold text-slate-900">
                                      {language === 'am'
                                        ? `${ROLE_DISPLAY_META[r].amharicLabel}`
                                        : ROLE_DISPLAY_META[r].label}
                                    </div>
                                    <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                                      <span>
                                        {language === 'am'
                                          ? ROLE_DISPLAY_META[r].label
                                          : ROLE_DISPLAY_META[r].amharicLabel}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                                          isCustomPwd
                                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                            : 'bg-amber-50 text-amber-800 border-amber-200'
                                        }`}
                                      >
                                        {isCustomPwd
                                          ? language === 'am'
                                            ? 'የግል ፓስወርድ'
                                            : 'Personal'
                                          : language === 'am'
                                          ? `መነሻ: ${UNIFIED_DEFAULT_PASSWORD}`
                                          : `Default: ${UNIFIED_DEFAULT_PASSWORD}`}
                                      </span>
                                      {rp && !rp.active && (
                                        <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                                          {language === 'am' ? 'ታግዷል' : 'Disabled'}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 align-middle">
                                    <input
                                      type="text"
                                      value={draftUsername}
                                      onChange={(e) =>
                                        setQuickUsernames((prev) => ({
                                          ...prev,
                                          [r]: e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''),
                                        }))
                                      }
                                      placeholder={DEFAULT_ROLE_USERNAMES[r]}
                                      className="w-36 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                                    />
                                  </td>
                                  <td className="py-2.5 px-3 align-middle">
                                    <div className="relative w-44">
                                      <input
                                        type={showPwd ? 'text' : 'password'}
                                        value={draftPassword}
                                        onChange={(e) =>
                                          setQuickPasswords((prev) => ({
                                            ...prev,
                                            [r]: e.target.value,
                                          }))
                                        }
                                        placeholder={
                                          language === 'am' ? '4+ ቁምፊ (አዲስ)' : 'New password (4+)'
                                        }
                                        className="w-full pl-2.5 pr-8 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setQuickShowPwd((prev) => ({
                                            ...prev,
                                            [r]: !prev[r],
                                          }))
                                        }
                                        aria-label={showPwd ? 'Hide password' : 'Show password'}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                                      >
                                        {showPwd ? (
                                          <EyeOff className="w-3.5 h-3.5" />
                                        ) : (
                                          <Eye className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 align-middle text-right">
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={busyKey !== null}
                                        onClick={() =>
                                          void runAsyncLocked(`quick-save-${r}`, async () => {
                                            const cleanU = draftUsername.trim();
                                            const cleanP = draftPassword.trim();
                                            if (cleanU.length < 2) {
                                              setStaffModalFeedback({
                                                ok: false,
                                                text:
                                                  language === 'am'
                                                    ? 'Username ቢያንስ 2 ቁምፊ መሆን አለበት።'
                                                    : 'Username must be at least 2 characters.',
                                              });
                                              return;
                                            }
                                            if (cleanP.length > 0 && cleanP.length < 4) {
                                              setStaffModalFeedback({
                                                ok: false,
                                                text:
                                                  language === 'am'
                                                    ? 'ፓስወርድ ቢያንስ 4 ቁምፊ መሆን አለበት።'
                                                    : 'Password must be at least 4 characters.',
                                              });
                                              return;
                                            }
                                            const res = await saveRolePermissionConfig({
                                              role: r,
                                              active: rp?.active ?? true,
                                              modules: rp?.modules?.length
                                                ? rp.modules
                                                : ROLE_DISPLAY_META[r].defaultModules,
                                              capabilities: {
                                                ...ROLE_PERMISSION_DEFAULTS[r],
                                                ...(rp?.capabilities ?? {}),
                                              },
                                              roleUsername: cleanU,
                                              ...(cleanP ? { newPassword: cleanP } : {}),
                                            });
                                            if (res.ok) {
                                              setQuickPasswords((prev) => ({ ...prev, [r]: '' }));
                                              setQuickUsernames((prev) => ({
                                                ...prev,
                                                [r]: res.username ?? cleanU,
                                              }));
                                              setStaffModalFeedback({
                                                ok: true,
                                                text:
                                                  language === 'am'
                                                    ? `${ROLE_DISPLAY_META[r].amharicLabel} ተዘምኗል -> Username: ${res.username ?? cleanU}${cleanP ? ' (አዲስ ፓስወርድ ተቀምጧል)' : ''}`
                                                    : `Saved ${ROLE_DISPLAY_META[r].label} -> Username: ${res.username ?? cleanU}${cleanP ? ' (New password active)' : ''}`,
                                              });
                                            } else {
                                              setStaffModalFeedback({
                                                ok: false,
                                                text: res.error ?? 'Failed to save role login.',
                                              });
                                            }
                                          })
                                        }
                                        className="px-3 py-1.5 bg-[#4D7C5B] hover:bg-[#3d6349] disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer"
                                      >
                                        {language === 'am' ? 'አስቀምጥ' : 'Save'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busyKey !== null}
                                        onClick={() =>
                                          void runAsyncLocked(`quick-reset-${r}`, async () => {
                                            const res = await saveRolePermissionConfig({
                                              role: r,
                                              active: true,
                                              modules: rp?.modules?.length
                                                ? rp.modules
                                                : ROLE_DISPLAY_META[r].defaultModules,
                                              capabilities: {
                                                ...ROLE_PERMISSION_DEFAULTS[r],
                                                ...(rp?.capabilities ?? {}),
                                              },
                                              resetToDefault: true,
                                            });
                                            if (res.ok) {
                                              setQuickPasswords((prev) => ({ ...prev, [r]: '' }));
                                              setQuickUsernames((prev) => ({
                                                ...prev,
                                                [r]: res.username ?? DEFAULT_ROLE_USERNAMES[r],
                                              }));
                                                setStaffModalFeedback({
                                                  ok: true,
                                                  text:
                                                    language === 'am'
                                                      ? `${ROLE_DISPLAY_META[r].amharicLabel} ወደ መነሻ Reset ተደርጓል -> Username: ${res.username ?? DEFAULT_ROLE_USERNAMES[r]} · Password: ${res.resetPasswordHint ?? UNIFIED_DEFAULT_PASSWORD}`
                                                      : `Reset ${ROLE_DISPLAY_META[r].label} -> Username: ${res.username ?? DEFAULT_ROLE_USERNAMES[r]} · Password: ${res.resetPasswordHint ?? UNIFIED_DEFAULT_PASSWORD}`,
                                                });
                                              } else {
                                                setStaffModalFeedback({
                                                  ok: false,
                                                  text: res.error ?? 'Failed to reset role login.',
                                                });
                                              }
                                            })
                                          }
                                          className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 font-semibold rounded-lg cursor-pointer"
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                          <span>
                                            {language === 'am'
                                              ? `ወደ ${UNIFIED_DEFAULT_PASSWORD}`
                                              : `Reset (${UNIFIED_DEFAULT_PASSWORD})`}
                                          </span>
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Detailed Role Modules & Capabilities Matrix */}
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-amber-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-100">
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        <ShieldCheck className="w-4 h-4 text-[#D97706]" />
                        <span>
                          {language === 'am'
                            ? 'የሚና ሞጁል እና ፈቃድ ማስተካከያ'
                            : 'Role Modules & Capabilities Matrix (Firestore Synced)'}
                        </span>
                      </div>
                      <select
                        value={matrixRole}
                        onChange={(e) => loadRoleIntoMatrix(e.target.value as UserRole)}
                        className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold text-xs"
                      >
                        {ACTIVE_UI_ROLES
                          .filter((r) => activeUser.role === 'owner' || r !== 'owner')
                          .map((r) => (
                            <option key={r} value={r}>
                              {language === 'am'
                                ? `${ROLE_DISPLAY_META[r].amharicLabel} (${ROLE_DISPLAY_META[r].label})`
                                : ROLE_DISPLAY_META[r].label}
                            </option>
                          ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="space-y-2">
                        <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={matrixActive}
                            disabled={matrixRole === 'owner'}
                            onChange={(e) => setMatrixActive(e.target.checked)}
                            className="rounded border-slate-300 text-[#D97706]"
                          />
                          <span>
                            {language === 'am' ? 'ይህ ሚና ንቁ ነው (Active Role)' : 'Role Access Enabled (Active)'}
                          </span>
                        </label>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            {language === 'am' ? 'የሚና Username' : 'Role Login Username'}
                          </label>
                          <input
                            type="text"
                            value={matrixRoleUsername}
                            onChange={(e) =>
                              setMatrixRoleUsername(
                                e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, '')
                              )
                            }
                            placeholder={DEFAULT_ROLE_USERNAMES[matrixRole]}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            {language === 'am' ? 'አዲስ የሚና ይለፍ ቃል (አማራጭ)' : 'New Role Password (Optional)'}
                          </label>
                          <input
                            type="password"
                            value={matrixNewPassword}
                            onChange={(e) => setMatrixNewPassword(e.target.value)}
                            placeholder={
                              language === 'am'
                                ? 'ለመቀየር ቢያንስ 4 ቁምፊ ያስገቡ'
                                : 'Enter 4+ chars to update password'
                            }
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="font-semibold text-slate-700 mb-1.5">
                          {language === 'am' ? 'የሚታዩ ሞጁሎች (Modules)' : 'Allowed Workspace Modules'}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {ACTIVE_APP_MODULES.map((mod) => {
                            const checked = matrixModules.includes(mod);
                            return (
                              <label
                                key={mod}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                                  checked
                                    ? 'bg-amber-50 border-[#D97706] text-amber-900'
                                    : 'bg-white border-slate-200 text-slate-600'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setMatrixModules((prev) =>
                                      prev.includes(mod)
                                        ? prev.filter((m) => m !== mod)
                                        : [...prev, mod]
                                    )
                                  }
                                  className="rounded border-slate-300 text-[#D97706]"
                                />
                                <span>{mod}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <div className="font-semibold text-slate-700 mb-1.5">
                          {language === 'am' ? 'ቁልፍ ፈቃዶች (Capabilities)' : 'Key Role Capabilities'}
                        </div>
                        <div className="grid grid-cols-1 gap-1 max-h-28 overflow-y-auto pr-1">
                          {(
                            [
                              ['canManageUsers', 'Manage Users & Passwords'],
                              ['canApproveExpenses', 'Approve Expenses'],
                              ['canRunPayroll', 'Run / Approve Payroll'],
                              ['canManageInventory', 'Manage Store Inventory'],
                              ['canManageMenu', 'Manage Menu & Availability'],
                              ['canProcessPosPayment', 'Cashier Bono Settlement'],
                              ['canRecordSales', 'Record Station Sales'],
                            ] as Array<[PermissionCapabilityKey, string]>
                          ).map(([capKey, capLabel]) => (
                            <label
                              key={capKey}
                              className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(matrixCaps[capKey])}
                                onChange={(e) =>
                                  setMatrixCaps((prev) => ({
                                    ...prev,
                                    [capKey]: e.target.checked,
                                  }))
                                }
                                className="rounded border-slate-300 text-[#4D7C5B]"
                              />
                              <span>{capLabel}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runAsyncLocked(`reset-role-${matrixRole}`, async () => {
                            const res = await saveRolePermissionConfig({
                              role: matrixRole,
                              active: true,
                              modules: ROLE_DISPLAY_META[matrixRole].defaultModules,
                              capabilities: ROLE_PERMISSION_DEFAULTS[matrixRole],
                              resetToDefault: true,
                            });
                            if (res.ok) {
                              setMatrixNewPassword('');
                              setMatrixActive(true);
                              setMatrixRoleUsername(res.username ?? DEFAULT_ROLE_USERNAMES[matrixRole]);
                              setMatrixModules([...ROLE_DISPLAY_META[matrixRole].defaultModules]);
                              setMatrixCaps({ ...ROLE_PERMISSION_DEFAULTS[matrixRole] });
                              setStaffModalFeedback({
                                ok: true,
                                text:
                                  language === 'am'
                                    ? `${ROLE_DISPLAY_META[matrixRole].amharicLabel} ወደ መነሻ Reset ተደርጓል -> Username: ${res.username ?? DEFAULT_ROLE_USERNAMES[matrixRole]} · Password: ${res.resetPasswordHint ?? UNIFIED_DEFAULT_PASSWORD}`
                                    : `Reset ${ROLE_DISPLAY_META[matrixRole].label} -> Username: ${res.username ?? DEFAULT_ROLE_USERNAMES[matrixRole]} · Password: ${res.resetPasswordHint ?? UNIFIED_DEFAULT_PASSWORD}`,
                              });
                            } else {
                              setStaffModalFeedback({
                                ok: false,
                                text: res.error ?? 'Failed to reset role rights.',
                              });
                            }
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 font-bold rounded-lg cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>
                          {language === 'am'
                            ? `ወደ ${UNIFIED_DEFAULT_PASSWORD} Reset አድርግ`
                            : `Reset to Default (${UNIFIED_DEFAULT_PASSWORD})`}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null || matrixModules.length === 0}
                        onClick={() =>
                          void runAsyncLocked(`save-role-${matrixRole}`, async () => {
                            if (matrixNewPassword.trim() && matrixNewPassword.trim().length < 4) {
                              setStaffModalFeedback({
                                ok: false,
                                text:
                                  language === 'am'
                                    ? 'የይለፍ ቃል ቢያንስ 4 ቁምፊ መሆን አለበት።'
                                    : 'Role password must be at least 4 characters.',
                              });
                              return;
                            }
                            const res = await saveRolePermissionConfig({
                              role: matrixRole,
                              active: matrixActive,
                              modules: matrixModules,
                              capabilities: matrixCaps,
                              ...(matrixRoleUsername.trim()
                                ? { roleUsername: matrixRoleUsername.trim() }
                                : {}),
                              ...(matrixNewPassword.trim()
                                ? { newPassword: matrixNewPassword.trim() }
                                : {}),
                            });
                            setStaffModalFeedback(
                              res.ok
                                ? {
                                    ok: true,
                                    text:
                                      language === 'am'
                                        ? `የ${ROLE_DISPLAY_META[matrixRole].amharicLabel} መብቶች እና መግቢያ (@${res.username ?? matrixRoleUsername}) ተቀምጠዋል።`
                                        : `Saved rights & login (@${res.username ?? matrixRoleUsername}) for ${ROLE_DISPLAY_META[matrixRole].label}.`,
                                  }
                                : { ok: false, text: res.error ?? 'Failed to save role rights.' }
                            );
                            if (res.ok) setMatrixNewPassword('');
                          })
                        }
                        className="px-4 py-2 bg-[#4D7C5B] hover:bg-[#3d6349] disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer"
                      >
                        {busyKey === `save-role-${matrixRole}`
                          ? '...'
                          : language === 'am'
                          ? 'የሚና መብቶችን እና ይለፍ ቃል አስቀምጥ'
                          : 'Save Role Rights & Password'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {staffSubTab === 'onboarding' && (
                <div className="space-y-4">
                  {/* Role Coverage Checklist */}
                  <div className="p-4 rounded-xl bg-[#FFFBEB]/80 border border-amber-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-900">
                        {language === 'am'
                          ? '1. የሚመዘገብ የስራ ሚና ይምረጡ'
                          : '1. Select Staff Role to Onboard'}
                      </div>
                      <span className="text-[11px] text-slate-600">
                        {language === 'am'
                          ? 'በአንድ እርምጃ መግቢያ እና የደመወዝ መዝገብ በአንድ ላይ ይፈጠራል።'
                          : 'Creates Login + HR Payroll record atomically in one step.'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                      {(
                        [
                          'cashier',
                          'storekeeper',
                          'barman',
                          'kitchen',
                          'waiter',
                          'finance',
                          'manager',
                        ] as UserRole[]
                      ).map((r) => {
                        const count = db.users.filter((u) => u.role === r && u.active).length;
                        const selected = onboardRole === r;
                        return (
                          <button
                            key={r}
                            type="button"
                            onClick={() => {
                              setOnboardRole(r);
                              setOnboardUsername(suggestUsernameForRole(r));
                              setStaffModalFeedback(null);
                            }}
                            className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#D97706] text-white border-[#D97706]'
                                : count > 0
                                ? 'bg-emerald-50/70 text-emerald-950 border-emerald-200 hover:bg-emerald-100/70'
                                : 'bg-white text-slate-800 border-amber-200 hover:bg-amber-50'
                            }`}
                          >
                            <div className="font-bold text-xs truncate">
                              {language === 'am'
                                ? ROLE_DISPLAY_META[r].amharicLabel
                                : ROLE_DISPLAY_META[r].label}
                            </div>
                            <div
                              className={`text-[10px] mt-0.5 font-medium ${
                                selected
                                  ? 'text-amber-50'
                                  : count > 0
                                  ? 'text-[#2E5A3D]'
                                  : 'text-amber-700'
                              }`}
                            >
                              {count > 0
                                ? language === 'am'
                                  ? `${count} ተመዝግቧል`
                                  : `${count} Active`
                                : language === 'am'
                                ? 'ይመዝገብ'
                                : 'Needs staff'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Credential Confirmation Card */}
                  {onboardCreatedCard && (
                    <div className="p-4 rounded-xl bg-[#ECFDF5] border border-emerald-300 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-sm font-bold text-[#2E5A3D]">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>
                            {language === 'am'
                              ? 'አዲስ ሰራተኛ ተመዝግቧል — ለመግባት ዝግጁ ነው'
                              : 'Staff Registered — Login Ready'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-800 flex flex-wrap gap-x-4 gap-y-1">
                          <span>
                            <strong>{onboardCreatedCard.name}</strong> ({onboardCreatedCard.roleLabel})
                          </span>
                          <span>
                            Username: <strong className="font-mono">{onboardCreatedCard.username}</strong>
                          </span>
                          <span>
                            Password:{' '}
                            <strong className="font-mono">{onboardCreatedCard.initialPassword}</strong>
                          </span>
                          {onboardCreatedCard.empCode && (
                            <span>
                              Code: <strong className="font-mono">{onboardCreatedCard.empCode}</strong>
                            </span>
                          )}
                        </div>
                        {onboardCreatedCard.initialPassword === UNIFIED_DEFAULT_PASSWORD && (
                          <div className="text-[11px] text-emerald-800">
                            {language === 'am'
                              ? 'በመጀመሪያ መግቢያ ሲገቡ የግል ፓስወርድ እንዲቀይሩ ይጠየቃሉ።'
                              : 'Staff will be prompted to set their personal password on first sign-in.'}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setOnboardCreatedCard(null)}
                        className="px-3 py-1.5 text-xs font-semibold bg-white border border-emerald-300 text-emerald-900 rounded-lg cursor-pointer"
                      >
                        {language === 'am' ? 'ዝጋ' : 'Dismiss'}
                      </button>
                    </div>
                  )}

                  {/* Guided One-Step Onboarding Form */}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (busyKey !== null) return;
                      setStaffModalFeedback(null);
                      const initialPwd = onboardUseCustomPass
                        ? onboardCustomPass.trim()
                        : UNIFIED_DEFAULT_PASSWORD;
                      const res = await runAsyncLocked('onboard-staff', () =>
                        onboardStaffMember({
                          role: onboardRole,
                          name: onboardName,
                          amharicName: onboardAmharicName,
                          username: onboardUsername,
                          phone: onboardPhone,
                          basicSalary: onboardSalary ? Number(onboardSalary) : 0,
                          bankOrTelebirr: onboardBank,
                          email: onboardEmail,
                          password: initialPwd,
                        })
                      );
                      if (!res) return;
                      if (!res.ok || !res.user) {
                        setStaffModalFeedback({
                          ok: false,
                          text: res.error ?? 'Could not register staff member.',
                        });
                        return;
                      }

                      setOnboardCreatedCard({
                        name: res.user.name,
                        roleLabel:
                          language === 'am'
                            ? ROLE_DISPLAY_META[res.user.role].amharicLabel
                            : ROLE_DISPLAY_META[res.user.role].label,
                        username: res.user.username || onboardUsername,
                        initialPassword: res.initialPassword || UNIFIED_DEFAULT_PASSWORD,
                        empCode: res.employee?.employeeCode,
                      });
                      setStaffModalFeedback({
                        ok: true,
                        text:
                          language === 'am'
                            ? `${res.user.name} (@${res.user.username}) በተሳካ ሁኔታ ተመዝግቧል።`
                            : `Onboarded ${res.user.name} (@${res.user.username}) cleanly.`,
                      });
                      // Auto-clear form cleanly after action
                      setOnboardName('');
                      setOnboardAmharicName('');
                      setOnboardPhone('');
                      setOnboardSalary('');
                      setOnboardBank('');
                      setOnboardEmail('');
                      setOnboardCustomPass('');
                      setOnboardUseCustomPass(false);
                      const base = DEFAULT_ROLE_USERNAMES[onboardRole] || onboardRole;
                      setOnboardUsername(`${base}${db.users.filter((u) => u.role === onboardRole).length + 2}`);
                    }}
                    className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-900 flex items-center gap-2">
                        <UserPlus className="w-4 h-4 text-[#D97706]" />
                        <span>
                          {language === 'am'
                            ? `2. አዲስ ${ROLE_DISPLAY_META[onboardRole].amharicLabel} መመዝገቢያ`
                            : `2. Register New ${ROLE_DISPLAY_META[onboardRole].label}`}
                        </span>
                      </div>
                      <span className="text-[11px] font-medium text-slate-600">
                        {language === 'am'
                          ? `መነሻ ፓስወርድ: ${UNIFIED_DEFAULT_PASSWORD}`
                          : `Default Password: ${UNIFIED_DEFAULT_PASSWORD}`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {language === 'am' ? 'ሙሉ ስም *' : 'Full Name *'}
                        </label>
                        <input
                          type="text"
                          required
                          value={onboardName}
                          onChange={(e) => setOnboardName(e.target.value)}
                          placeholder={language === 'am' ? 'ምሳሌ: አበበ ከበደ' : 'e.g. Selamawit Girma'}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {language === 'am' ? 'ስም በአማርኛ (አማራጭ)' : 'Amharic Name (Optional)'}
                        </label>
                        <input
                          type="text"
                          value={onboardAmharicName}
                          onChange={(e) => setOnboardAmharicName(e.target.value)}
                          placeholder={language === 'am' ? 'ሰላማዊት ግርማ' : 'Optional Amharic display'}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {language === 'am' ? 'የመግቢያ Username *' : 'Login Username *'}
                        </label>
                        <input
                          type="text"
                          required
                          value={onboardUsername}
                          onChange={(e) =>
                            setOnboardUsername(
                              e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, '')
                            )
                          }
                          placeholder={DEFAULT_ROLE_USERNAMES[onboardRole]}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {language === 'am' ? 'ስልክ ቁጥር' : 'Phone Number'}
                        </label>
                        <input
                          type="text"
                          value={onboardPhone}
                          onChange={(e) => setOnboardPhone(e.target.value)}
                          placeholder="+251 9..."
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {language === 'am' ? 'ወርሃዊ ደመወዝ (ETB)' : 'Basic Salary (ETB, Optional)'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          value={onboardSalary}
                          onChange={(e) => setOnboardSalary(e.target.value)}
                          placeholder="0"
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {language === 'am' ? 'ባንክ / ቴሌብር (አማራጭ)' : 'Bank / Telebirr (Optional)'}
                        </label>
                        <input
                          type="text"
                          value={onboardBank}
                          onChange={(e) => setOnboardBank(e.target.value)}
                          placeholder="Telebirr / CBE"
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {language === 'am' ? 'Google ኢሜይል (አማራጭ)' : 'Google Email (Optional)'}
                        </label>
                        <input
                          type="email"
                          value={onboardEmail}
                          onChange={(e) => setOnboardEmail(e.target.value)}
                          placeholder="staff@gmail.com"
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div className="flex flex-col justify-end">
                        <button
                          type="submit"
                          disabled={busyKey !== null}
                          className="w-full px-4 py-2 bg-[#4D7C5B] hover:bg-[#3d6349] disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer"
                        >
                          {busyKey === 'onboard-staff'
                            ? '...'
                            : language === 'am'
                            ? 'መዝግብ እና መግቢያ ፍጠር'
                            : 'Register Staff & Create Login'}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={onboardUseCustomPass}
                          onChange={(e) => setOnboardUseCustomPass(e.target.checked)}
                          className="rounded border-slate-300 text-[#D97706]"
                        />
                        <span>
                          {language === 'am'
                            ? `ከ${UNIFIED_DEFAULT_PASSWORD} ውጪ ልዩ ፓስወርድ ስጥ`
                            : `Set custom initial password instead of ${UNIFIED_DEFAULT_PASSWORD}`}
                        </span>
                      </label>
                      {onboardUseCustomPass && (
                        <input
                          type="password"
                          required
                          minLength={4}
                          value={onboardCustomPass}
                          onChange={(e) => setOnboardCustomPass(e.target.value)}
                          placeholder={language === 'am' ? 'ቢያንስ 4 ቁምፊ' : 'Custom password (4+ chars)'}
                          className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-xs w-52"
                        />
                      )}
                    </div>
                  </form>

                  {/* Edit Existing Account Panel (when triggered from table) */}
                  {editingUserId && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (busyKey !== null) return;
                        setStaffModalFeedback(null);
                        const trimmedName = editUserName.trim();
                        const trimmedUsername = editUsername.trim().toLowerCase();
                        const trimmedPassword = editPassword.trim();
                        const trimmedPin = editPin.trim();
                        if (!trimmedName) {
                          setStaffModalFeedback({
                            ok: false,
                            text: language === 'am' ? 'እባክዎ ሙሉ ስም ያስገቡ።' : 'Full name is required.',
                          });
                          return;
                        }
                        if (trimmedUsername.length < 2) {
                          setStaffModalFeedback({
                            ok: false,
                            text:
                              language === 'am'
                                ? 'የተጠቃሚ ስም (Username) ቢያንስ 2 ቁምፊ መሆን አለበት።'
                                : 'Username must be at least 2 characters.',
                          });
                          return;
                        }
                        if (trimmedPassword && trimmedPassword.length < 4) {
                          setStaffModalFeedback({
                            ok: false,
                            text:
                              language === 'am'
                                ? 'አዲሱ የይለፍ ቃል ቢያንስ 4 ቁምፊ መሆን አለበት።'
                                : 'New password must be at least 4 characters.',
                          });
                          return;
                        }
                        if (trimmedPin && !/^\d{4,6}$/.test(trimmedPin)) {
                          setStaffModalFeedback({
                            ok: false,
                            text:
                              language === 'am'
                                ? 'PIN ከ4 እስከ 6 አሃዝ (ቁጥር ብቻ) መሆን አለበት።'
                                : 'Staff PIN must be 4 to 6 numeric digits.',
                          });
                          return;
                        }

                        const trimmedEmail = editEmail.trim().toLowerCase();
                        const res = await runAsyncLocked(`save-user-${editingUserId}`, () =>
                          updateSystemUser(editingUserId, {
                            username: trimmedUsername,
                            name: trimmedName,
                            amharicName: trimmedName,
                            ...(trimmedEmail ? { email: trimmedEmail } : {}),
                            role: editRole,
                            customModules: editCustomModules,
                            ...(trimmedPassword ? { password: trimmedPassword } : {}),
                            ...(trimmedPin ? { pinCode: trimmedPin } : {}),
                          })
                        );
                        if (!res) return;
                        if (!res.ok) {
                          setStaffModalFeedback({
                            ok: false,
                            text: res.error ?? 'Failed to save user credentials.',
                          });
                          return;
                        }
                        setStaffModalFeedback({
                          ok: true,
                          text:
                            language === 'am'
                              ? 'የመግቢያ መረጃ እና ሚና ተዘምኗል።'
                              : 'Staff role & credentials updated successfully.',
                        });
                        setEditingUserId(null);
                        setEditPassword('');
                        setEditPin('');
                        setEditEmail('');
                        setEditCustomModules([]);
                      }}
                      className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 space-y-3"
                    >
                      <div className="flex items-center justify-between font-bold text-slate-900">
                        <span>
                          {language === 'am'
                            ? `የሰራተኛ መረጃ ማስተካከያ: ${editUserName}`
                            : `Edit Staff Login & Role: ${editUserName}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingUserId(null)}
                          className="cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      {(() => {
                        const editingTarget = db.users.find((u) => u.id === editingUserId);
                        const roleLocked =
                          Boolean(editingTarget) &&
                          (editingTarget?.role === 'owner' ||
                            editingTarget?.id === activeUser.id);
                        return (
                          <div className="space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                              <input
                                type="text"
                                required
                                value={editUserName}
                                onChange={(e) => setEditUserName(e.target.value)}
                                placeholder={language === 'am' ? 'ሙሉ ስም' : 'Full Name'}
                                className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                              />
                              <select
                                value={editRole}
                                disabled={roleLocked}
                                onChange={(e) => setEditRole(e.target.value as UserRole)}
                                className="px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 disabled:text-slate-500"
                              >
                                {ACTIVE_UI_ROLES
                                  .filter((r) => activeUser.role === 'owner' || editRole === r || r !== 'owner')
                                  .map((r) => (
                                    <option key={r} value={r}>
                                      {t.roles[r]}
                                    </option>
                                  ))}
                              </select>
                              <input
                                type="text"
                                required
                                value={editUsername}
                                onChange={(e) => setEditUsername(e.target.value)}
                                placeholder="Username"
                                className="px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                              />
                              <input
                                type="password"
                                value={editPassword}
                                onChange={(e) => setEditPassword(e.target.value)}
                                placeholder="New Password (optional)"
                                className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                              />
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                value={editPin}
                                onChange={(e) => setEditPin(e.target.value.replace(/\D/g, ''))}
                                placeholder="PIN (4-6 digits)"
                                className="px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                              />
                              <input
                                type="email"
                                value={editEmail}
                                onChange={(e) => setEditEmail(e.target.value)}
                                placeholder="Google Email (optional)"
                                className="px-3 py-2 border border-slate-300 rounded-lg bg-white sm:col-span-2 lg:col-span-5"
                              />
                              <button
                                type="submit"
                                disabled={busyKey !== null}
                                className="px-4 py-2 bg-[#D97706] hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer"
                              >
                                {t.common.save}
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <span className="text-[11px] font-semibold text-slate-600 mr-1">
                                {language === 'am' ? 'ልዩ ሞጁል ፍቃድ:' : 'Custom User Modules (Optional):'}
                              </span>
                              {ACTIVE_APP_MODULES.map((mod) => {
                                const checked = editCustomModules.includes(mod);
                                return (
                                  <label
                                    key={mod}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                                      checked
                                        ? 'bg-white border-[#D97706] text-amber-900 font-semibold'
                                        : 'bg-white/60 border-slate-200 text-slate-500'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        setEditCustomModules((prev) =>
                                          prev.includes(mod)
                                            ? prev.filter((m) => m !== mod)
                                            : [...prev, mod]
                                        )
                                      }
                                      className="rounded border-slate-300 text-[#D97706]"
                                    />
                                    <span>{mod}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}
                    </form>
                  )}

                  {/* Unified Registered Staff & HR Directory */}
                  <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {language === 'am'
                          ? '3. የተመዘገቡ ሰራተኞች ዝርዝር (Login + HR)'
                          : '3. Active Staff & Payroll Directory'}
                      </span>
                      {(activeUser.role === 'owner' || activeUser.role === 'manager') &&
                        (db.users.some((u) => u.role !== 'owner') ||
                          db.employees.some(
                            (e) => String(e.roleTitle || '').trim().toLowerCase() !== 'owner'
                          )) &&
                        (confirmPurgeStaff ? (
                          <div className="inline-flex items-center gap-2 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg">
                            <span className="text-[11px] font-semibold text-rose-800">
                              {language === 'am'
                                ? 'ከባለቤት ውጪ ሁሉም ይጥፉ?'
                                : 'Remove all non-Owner staff?'}
                            </span>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                void runAsyncLocked('purge-non-owner-staff', async () => {
                                  const res = await purgeNonOwnerStaff();
                                  setConfirmPurgeStaff(false);
                                  setOnboardCreatedCard(null);
                                  setStaffModalFeedback(
                                    res.ok
                                      ? {
                                          ok: true,
                                          text:
                                            language === 'am'
                                              ? `ከባለቤት ውጪ ${res.removedCount} መለያዎች ተሰርዘዋል። አሁን ከባዶ መመዝገብ ይችላሉ።`
                                              : `Purged ${res.removedCount} non-Owner staff accounts. Ready to onboard from scratch.`,
                                        }
                                      : { ok: false, text: res.error ?? 'Failed to purge staff.' }
                                  );
                                })
                              }
                              className="px-2 py-0.5 bg-rose-700 text-white font-bold rounded cursor-pointer"
                            >
                              {language === 'am' ? 'አረጋግጥ' : 'Confirm Purge'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmPurgeStaff(false)}
                              className="px-2 py-0.5 border border-slate-300 bg-white rounded cursor-pointer"
                            >
                              {t.common.cancel}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmPurgeStaff(true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>
                              {language === 'am'
                                ? 'ከባለቤት ውጪ ሁሉንም አጽዳ'
                                : 'Purge All Non-Owner Staff'}
                            </span>
                          </button>
                        ))}
                    </div>
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                          <th className="py-2.5 px-3">Role / Name</th>
                          <th className="py-2.5 px-3">Username</th>
                          <th className="py-2.5 px-3">HR Salary</th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {db.users
                          .filter((u) => u.role !== 'itadmin' && u.role !== 'audit')
                          .map((u) => {
                            const isProtected = u.role === 'owner' || u.id === activeUser.id;
                            const cannotEditOwner =
                              activeUser.role !== 'owner' && u.role === 'owner';
                            const linkedEmp = db.employees.find(
                              (e) =>
                                e.name.trim().toLowerCase() === u.name.trim().toLowerCase()
                            );
                            return (
                              <tr key={u.id} className="hover:bg-amber-50/30">
                                <td className="py-2.5 px-3">
                                  <div className="font-bold text-slate-900">{t.roles[u.role]}</div>
                                  <div className="text-slate-600">{u.name}</div>
                                </td>
                                <td className="py-2.5 px-3 font-mono">{u.username || '—'}</td>
                                <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                                  {linkedEmp
                                    ? `${linkedEmp.employeeCode} · ${formatETB(linkedEmp.basicSalary)}`
                                    : '—'}
                                </td>
                                <td className="py-2.5 px-3">
                                  <button
                                    type="button"
                                    disabled={isProtected || cannotEditOwner || busyKey !== null}
                                    onClick={() =>
                                      void runAsyncLocked(`toggle-user-${u.id}`, async () => {
                                        const res = await updateSystemUser(u.id, { active: !u.active });
                                        if (!res.ok) {
                                          setStaffModalFeedback({
                                            ok: false,
                                            text: res.error ?? 'Could not update status.',
                                          });
                                        }
                                      })
                                    }
                                    className={`px-2 py-1 rounded border font-semibold disabled:opacity-60 disabled:cursor-not-allowed ${
                                      isProtected || cannotEditOwner ? '' : 'cursor-pointer'
                                    } ${
                                      u.active
                                        ? 'bg-[#ECFDF5] text-[#2E5A3D] border-emerald-200'
                                        : 'bg-slate-100 text-slate-600 border-slate-300'
                                    }`}
                                  >
                                    {u.active ? 'Active' : 'Disabled'}
                                  </button>
                                </td>
                                <td className="py-2.5 px-3 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    {!cannotEditOwner && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setStaffModalFeedback(null);
                                          setEditingUserId(u.id);
                                          setEditUsername(u.username || '');
                                          setEditPassword('');
                                          setEditPin(u.pinCode || '');
                                          setEditUserName(u.name);
                                          setEditEmail(u.email || '');
                                          setEditRole(u.role);
                                          setEditCustomModules(
                                            u.customModules ? [...u.customModules] : []
                                          );
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-amber-50 cursor-pointer font-semibold"
                                      >
                                        <Edit3 className="w-3 h-3" />
                                        <span>{language === 'am' ? 'አስተካክል' : 'Edit'}</span>
                                      </button>
                                    )}
                                    {!cannotEditOwner && (
                                      <button
                                        type="button"
                                        disabled={busyKey !== null}
                                        onClick={() =>
                                          void runAsyncLocked(`reset-user-pwd-${u.id}`, async () => {
                                            const res = await updateSystemUser(u.id, {
                                              password: UNIFIED_DEFAULT_PASSWORD,
                                              mustChangePassword: true,
                                            });
                                            setStaffModalFeedback(
                                              res.ok
                                                ? {
                                                    ok: true,
                                                    text:
                                                      language === 'am'
                                                        ? `የ${u.name} ፓስወርድ ወደ ${UNIFIED_DEFAULT_PASSWORD} ተመልሷል።`
                                                        : `Reset ${u.name} password to ${UNIFIED_DEFAULT_PASSWORD}.`,
                                                  }
                                                : {
                                                    ok: false,
                                                    text: res.error ?? 'Failed to reset password.',
                                                  }
                                            );
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-amber-300 bg-amber-50 hover:bg-amber-100 rounded-lg cursor-pointer font-semibold text-amber-900 disabled:opacity-50"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                        <span>Reset ({UNIFIED_DEFAULT_PASSWORD})</span>
                                      </button>
                                    )}
                                    {!isProtected &&
                                      (confirmDeleteUserId === u.id ? (
                                        <div className="inline-flex items-center gap-1">
                                          <button
                                            type="button"
                                            disabled={busyKey !== null}
                                            onClick={() =>
                                              void runAsyncLocked(`del-user-${u.id}`, async () => {
                                                const res = await deleteSystemUser(u.id);
                                                if (!res.ok) {
                                                  setConfirmDeleteUserId(null);
                                                  setStaffModalFeedback({
                                                    ok: false,
                                                    text: res.error ?? 'Failed to remove.',
                                                  });
                                                  return;
                                                }
                                                let empDelErr: string | undefined;
                                                if (linkedEmp) {
                                                  const empRes = await deleteEmployee(linkedEmp.id);
                                                  if (!empRes.ok) empDelErr = empRes.error;
                                                }
                                                setConfirmDeleteUserId(null);
                                                setStaffModalFeedback(
                                                  empDelErr
                                                    ? { ok: false, text: empDelErr }
                                                    : {
                                                        ok: true,
                                                        text:
                                                          language === 'am'
                                                            ? 'የሰራተኛ መለያ ተሰርዟል።'
                                                            : 'Staff account removed.',
                                                      }
                                                );
                                              })
                                            }
                                            className="px-2 py-1 bg-rose-600 disabled:opacity-50 text-white font-bold rounded cursor-pointer"
                                          >
                                            {language === 'am' ? 'አረጋግጥ' : 'Confirm'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteUserId(null)}
                                            className="px-2 py-1 border border-slate-300 bg-white rounded cursor-pointer"
                                          >
                                            {t.common.cancel}
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteUserId(u.id)}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                          <span>{language === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                                        </button>
                                      ))}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>

                  {/* Additional HR Payroll Rows not matched to a login user */}
                  {db.employees.some(
                    (emp) =>
                      !db.users.some(
                        (u) =>
                          u.name.trim().toLowerCase() === emp.name.trim().toLowerCase()
                      )
                  ) && (
                    <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                      <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                        {language === 'am'
                          ? 'ተጨማሪ የHR ደመወዝ መዝገቦች'
                          : 'Additional HR Payroll Records'}
                      </div>
                      {confirmDeleteEmp && (
                        <div className="p-3 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-3">
                          <span className="font-semibold text-rose-900">
                            {language === 'am'
                              ? `${confirmDeleteEmp.name} (${confirmDeleteEmp.code}) ይሰረዝ?`
                              : `Confirm delete ${confirmDeleteEmp.name} (${confirmDeleteEmp.code})?`}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteEmp(null)}
                              className="px-3 py-1 border border-slate-300 bg-white rounded-lg cursor-pointer"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                void runAsyncLocked(`del-emp-${confirmDeleteEmp.id}`, async () => {
                                  const res = await deleteEmployee(confirmDeleteEmp.id);
                                  setConfirmDeleteEmp(null);
                                  setStaffModalFeedback(
                                    res.ok
                                      ? {
                                          ok: true,
                                          text:
                                            language === 'am'
                                              ? 'ሰራተኛ ተሰርዟል።'
                                              : 'Employee deleted.',
                                        }
                                      : { ok: false, text: res.error ?? 'Failed' }
                                  );
                                })
                              }
                              className="px-3 py-1 bg-rose-600 disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer"
                            >
                              {t.common.delete}
                            </button>
                          </div>
                        </div>
                      )}
                      <table className="w-full text-left border-collapse">
                        <tbody className="divide-y divide-slate-100">
                          {db.employees
                            .filter(
                              (emp) =>
                                !db.users.some(
                                  (u) =>
                                    u.name.trim().toLowerCase() === emp.name.trim().toLowerCase()
                                )
                            )
                            .map((emp) => (
                              <tr key={emp.id} className="hover:bg-amber-50/30">
                                <td className="py-2 px-3 font-mono text-slate-500">
                                  {emp.employeeCode}
                                </td>
                                <td className="py-2 px-3 font-semibold text-slate-900">
                                  {emp.name}
                                </td>
                                <td className="py-2 px-3 text-slate-600">{emp.roleTitle}</td>
                                <td className="py-2 px-3 font-mono font-bold">
                                  {formatETB(emp.basicSalary)}
                                </td>
                                <td className="py-2 px-3">
                                  <select
                                    value={emp.status}
                                    onChange={(e) =>
                                      void updateEmployeeStatus(
                                        emp.id,
                                        e.target.value as Employee['status']
                                      )
                                    }
                                    className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                                  >
                                    <option value="Active">Active</option>
                                    <option value="On Leave">On Leave</option>
                                    <option value="Terminated">Terminated</option>
                                  </select>
                                </td>
                                <td className="py-2 px-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmDeleteEmp({
                                        id: emp.id,
                                        name: emp.name,
                                        code: emp.employeeCode,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>{language === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {staffSubTab === 'qr_menu' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-amber-100">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-amber-100 text-[#D97706] flex items-center justify-center shrink-0">
                        <QrCode className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          {language === 'am'
                            ? 'የሲዳማ ረድኤት ሆቴል ዲጂታል QR ሜኑ'
                            : 'Sidama Rediet Hotel — Digital QR Menu & Daily Availability'}
                        </h3>
                        <p className="text-xs text-slate-600">
                          {language === 'am'
                            ? 'ለጠረጴዛ QR ኮድ ማተም እና የዛሬ አቅርቦት መቆጣጠሪያ።'
                            : 'Print table QR codes or toggle sold-out items for today.'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={qrMenuSearch}
                        onChange={(e) => setQrMenuSearch(e.target.value)}
                        placeholder={language === 'am' ? 'ሜኑ ፈልግ...' : 'Search menu item...'}
                        className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg w-52"
                      />
                      <button
                        type="button"
                        onClick={() => setQrModalOpen(true)}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer"
                      >
                        <QrCode className="w-4 h-4" />
                        <span>{language === 'am' ? 'QR ሜኑ ክፈት / አትም' : 'Open & Print QR Menu'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {staffSubTab === 'backup' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="bg-white border border-amber-200 rounded-xl p-5 flex flex-col justify-between">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">Export JSON Backup</h3>
                        <p className="text-xs text-slate-500 mt-1">
                          Download a complete JSON snapshot of all Sidama Rediet Hotel records.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => exportDatabaseJSON(db)}
                        className="mt-4 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#4D7C5B] hover:bg-[#3d6349] rounded-lg cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>Download Backup (.json)</span>
                      </button>
                    </div>

                    <div className="bg-white border border-amber-200 rounded-xl p-5 flex flex-col justify-between">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">Restore JSON Backup</h3>
                        <p className="text-xs text-slate-500 mt-1">
                          Restore records from a previously exported JSON backup file.
                        </p>
                      </div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json,application/json"
                        onChange={handleImportJSON}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="mt-4 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-slate-800 bg-white border border-amber-200 hover:bg-amber-50 rounded-lg cursor-pointer"
                      >
                        <Upload className="w-4 h-4 text-[#D97706]" />
                        <span>Import Backup File</span>
                      </button>
                    </div>
                  </div>

                  {activeUser.role === 'owner' && permissions.canCleanTestData && (
                    <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                      <div className="text-xs space-y-1">
                        <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                          <Database className="w-4 h-4 text-[#D97706]" />
                          <span>
                            {language === 'am'
                              ? 'የሙከራ ዳታ ዳግም ማስጀመር እና ካታሎግ'
                              : 'Demo/Test Data Reset & Catalog Sync'}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          {totalOperationalRecords} operational records currently stored. Staff user logins stay preserved.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyScope !== null}
                          onClick={handleLoadCleanCatalog}
                          className="px-3.5 py-2 text-xs font-bold text-slate-800 bg-white border border-amber-200 hover:bg-amber-50 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          {busyScope === 'catalog' ? 'Loading...' : 'Load Clean Catalog (0 Stock)'}
                        </button>
                        <button
                          type="button"
                          disabled={busyScope !== null || totalOperationalRecords === 0}
                          onClick={() =>
                            setPendingWipe({
                              scope: 'all_test_data',
                              titleEn: 'Wipe All Operational Test Data',
                              titleAm: 'ሁሉንም የሙከራ ዳታ አጥፋ',
                              detailEn: `This will permanently delete all ${totalOperationalRecords} operational records. User login accounts remain intact.`,
                              detailAm: `ይህ ሁሉንም ${totalOperationalRecords} የሙከራ መዝገቦችን በቋሚነት ያጠፋል።`,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer disabled:opacity-45"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Reset Demo/Test Figures</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
        </div>
      )}

      {pendingWipe && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {language === 'am' ? pendingWipe.titleAm : pendingWipe.titleEn}
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  {language === 'am' ? pendingWipe.detailAm : pendingWipe.detailEn}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingWipe(null)}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={handleConfirmWipe}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {unlockTargetDate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Unlock className="w-5 h-5 text-[#D97706]" />
                <h3 className="text-base font-bold text-slate-900">
                  {language === 'am' ? 'የተዘጋ ቀን መክፈቻ' : `Unlock Day (${unlockTargetDate})`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setUnlockTargetDate(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runLocked(`unlock-${unlockTargetDate}`, () => {
                  const res = unlockDay(unlockTargetDate, unlockReason);
                  setFeedback({
                    ok: res.ok,
                    text: res.ok
                      ? `Unlocked ${unlockTargetDate} — reason logged to Audit Trail.`
                      : res.error ?? 'Failed to unlock day.',
                  });
                  if (res.ok) {
                    setUnlockTargetDate(null);
                    setUnlockReason('');
                  }
                });
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'የመክፈቻ ምክንያት (ግዴታ)' : 'Audit Reason for Unlocking (Required)'}
                </label>
                <input
                  type="text"
                  required
                  value={unlockReason}
                  onChange={(e) => setUnlockReason(e.target.value)}
                  placeholder="e.g., Correcting missed supplier receipt or credit adjustment"
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUnlockTargetDate(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="px-4 py-2 bg-[#D97706] hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer"
                >
                  {language === 'am' ? 'ቀኑን ክፈት' : 'Confirm Unlock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <QrMenuModal
        isOpen={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        language={language}
        onOpenPublicMenu={() => {
          if (typeof window !== 'undefined') {
            window.history.pushState({}, '', '/menu');
            window.dispatchEvent(new PopStateEvent('popstate'));
          }
        }}
      />
    </div>
  );
};
