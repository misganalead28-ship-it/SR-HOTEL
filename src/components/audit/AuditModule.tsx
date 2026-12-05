import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Box,
  Calendar,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  FileWarning,
  KeyRound,
  Lock,
  Plus,
  QrCode,
  ReceiptText,
  Repeat,
  RotateCcw,
  Scale,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import {
  AppModule,
  BonoExceptionType,
  BonoStation,
  PermissionCapabilityKey,
  UserRole,
} from '../../types/hotel';
import {
  STANDARD_BONO_VALUES,
  computeDropBoxTotalsByStation,
  computeThreeWayAuditSummary,
  formatDenominationSummary,
} from '../../utils/bonoUtils';
import { formatDisplayDate, formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import {
  exportDatabaseJSON,
  exportToCSV,
  parseDatabaseBackupJSON,
} from '../../utils/exportUtils';
import { TestWipeScope } from '../../utils/firestoreSync';
import {
  DEFAULT_ROLE_PASSWORDS,
  DEFAULT_ROLE_USERNAMES,
  ROLE_DISPLAY_META,
  ROLE_PERMISSION_DEFAULTS,
  resolveActiveWaiters,
} from '../../utils/staffHelpers';
import { PrintHeader } from '../common/PrintHeader';
import { TableExportBar } from '../common/TableExportBar';
import { QrMenuModal } from '../menu/PublicQrMenu';

type InspectView =
  | 'transactions'
  | 'bonos'
  | 'movements'
  | 'reconciliations'
  | 'handovers'
  | 'bottles'
  | 'day_locks'
  | 'audit_trail';

type AuditPanelView = InspectView | 'log_exception' | 'high_value';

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

export const AuditModule: React.FC = () => {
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
    addSystemUser,
    updateSystemUser,
    deleteSystemUser,
    saveRolePermissionConfig,
    markMenuUnavailableToday,
    recordDropBoxCount,
    recordBonoException,
    restoreBackup,
    wipeTestData,
    reloadCatalogFromCsv,
    unlockDay,
    updateBottleReturnProgress,
  } = useHotel();

  const todayISO = getTodayISO();
  const [auditDate, setAuditDate] = useState<string>(todayISO);
  const [threeWaySubView, setThreeWaySubView] = useState<'comparison' | 'dropbox'>('comparison');
  const [activeInspect, setActiveInspect] = useState<AuditPanelView>('transactions');
  const [adminSubTab, setAdminSubTab] = useState<'rights' | 'accounts' | 'qr_menu' | 'backup'>(
    () => (permissions.canManageUsers ? 'rights' : 'qr_menu')
  );
  const [bonoStreamFilter, setBonoStreamFilter] = useState<
    'ALL' | 'kitchen_ticket' | 'bar_bono' | 'butchery_bono' | 'jebena_buna' | 'VOIDED'
  >('ALL');
  const [bottleSideFilter, setBottleSideFilter] = useState<'ALL' | 'Customer' | 'Beer Distributor'>(
    'ALL'
  );
  const [bottleUnitFilter, setBottleUnitFilter] = useState<'ALL' | 'Crate' | 'Bottle'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusMessage, setStatusMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [busyScope, setBusyScope] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pendingWipe, setPendingWipe] = useState<PendingWipeAction | null>(null);
  const [unlockTargetDate, setUnlockTargetDate] = useState<string | null>(null);
  const [unlockReason, setUnlockReason] = useState('');
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrMenuSearch, setQrMenuSearch] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Drop Box Physical Count state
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

  // Bono Exception Logger state
  const [excType, setExcType] = useState<BonoExceptionType>('Customer Walk-Out');
  const [excWaiterId, setExcWaiterId] = useState('');
  const [excStation, setExcStation] = useState<'' | BonoStation>('');
  const [excAmount, setExcAmount] = useState('');
  const [excNotes, setExcNotes] = useState('');

  // Add / Edit User Modal & Delete confirmation
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [uUsername, setUUsername] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uName, setUName] = useState('');
  const [uAmName, setUAmName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uRole, setURole] = useState<UserRole>('cashier');
  const [uPin, setUPin] = useState('1008');
  const [uActive, setUActive] = useState(true);
  const [uCustomModules, setUCustomModules] = useState<AppModule[]>([]);
  const [showPins, setShowPins] = useState(false);
  const [userFormError, setUserFormError] = useState<string | null>(null);

  // Role Rights & Passwords Matrix state
  const getCurrentRoleUsername = (role: UserRole): string =>
    db.users.find((u) => u.role === role)?.username?.trim() || DEFAULT_ROLE_USERNAMES[role];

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

  const runLocked = (key: string, fn: () => void) => {
    if (busyKey !== null || busyScope !== null) return;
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
    if (busyKey !== null || busyScope !== null) return undefined;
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
    setMatrixRoleUsername(
      db.users.find((u) => u.role === matrixRole)?.username?.trim() ||
        DEFAULT_ROLE_USERNAMES[matrixRole]
    );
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

  const threeWaySummary = useMemo(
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

  useEffect(() => {
    registerHeaderTasks(
      'audit',
      [
        {
          id: 'three_way',
          label: language === 'am' ? 'ባለ 3-መንገድ ኦዲት እና ሣጥን' : '3-Way Audit & Drop Box',
        },
        {
          id: 'audit_logs',
          label: language === 'am' ? 'ልዩነቶች እና የኦዲት መዝገብ' : 'Exceptions & Audit Trail',
          badge: bonoExceptions.length > 0 ? bonoExceptions.length : undefined,
        },
        {
          id: 'admin_tools',
          label: language === 'am' ? 'ተጠቃሚዎች፣ ይለፍ ቃል እና ባክአፕ' : 'Users, Passwords & Backup',
        },
      ],
      'three_way'
    );
  }, [registerHeaderTasks, language, bonoExceptions.length]);

  useEffect(() => {
    setThreeWaySubView('comparison');
    setActiveInspect('transactions');
    setAdminSubTab(permissions.canManageUsers ? 'rights' : 'qr_menu');
    setSearchQuery('');
  }, [activeTaskId, permissions.canManageUsers]);

  const currentTask = activeTaskId || 'three_way';

  const selectInspectView = (view: AuditPanelView) => {
    setActiveInspect(view);
    setSearchQuery('');
  };

  const q = searchQuery.trim().toLowerCase();

  const filteredTransactions = useMemo(
    () =>
      db.transactions.filter(
        (tx) =>
          !q ||
          tx.description.toLowerCase().includes(q) ||
          tx.category.toLowerCase().includes(q) ||
          tx.referenceNo.toLowerCase().includes(q) ||
          tx.recordedBy.toLowerCase().includes(q)
      ),
    [db.transactions, q]
  );

  const filteredMovements = useMemo(
    () =>
      db.movements.filter(
        (m) =>
          !q ||
          m.itemName.toLowerCase().includes(q) ||
          (m.department ?? '').toLowerCase().includes(q) ||
          (m.supplierName ?? '').toLowerCase().includes(q) ||
          m.recordedBy.toLowerCase().includes(q)
      ),
    [db.movements, q]
  );

  const filteredLogs = useMemo(
    () =>
      db.auditLogs.filter(
        (l) =>
          !q ||
          l.summary.toLowerCase().includes(q) ||
          l.userName.toLowerCase().includes(q) ||
          l.module.toLowerCase().includes(q)
      ),
    [db.auditLogs, q]
  );

  const unifiedBonos = useMemo(() => {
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
        if (!q) return true;
        return (
          row.bonoNumber.toLowerCase().includes(q) ||
          row.itemName.toLowerCase().includes(q) ||
          row.voidReason.toLowerCase().includes(q) ||
          row.recordedBy.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [db.kitchenBonos, db.barSales, bonoStreamFilter, q]);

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
      if (!q) return true;
      return (
        b.itemName.toLowerCase().includes(q) ||
        b.partyName.toLowerCase().includes(q) ||
        b.partyType.toLowerCase().includes(q)
      );
    });
  }, [db.bottleReturns, bottleSideFilter, bottleUnitFilter, q]);

  const handleExportInspect = () => {
    if (activeInspect === 'transactions') {
      exportToCSV(
        'audit-transactions',
        ['Date', 'Type', 'Category', 'Description', 'Method', 'Ref', 'Status', 'Amount (ETB)', 'Recorded By'],
        filteredTransactions.map((tx) => [
          tx.date,
          tx.type,
          tx.category,
          tx.description,
          tx.paymentMethod,
          tx.referenceNo,
          tx.status,
          tx.amount,
          tx.recordedBy,
        ])
      );
    } else if (activeInspect === 'bonos') {
      exportToCSV(
        'audit-bonos-and-voids',
        ['Date', 'Bono #', 'Stream', 'Item', 'Qty', 'Total (ETB)', 'Status', 'Void Reason', 'Voided By', 'Recorded By'],
        unifiedBonos.map((b) => [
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
      );
    } else if (activeInspect === 'movements') {
      exportToCSV(
        'audit-stock-movements',
        ['Date', 'Type', 'Item', 'Qty', 'Unit', 'Total Value (ETB)', 'Dept / Supplier', 'Recorded By'],
        filteredMovements.map((m) => [
          m.date,
          m.type,
          m.itemName,
          m.quantity,
          m.unit,
          m.totalValue,
          m.department || m.supplierName || 'Main Store',
          m.recordedBy,
        ])
      );
    } else if (activeInspect === 'reconciliations') {
      exportToCSV(
        'audit-store-reconciliations',
        [
          'Date',
          'Period',
          'Stock-In Value',
          'Stock-Out Value',
          'System Remaining',
          'Physical Count',
          'Variance (ETB)',
          'Submitted By',
          'Status',
          'Confirmed By',
        ],
        db.storeReconciliations.map((r) => [
          r.date,
          r.periodLabel,
          r.totalStockInValue,
          r.totalStockOutValue,
          r.remainingStoreValue,
          r.physicalStockValue ?? '',
          r.varianceAmount ?? '',
          r.submittedBy,
          r.status,
          r.confirmedBy ?? '',
        ])
      );
    } else if (activeInspect === 'bottles') {
      exportToCSV(
        'audit-empty-bottle-ledger',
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
      );
    } else if (activeInspect === 'day_locks') {
      exportToCSV(
        'audit-day-locks',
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
      );
    } else if (activeInspect === 'audit_trail') {
      exportToCSV(
        'audit-system-trail',
        ['Timestamp', 'User', 'Role', 'Module', 'Action', 'Summary'],
        filteredLogs.map((l) => [
          l.timestamp,
          l.userName,
          t.roles[l.userRole],
          l.module,
          l.action,
          l.summary,
        ])
      );
    }
  };

  const openAddUserModal = () => {
    setEditingUserId(null);
    setUUsername('');
    setUPassword('');
    setUName('');
    setUAmName('');
    setUEmail('');
    setUPhone('');
    setURole('cashier');
    setUPin(String(1001 + db.users.length));
    setUActive(true);
    setUCustomModules([]);
    setUserFormError(null);
    setShowUserModal(true);
  };

  const openEditUserModal = (user: (typeof db.users)[number]) => {
    setEditingUserId(user.id);
    setUUsername(user.username ?? '');
    setUPassword('');
    setUName(user.name);
    setUAmName(user.amharicName);
    setUEmail(user.email);
    setUPhone(user.phone);
    setURole(user.role);
    setUPin(user.pinCode ?? '');
    setUActive(user.active);
    setUCustomModules(user.customModules ? [...user.customModules] : []);
    setUserFormError(null);
    setShowUserModal(true);
  };

  const handleUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyKey !== null || busyScope !== null) return;
    const cleanPin = uPin.trim();
    const cleanUsername = uUsername.trim().toLowerCase();
    if (!uName.trim() || cleanUsername.length < 2) {
      setUserFormError('Full name and a username (2+ characters) are required.');
      return;
    }
    if (!editingUserId && uPassword.trim().length < 4) {
      setUserFormError('Password must be at least 4 characters.');
      return;
    }
    if (editingUserId && uPassword.trim() && uPassword.trim().length < 4) {
      setUserFormError('New password must be at least 4 characters.');
      return;
    }
    if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
      setUserFormError('Staff PIN must be 4 to 6 numeric digits.');
      return;
    }

    const emailVal =
      uEmail.trim().toLowerCase() ||
      `${cleanUsername}-${uRole}-${Date.now()}@sidamarediet.local`;

    if (editingUserId) {
      const res = await runAsyncLocked(`save-audit-user-${editingUserId}`, () =>
        updateSystemUser(editingUserId, {
          username: cleanUsername,
          password: uPassword.trim() || undefined,
          name: uName.trim(),
          amharicName: uAmName.trim() || uName.trim(),
          email: emailVal,
          phone: uPhone.trim() || '+251 916 000 000',
          role: uRole,
          customModules: uCustomModules,
          ...(cleanPin ? { pinCode: cleanPin } : {}),
          active: uActive,
        })
      );
      if (!res) return;
      if (!res.ok) {
        setUserFormError(res.error ?? 'Failed to update user.');
        return;
      }
      setStatusMessage({ ok: true, text: `Updated ${uName.trim()} (@${cleanUsername}).` });
    } else {
      const res = await runAsyncLocked('create-audit-user', () =>
        addSystemUser({
          username: cleanUsername,
          password: uPassword.trim(),
          name: uName.trim(),
          amharicName: uAmName.trim() || uName.trim(),
          email: emailVal,
          phone: uPhone.trim() || '+251 916 000 000',
          role: uRole,
          ...(uCustomModules.length > 0 ? { customModules: uCustomModules } : {}),
          ...(cleanPin ? { pinCode: cleanPin } : {}),
          active: uActive,
        })
      );
      if (!res) return;
      if (!res.ok) {
        setUserFormError(res.error ?? 'Failed to create user.');
        return;
      }
      setStatusMessage({
        ok: true,
        text: `Created user ${uName.trim()} (@${cleanUsername}) — ${t.roles[uRole]}.`,
      });
    }
    setShowUserModal(false);
    setEditingUserId(null);
    setUCustomModules([]);
  };

  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseDatabaseBackupJSON(String(reader.result ?? ''));
      if (!parsed) {
        setStatusMessage({ ok: false, text: 'Invalid JSON backup file.' });
        return;
      }
      restoreBackup(parsed);
      setStatusMessage({ ok: true, text: 'Database backup restored successfully.' });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmWipe = async () => {
    if (!pendingWipe) return;
    const target = pendingWipe;
    setPendingWipe(null);
    setBusyScope(target.scope);
    try {
      const { deletedDocs } = await wipeTestData(target.scope);
      setStatusMessage({
        ok: true,
        text: `${target.titleEn} complete — ${deletedDocs} records removed.`,
      });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to wipe records.',
      });
    } finally {
      setBusyScope(null);
    }
  };

  const handleLoadCleanCatalog = async () => {
    setBusyScope('catalog');
    try {
      const count = await reloadCatalogFromCsv();
      setStatusMessage({
        ok: true,
        text: `Loaded ${count} clean hotel items (Coffee Only, Food, Cleaning, Assets) with 0 opening stock.`,
      });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to reload CSV catalog.',
      });
    } finally {
      setBusyScope(null);
    }
  };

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

  const handleAddCustomDenom = () => {
    const val = Number(customDenomValue);
    const qty = Math.floor(Number(customDenomQty));
    if (!Number.isFinite(val) || val <= 0 || !Number.isFinite(qty) || qty <= 0) {
      setStatusMessage({
        ok: false,
        text: 'Enter a positive custom bono value (ETB) and quantity.',
      });
      return;
    }
    setCustomLines((prev) => [...prev, { bonoValue: val, quantity: qty }]);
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
        setStatusMessage({ ok: false, text: res.error ?? 'Failed to record Drop Box count.' });
        return;
      }
      setStatusMessage({
        ok: true,
        text:
          language === 'am'
            ? `የ${dropStation} ድሮፕ ቦክስ ቆጠራ (${openedByVal}) ተመዝግቧል።`
            : `Locked Drop Box count recorded for ${dropStation} (Opened By: ${openedByVal}).`,
      });
      setDropDenomQtys({ 50: '', 100: '', 200: '', 500: '' });
      setCustomLines([]);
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
        setStatusMessage({ ok: false, text: res.error ?? 'Failed to record bono exception.' });
        return;
      }
      setStatusMessage({
        ok: true,
        text:
          language === 'am'
            ? 'የቦኖ ልዩነት ወደ ኦዲት መዝገብ ተመዝግቧል።'
            : `Bono exception (${excType}) logged to audit trail.`,
      });
      setExcAmount('');
      setExcNotes('');
    });
  };

  return (
    <div className="space-y-6">
      <PrintHeader
        reportTitle="Sidama Rediet Hotel — Administration & 3-Way Audit Report"
        reportSubtitle={`Audit Date: ${formatDisplayDate(auditDate, calendarMode, language)} · Total Transactions: ${db.transactions.length}`}
      />

      {statusMessage && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 no-print ${
            statusMessage.ok
              ? 'bg-[#ECFDF5] border-emerald-200 text-[#2E5A3D]'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {statusMessage.text}
          </span>
          <button type="button" onClick={() => setStatusMessage(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* WORKSPACE SUMMARY                                                   */}
      {/* =================================================================== */}
      {currentTask === '__summary__' && (
        <div className="bg-white border border-amber-200 rounded-xl p-6 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-amber-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-[#D97706] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {language === 'am' ? 'የአስተዳደር እና ኦዲት ማጠቃለያ' : 'Administration & Audit Summary'}
                </h2>
                <p className="text-xs text-slate-600">
                  {language === 'am'
                    ? 'ከላይ ከሚገኙት የአስተዳደር ተግባራት አንዱን ይምረጡ ወይም ከታች በቀጥታ ይክፈቱ።'
                    : 'Select any Administration or Audit task from the Header above or launch directly below.'}
                </p>
              </div>
            </div>
            <div
              className={`text-xs font-bold px-3 py-1.5 rounded-lg border ${
                threeWaySummary.isBalanced
                  ? 'bg-[#ECFDF5] border-emerald-200 text-[#2E5A3D]'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {threeWaySummary.isBalanced
                ? language === 'am'
                  ? 'ባለ 3-መንገድ ኦዲት: ሚዛናዊ'
                  : '3-Way Audit: Balanced'
                : language === 'am'
                ? 'ባለ 3-መንገድ ኦዲት: ልዩነት አለ'
                : '3-Way Audit: Variance Detected'}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <button
              type="button"
              onClick={() => setActiveTaskId('three_way')}
              className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ባለ 3-መንገድ ኦዲት እና ሣጥን' : '3-Way Audit & Drop Box'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#D97706] tabular-nums">
                {formatETB(threeWaySummary.cashierTotalRevenue)} · {dayDropBoxLogs.length}{' '}
                {language === 'am' ? 'የሣጥን ቆጠራዎች' : 'box counts'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('audit_logs')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ልዩነቶች እና የኦዲት መዝገብ' : 'Exceptions & Audit Trail'}
              </div>
              <div className="mt-1 font-mono font-bold text-rose-700 tabular-nums">
                {bonoExceptions.length} {language === 'am' ? 'ልዩነቶች' : 'exceptions'} ·{' '}
                {highValueAlerts.length} {language === 'am' ? 'ከፍተኛ ማስጠንቀቂያ' : 'high-value alerts'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('admin_tools')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ተጠቃሚዎች፣ ይለፍ ቃል እና ባክአፕ' : 'Users, Passwords & Backup'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#2E5A3D] tabular-nums">
                {db.users.length} {language === 'am' ? 'ተጠቃሚዎች' : 'accounts'} ·{' '}
                {totalOperationalRecords} {language === 'am' ? 'መዝገቦች' : 'records'}
              </div>
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TASK 1: GOLDEN 3-WAY AUDIT LAW & LOCKED DROP BOX COUNT              */}
      {/* =================================================================== */}
      {currentTask === 'three_way' && (
        <div className="space-y-4">
          {/* Date Selector & Sub-View Switcher */}
          <div className="bg-white border border-amber-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
            <div className="inline-flex flex-wrap gap-1.5 p-1 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => setThreeWaySubView('comparison')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  threeWaySubView === 'comparison'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                <Scale className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'ባለ 3-መንገድ ኦዲት ሚዛን' : '3-Way Audit Comparison'}</span>
              </button>
              <button
                type="button"
                onClick={() => setThreeWaySubView('dropbox')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  threeWaySubView === 'dropbox'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                <span>
                  {language === 'am'
                    ? `የተቆለፈ ሣጥን ቆጠራ (${dayDropBoxLogs.length})`
                    : `Locked Drop Box Count (${dayDropBoxLogs.length})`}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Calendar className="w-4 h-4 text-[#D97706]" />
              <label className="text-xs font-semibold text-slate-700">
                {language === 'am' ? 'ቀን:' : 'Audit Date:'}
              </label>
              <input
                type="date"
                value={auditDate}
                onChange={(e) => setAuditDate(e.target.value || todayISO)}
                className="px-3 py-2 text-xs font-mono font-semibold bg-white border border-amber-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {threeWaySubView === 'comparison' ? (
            <div className="space-y-4">
              {/* 3-Way Comparison Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="bg-white border border-emerald-200 rounded-xl p-5 space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="text-xs font-bold uppercase tracking-wide text-[#2E5A3D]">
                    {language === 'am' ? '1. የካሸር የተሰበሰበ ገቢ' : '1. Cashier Collected Revenue'}
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {formatETB(threeWaySummary.cashierTotalRevenue)}
                  </div>
                  <div className="pt-2 border-t border-emerald-100 text-xs text-slate-600 space-y-1 tabular-nums">
                    <div className="flex justify-between">
                      <span>Cash Replenishment (Par Swap):</span>
                      <strong className="font-mono">{formatETB(threeWaySummary.cashReplenishTotal)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Transfer / Telebirr / Credit Swap:</span>
                      <strong className="font-mono">
                        {formatETB(threeWaySummary.transferCreditReplenishTotal)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Shift-End Settlements:</span>
                      <strong className="font-mono">
                        {formatETB(threeWaySummary.cashierSettlementTotal)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Direct Cashier Synced Sales:</span>
                      <strong className="font-mono">
                        {formatETB(threeWaySummary.directCashierSalesTotal)}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="text-xs font-bold uppercase tracking-wide text-[#D97706]">
                    {language === 'am' ? '2. የተቆለፈው ሣጥን ቆጠራ' : '2. Locked Drop Box Physical Count'}
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {formatETB(threeWaySummary.dropBoxPhysicalTotal)}
                  </div>
                  <div className="pt-2 border-t border-amber-100 text-xs text-slate-600 space-y-1 tabular-nums">
                    <div className="flex justify-between">
                      <span>Bar Drop Box ({dropBoxByStationEntries.Bar.count} counts):</span>
                      <strong className="font-mono">{formatETB(threeWaySummary.dropBoxByStation.Bar)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Kitchen Drop Box ({dropBoxByStationEntries.Kitchen.count} counts):</span>
                      <strong className="font-mono">
                        {formatETB(threeWaySummary.dropBoxByStation.Kitchen)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>
                        Jebena Buna Box ({dropBoxByStationEntries['Jebena Buna'].count} counts):
                      </span>
                      <strong className="font-mono">
                        {formatETB(threeWaySummary.dropBoxByStation['Jebena Buna'])}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="text-xs font-bold uppercase tracking-wide text-slate-600">
                    {language === 'am' ? '3. በክፍሎች የተሰጡ ዕቃዎች' : '3. Issued Goods by Station'}
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {formatETB(threeWaySummary.issuedGoodsTotal)}
                  </div>
                  <div className="pt-2 border-t border-slate-100 text-xs text-slate-600 space-y-1 tabular-nums">
                    <div className="flex justify-between">
                      <span>Bar Issued Drinks:</span>
                      <strong className="font-mono">{formatETB(threeWaySummary.issuedByStation.Bar)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Kitchen & Butchery Issued:</span>
                      <strong className="font-mono">
                        {formatETB(threeWaySummary.issuedByStation.Kitchen)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Jebena Buna (Coffee Only):</span>
                      <strong className="font-mono">
                        {formatETB(threeWaySummary.issuedByStation['Jebena Buna'])}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* Discrepancy & Audit Law Verdict Banner */}
              <div
                className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-4 text-xs ${
                  threeWaySummary.isBalanced
                    ? 'bg-[#ECFDF5] border-emerald-200 text-[#2E5A3D]'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="flex items-center gap-2.5 font-bold">
                  {threeWaySummary.isBalanced ? (
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 shrink-0" />
                  )}
                  <span>
                    {threeWaySummary.isBalanced
                      ? language === 'am'
                        ? 'ባለ 3-መንገድ ኦዲት ሚዛን ትክክል ነው (0 ልዩነት)።'
                        : '3-Way Audit Law Balanced — Cashier Revenue, Drop Box & Issued Goods Match.'
                      : language === 'am'
                      ? 'ልዩነት ተገኝቷል — እባክዎ የቦኖ ቆጠራ እና የተመዘገቡ ልዩነቶችን ይመርምሩ።'
                      : 'Variance Detected — Review Drop Box Counts & Issued Goods Discrepancy.'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums font-bold">
                  <span>
                    Rev vs Drop Box:{' '}
                    {threeWaySummary.discrepancyRevenueVsDropBox > 0 ? '+' : ''}
                    {formatETB(threeWaySummary.discrepancyRevenueVsDropBox)}
                  </span>
                  <span>
                    Drop Box vs Issued:{' '}
                    {threeWaySummary.discrepancyDropBoxVsIssued > 0 ? '+' : ''}
                    {formatETB(threeWaySummary.discrepancyDropBoxVsIssued)}
                  </span>
                  <span>Exceptions: {threeWaySummary.exceptionCount}</span>
                </div>
              </div>
            </div>
          ) : (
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
                        ? 'ከባር፣ ኪችን ወይም ጀበና ቡና ሣጥን የተቆጠሩ የፕላስቲክ ቦኖዎችን በዋጋቸው ይመዝግቡ።'
                        : 'Count plastic bonos recovered from the locked Bar, Kitchen, or Jebena Buna drop box.'}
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
                    <label className="block font-semibold text-slate-600 mb-1">
                      Custom ETB Value
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={customDenomValue}
                      onChange={(e) => setCustomDenomValue(e.target.value)}
                      placeholder="e.g. 150"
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
                    <span>Add Custom</span>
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
                      {language === 'am' ? 'የከፈተው ሰው (Opened By)' : 'Opened By (Seal Opener)'}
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
                      {language === 'am' ? 'ማስታወሻ (አማራጭ)' : 'Count Notes (Optional)'}
                    </label>
                    <input
                      type="text"
                      value={dropNotes}
                      onChange={(e) => setDropNotes(e.target.value)}
                      placeholder={
                        language === 'am'
                          ? 'ምሳሌ፡ የምሽት ፈረቃ ቆጠራ'
                          : 'e.g., Evening shift box opening'
                      }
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
                    {language === 'am'
                      ? `የተመዘገቡ የድሮፕ ቦክስ ቆጠራዎች (${dayDropBoxLogs.length})`
                      : `Recorded Drop Box Counts (${dayDropBoxLogs.length})`}
                  </span>
                  <span className="text-xs font-mono font-bold text-[#D97706] tabular-nums">
                    {formatETB(threeWaySummary.dropBoxPhysicalTotal)}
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
                          <div className="text-[11px] text-slate-500">
                            Logged by {entry.createdBy}
                            {entry.openedAt
                              ? ` · Confirmed ${new Date(entry.openedAt).toLocaleString()}`
                              : ''}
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
        </div>
      )}

      {/* =================================================================== */}
      {/* TASK 2: BONO EXCEPTION LOGGER, HIGH-VALUE ALERTS & AUDIT TRAIL      */}
      {/* =================================================================== */}
      {currentTask === 'audit_logs' && (
        <div className="space-y-4">
          {/* Unified Single-View Audit Selector Bar */}
          <div className="bg-white border border-amber-200 rounded-xl p-3.5 flex flex-wrap gap-1.5 no-print shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <button
              type="button"
              onClick={() => selectInspectView('transactions')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'transactions'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `ግብይቶች (${db.transactions.length})`
                : `Transactions (${db.transactions.length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('bonos')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'bonos'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `ቦኖ እና የተሰረዙ (${db.kitchenBonos.length + db.barSales.length})`
                : `Bonos & Voids (${db.kitchenBonos.length + db.barSales.length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('log_exception')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'log_exception'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `የቦኖ ልዩነት (${bonoExceptions.length})`
                : `Log Exception (${bonoExceptions.length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('high_value')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'high_value'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `ከፍተኛ ዋጋ >= 200 (${highValueAlerts.length})`
                : `High-Value Alerts (${highValueAlerts.length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('movements')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'movements'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `የስቶክ እንቅስቃሴ (${db.movements.length})`
                : `Stock Movements (${db.movements.length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('reconciliations')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'reconciliations'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `የስቶር ማተሳሰቢያ (${db.storeReconciliations.length})`
                : `Store Reconciliations (${db.storeReconciliations.length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('handovers')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'handovers'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `ርክክቦች (${db.cashierHandovers.length + db.financeSubmissions.length})`
                : `Handovers (${db.cashierHandovers.length + db.financeSubmissions.length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('bottles')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'bottles'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `የጠርሙስ ሚዛን (${db.bottleReturns.length})`
                : `Empty Bottles (${db.bottleReturns.length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('day_locks')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'day_locks'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `የተዘጉ ቀናት (${db.dayLocks.filter((d) => d.locked).length})`
                : `Day Locks (${db.dayLocks.filter((d) => d.locked).length})`}
            </button>

            <button
              type="button"
              onClick={() => selectInspectView('audit_trail')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                activeInspect === 'audit_trail'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-amber-50'
              }`}
            >
              {language === 'am'
                ? `የሲስተም ኦዲት ታሪክ (${db.auditLogs.length})`
                : `System Audit Trail (${db.auditLogs.length})`}
            </button>
          </div>

          {activeInspect === 'log_exception' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 no-print">
              <form
                onSubmit={handleSaveException}
                className="bg-white border border-amber-200 rounded-xl p-5 space-y-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-xs"
              >
                <div className="flex items-center gap-2.5 pb-2.5 border-b border-amber-100">
                  <FileWarning className="w-5 h-5 text-[#D97706]" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {language === 'am' ? 'የቦኖ ልዩነት መመዝገቢያ' : 'Bono Exception Logger'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {language === 'am'
                        ? 'ያልተከፈለ መውጣት (Walk-Out)፣ ተጨማሪ ገንዘብ ወይም የቦኖ ስህተትን ይመዝግቡ።'
                        : 'Log Customer Walk-Out, Excess Cash/Bono, Improper Handling, or Order/Void Errors.'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Exception Type (LOV)
                    </label>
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
                    <label className="block font-semibold text-slate-700 mb-1">
                      Station (Optional LOV)
                    </label>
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
                    <label className="block font-semibold text-slate-700 mb-1">
                      Waiter / Staff (Optional LOV)
                    </label>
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
                    <label className="block font-semibold text-slate-700 mb-1">
                      Variance / Amount (ETB)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={excAmount}
                      onChange={(e) => setExcAmount(e.target.value)}
                      placeholder="e.g. 200"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Explanation / Audit Notes (Required)
                  </label>
                  <input
                    type="text"
                    required
                    value={excNotes}
                    onChange={(e) => setExcNotes(e.target.value)}
                    placeholder="Describe incident, table #, or bono serial variance..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="w-full py-2.5 bg-[#D97706] hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-xl cursor-pointer transition-colors"
                >
                  {language === 'am' ? 'ልዩነቱን መዝግብ' : 'Log Bono Exception'}
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="px-5 py-3.5 border-b border-slate-200 bg-amber-50/70 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">
                    {language === 'am'
                      ? `የተመዘገቡ የቦኖ ልዩነቶች (${bonoExceptions.length})`
                      : `Logged Bono Exceptions (${bonoExceptions.length})`}
                  </span>
                </div>
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto text-xs">
                  {bonoExceptions.length === 0 ? (
                    <div className="py-10 text-center text-slate-500">
                      {language === 'am'
                        ? 'ምንም የተመዘገበ የቦኖ ልዩነት የለም።'
                        : 'No bono exceptions flagged.'}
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
                            {formatDisplayDate(ex.date, calendarMode, language)} · Logged by{' '}
                            {ex.createdBy}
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
          )}

          {activeInspect === 'high_value' && (
            <div className="bg-white border border-amber-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-amber-100 bg-amber-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                  <span className="text-sm font-bold text-slate-900">
                    {language === 'am'
                      ? `ከፍተኛ ዋጋ ያላቸው የቦኖ እንቅስቃሴዎች >= 200 ብር (${highValueAlerts.length})`
                      : `High-Value Bono Alerts >= 200 ETB (${highValueAlerts.length})`}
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
                <div className="p-8 text-center text-xs text-slate-500">
                  {language === 'am'
                    ? 'ምንም ከፍተኛ ዋጋ ያለው (200/500 ብር) የቦኖ እንቅስቃሴ አልተመዘገበም።'
                    : 'No high-value (>= 200 ETB) bono issuances or settlements logged yet.'}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto text-xs">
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
          )}

      {/* Search + Export Toolbar for tabular inspection views */}
      {currentTask === 'audit_logs' &&
        (activeInspect === 'transactions' ||
          activeInspect === 'bonos' ||
          activeInspect === 'movements' ||
          activeInspect === 'reconciliations' ||
          activeInspect === 'bottles' ||
          activeInspect === 'day_locks' ||
          activeInspect === 'audit_trail') && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.common.search}
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-60"
                />
              </div>

              {activeInspect === 'bonos' && (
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
              )}

              {activeInspect === 'bottles' && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex flex-wrap items-center gap-1">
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
                  </div>
                  <div className="flex items-center gap-1">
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
                </div>
              )}
            </div>
            <TableExportBar onExportCsv={handleExportInspect} />
          </div>

          {activeInspect === 'bonos' && (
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
                  {unifiedBonos.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        {t.common.noData}
                      </td>
                    </tr>
                  ) : (
                    unifiedBonos.map((b) => (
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
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {b.quantity}
                        </td>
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
          )}

          {activeInspect === 'transactions' && (
            <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Type & Category</th>
                    <th className="py-2.5 px-4">Method & Ref</th>
                    <th className="py-2.5 px-4">Recorded By</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Amount (ETB)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 tabular-nums">
                        {formatDisplayDate(tx.date, calendarMode, language)}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">
                        {tx.type} · {tx.category}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {tx.paymentMethod} · <span className="font-mono">{tx.referenceNo}</span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">{tx.recordedBy}</td>
                      <td className="py-2.5 px-4 font-semibold">{tx.status}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                        {formatETB(tx.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeInspect === 'movements' && (
            <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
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
                  {filteredMovements.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 tabular-nums">
                        {formatDisplayDate(m.date, calendarMode, language)}
                      </td>
                      <td className="py-2.5 px-4 font-semibold">{m.type}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{m.itemName}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {m.quantity} {m.unit}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatETB(m.totalValue)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {m.department || m.supplierName || 'Main Store'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeInspect === 'reconciliations' && (
            <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Period</th>
                    <th className="py-2.5 px-4 text-right">System Bal</th>
                    <th className="py-2.5 px-4 text-right">Physical Count</th>
                    <th className="py-2.5 px-4 text-right">Variance</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {db.storeReconciliations.map((r) => {
                    const variance =
                      r.physicalStockValue !== undefined
                        ? r.varianceAmount ?? r.physicalStockValue - r.remainingStoreValue
                        : undefined;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 tabular-nums">
                          {formatDisplayDate(r.date, calendarMode, language)}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {r.periodLabel}
                          {r.varianceNote && (
                            <div className="text-[11px] font-normal text-slate-500">
                              {r.varianceNote}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                          {formatETB(r.remainingStoreValue)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {r.physicalStockValue !== undefined ? formatETB(r.physicalStockValue) : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums font-bold ${
                            variance === undefined
                              ? 'text-slate-400'
                              : variance < 0
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {variance === undefined
                            ? '—'
                            : variance > 0
                            ? `+${formatETB(variance)}`
                            : formatETB(variance)}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">{r.status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {activeInspect === 'bottles' && (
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
                                    runLocked(`audit-part-${b.id}`, () => {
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
                                    runLocked(`audit-full-${b.id}`, () => {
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
          )}

          {activeInspect === 'day_locks' && (
            <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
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
                      <td colSpan={5} className="py-8 text-center text-slate-500">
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
          )}

          {activeInspect === 'audit_trail' && (
            <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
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
                  {filteredLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 tabular-nums whitespace-nowrap">
                        {formatDisplayDate(l.timestamp.slice(0, 10), calendarMode, language)} ·{' '}
                        <span className="font-mono text-slate-400">
                          {new Date(l.timestamp).toLocaleTimeString()}
                        </span>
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
          )}
        </div>
      )}

      {/* Handovers Inspection (Cashier -> Finance & Finance -> Owner) */}
      {currentTask === 'audit_logs' && activeInspect === 'handovers' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 text-sm font-bold text-slate-900">
              {language === 'am' ? 'ከካሸር ወደ ፋይናንስ ርክክቦች' : 'Cashier -> Finance Handovers'}
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {db.cashierHandovers.length === 0 ? (
                <div className="py-8 text-center text-slate-500">{t.common.noData}</div>
              ) : (
                db.cashierHandovers.map((h) => (
                  <div key={h.id} className="p-3.5 flex items-center justify-between tabular-nums">
                    <div>
                      <div className="font-bold text-slate-900">
                        {formatDisplayDate(h.date, calendarMode, language)} · {h.cashierName}
                      </div>
                      <div className="text-slate-500">
                        Net {formatETB(h.netHandoverAmount)} · {h.status}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 text-sm font-bold text-slate-900">
              {language === 'am' ? 'ከፋይናንስ ወደ ባለቤት ርክክቦች' : 'Finance -> Owner Submissions'}
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {db.financeSubmissions.length === 0 ? (
                <div className="py-8 text-center text-slate-500">{t.common.noData}</div>
              ) : (
                db.financeSubmissions.map((f) => (
                  <div key={f.id} className="p-3.5 flex items-center justify-between tabular-nums">
                    <div>
                      <div className="font-bold text-slate-900">
                        {f.periodLabel} · {f.submittedBy}
                      </div>
                      <div className="text-slate-500">
                        Net {formatETB(f.netBalance)} · {f.status}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

        </div>
      )}

      {/* =================================================================== */}
      {/* TASK 3: USERS, PASSWORDS, QR MENU & BACKUP TOOLS                    */}
      {/* =================================================================== */}
      {currentTask === 'admin_tools' && (
        <div className="space-y-4">
          <div className="bg-white border border-amber-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 no-print shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="inline-flex flex-wrap gap-1.5 p-1 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              {permissions.canManageUsers && (
                <>
                  <button
                    type="button"
                    onClick={() => setAdminSubTab('rights')}
                    className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      adminSubTab === 'rights'
                        ? 'bg-[#D97706] text-white'
                        : 'text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    {language === 'am' ? 'የሚና መብቶች እና ይለፍ ቃል' : 'Role Rights & Passwords'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdminSubTab('accounts')}
                    className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      adminSubTab === 'accounts'
                        ? 'bg-[#D97706] text-white'
                        : 'text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    {language === 'am'
                      ? `የሰራተኞች መግቢያ (${db.users.length})`
                      : `Staff Login Accounts (${db.users.length})`}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setAdminSubTab('qr_menu')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  adminSubTab === 'qr_menu'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'ዲጂታል QR ሜኑ' : 'QR Menu & Availability'}
              </button>
              <button
                type="button"
                onClick={() => setAdminSubTab('backup')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  adminSubTab === 'backup'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'ባክአፕ እና ዳታ ማጽጃ' : 'Backup & Data Tools'}
              </button>
            </div>
          </div>

          {adminSubTab === 'qr_menu' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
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
                        ? 'ለጠረጴዛ QR ኮድ ማተም እና የዛሬ አቅርቦት መቆጣጠሪያ (ቡና ብቻ፣ ጁስ የለም)።'
                        : 'Print table QR codes or mark sold-out items unavailable for today without changing prices.'}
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
                            runLocked(`audit-qr-toggle-${item.id}`, () => {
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

          {permissions.canManageUsers && adminSubTab === 'rights' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-xs no-print">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-amber-100">
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-[#D97706]" />
                  <span className="text-sm">
                    {language === 'am'
                      ? 'የሚና መብቶች እና የይለፍ ቃል ማስተካከያ (Firestore)'
                      : 'Role Rights & Passwords Matrix (Firestore Synced)'}
                  </span>
                </div>
                <select
                  value={matrixRole}
                  onChange={(e) => loadRoleIntoMatrix(e.target.value as UserRole)}
                  className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold text-xs"
                >
                  {(Object.keys(ROLE_DISPLAY_META) as UserRole[])
                    .filter((r) => activeUser.role === 'owner' || (r !== 'owner' && r !== 'itadmin'))
                    .map((r) => (
                      <option key={r} value={r}>
                        {language === 'am'
                          ? `${ROLE_DISPLAY_META[r].amharicLabel} (${ROLE_DISPLAY_META[r].label})`
                          : ROLE_DISPLAY_META[r].label}
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2.5">
                  <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={matrixActive}
                      disabled={matrixRole === 'owner'}
                      onChange={(e) => setMatrixActive(e.target.checked)}
                      className="rounded border-slate-300 text-[#D97706]"
                    />
                    <span>
                      {language === 'am' ? 'ይህ ሚና ንቁ ነው (Active)' : 'Role Access Enabled (Active)'}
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
                    {(
                      [
                        'owner_manager',
                        'cashier',
                        'store',
                        'bar',
                        'kitchen',
                        'finance',
                        'audit',
                      ] as AppModule[]
                    ).map((mod) => {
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
                                prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod]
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
                    void runAsyncLocked(`audit-reset-role-${matrixRole}`, async () => {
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
                        setStatusMessage({
                          ok: true,
                          text:
                            language === 'am'
                              ? `${ROLE_DISPLAY_META[matrixRole].amharicLabel} ወደ መነሻ Reset ተደርጓል -> Username: ${res.username ?? DEFAULT_ROLE_USERNAMES[matrixRole]} · Password: ${res.resetPasswordHint ?? DEFAULT_ROLE_PASSWORDS[matrixRole]}`
                              : `Reset ${ROLE_DISPLAY_META[matrixRole].label} -> Username: ${res.username ?? DEFAULT_ROLE_USERNAMES[matrixRole]} · Password: ${res.resetPasswordHint ?? DEFAULT_ROLE_PASSWORDS[matrixRole]}`,
                        });
                      } else {
                        setStatusMessage({
                          ok: false,
                          text: res.error ?? 'Failed to reset role rights.',
                        });
                      }
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 font-bold rounded-lg cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{language === 'am' ? 'ወደ መነሻ Reset አድርግ' : 'Reset Username & Password'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyKey !== null || matrixModules.length === 0}
                  onClick={() =>
                    void runAsyncLocked(`audit-save-role-${matrixRole}`, async () => {
                      if (matrixNewPassword.trim() && matrixNewPassword.trim().length < 4) {
                        setStatusMessage({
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
                      setStatusMessage(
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
                  {busyKey === `audit-save-role-${matrixRole}`
                    ? '...'
                    : language === 'am'
                    ? 'የሚና መብቶችን እና ይለፍ ቃል አስቀምጥ'
                    : 'Save Role Rights & Password'}
                </button>
              </div>
            </div>
          )}

          {permissions.canManageUsers && adminSubTab === 'accounts' && (
            <div className="bg-white border border-amber-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 bg-amber-50/80 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#D97706]" />
                  <span className="text-sm font-bold text-slate-900">
                    {language === 'am'
                      ? `የሰራተኞች መግቢያ እና ሚና (${db.users.length})`
                      : `Staff Login Accounts & Roles (${db.users.length})`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPins((v) => !v)}
                    className="px-3 py-1.5 text-xs font-semibold border border-amber-200 bg-white hover:bg-amber-50 rounded-lg cursor-pointer"
                  >
                    {showPins ? 'Hide PINs' : 'Show PINs'}
                  </button>
                  <button
                    type="button"
                    onClick={openAddUserModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'አዲስ ተጠቃሚ ፍጠር' : 'Add Staff Login'}</span>
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="py-2.5 px-4">Name & Username</th>
                      <th className="py-2.5 px-4">PIN</th>
                      <th className="py-2.5 px-4">Role</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {db.users.map((u) => {
                      const isProtected = u.role === 'owner' || u.id === activeUser.id;
                      const cannotEditPrivileged =
                        activeUser.role !== 'owner' && (u.role === 'owner' || u.role === 'itadmin');
                      return (
                        <tr key={u.id} className="hover:bg-amber-50/30">
                          <td className="py-2.5 px-4">
                            <div className="font-bold text-slate-900">
                              {u.name} {u.username ? `· @${u.username}` : ''}
                            </div>
                            <div className="text-slate-500">{u.amharicName}</div>
                          </td>
                          <td className="py-2.5 px-4 font-mono">
                            {showPins ? u.pinCode || '—' : '••••'}
                          </td>
                          <td className="py-2.5 px-4">
                            <select
                              value={u.role}
                              disabled={isProtected || cannotEditPrivileged || busyKey !== null}
                              onChange={(e) => {
                                const nextRole = e.target.value as UserRole;
                                void runAsyncLocked(`audit-role-${u.id}`, async () => {
                                  const res = await updateSystemUser(u.id, { role: nextRole });
                                  setStatusMessage({
                                    ok: res.ok,
                                    text: res.ok
                                      ? `Updated role for ${u.name} to ${t.roles[nextRole]}.`
                                      : res.error ?? 'Failed to update role.',
                                  });
                                });
                              }}
                              className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs disabled:bg-slate-100 disabled:text-slate-500"
                            >
                              {(activeUser.role === 'owner' || u.role === 'owner') && (
                                <option value="owner">{t.roles.owner}</option>
                              )}
                              {(activeUser.role === 'owner' || u.role === 'itadmin') && (
                                <option value="itadmin">{t.roles.itadmin}</option>
                              )}
                              <option value="audit">{t.roles.audit}</option>
                              <option value="manager">{t.roles.manager}</option>
                              <option value="finance">{t.roles.finance}</option>
                              <option value="storekeeper">{t.roles.storekeeper}</option>
                              <option value="cashier">{t.roles.cashier}</option>
                              <option value="barman">{t.roles.barman}</option>
                              <option value="kitchen">{t.roles.kitchen}</option>
                              <option value="waiter">{t.roles.waiter}</option>
                            </select>
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              disabled={isProtected || cannotEditPrivileged || busyKey !== null}
                              onClick={() =>
                                void runAsyncLocked(`audit-active-${u.id}`, async () => {
                                  const res = await updateSystemUser(u.id, { active: !u.active });
                                  if (!res.ok) {
                                    setStatusMessage({
                                      ok: false,
                                      text: res.error ?? 'Failed to update account status.',
                                    });
                                  }
                                })
                              }
                              className={`px-2.5 py-1 rounded border font-semibold disabled:opacity-60 disabled:cursor-not-allowed ${
                                isProtected || cannotEditPrivileged ? '' : 'cursor-pointer'
                              } ${
                                u.active
                                  ? 'bg-[#ECFDF5] text-[#2E5A3D] border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-300'
                              }`}
                            >
                              {u.active ? 'Approved' : 'Pending approval · Approve'}
                            </button>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {!cannotEditPrivileged && (
                                <button
                                  type="button"
                                  onClick={() => openEditUserModal(u)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-amber-50 cursor-pointer font-semibold"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>
                              )}
                              {!isProtected &&
                                (confirmDeleteUserId === u.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={busyKey !== null}
                                      onClick={() =>
                                        void runAsyncLocked(`audit-del-${u.id}`, async () => {
                                          const res = await deleteSystemUser(u.id);
                                          setConfirmDeleteUserId(null);
                                          setStatusMessage({
                                            ok: res.ok,
                                            text: res.ok
                                              ? `Removed account ${u.name}.`
                                              : res.error ?? 'Failed to remove account.',
                                          });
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
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer font-semibold"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Delete</span>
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
            </div>
          )}

          {adminSubTab === 'backup' && (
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

              {permissions.canCleanTestData && (
                <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="text-xs space-y-1">
                    <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Database className="w-4 h-4 text-[#D97706]" />
                      <span>
                        {language === 'am'
                          ? 'የሙከራ ዳታ ማጽጃ እና ካታሎግ መጫኛ'
                          : 'Pre-Launch Test Data Cleanup & Catalog Sync'}
                      </span>
                    </div>
                    <p className="text-slate-600">
                      {totalOperationalRecords} operational records currently stored. Staff user logins
                      stay preserved.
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
                      <span>Delete All Test Data ({totalOperationalRecords})</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal for Permanent Test Data Deletion */}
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

      {/* Add / Edit System User Modal */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingUserId
                  ? language === 'am'
                    ? 'የተጠቃሚ መረጃ ማስተካከያ'
                    : 'Edit Staff Account'
                  : language === 'am'
                  ? 'አዲስ ተጠቃሚ መፍጠሪያ'
                  : 'Create Staff Account'}
              </h3>
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {userFormError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {userFormError}
              </div>
            )}

            <form onSubmit={handleUserSubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={uUsername}
                  onChange={(e) => setUUsername(e.target.value)}
                  placeholder="Username (e.g. cashier)"
                  className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
                <input
                  type="password"
                  required={!editingUserId}
                  value={uPassword}
                  onChange={(e) => setUPassword(e.target.value)}
                  minLength={4}
                  maxLength={128}
                  placeholder={editingUserId ? 'Reset password (4+ characters, optional)' : 'Password (4+ characters)'}
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={uName}
                  onChange={(e) => setUName(e.target.value)}
                  placeholder="Full Name (English)"
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={uAmName}
                  onChange={(e) => setUAmName(e.target.value)}
                  placeholder="Name (Amharic)"
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="email"
                  value={uEmail}
                  onChange={(e) => setUEmail(e.target.value)}
                  placeholder="Email (Optional)"
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={uPhone}
                  onChange={(e) => setUPhone(e.target.value)}
                  placeholder="Phone (+251...)"
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={uRole}
                  disabled={Boolean(
                    editingUserId &&
                      (db.users.find((x) => x.id === editingUserId)?.role === 'owner' ||
                        editingUserId === activeUser.id)
                  )}
                  onChange={(e) => setURole(e.target.value as UserRole)}
                  className="px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 disabled:text-slate-500"
                >
                  {(activeUser.role === 'owner' || uRole === 'owner') && (
                    <option value="owner">{t.roles.owner}</option>
                  )}
                  {(activeUser.role === 'owner' || uRole === 'itadmin') && (
                    <option value="itadmin">{t.roles.itadmin}</option>
                  )}
                  <option value="audit">{t.roles.audit}</option>
                  <option value="manager">{t.roles.manager}</option>
                  <option value="finance">{t.roles.finance}</option>
                  <option value="storekeeper">{t.roles.storekeeper}</option>
                  <option value="cashier">{t.roles.cashier}</option>
                  <option value="barman">{t.roles.barman}</option>
                  <option value="kitchen">{t.roles.kitchen}</option>
                  <option value="waiter">{t.roles.waiter}</option>
                </select>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={uPin}
                  onChange={(e) => setUPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="PIN (4-6 digits, optional)"
                  className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-600">
                  {language === 'am' ? 'ልዩ ሞጁል ፍቃድ (አማራጭ)' : 'Custom User Modules (Optional)'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      'owner_manager',
                      'cashier',
                      'store',
                      'bar',
                      'kitchen',
                      'finance',
                      'audit',
                    ] as AppModule[]
                  ).map((mod) => {
                    const checked = uCustomModules.includes(mod);
                    return (
                      <label
                        key={mod}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                          checked
                            ? 'bg-amber-50 border-[#D97706] text-amber-900 font-semibold'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setUCustomModules((prev) =>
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
              <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={uActive}
                  onChange={(e) => setUActive(e.target.checked)}
                  className="rounded border-slate-300 text-[#D97706] focus:ring-amber-500"
                />
                <span>{uActive ? 'Approved / active account' : 'Pending approval'}</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUserModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="px-4 py-2 bg-[#D97706] hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg cursor-pointer"
                >
                  {t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unlock Day Modal */}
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
                  setStatusMessage({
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
