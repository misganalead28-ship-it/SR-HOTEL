import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  ChefHat,
  CreditCard,
  Download,
  Lock,
  Receipt,
  ShieldAlert,
  Wine,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { ExpenseCategory, IncomeCategory, PaymentMethod } from '../../types/hotel';
import { computeWaiterHeldCashFloat } from '../../utils/bonoUtils';
import { formatDisplayDate, formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import { exportToCSV } from '../../utils/exportUtils';
import {
  hasDuplicatePaymentReference,
  resolveActiveWaiters,
} from '../../utils/staffHelpers';
import { PrintHeader } from '../common/PrintHeader';
import { BonoHandoverPanel } from '../common/BonoHandoverPanel';

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Stock Purchase',
  'Utilities',
  'Maintenance',
  'Petty Cash',
  'Supplies',
];

const CREDIT_INCOME_CATEGORIES: IncomeCategory[] = [
  'Food Sales',
  'Bar Sales',
  'Catering',
  'Takeaway & Delivery',
];

const PAYMENT_METHODS: PaymentMethod[] = [
  'Cash',
  'Telebirr',
  'CBE Birr',
  'Bank Transfer',
  'POS',
];

type BonoStreamTab =
  | 'all_pending'
  | 'kitchen_ticket'
  | 'bar_bono'
  | 'butchery_bono'
  | 'jebena_buna';

interface UnifiedBonoRow {
  kind: 'kitchen_family' | 'bar';
  id: string;
  bonoNumber: string;
  stream: 'kitchen_ticket' | 'bar_bono' | 'butchery_bono' | 'jebena_buna';
  date: string;
  itemName: string;
  quantity: number;
  totalAmount: number;
  recordedBy: string;
  cashierStatus: string;
  handedOverToCashier?: boolean;
  handedOverBy?: string;
  handoverId?: string;
  isCredit?: boolean;
  creditParty?: string;
  voided?: boolean;
  voidReason?: string;
  voidedBy?: string;
}

export const CashierModule: React.FC = () => {
  const {
    activeUser,
    db,
    language,
    calendarMode,
    isDateLocked,
    registerHeaderTasks,
    activeTaskId,
    setActiveTaskId,
    syncKitchenBonoCashier,
    syncBarBonoCashier,
    authorizeBarBonoHandover,
    voidKitchenBono,
    voidBarSale,
    addTransaction,
    settleCreditTransaction,
    submitCashierHandover,
    verifyManagerOverride,
  } = useHotel();

  const todayISO = getTodayISO();
  const todayLocked = isDateLocked(todayISO);

  const [transferSubTab, setTransferSubTab] = useState<'swap' | 'credits'>('swap');
  const [handoverSubTab, setHandoverSubTab] = useState<'handover' | 'payment'>('handover');

  const [entryMode, setEntryMode] = useState<'expense' | 'credit_sale'>('expense');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('Petty Cash');
  const [creditCategory, setCreditCategory] = useState<IncomeCategory>('Food Sales');
  const [creditParty, setCreditParty] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expMethod, setExpMethod] = useState<PaymentMethod>('Cash');
  const [expRef, setExpRef] = useState('');
  const [expDesc, setExpDesc] = useState('');

  const [bonoTab, setBonoTab] = useState<BonoStreamTab>('all_pending');
  const [bonoPaymentMethod, setBonoPaymentMethod] = useState<PaymentMethod>('Cash');
  const [bonoCollectCredit, setBonoCollectCredit] = useState(false);
  const [bonoCreditParty, setBonoCreditParty] = useState('');
  const [voidTarget, setVoidTarget] = useState<UnifiedBonoRow | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const [creditSettleMethod, setCreditSettleMethod] = useState<PaymentMethod>('Cash');
  const [handoverNotes, setHandoverNotes] = useState('');
  const [overrideUsername, setOverrideUsername] = useState('');
  const [overridePassword, setOverridePassword] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const handoverLockRef = useRef(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setTransferSubTab('swap');
    setHandoverSubTab('handover');
    setVoidTarget(null);
    setFeedback(null);
  }, [activeTaskId]);

  const hasDedicatedDefaultCashierUser = useMemo(
    () => db.users.some((u) => u.id === 'usr-cashier' && u.active),
    [db.users]
  );
  const isMyCashierEntry = React.useCallback(
    (entryCashierId: string) =>
      entryCashierId === activeUser.id ||
      (activeUser.role === 'cashier' &&
        entryCashierId === 'usr-cashier' &&
        (activeUser.id === 'usr-cashier' || !hasDedicatedDefaultCashierUser)),
    [activeUser.id, activeUser.role, hasDedicatedDefaultCashierUser]
  );

  const pendingBarHandovers = useMemo(
    () =>
      (db.bonoHandoverEntries ?? []).filter(
        (entry) =>
          entry.eventType === 'bar_handover' &&
          entry.status === 'PENDING_CASHIER_AUTH' &&
          isMyCashierEntry(entry.cashierId)
      ),
    [db.bonoHandoverEntries, isMyCashierEntry]
  );
  const authorizedBarHandoverBalance = useMemo(() => {
    const authorized = (db.bonoHandoverEntries ?? []).filter(
      (entry) =>
        entry.eventType === 'bar_handover' &&
        entry.status === 'AUTHORIZED' &&
        entry.date === todayISO &&
        isMyCashierEntry(entry.cashierId)
    );
    return {
      count: authorized.length,
      amount: authorized.reduce(
        (sum, entry) => sum + (entry.availableCash ?? entry.collectedCash ?? 0),
        0
      ),
    };
  }, [db.bonoHandoverEntries, isMyCashierEntry, todayISO]);

  const unifiedBonos = useMemo<UnifiedBonoRow[]>(() => {
    const kitchenFamily: UnifiedBonoRow[] = db.kitchenBonos.map((b) => ({
      kind: 'kitchen_family',
      id: b.id,
      bonoNumber: b.bonoNumber,
      stream: b.ticketType ?? 'kitchen_ticket',
      date: b.date,
      itemName: b.dishName,
      quantity: b.quantity,
      totalAmount: b.totalAmount,
      recordedBy: b.recordedBy,
      cashierStatus: b.cashierStatus,
      isCredit: b.isCredit,
      creditParty: b.creditParty,
      voided: b.voided || b.cashierStatus === 'Voided',
      voidReason: b.voidReason,
      voidedBy: b.voidedBy,
    }));

    const barRows: UnifiedBonoRow[] = db.barSales.map((b) => ({
      kind: 'bar',
      id: b.id,
      bonoNumber: b.bonoNumber || b.id.slice(-6).toUpperCase(),
      stream: 'bar_bono',
      date: b.date,
      itemName: b.itemName,
      quantity: b.quantity,
      totalAmount: b.totalAmount,
      recordedBy: b.recordedBy,
      cashierStatus: b.cashierStatus ?? 'Synced with Cashier',
      handedOverToCashier: b.handedOverToCashier,
      handedOverBy: b.handedOverBy,
      handoverId: b.handoverId,
      isCredit: b.isCredit,
      creditParty: b.creditParty,
      voided: b.voided || b.cashierStatus === 'Voided',
      voidReason: b.voidReason,
      voidedBy: b.voidedBy,
    }));

    return [...kitchenFamily, ...barRows];
  }, [db.kitchenBonos, db.barSales]);

  const pendingAllCount = useMemo(
    () =>
      unifiedBonos.filter(
        (b) => !b.voided && b.cashierStatus !== 'Synced with Cashier' && b.cashierStatus !== 'Voided'
      ).length,
    [unifiedBonos]
  );

  const hasLegacyPendingBarSales = useMemo(
    () =>
      unifiedBonos.some(
        (b) =>
          b.kind === 'bar' &&
          !b.voided &&
          b.cashierStatus !== 'Synced with Cashier' &&
          b.cashierStatus !== 'Voided'
      ),
    [unifiedBonos]
  );

  const visibleBonos = useMemo(() => {
    const pending = unifiedBonos.filter(
      (b) => !b.voided && b.cashierStatus !== 'Synced with Cashier' && b.cashierStatus !== 'Voided'
    );
    if (bonoTab === 'all_pending') return pending;
    return pending.filter((b) => b.stream === bonoTab);
  }, [unifiedBonos, bonoTab]);

  const unsettledCredits = useMemo(
    () =>
      db.transactions.filter(
        (tx) => tx.isCredit && !tx.creditSettled && tx.status !== 'Rejected'
      ),
    [db.transactions]
  );

  const openGateStatus = useMemo(() => {
    const activeWaiters = resolveActiveWaiters(db.employees, db.users);
    const entries = db.bonoHandoverEntries ?? [];
    const scopeCashierMatcher = activeUser.role === 'cashier' ? isMyCashierEntry : () => true;
    const unsettledWaiters = activeWaiters.filter(
      (w) => computeWaiterHeldCashFloat(entries, scopeCashierMatcher, w.id) > 0
    );
    const unconfirmedCarryovers = entries.filter(
      (e) => e.eventType === 'shift_rollover' && e.carryover !== false && !e.carryoverAccepted
    );
    return {
      unsettledWaiters,
      unconfirmedCarryovers,
      totalOpen: unsettledWaiters.length + unconfirmedCarryovers.length,
    };
  }, [db.employees, db.users, db.bonoHandoverEntries, activeUser.role, isMyCashierEntry]);

  const reconciliation = useMemo(() => {
    const entries = db.bonoHandoverEntries ?? [];
    const scopeCashierMatcher = activeUser.role === 'cashier' ? isMyCashierEntry : null;
    const scopedWaiterEntries = entries.filter(
      (entry) =>
        entry.date === todayISO &&
        (!scopeCashierMatcher || scopeCashierMatcher(entry.cashierId)) &&
        (entry.eventType === 'replenish_cash' || entry.eventType === 'replenish_transfer_credit') &&
        Boolean(entry.transactionId)
    );
    const transactionsById = new Map(db.transactions.map((transaction) => [transaction.id, transaction]));
    const approvedWaiterEntries = scopedWaiterEntries.filter((entry) => {
      const transaction = transactionsById.get(entry.transactionId ?? '');
      return (
        transaction?.date === todayISO &&
        transaction.type === 'income' &&
        transaction.status === 'Approved'
      );
    });
    const pendingWaiterReferenceEntries = approvedWaiterEntries.filter((entry) => {
      const transaction = transactionsById.get(entry.transactionId ?? '');
      return (
        entry.eventType === 'replenish_transfer_credit' &&
        !transaction?.isCredit &&
        !entry.creditParty &&
        !entry.voucherRef?.trim()
      );
    });
    const pendingWaiterReferenceIds = new Set(
      pendingWaiterReferenceEntries.map((entry) => entry.transactionId)
    );
    const approvedRevenueTransactions = db.transactions.filter(
      (transaction) =>
        transaction.date === todayISO &&
        transaction.type === 'income' &&
        transaction.status === 'Approved' &&
        !pendingWaiterReferenceIds.has(transaction.id)
    );
    const pendingWaiterReferenceValue = pendingWaiterReferenceEntries.reduce(
      (sum, entry) => sum + (transactionsById.get(entry.transactionId ?? '')?.amount ?? 0),
      0
    );
    const collected = approvedRevenueTransactions.reduce(
      (sum, transaction) => sum + transaction.amount,
      0
    );
    const collectedCash = approvedRevenueTransactions
      .filter(
        (transaction) =>
          transaction.paymentMethod === 'Cash' && (!transaction.isCredit || transaction.creditSettled)
      )
      .reduce((sum, transaction) => sum + transaction.amount, 0);
    const collectedDigital = approvedRevenueTransactions
      .filter(
        (transaction) =>
          transaction.paymentMethod !== 'Cash' && (!transaction.isCredit || transaction.creditSettled)
      )
      .reduce((sum, transaction) => sum + transaction.amount, 0);
    const collectedCredit = approvedRevenueTransactions
      .filter((transaction) => transaction.isCredit && !transaction.creditSettled)
      .reduce((sum, transaction) => sum + transaction.amount, 0);

    const activeBarToday = db.barSales.filter(
      (sale) => sale.date === todayISO && !sale.voided && sale.cashierStatus !== 'Voided'
    );
    const legacyBarReported = activeBarToday
      .filter((sale) => sale.cashierStatus === 'Synced with Cashier')
      .reduce((sum, sale) => sum + sale.totalAmount, 0);
    const barPendingRows = activeBarToday.filter(
      (sale) => sale.cashierStatus !== 'Synced with Cashier'
    );
    const legacyBarPendingValue = barPendingRows.reduce((sum, sale) => sum + sale.totalAmount, 0);

    const aggregateBarHandoversToday = entries.filter(
      (entry) =>
        entry.eventType === 'bar_handover' &&
        entry.date === todayISO &&
        !(Array.isArray(entry.sourceSaleIds) && entry.sourceSaleIds.length > 0) &&
        (!scopeCashierMatcher || scopeCashierMatcher(entry.cashierId))
    );
    const aggregateBarReported = aggregateBarHandoversToday
      .filter((entry) => entry.status === 'AUTHORIZED')
      .reduce((sum, entry) => sum + (entry.collectedCash ?? entry.bonoValue ?? 0), 0);
    const aggregateBarPendingRows = aggregateBarHandoversToday.filter(
      (entry) => entry.status === 'PENDING_CASHIER_AUTH'
    );
    const aggregateBarPendingValue = aggregateBarPendingRows.reduce(
      (sum, entry) => sum + (entry.collectedCash ?? entry.bonoValue ?? 0),
      0
    );

    const barReported = legacyBarReported + aggregateBarReported;
    const barPendingCount = barPendingRows.length + aggregateBarPendingRows.length;
    const barPendingValue = legacyBarPendingValue + aggregateBarPendingValue;

    const activeKitchenToday = db.kitchenBonos.filter(
      (bono) => bono.date === todayISO && !bono.voided && bono.cashierStatus !== 'Voided'
    );
    const syncedKitchenToday = activeKitchenToday.filter(
      (bono) => bono.cashierStatus === 'Synced with Cashier'
    );
    const kitchenOnlyReported = syncedKitchenToday
      .filter((bono) => bono.ticketType !== 'jebena_buna')
      .reduce((sum, bono) => sum + bono.totalAmount, 0);
    const jebenaReported = syncedKitchenToday
      .filter((bono) => bono.ticketType === 'jebena_buna')
      .reduce((sum, bono) => sum + bono.totalAmount, 0);
    const kitchenReported = kitchenOnlyReported + jebenaReported;

    const pendingKitchenRows = activeKitchenToday.filter(
      (bono) => bono.cashierStatus !== 'Synced with Cashier'
    );
    const kitchenOnlyPendingValue = pendingKitchenRows
      .filter((bono) => bono.ticketType !== 'jebena_buna')
      .reduce((sum, bono) => sum + bono.totalAmount, 0);
    const jebenaPendingValue = pendingKitchenRows
      .filter((bono) => bono.ticketType === 'jebena_buna')
      .reduce((sum, bono) => sum + bono.totalAmount, 0);
    const kitchenPendingValue = kitchenOnlyPendingValue + jebenaPendingValue;

    const activeWaiters = resolveActiveWaiters(db.employees, db.users);
    const openFloats = activeWaiters.reduce(
      (total, waiter) =>
        total +
        computeWaiterHeldCashFloat(entries, scopeCashierMatcher ?? (() => true), waiter.id),
      0
    );
    const unsettledBills = db.bills.filter(
      (bill) => bill.status === 'Open' || bill.status === 'Bill Requested'
    );
    const reported = barReported + kitchenReported;

    return {
      collected,
      collectedCash,
      collectedDigital,
      collectedCredit,
      barReported,
      barPendingCount,
      barPendingValue,
      kitchenReported,
      kitchenOnlyReported,
      jebenaReported,
      kitchenPendingCount: pendingKitchenRows.length,
      kitchenOnlyPendingValue,
      jebenaPendingValue,
      kitchenPendingValue,
      variance: collected - reported,
      pendingWaiterReferenceCount: pendingWaiterReferenceEntries.length,
      pendingWaiterReferenceValue,
      openWaiterCount: openGateStatus.unsettledWaiters.length,
      openFloats,
      unsettledBillCount: unsettledBills.length,
      unsettledBillValue: unsettledBills.reduce((sum, bill) => sum + bill.totalAmount, 0),
      pendingBonoCount: barPendingCount + pendingKitchenRows.length,
      pendingBonoValue: barPendingValue + kitchenPendingValue,
    };
  }, [
    db.bonoHandoverEntries,
    db.transactions,
    db.barSales,
    db.kitchenBonos,
    db.bills,
    db.employees,
    db.users,
    activeUser.role,
    isMyCashierEntry,
    todayISO,
    openGateStatus.unsettledWaiters,
  ]);

  const expDuplicateRef = useMemo(
    () =>
      entryMode === 'expense'
        ? hasDuplicatePaymentReference(
            expRef,
            expMethod,
            db.transactions,
            db.bonoHandoverEntries ?? []
          )
        : { duplicate: false },
    [entryMode, expRef, expMethod, db.transactions, db.bonoHandoverEntries]
  );

  useEffect(() => {
    registerHeaderTasks(
      'cashier',
      [
        {
          id: 'accept_bono',
          label: language === 'am' ? 'የካሸር መነሻ እና የአስተናጋጅ ካሽ' : 'Starting Cash & Waiter Float',
        },
        {
          id: 'tickets_sync',
          label: language === 'am' ? 'የባር ካሽ ርክክብ እና ትዕዛዞች' : 'Bar Cash & Station Orders',
        },
        {
          id: 'waiter_float',
          label: language === 'am' ? 'የአስተናጋጅ ካሽ መዝጊያ' : 'Settle & Rollover Cash',
        },
        {
          id: 'transfer_credit',
          label: language === 'am' ? 'ትራንስፈር እና ዱቤ' : 'Transfers & Credit',
        },
        {
          id: 'reconciliation',
          label: language === 'am' ? 'የቀጥታ ሚዛን እና ማተሳሰብ' : 'Live Balance & Recon',
        },
        {
          id: 'handover',
          label: language === 'am' ? 'ወደ ፋይናንስ ርክክብ' : 'Finance Handover',
        },
      ],
      'accept_bono'
    );
  }, [registerHeaderTasks, language]);

  const todaySummary = useMemo(() => {
    const todayTx = db.transactions.filter(
      (tx) => tx.date === todayISO && tx.status !== 'Rejected'
    );
    const totalIncome = todayTx
      .filter((t) => t.type === 'income')
      .reduce((s, t) => s + t.amount, 0);
    const creditTotal = todayTx
      .filter((t) => t.type === 'income' && t.isCredit && !t.creditSettled)
      .reduce((s, t) => s + t.amount, 0);
    const cashDigitalTotal = todayTx
      .filter((t) => t.type === 'income' && (!t.isCredit || t.creditSettled))
      .reduce((s, t) => s + t.amount, 0);
    const totalExpense = todayTx
      .filter((t) => t.type === 'expense')
      .reduce((s, t) => s + t.amount, 0);
    const legacyBarTotal = db.barSales
      .filter((b) => b.date === todayISO && !b.voided && b.cashierStatus !== 'Voided')
      .reduce((s, b) => s + b.totalAmount, 0);
    const aggregateBarTotal = (db.bonoHandoverEntries ?? [])
      .filter(
        (entry) =>
          entry.eventType === 'bar_handover' &&
          entry.date === todayISO &&
          (entry.status === 'AUTHORIZED' || entry.status === 'PENDING_CASHIER_AUTH') &&
          !(Array.isArray(entry.sourceSaleIds) && entry.sourceSaleIds.length > 0)
      )
      .reduce((sum, entry) => sum + (entry.collectedCash ?? entry.bonoValue ?? 0), 0);
    const barTotal = legacyBarTotal + aggregateBarTotal;
    const alreadyHandedOver = db.cashierHandovers
      .filter((handover) => handover.date === todayISO && handover.cashierName === activeUser.name)
      .reduce(
        (sum, handover) =>
          sum + (handover.cashDigitalTotal ?? handover.netHandoverAmount - (handover.creditTotal ?? 0)),
        0
      );

    return {
      totalIncome,
      creditTotal,
      cashDigitalTotal,
      totalExpense,
      netBalance: cashDigitalTotal - totalExpense - alreadyHandedOver,
      handoverSubmitted: db.cashierHandovers.some(
        (handover) => handover.date === todayISO && handover.cashierName === activeUser.name
      ),
      barTotal,
      todayTx,
    };
  }, [
    db.transactions,
    db.barSales,
    db.bonoHandoverEntries,
    db.cashierHandovers,
    todayISO,
    activeUser.name,
  ]);

  const formatStreamLabel = (stream: UnifiedBonoRow['stream']) => {
    if (stream === 'bar_bono') return language === 'am' ? 'የባር ካሽ ትዕዛዝ' : 'Bar Cash Order';
    if (stream === 'butchery_bono') return language === 'am' ? 'የስጋ ቤት ትዕዛዝ' : 'Butchery Order';
    if (stream === 'jebena_buna') return language === 'am' ? 'የጀበና ቡና' : 'Jebena Buna';
    return language === 'am' ? 'የኪችን ትዕዛዝ' : 'Kitchen Order';
  };

  const handleConfirmSync = (bono: UnifiedBonoRow) => {
    if (busyKey) return;
    const useCredit = bonoCollectCredit || Boolean(bono.isCredit);
    const party = bonoCreditParty.trim() || bono.creditParty || '';
    if (useCredit && !party) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? 'ለዱቤ ክፍያ የደንበኛ / ድርጅት ስም ያስገቡ።'
            : 'Please enter the credit party name before confirming as Credit.',
      });
      return;
    }

    setBusyKey(`sync-${bono.id}`);
    try {
      const res =
        bono.kind === 'bar'
          ? syncBarBonoCashier({
              bonoId: bono.id,
              paymentMethod: bonoPaymentMethod,
              isCredit: useCredit,
              creditParty: useCredit ? party : undefined,
            })
          : syncKitchenBonoCashier({
              bonoId: bono.id,
              paymentMethod: bonoPaymentMethod,
              isCredit: useCredit,
              creditParty: useCredit ? party : undefined,
            });

      setFeedback({
        ok: res.ok,
        text: res.ok
          ? language === 'am'
            ? `${formatStreamLabel(bono.stream)} ${bono.bonoNumber} (${formatETB(bono.totalAmount)}) ተረጋግጧል።`
            : `Reconciled ${formatStreamLabel(bono.stream)} ${bono.bonoNumber} (${formatETB(bono.totalAmount)}).`
          : res.error ?? 'Error',
      });
      if (res.ok) {
        setBonoPaymentMethod('Cash');
        setBonoCollectCredit(false);
        setBonoCreditParty('');
      }
    } finally {
      window.setTimeout(() => setBusyKey(null), 350);
    }
  };

  const handleAuthorizeBarHandover = async (handoverId: string) => {
    if (busyKey) return;
    setBusyKey(`authorize-${handoverId}`);
    try {
      const result = await authorizeBarBonoHandover(handoverId);
      setFeedback({
        ok: result.ok,
        text: result.ok
          ? language === 'am'
            ? 'የባር ርክክቡ ተፈቅዷል፤ ወደ ካሸር ሂሳብ ተጨምሯል።'
            : 'Bar handover authorized and added to the Cashier reconciliation.'
          : result.error ?? 'Unable to authorize the Bar handover.',
      });
    } finally {
      window.setTimeout(() => setBusyKey(null), 350);
    }
  };

  const handleConfirmVoid = (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget || busyKey) return;
    setBusyKey(`void-${voidTarget.id}`);
    try {
      const res =
        voidTarget.kind === 'bar'
          ? voidBarSale({ bonoId: voidTarget.id, reason: voidReason })
          : voidKitchenBono({ bonoId: voidTarget.id, reason: voidReason });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to void ticket.' });
        return;
      }
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `${voidTarget.bonoNumber} ተሰርዟል (Voided) — ምክንያት: ${voidReason.trim()}`
            : `Voided ${voidTarget.bonoNumber} — Reason: ${voidReason.trim()}`,
      });
      setVoidTarget(null);
      setVoidReason('');
    } finally {
      window.setTimeout(() => setBusyKey(null), 350);
    }
  };

  const handlePaymentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busyKey) return;
    const amt = Number(expAmount);
    if (amt <= 0) return;
    if (entryMode === 'expense' && expDuplicateRef.duplicate) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ (${expRef.trim()})፦ ${expDuplicateRef.existingSource}`
            : `Duplicate Bank / Telebirr reference "${expRef.trim()}" already used in ${expDuplicateRef.existingSource}.`,
      });
      return;
    }

    setBusyKey('payment');
    try {
      if (entryMode === 'credit_sale') {
        if (!creditParty.trim()) {
          setFeedback({
            ok: false,
            text:
              language === 'am'
                ? 'የዱቤ ደንበኛ / ድርጅት ስም ያስገቡ።'
                : 'Please enter the customer or corporate credit party name.',
          });
          return;
        }
        const res = addTransaction({
          date: todayISO,
          type: 'income',
          category: creditCategory,
          description: expDesc.trim() || `Credit Sale — ${creditParty.trim()}`,
          amount: amt,
          paymentMethod: 'Cash',
          referenceNo: expRef.trim() || `CRD-${Date.now().toString().slice(-5)}`,
          isCredit: true,
          creditParty: creditParty.trim(),
          creditSettled: false,
        });
        if (!res.ok) {
          setFeedback({ ok: false, text: res.error ?? 'Failed to record credit sale.' });
          return;
        }
        setFeedback({
          ok: true,
          text:
            language === 'am'
              ? `${formatETB(amt)} የዱቤ ሽያጭ (${creditParty.trim()}) ተመዝግቧል።`
              : `Recorded ${formatETB(amt)} credit sale for ${creditParty.trim()}.`,
        });
        setCreditParty('');
        setExpAmount('');
        setExpRef('');
        setExpDesc('');
        return;
      }

      const res = addTransaction({
        date: todayISO,
        type: 'expense',
        category: expCategory,
        description: expDesc.trim() || `${expCategory} (${expMethod})`,
        amount: amt,
        paymentMethod: expMethod,
        referenceNo: expRef.trim() || `CSH-${Date.now().toString().slice(-5)}`,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record payment.' });
        return;
      }

      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `${formatETB(amt)} ክፍያ (${expCategory}) ተመዝግቧል።`
            : `Recorded ${formatETB(amt)} payment (${expCategory}).`,
      });
      setExpAmount('');
      setExpRef('');
      setExpDesc('');
      setExpMethod('Cash');
    } finally {
      window.setTimeout(() => setBusyKey(null), 350);
    }
  };

  const canSelfOverride = ['owner', 'manager'].includes(activeUser.role);

  const handleHandover = async () => {
    if (busyKey || handoverLockRef.current) return;
    handoverLockRef.current = true;
    setBusyKey('handover');
    try {
      let resolvedOverrideBy: string | undefined;
      let resolvedOverrideReason: string | undefined;

      if (openGateStatus.totalOpen > 0) {
        if (!overrideReason.trim()) {
          setFeedback({
            ok: false,
            text:
              language === 'am'
                ? 'ያልተዘጋ የአስተናጋጅ መነሻ ካሽ ወይም ካሪኦቨር ስላለ ቀኑን ለመዝጋት የባለቤት / ሥራ አስኪያጅ ማረጋገጫ እና ምክንያት ያስፈልጋል።'
                : 'Open Working Cash Gate: settle all waiter working cash and confirm carryovers first, or provide an Owner / Manager override reason.',
          });
          return;
        }
        resolvedOverrideReason = overrideReason.trim();
        if (canSelfOverride) {
          resolvedOverrideBy = activeUser.name;
        } else {
          if (!overrideUsername.trim() || !overridePassword.trim()) {
            setFeedback({
              ok: false,
              text:
                language === 'am'
                  ? 'የባለቤት / ሥራ አስኪያጅ የተጠቃሚ ስም እና የይለፍ ቃል ያስገቡ።'
                  : 'Enter Owner or Manager username and password to authorize shift close override.',
            });
            return;
          }
          const check = await verifyManagerOverride(
            overrideUsername.trim(),
            overridePassword.trim()
          );
          if (!check.ok) {
            setFeedback({
              ok: false,
              text:
                check.error ??
                (language === 'am'
                  ? 'የማረጋገጫ የተጠቃሚ ስም ወይም የይለፍ ቃል ትክክል አይደለም።'
                  : 'Invalid Owner or Manager override credentials.'),
            });
            return;
          }
          resolvedOverrideBy = check.approverName || overrideUsername.trim();
        }
      }

      const res = submitCashierHandover({
        date: todayISO,
        notes: handoverNotes.trim() || undefined,
        overrideReason: resolvedOverrideReason,
        overrideBy: resolvedOverrideBy,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to submit handover.' });
        return;
      }
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `የዕለቱ ባላንስ (${formatETB(todaySummary.netBalance)}) ወደ ፋይናንስ ተላልፏል።`
            : `Daily cash/digital net balance (${formatETB(todaySummary.netBalance)}) handed over to Finance.`,
      });
      setHandoverNotes('');
      setOverrideUsername('');
      setOverridePassword('');
      setOverrideReason('');
      setActiveTaskId('accept_bono');
    } finally {
      window.setTimeout(() => {
        handoverLockRef.current = false;
        setBusyKey((current) => (current === 'handover' ? null : current));
      }, 400);
    }
  };

  const currentTask = activeTaskId || 'accept_bono';

  return (
    <div className="space-y-6">
      <PrintHeader
        reportTitle="Sidama Rediet Hotel — Cashier Daily Shift & Handover"
        reportSubtitle={`Date: ${formatDisplayDate(todayISO, calendarMode, language)}`}
      />

      {todayLocked && (
        <div className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs font-medium flex items-center gap-2.5 no-print">
          <Lock className="w-4 h-4 text-[#D97706] shrink-0" />
          <span>
            {language === 'am'
              ? `የዛሬ ቀን (${formatDisplayDate(todayISO, calendarMode, language)}) በፋይናንስ ተረክቦ ተዘግቷል (Day Locked)። ለማስተካከል ባለቤት / ሥራ አስኪያጅ ቀኑን መክፈት አለባቸው።`
              : `Today (${formatDisplayDate(todayISO, calendarMode, language)}) is Day Locked after Finance handover acceptance. Owner or Manager must unlock the day before posting edits.`}
          </span>
        </div>
      )}

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 no-print ${
            feedback.ok
              ? 'bg-[#ECFDF5] border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {(currentTask === 'reconciliation' || currentTask === '__summary__') && (
        <section
          aria-labelledby="cashier-live-reconciliation"
          className="rounded-xl border border-amber-200 bg-white p-5 sm:p-6 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-amber-100 pb-3">
            <div>
              <h2 id="cashier-live-reconciliation" className="text-base font-bold text-slate-900">
                {language === 'am'
                  ? 'የካሸር የቀጥታ ሚዛን እና የክፍሎች ማተሳሰብ'
                  : 'Cashier Live Balance & Station Reconciliation'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {language === 'am'
                  ? 'የተሰበሰበው ካሽ/ዲጂታል ገንዘብ ከባር እና ከኪችን/ጀበና ቡና ትዕዛዞች ጋር በግልፅ መስመር ይነፃፀራል። የአስተናጋጅ መነሻ ካሽ ከልዩነት ተለይቶ ይታያል።'
                  : 'Collected revenue is matched line-by-line against Bar Cash Handovers and Kitchen/Jebena Buna orders. Open waiter working cash floats stay separated.'}
              </p>
            </div>
            <span className="rounded-lg border border-emerald-200 bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-semibold text-[#2E5A3D]">
              {formatDisplayDate(todayISO, calendarMode, language)}
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {/* Line 1: Collected Revenue */}
            <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-4">
              <p className="text-xs font-bold leading-5 text-slate-800">
                {language === 'am'
                  ? 'የተሰበሰበ ዕለታዊ ገቢ (ጥሬ ካሽ + ባንክ/ቴሌብር + የተፈቀደ ዱቤ)'
                  : 'Collected Daily Revenue (Cash + Verified Bank/Telebirr + Approved Credit)'}
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#2E5A3D]">
                {formatETB(reconciliation.collected)}
              </p>
              <p className="mt-1.5 text-[11px] leading-4 text-slate-600 tabular-nums">
                {language === 'am'
                  ? `ጥሬ ${formatETB(reconciliation.collectedCash, false)} · የተረጋገጠ ትራንስፈር ${formatETB(
                      reconciliation.collectedDigital,
                      false
                    )} · የተፈቀደ ዱቤ ${formatETB(reconciliation.collectedCredit, false)}`
                  : `Cash ${formatETB(reconciliation.collectedCash, false)} · Verified transfer refs ${formatETB(
                      reconciliation.collectedDigital,
                      false
                    )} · Approved credit ${formatETB(reconciliation.collectedCredit, false)}`}
              </p>
            </div>

            {/* Line 2: Bar Cash Sales Reported */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
              <p className="text-xs font-bold leading-5 text-amber-950">
                {language === 'am'
                  ? 'የባር ካሽ ሽያጭ (ከባር መደርደሪያ የተቀነሰ እና የተረከበ)'
                  : 'Bar Cash Sales Authorized (Bar Shelf Deduction)'}
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#D97706]">
                {formatETB(reconciliation.barReported)}
              </p>
              <p className="mt-1.5 text-[11px] leading-4 text-slate-600 tabular-nums">
                {language === 'am'
                  ? `ከካሸር ጋር የተናበበ ሽያጭ (ከባር መደርደሪያ የተቀነሰ)${
                      reconciliation.barPendingCount > 0
                        ? ` · ካሸር ማረጋገጫ የሚጠብቅ: ${reconciliation.barPendingCount} (${formatETB(
                            reconciliation.barPendingValue,
                            false
                          )})`
                        : ''
                    }`
                  : `Authorized Bar cash sales (Bar shelf deduction)${
                      reconciliation.barPendingCount > 0
                        ? ` · Pending Cashier accept: ${reconciliation.barPendingCount} (${formatETB(
                            reconciliation.barPendingValue,
                            false
                          )})`
                        : ''
                    }`}
              </p>
            </div>

            {/* Line 3: Kitchen & Jebena Buna Orders Reported */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
              <p className="text-xs font-bold leading-5 text-amber-950">
                {language === 'am'
                  ? 'የኪችን፣ ስጋ ቤት እና የጀበና ቡና ትዕዛዞች'
                  : 'Kitchen, Butchery & Jebena Buna Orders Reported'}
              </p>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#D97706]">
                {formatETB(reconciliation.kitchenReported)}
              </p>
              <p className="mt-1.5 text-[11px] leading-4 text-slate-600 tabular-nums">
                {language === 'am'
                  ? `ኪችን/ስጋ ቤት ${formatETB(reconciliation.kitchenOnlyReported, false)} · የጀበና ቡና ${formatETB(
                      reconciliation.jebenaReported,
                      false
                    )}${
                      reconciliation.kitchenPendingCount > 0
                        ? ` · የሚጠብቅ ${reconciliation.kitchenPendingCount} (${formatETB(
                            reconciliation.kitchenPendingValue,
                            false
                          )})`
                        : ''
                    }`
                  : `Kitchen/Butchery ${formatETB(reconciliation.kitchenOnlyReported, false)} · Jebena Buna ${formatETB(
                      reconciliation.jebenaReported,
                      false
                    )}${
                      reconciliation.kitchenPendingCount > 0
                        ? ` · Pending sync: ${reconciliation.kitchenPendingCount} (${formatETB(
                            reconciliation.kitchenPendingValue,
                            false
                          )})`
                        : ''
                    }`}
              </p>
            </div>

            {/* Line 4: Open Waiter Working Cash & Unsettled Table Orders */}
            <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-4">
              <p className="text-xs font-bold leading-5 text-slate-800">
                {language === 'am'
                  ? 'ክፍት የአስተናጋጅ መስሪያ ካሽ እና ያልተከፈሉ የጠረጴዛ ትዕዛዞች'
                  : 'Open Waiter Working Cash & Unsettled Table Orders'}
              </p>
              <div className="mt-2 flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-600">
                  {language === 'am'
                    ? `በአስተናጋጆች እጅ ያለ መነሻ ካሽ (${reconciliation.openWaiterCount})`
                    : `Open waiter working cash (${reconciliation.openWaiterCount})`}
                </span>
                <span className="font-mono font-bold tabular-nums text-slate-900">
                  {formatETB(reconciliation.openFloats)}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-600">
                  {language === 'am'
                    ? `ያልተከፈሉ የጠረጴዛ ትዕዛዞች (${reconciliation.unsettledBillCount})`
                    : `Unsettled table orders (${reconciliation.unsettledBillCount})`}
                </span>
                <span className="font-mono font-bold tabular-nums text-slate-900">
                  {formatETB(reconciliation.unsettledBillValue)}
                </span>
              </div>
            </div>
          </div>

          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3.5 ${
              Math.abs(reconciliation.variance) < 0.01
                ? 'border-emerald-200 bg-[#ECFDF5] text-emerald-950'
                : 'border-rose-200 bg-rose-50 text-rose-950'
            }`}
            role="status"
            aria-live="polite"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold">
                {Math.abs(reconciliation.variance) < 0.01 ? (
                  <CheckCircle2 className="w-4 h-4 text-[#4D7C5B] shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>
                  {Math.abs(reconciliation.variance) < 0.01
                    ? language === 'am'
                      ? 'ተጣጥሟል፡ የተሰበሰበው ገቢ ከባር + ከኪችን/ጀበና ቡና ሽያጮች ጋር እኩል ነው'
                      : 'Matched: Collected revenue equals reported Bar + Kitchen/Jebena Buna sales'
                    : language === 'am'
                    ? `ልዩነት፡ ${formatETB(reconciliation.variance)} (የተሰበሰበ − የተዘገበ ሽያጭ)`
                    : `Variance: ${formatETB(reconciliation.variance)} (Collected − Reported sales)`}
                </span>
              </div>
              <p className="text-[11px] opacity-85 tabular-nums">
                {language === 'am'
                  ? `ካሸር ማረጋገጫ የሚጠብቁ ትዕዛዞች: ${reconciliation.pendingBonoCount} (${formatETB(
                      reconciliation.pendingBonoValue,
                      false
                    )}) · ማጣቀሻ ቁጥር የሌላቸው ትራንስፈሮች: ${reconciliation.pendingWaiterReferenceCount} (${formatETB(
                      reconciliation.pendingWaiterReferenceValue,
                      false
                    )})። የአስተናጋጅ መነሻ ካሽ ከልዩነት ተለይቶ ይታያል።`
                  : `${reconciliation.pendingBonoCount} station order(s) pending Cashier sync (${formatETB(
                      reconciliation.pendingBonoValue
                    )}) · ${reconciliation.pendingWaiterReferenceCount} unreferenced waiter transfer(s) (${formatETB(
                      reconciliation.pendingWaiterReferenceValue
                    )}) excluded from collections.`}
              </p>
            </div>
            <span className="font-mono text-sm font-bold tabular-nums shrink-0">
              {formatETB(reconciliation.collected)} /{' '}
              {formatETB(reconciliation.barReported + reconciliation.kitchenReported)}
            </span>
          </div>

          {currentTask === '__summary__' && (
            <div className="flex flex-wrap gap-2 pt-1 border-t border-slate-100 no-print">
              {(
                [
                  { id: 'accept_bono', label: language === 'am' ? 'የካሸር መነሻ እና የአስተናጋጅ ካሽ' : 'Starting Cash & Waiter Float' },
                  { id: 'tickets_sync', label: language === 'am' ? 'የባር ካሽ ርክክብ እና ትዕዛዞች' : 'Bar Cash & Station Orders' },
                  { id: 'waiter_float', label: language === 'am' ? 'የአስተናጋጅ ካሽ መዝጊያ' : 'Settle & Rollover Cash' },
                  { id: 'transfer_credit', label: language === 'am' ? 'ትራንስፈር እና ዱቤ' : 'Transfers & Credit' },
                  { id: 'handover', label: language === 'am' ? 'ወደ ፋይናንስ ርክክብ' : 'Finance Handover' },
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
          )}
        </section>
      )}

      {currentTask === 'accept_bono' && (
        <BonoHandoverPanel mode="cashier" section="issue_replenish" />
      )}

      {currentTask === 'tickets_sync' && (
        <div className="bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-amber-100">
            <div className="flex items-center gap-2">
              <ChefHat className="w-5 h-5 text-[#D97706]" />
              <h2 className="text-base font-bold text-slate-900">
                {language === 'am'
                  ? 'የባር ካሽ ርክክብ እና የ4-ክፍል ትዕዛዞች'
                  : 'Bar Cash Handovers & 4-Stream Station Orders'}
              </h2>
            </div>
          </div>

          {(pendingBarHandovers.length > 0 || authorizedBarHandoverBalance.count > 0) && (
            <section className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/60 p-4">
              <div className="flex flex-wrap justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  {language === 'am' ? 'ከባር የመጡ የካሽ ርክክብ ጥያቄዎች' : 'Incoming Barman Cash Handovers'}
                </h3>
                <div className="text-xs font-bold text-emerald-800">
                  {language === 'am' ? 'ዛሬ የተረከበ የባር ካሽ' : 'Authorized Bar Cash Today'}:{' '}
                  {formatETB(authorizedBarHandoverBalance.amount)}
                </div>
              </div>
              {pendingBarHandovers.map((entry) => (
                <article key={entry.id} className="rounded-lg border border-amber-200 bg-white p-3 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 text-xs">
                      <div className="font-bold text-slate-900">
                        {entry.createdBy} · {formatETB(entry.collectedCash ?? 0)}{' '}
                        {language === 'am' ? 'የተቆጠረ ካሽ' : 'counted cash'}
                      </div>
                      <div className="text-slate-600">
                        {Array.isArray(entry.sourceSaleIds) && entry.sourceSaleIds.length > 0 ? (
                          <>
                            {language === 'am' ? 'የተጠበቀው ሽያጭ' : 'Expected sales'}:{' '}
                            {formatETB(entry.expectedCash ?? 0)} · {entry.bonoQuantity}{' '}
                            {language === 'am' ? 'ትዕዛዞች' : 'orders'}
                          </>
                        ) : (
                          <span>
                            {entry.notes ||
                              (language === 'am'
                                ? 'በዕለቱ የተሸጠ መጠጥ'
                                : 'Daily Bar Drinks Sales Cash')}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-600">{entry.date}</div>
                      <div className="text-slate-500">
                        {new Date(entry.createdAt).toLocaleString(language === 'am' ? 'am-ET' : 'en-ET')}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isDateLocked(entry.date) || Boolean(busyKey)}
                      onClick={() => void handleAuthorizeBarHandover(entry.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#4D7C5B] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#3B6448] disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {language === 'am' ? 'ካሽ ተቀበል / አጽድቅ' : 'Approve & Receive Cash'}
                    </button>
                  </div>
                  {entry.stockDeductions && entry.stockDeductions.length > 0 && (
                    <div className="border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-700">
                        {language === 'am' ? 'የተቀነሰ የመደርደሪያ ክምችት' : 'Sold stock deduction summary'}:
                      </span>{' '}
                      {entry.stockDeductions
                        .map(
                          (line) =>
                            `${line.itemName} ${line.quantity} ${line.unit} (${formatETB(line.totalValue)})`
                        )
                        .join(' · ')}
                    </div>
                  )}
                  {entry.variance !== 0 && (
                    <div className="text-[11px] font-semibold text-amber-800">
                      {language === 'am' ? 'የቆጠራ ልዩነት' : 'Count variance'}: {formatETB(entry.variance ?? 0)}
                    </div>
                  )}
                </article>
              ))}
            </section>
          )}

          <div className="flex flex-wrap gap-1.5 no-print">
            {(
              [
                { id: 'all_pending', en: 'All Pending', am: 'ሁሉም የሚጠብቁ' },
                { id: 'kitchen_ticket', en: 'Kitchen Orders', am: 'የኪችን ትዕዛዝ' },
                ...(hasLegacyPendingBarSales
                  ? ([{ id: 'bar_bono', en: 'Bar Cash Orders', am: 'የባር ካሽ ትዕዛዝ' }] as const)
                  : []),
                { id: 'butchery_bono', en: 'Butchery / Meat', am: 'የስጋ ቤት ትዕዛዝ' },
                { id: 'jebena_buna', en: 'Jebena Buna', am: 'የጀበና ቡና' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBonoTab(tab.id)}
                className={`px-2.5 py-1.5 text-[11px] font-bold rounded-lg border cursor-pointer transition-colors ${
                  bonoTab === tab.id
                    ? 'bg-[#D97706] text-white border-[#D97706]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? tab.am : tab.en}
              </button>
            ))}
          </div>

          <div className="space-y-2.5 no-print p-3 rounded-lg bg-[#F8FAFC] border border-slate-200">
            <div className="text-xs font-semibold text-slate-600">
              {language === 'am' ? 'የክፍያ መንገድ ይምረጡ' : 'Payment Method for Sync'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PAYMENT_METHODS.map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => setBonoPaymentMethod(pm)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                    bonoPaymentMethod === pm
                      ? 'bg-[#D97706] text-white border-[#D97706]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                  }`}
                >
                  {pm}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={bonoCollectCredit}
                onChange={(e) => setBonoCollectCredit(e.target.checked)}
                className="rounded border-slate-300 text-[#D97706]"
              />
              <span>
                {language === 'am' ? 'በዱቤ መዝግብ (Record as Credit)' : 'Confirm as Credit Sale'}
              </span>
            </label>
            {bonoCollectCredit && (
              <input
                type="text"
                value={bonoCreditParty}
                onChange={(e) => setBonoCreditParty(e.target.value)}
                placeholder={
                  language === 'am' ? 'የዱቤ ደንበኛ / ድርጅት ስም...' : 'Credit customer / party...'
                }
                className="w-full px-3 py-2 border border-amber-300 bg-white rounded-lg text-xs"
              />
            )}
          </div>

          {visibleBonos.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 space-y-2">
              <CheckCircle2 className="w-7 h-7 text-[#4D7C5B] mx-auto" />
              <p>
                {language === 'am'
                  ? 'በዚህ ክፍል የሚጠብቅ ትዕዛዝ የለም።'
                  : 'All station orders in this stream are reconciled.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {visibleBonos.map((bono) => (
                <div
                  key={`${bono.kind}-${bono.id}`}
                  className="p-3.5 rounded-lg border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-amber-50/60 border-amber-200"
                >
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-slate-900">
                      {bono.bonoNumber} · {bono.quantity}x {bono.itemName}
                    </div>
                    <div className="text-slate-600 tabular-nums">
                      <strong className="font-mono text-slate-900">
                        {formatETB(bono.totalAmount)}
                      </strong>{' '}
                      · {formatStreamLabel(bono.stream)} · {bono.recordedBy}
                      {bono.kind === 'bar'
                        ? bono.handedOverToCashier
                          ? language === 'am'
                            ? ' · ካሽ በባር ተልኳል'
                            : ' · Cash submitted by Bar'
                          : language === 'am'
                          ? ' · ባር ላይ ያለ ካሽ'
                          : ' · Still held at Bar'
                        : ''}
                      {bono.isCredit ? ` · Credit (${bono.creditParty})` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 no-print">
                    <button
                      type="button"
                      disabled={
                        todayLocked ||
                        busyKey === `sync-${bono.id}` ||
                        (bono.kind === 'bar' && Boolean(bono.handoverId)) ||
                        (bono.kind === 'bar' && !bono.handedOverToCashier)
                      }
                      onClick={() => handleConfirmSync(bono)}
                      className="px-3.5 py-2 bg-[#4D7C5B] hover:bg-[#3B6448] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      {language === 'am' ? 'ተቀበል / አናብብ' : 'Confirm & Sync'}
                    </button>
                    <button
                      type="button"
                      disabled={todayLocked || Boolean(busyKey)}
                      onClick={() => {
                        setVoidTarget(bono);
                        setVoidReason('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>{language === 'am' ? 'ሰርዝ' : 'Void'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {currentTask === 'waiter_float' && (
        <BonoHandoverPanel mode="cashier" section="settlement_rollover" />
      )}

      {currentTask === 'transfer_credit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-2 no-print">
            <button
              type="button"
              onClick={() => setTransferSubTab('swap')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                transferSubTab === 'swap'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
              }`}
            >
              {language === 'am' ? 'ትራንስፈር / ቴሌብር / ዱቤ መሰብሰቢያ' : 'Transfer / Credit Collection'}
            </button>
            <button
              type="button"
              onClick={() => setTransferSubTab('credits')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                transferSubTab === 'credits'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
              }`}
            >
              <span>{language === 'am' ? 'ያልተከፈሉ የዱቤ ሂሳቦች' : 'Pending Credit Settlements'}</span>
            </button>
          </div>

          {transferSubTab === 'swap' ? (
            <BonoHandoverPanel mode="cashier" section="transfer_credit" />
          ) : (
            <div className="bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-amber-100">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-[#D97706]" />
                  <h2 className="text-base font-bold text-slate-900">
                    {language === 'am'
                      ? 'ያልተከፈሉ የዱቤ ሂሳቦች'
                      : 'Pending Credit Settlements'}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 no-print">
                  <span className="text-xs font-semibold text-slate-500 mr-1">
                    {language === 'am' ? 'የክፍያ መንገድ' : 'Settle via'}:
                  </span>
                  {PAYMENT_METHODS.map((pm) => (
                    <button
                      key={pm}
                      type="button"
                      onClick={() => setCreditSettleMethod(pm)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer ${
                        creditSettleMethod === pm
                          ? 'bg-[#D97706] text-white border-[#D97706]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                      }`}
                    >
                      {pm}
                    </button>
                  ))}
                </div>
              </div>

              {unsettledCredits.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  {language === 'am' ? 'ያልተከፈለ የዱቤ ሂሳብ የለም።' : 'No unsettled credit receivables.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {unsettledCredits.map((tx) => (
                    <div
                      key={tx.id}
                      className="p-3.5 rounded-lg bg-amber-50/50 border border-amber-200 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5 tabular-nums">
                        <div className="font-bold text-slate-900">
                          {tx.creditParty || tx.description} ·{' '}
                          <span className="font-mono text-[#D97706]">{formatETB(tx.amount)}</span>
                        </div>
                        <div className="text-slate-600">
                          {formatDisplayDate(tx.date, calendarMode, language)} · {tx.category} ·{' '}
                          <span className="font-mono">{tx.referenceNo}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `credit-${tx.id}`}
                        onClick={() => {
                          if (busyKey) return;
                          setBusyKey(`credit-${tx.id}`);
                          try {
                            const res = settleCreditTransaction(tx.id, creditSettleMethod);
                            setFeedback({
                              ok: res.ok,
                              text: res.ok
                                ? language === 'am'
                                  ? `የ${tx.creditParty || tx.referenceNo} ዱቤ (${formatETB(tx.amount)}) በ${creditSettleMethod} ተከፍሏል።`
                                  : `Settled credit for ${tx.creditParty || tx.referenceNo} (${formatETB(tx.amount)}) via ${creditSettleMethod}.`
                                : res.error ?? 'Failed to settle credit.',
                            });
                          } finally {
                            window.setTimeout(() => setBusyKey(null), 350);
                          }
                        }}
                        className="px-3.5 py-2 bg-[#4D7C5B] hover:bg-[#3B6448] text-white font-bold rounded-lg cursor-pointer shrink-0 no-print disabled:opacity-50"
                      >
                        {language === 'am' ? 'ተከፍሏል (Settle)' : 'Mark Settled'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {currentTask === 'handover' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-2 no-print">
            <button
              type="button"
              onClick={() => setHandoverSubTab('handover')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                handoverSubTab === 'handover'
                  ? 'bg-[#D97706] text-white border-[#D97706]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
              }`}
            >
              {language === 'am' ? 'ወደ ፋይናንስ ዕለታዊ ርክክብ' : 'Daily Handover to Finance'}
            </button>
            <button
              type="button"
              onClick={() => setHandoverSubTab('payment')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                handoverSubTab === 'payment'
                  ? 'bg-[#4D7C5B] text-white border-[#4D7C5B]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
              }`}
            >
              {language === 'am' ? 'ክፍያ / የዱቤ ሽያጭ መዝግብ' : 'Record Payment / Credit Sale'}
            </button>
          </div>

          {handoverSubTab === 'handover' ? (
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div>
                  <div className="text-xs font-bold text-[#D97706] uppercase tracking-wide">
                    {language === 'am'
                      ? 'የዕለቱ ገቢ ወጪ ባላንስ እና ወደ ፋይናንስ ማስረከቢያ'
                      : 'Daily Balance & Handover to Finance'}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm tabular-nums text-slate-800">
                    <span>
                      {language === 'am' ? 'ጥሬ/ዲጂታል ገቢ' : 'Cash/Digital'}:{' '}
                      <strong className="font-mono text-[#2E5A3D]">
                        {formatETB(todaySummary.cashDigitalTotal)}
                      </strong>
                    </span>
                    <span>
                      {language === 'am' ? 'ያልተከፈለ ዱቤ' : 'Credit (Unsettled)'}:{' '}
                      <strong className="font-mono text-[#D97706]">
                        {formatETB(todaySummary.creditTotal)}
                      </strong>
                    </span>
                    <span>
                      {language === 'am' ? 'ወጪ' : 'Expense'}:{' '}
                      <strong className="font-mono text-rose-700">
                        {formatETB(todaySummary.totalExpense)}
                      </strong>
                    </span>
                    <span>
                      {language === 'am' ? 'የተጣራ ርክክብ' : 'Net Handover'}:{' '}
                      <strong className="font-mono text-slate-900 text-base">
                        {formatETB(todaySummary.netBalance)}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                      <Wine className="w-3.5 h-3.5 text-[#D97706]" />
                      Bar Today: <strong className="font-mono">{formatETB(todaySummary.barTotal)}</strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 no-print">
                  <input
                    type="text"
                    value={handoverNotes}
                    onChange={(e) => setHandoverNotes(e.target.value)}
                    disabled={todayLocked}
                    placeholder={language === 'am' ? 'ማስታወሻ (አማራጭ)' : 'Handover note (optional)'}
                    className="px-3 py-2.5 bg-white border border-amber-300 rounded-lg text-xs text-slate-900 placeholder-slate-400 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={todayLocked || busyKey === 'handover' || todaySummary.handoverSubmitted}
                    onClick={() => void handleHandover()}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#D97706] hover:bg-amber-700 text-white text-xs font-bold rounded-lg cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <ArrowRightLeft className="w-4 h-4" />
                    <span>
                      {busyKey === 'handover'
                        ? language === 'am'
                          ? 'በማስረከብ ላይ...'
                          : 'Submitting...'
                        : todaySummary.handoverSubmitted
                        ? language === 'am'
                          ? 'ተረክቧል'
                          : 'Already submitted'
                        : language === 'am'
                        ? 'ወደ ፋይናንስ አስረክብ'
                        : 'Hand Over to Finance'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportToCSV(
                        `cashier-handovers-${todayISO}`,
                        [
                          'Date',
                          'Cashier',
                          'Total Income (ETB)',
                          'Cash/Digital (ETB)',
                          'Credit (ETB)',
                          'Expense (ETB)',
                          'Net Handover (ETB)',
                          'Open Waiter Cash Gate',
                          'Override By',
                          'Override Reason',
                          'Status',
                        ],
                        db.cashierHandovers.map((h) => [
                          h.date,
                          h.cashierName,
                          h.totalIncome,
                          h.cashDigitalTotal ?? h.totalIncome,
                          h.creditTotal ?? 0,
                          h.totalExpense,
                          h.netHandoverAmount,
                          h.openBonoCount ?? 0,
                          h.overrideBy ?? '',
                          h.overrideReason ?? '',
                          h.status,
                        ])
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold rounded-lg cursor-pointer shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'CSV' : 'Export CSV'}</span>
                  </button>
                </div>
              </div>

              {/* Open Working Cash Shift Close Gate */}
              {openGateStatus.totalOpen > 0 && (
                <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/80 space-y-3 text-xs no-print">
                  <div className="flex items-start gap-2.5 text-rose-900">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">
                        {language === 'am'
                          ? `የፈረቃ መዝጊያ ቁጥጥር፡ ${openGateStatus.unsettledWaiters.length} አስተናጋጅ(ጆች) ያልተዘጋ መነሻ ካሽ አላቸው · ${openGateStatus.unconfirmedCarryovers.length} ያልተረጋገጠ ካሪኦቨር አለ`
                          : `Open Working Cash Gate: ${openGateStatus.unsettledWaiters.length} waiter(s) still hold working cash · ${openGateStatus.unconfirmedCarryovers.length} unconfirmed carryover(s)`}
                      </p>
                      <p className="mt-0.5 text-rose-800">
                        {language === 'am'
                          ? 'መጀመሪያ አስተናጋጆችን ይዝጉ ወይም ካሪኦቨር ያረጋግጡ፤ ካልሆነ የባለቤት / ሥራ አስኪያጅ ማረጋገጫ እና ምክንያት ያስገቡ።'
                          : 'Settle waiters and confirm pending carryovers before handover, or authorize an Owner / Manager override with a logged reason.'}
                      </p>
                    </div>
                  </div>
                  <div className={`grid gap-2.5 ${canSelfOverride ? 'grid-cols-1' : 'sm:grid-cols-3'}`}>
                    {!canSelfOverride && (
                      <>
                        <input
                          type="text"
                          value={overrideUsername}
                          onChange={(e) => setOverrideUsername(e.target.value)}
                          placeholder={language === 'am' ? 'የባለቤት / ሥራ አስኪያጅ ስም' : 'Owner / Manager Username'}
                          className="px-3 py-2 bg-white border border-rose-300 rounded-lg text-xs"
                        />
                        <input
                          type="password"
                          value={overridePassword}
                          onChange={(e) => setOverridePassword(e.target.value)}
                          placeholder={language === 'am' ? 'የማረጋገጫ ፓስወርድ' : 'Override Password'}
                          className="px-3 py-2 bg-white border border-rose-300 rounded-lg text-xs"
                        />
                      </>
                    )}
                    <input
                      type="text"
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder={
                        language === 'am'
                          ? 'ያልተዘጋ ካሽ እያለ ለመዝጋት ምክንያት (ግዴታ)'
                          : 'Logged override reason (required while working cash remains open)'
                      }
                      className="px-3 py-2 bg-white border border-rose-300 rounded-lg text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form
              onSubmit={handlePaymentSubmit}
              className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <Receipt className="w-5 h-5 text-[#D97706]" />
                  <h2 className="text-base font-bold text-slate-900">
                    {entryMode === 'expense'
                      ? language === 'am'
                        ? 'ክፍያዎችን መፈፀም (Payments)'
                        : 'Record Payment / Expense'
                      : language === 'am'
                      ? 'የዱቤ / ኮርፖሬት ሽያጭ መመዝገብ'
                      : 'Record Credit / Corporate Sale'}
                  </h2>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEntryMode('expense')}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer ${
                      entryMode === 'expense'
                        ? 'bg-[#D97706] text-white border-[#D97706]'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {language === 'am' ? 'ክፍያ/ወጪ' : 'Payment'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryMode('credit_sale')}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer ${
                      entryMode === 'credit_sale'
                        ? 'bg-[#D97706] text-white border-[#D97706]'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {language === 'am' ? 'የዱቤ ሽያጭ' : 'Credit Sale'}
                  </button>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                {entryMode === 'expense' ? (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {language === 'am' ? 'የክፍያ አይነት (LOV)' : 'Expense Category (LOV)'}
                      </label>
                      <select
                        value={expCategory}
                        onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                        className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-medium"
                      >
                        {EXPENSE_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {language === 'am' ? 'የክፍያ መንገድ' : 'Payment Method'}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {PAYMENT_METHODS.map((pm) => (
                          <button
                            key={pm}
                            type="button"
                            onClick={() => setExpMethod(pm)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                              expMethod === pm
                                ? 'bg-[#D97706] text-white border-[#D97706]'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                            }`}
                          >
                            {pm}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {language === 'am' ? 'የሽያጭ አይነት (LOV)' : 'Sales Category (LOV)'}
                      </label>
                      <select
                        value={creditCategory}
                        onChange={(e) => setCreditCategory(e.target.value as IncomeCategory)}
                        className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-medium"
                      >
                        {CREDIT_INCOME_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {language === 'am' ? 'የደንበኛ / ድርጅት ስም' : 'Credit Party / Corporate Name'}
                      </label>
                      <input
                        type="text"
                        required
                        value={creditParty}
                        onChange={(e) => setCreditParty(e.target.value)}
                        placeholder={
                          language === 'am'
                            ? 'ለምሳሌ፡ ሲዳማ ልማት ባንክ / አቶ በቀለ'
                            : 'e.g., Hawassa Office / Corporate Guest'
                        }
                        className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                  </>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'መጠን (ETB)' : 'Amount (ETB)'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={expAmount}
                      onChange={(e) => setExpAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'ደረሰኝ ቁጥር' : 'Receipt / Ref #'}
                    </label>
                    <input
                      type="text"
                      value={expRef}
                      onChange={(e) => setExpRef(e.target.value)}
                      placeholder="Optional"
                      className={`w-full px-3 py-2.5 border rounded-lg text-sm ${
                        expDuplicateRef.duplicate ? 'border-rose-500 bg-rose-50 text-rose-900' : 'border-slate-300'
                      }`}
                    />
                    {expDuplicateRef.duplicate && (
                      <span className="mt-1 flex items-center gap-1 text-[11px] font-bold text-rose-700">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        {language === 'am'
                          ? `ተደጋጋሚ ማጣቀሻ ቁጥር (${expDuplicateRef.existingSource})`
                          : `Duplicate Ref Blocked: ${expDuplicateRef.existingSource}`}
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'ማብራሪያ' : 'Description'}
                  </label>
                  <input
                    type="text"
                    value={expDesc}
                    onChange={(e) => setExpDesc(e.target.value)}
                    placeholder={
                      entryMode === 'credit_sale'
                        ? language === 'am'
                          ? 'የዱቤ ትዕዛዝ ማስታወሻ...'
                          : 'Credit invoice or table note'
                        : language === 'am'
                        ? 'ለምሳሌ፡ የመብራት ክፍያ...'
                        : 'e.g., Utility bill or supplies'
                    }
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={todayLocked || busyKey === 'payment' || expDuplicateRef.duplicate}
                  className="w-full py-3 bg-[#4D7C5B] hover:bg-[#3B6448] text-white text-sm font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                >
                  {entryMode === 'credit_sale'
                    ? language === 'am'
                      ? 'የዱቤ ሽያጭ መዝግብ'
                      : 'Record Credit Sale'
                    : language === 'am'
                    ? 'ክፍያውን መዝግብ'
                    : 'Confirm Payment'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Ban className="w-5 h-5 text-rose-600" />
                <h3 className="text-base font-bold text-slate-900">
                  {language === 'am'
                    ? `ትዕዛዝ መሰረዣ (${voidTarget.bonoNumber})`
                    : `Void ${formatStreamLabel(voidTarget.stream)} (${voidTarget.bonoNumber})`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs tabular-nums">
              <div className="font-bold text-slate-900">
                {voidTarget.quantity}x {voidTarget.itemName} · {formatETB(voidTarget.totalAmount)}
              </div>
              <div className="text-slate-500">
                {formatStreamLabel(voidTarget.stream)} · {voidTarget.recordedBy}
              </div>
            </div>
            <form onSubmit={handleConfirmVoid} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am'
                    ? 'የመሰረዣ ምክንያት (ግዴታ)'
                    : 'Reason for Voiding (Required for Audit)'}
                </label>
                <input
                  type="text"
                  required
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder={
                    language === 'am'
                      ? 'ለምሳሌ፡ ደንበኛ ሰረዘ / የተሳሳተ ትዕዛዝ...'
                      : 'e.g., Customer cancelled or duplicate order'
                  }
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold cursor-pointer"
                >
                  {language === 'am' ? 'ተው' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={Boolean(busyKey)}
                  className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {language === 'am' ? 'ትዕዛዙን ሰርዝ' : 'Confirm Void'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
