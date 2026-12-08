import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpFromLine,
  Banknote,
  CheckCircle2,
  CreditCard,
  Download,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { BonoVarianceReason, PaymentMethod, SystemUser } from '../../types/hotel';
import {
  computeCashierAvailableCashPool,
  computeWaiterCashSummary,
  computeWaiterHeldCashFloat,
  getEntryCashAmount,
  roundBonoAmount,
} from '../../utils/bonoUtils';
import { formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import { exportToCSV } from '../../utils/exportUtils';
import {
  hasDuplicatePaymentReference,
  resolveActiveWaiters,
} from '../../utils/staffHelpers';

const VARIANCE_REASONS: BonoVarianceReason[] = [
  'Voided/Cancelled',
  'Shortage',
  'Over',
  'Pending Return',
];

const QUICK_OWNER_CASH_AMOUNTS = [5000, 10000, 20000, 50000];
const QUICK_WAITER_CASH_AMOUNTS = [500, 1000, 2000, 3000];

type PanelMode = 'owner' | 'cashier';
type CashierSubTab =
  | 'opening_float'
  | 'transfer_credit'
  | 'settlement'
  | 'rollover'
  | 'waiter_summary';
type PanelSection =
  | 'allocation'
  | 'issue_replenish'
  | 'transfer_credit'
  | 'settlement_rollover'
  | CashierSubTab
  | 'all';

type CollectionChannel =
  | 'Cash'
  | 'Telebirr'
  | 'CBE Birr'
  | 'Bank Transfer'
  | 'Approved Credit Voucher';

export const BonoHandoverPanel: React.FC<{ mode: PanelMode; section?: PanelSection }> = ({
  mode,
  section = 'all',
}) => {
  const {
    activeUser,
    db,
    language,
    createBonoAllocation,
    acceptBonoAllocation,
    issueWaiterBonos,
    replenishWaiterBonos,
    rolloverWaiterBonos,
    acceptCarryoverRollover,
    settleWaiterBonos,
  } = useHotel();

  const today = getTodayISO();

  const cashiers = useMemo(() => {
    const activeCashiers = db.users.filter((user) => user.active && user.role === 'cashier');
    if (activeCashiers.length > 0) return activeCashiers;
    const cashierRp = (db.rolePermissions ?? []).find((r) => r.role === 'cashier');
    if (cashierRp && !cashierRp.active) return [];
    const fallbackCashier: SystemUser = {
      id: 'usr-cashier',
      username: cashierRp?.roleUsername || 'cashier',
      name: language === 'am' ? 'ገንዘብ ተቀባይ (Cashier Role)' : 'Cashier (Default Role)',
      amharicName: 'ገንዘብ ተቀባይ',
      email: 'cashier@sidamarediethotel.et',
      role: 'cashier',
      phone: '',
      active: true,
    };
    return [fallbackCashier];
  }, [db.users, db.rolePermissions, language]);

  const waiters = useMemo(
    () => resolveActiveWaiters(db.employees, db.users),
    [db.employees, db.users]
  );
  const entries = db.bonoHandoverEntries ?? [];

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

  // Owner -> Cashier Starting Cash state
  const [cashierId, setCashierId] = useState('');
  const [startingCash, setStartingCash] = useState('');

  // Cashier -> Waiter Morning Working Cash state
  const [issueWaiterId, setIssueWaiterId] = useState('');
  const [issueCashAmount, setIssueCashAmount] = useState('');

  // Cashier Collection (Cash / Telebirr / Bank / Credit) state
  const [tcWaiterId, setTcWaiterId] = useState('');
  const [tcChannel, setTcChannel] = useState<CollectionChannel>('Telebirr');
  const [tcCreditParty, setTcCreditParty] = useState('');
  const [tcVoucherRef, setTcVoucherRef] = useState('');
  const [tcCollected, setTcCollected] = useState('');
  const [tcNotes, setTcNotes] = useState('');

  // Shift Closing Cash Rollover state
  const [rollFromWaiterId, setRollFromWaiterId] = useState('');
  const [rollToWaiterId, setRollToWaiterId] = useState('');
  const [rollCashAmount, setRollCashAmount] = useState('');
  const [rollNotes, setRollNotes] = useState('');

  // Cashier End-of-Shift Working Cash Return / Settlement state
  const [settleWaiterId, setSettleWaiterId] = useState('');
  const [collectedCash, setCollectedCash] = useState('');
  const [varianceReason, setVarianceReason] = useState<BonoVarianceReason | ''>('');
  const [settleRemarks, setSettleRemarks] = useState('');
  const [settleSignatureConfirmed, setSettleSignatureConfirmed] = useState(false);

  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const busyActionRef = useRef(false);

  const defaultTabForSection = (sec: PanelSection): CashierSubTab => {
    if (sec === 'transfer_credit') return 'transfer_credit';
    if (sec === 'settlement_rollover' || sec === 'settlement') return 'settlement';
    if (sec === 'rollover') return 'rollover';
    if (sec === 'waiter_summary') return 'waiter_summary';
    return 'opening_float';
  };
  const [cashierSubTab, setCashierSubTab] = useState<CashierSubTab>(() =>
    defaultTabForSection(section)
  );
  useEffect(() => {
    setCashierSubTab(defaultTabForSection(section));
  }, [section]);

  const label = (en: string, am: string) => (language === 'am' ? am : en);
  const runLocked = async (key: string, fn: () => void | Promise<void>) => {
    if (busyActionRef.current) return;
    busyActionRef.current = true;
    setBusyAction(key);
    try {
      await fn();
    } finally {
      window.setTimeout(() => {
        busyActionRef.current = false;
        setBusyAction(null);
      }, 350);
    }
  };
  const feedback = (result: { ok: boolean; error?: string }, successText: string) => {
    setMessage({
      ok: result.ok,
      text: result.ok
        ? successText
        : result.error ?? label('Unable to complete cash handover.', 'የካሽ ርክክቡን ማጠናቀቅ አልተቻለም።'),
    });
  };

  // Derived Cashier metrics
  const cashierEntries = useMemo(
    () => entries.filter((entry) => isMyCashierEntry(entry.cashierId)),
    [entries, isMyCashierEntry]
  );
  const pendingAllocations = useMemo(
    () =>
      entries.filter(
        (entry) =>
          entry.eventType === 'allocation' &&
          entry.status === 'Pending Cashier Acceptance' &&
          isMyCashierEntry(entry.cashierId)
      ),
    [entries, isMyCashierEntry]
  );

  const cashierAvailableCashPool = useMemo(
    () => computeCashierAvailableCashPool(entries, isMyCashierEntry),
    [entries, isMyCashierEntry]
  );

  // Live Waiter Working Cash summaries for today
  const waiterSummaries = useMemo(
    () => waiters.map((w) => computeWaiterCashSummary(entries, w.id, w.name, today)),
    [waiters, entries, today]
  );

  // Waiters with current held working cash
  const waiterOptions = useMemo(
    () =>
      waiters.map((waiter) => {
        const heldCash = computeWaiterHeldCashFloat(entries, isMyCashierEntry, waiter.id);
        return {
          ...waiter,
          heldCash,
        };
      }),
    [waiters, entries, isMyCashierEntry]
  );

  const pendingWaiterOptions = useMemo(
    () => waiterOptions.filter((w) => w.heldCash > 0),
    [waiterOptions]
  );

  const activeIssueWaiterId = issueWaiterId || waiters[0]?.id || '';
  const activeTcWaiterId =
    tcWaiterId || waiterOptions.find((w) => w.heldCash > 0)?.id || waiters[0]?.id || '';

  const pendingCarryovers = useMemo(
    () =>
      entries.filter(
        (entry) =>
          entry.eventType === 'shift_rollover' &&
          entry.carryover !== false &&
          !entry.carryoverAccepted
      ),
    [entries]
  );

  const tcWaiterSummary = useMemo(() => {
    const w = waiters.find((item) => item.id === activeTcWaiterId);
    return w ? computeWaiterCashSummary(entries, w.id, w.name, today) : null;
  }, [waiters, activeTcWaiterId, entries, today]);

  const tcDuplicateRef = useMemo(() => {
    const method: PaymentMethod =
      tcChannel === 'Approved Credit Voucher' ? 'Bank Transfer' : tcChannel;
    return hasDuplicatePaymentReference(tcVoucherRef, method, db.transactions, entries);
  }, [tcVoucherRef, tcChannel, db.transactions, entries]);

  const activeRollFromWaiter = useMemo(() => {
    if (rollFromWaiterId) {
      const found = pendingWaiterOptions.find((w) => w.id === rollFromWaiterId);
      if (found) return found;
    }
    return pendingWaiterOptions[0];
  }, [pendingWaiterOptions, rollFromWaiterId]);
  const activeRollFromId = activeRollFromWaiter?.id ?? '';
  const activeRollToId = useMemo(() => {
    if (rollToWaiterId && rollToWaiterId !== activeRollFromId) return rollToWaiterId;
    return waiters.find((w) => w.id !== activeRollFromId)?.id ?? '';
  }, [rollToWaiterId, waiters, activeRollFromId]);

  const activeSettleWaiter = useMemo(() => {
    if (settleWaiterId) {
      const found = pendingWaiterOptions.find((w) => w.id === settleWaiterId);
      if (found) return found;
    }
    return pendingWaiterOptions[0];
  }, [pendingWaiterOptions, settleWaiterId]);

  const activeSettleWaiterId = activeSettleWaiter?.id ?? '';
  const settleHeldCash = activeSettleWaiter?.heldCash ?? 0;

  useEffect(() => {
    setCollectedCash('');
    setVarianceReason('');
    setSettleRemarks('');
    setSettleSignatureConfirmed(false);
  }, [activeSettleWaiterId]);

  useEffect(() => {
    setRollCashAmount('');
  }, [activeRollFromId]);

  const settlementPreview = useMemo(() => {
    const collectedTrimmed = collectedCash.trim();
    const collectedNum = collectedTrimmed === '' ? null : Number(collectedTrimmed);
    const validCollected =
      collectedNum !== null && Number.isFinite(collectedNum) && collectedNum >= 0;
    const variance =
      validCollected && collectedNum !== null
        ? roundBonoAmount(collectedNum - settleHeldCash)
        : null;
    return {
      expectedCash: settleHeldCash,
      validCollected,
      variance,
    };
  }, [settleHeldCash, collectedCash]);

  if (mode === 'owner' && activeUser.role !== 'owner' && activeUser.role !== 'manager') return null;
  if (mode === 'cashier' && activeUser.role !== 'cashier') return null;

  const submitAllocation = (event: React.FormEvent) => {
    event.preventDefault();
    const targetCashierId = cashierId || cashiers[0]?.id || '';
    const amt = roundBonoAmount(Number(startingCash || 0));
    if (!Number.isFinite(amt) || amt <= 0) {
      setMessage({
        ok: false,
        text: label('Enter a valid starting cash amount (ETB).', 'ከዜሮ በላይ የመነሻ ገንዘብ መጠን ያስገቡ።'),
      });
      return;
    }

    runLocked('alloc', () => {
      const result = createBonoAllocation({
        date: today,
        cashierId: targetCashierId,
        lines: [],
        startingCash: amt,
      });

      feedback(
        result,
        label(
          `Starting cash (${formatETB(amt)}) sent to cashier for acceptance.`,
          `የካሸር መነሻ ገንዘብ (${formatETB(amt)}) ለማረጋገጫ ተልኳል።`
        )
      );
      if (result.ok) {
        setStartingCash('');
      }
    });
  };

  const submitIssue = (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeIssueWaiterId) {
      setMessage({ ok: false, text: label('Select an active waiter.', 'ንቁ አስተናጋጅ ይምረጡ።') });
      return;
    }
    const amt = roundBonoAmount(Number(issueCashAmount || 0));
    if (!Number.isFinite(amt) || amt <= 0) {
      setMessage({
        ok: false,
        text: label('Enter a valid working cash amount.', 'ትክክለኛ የመስሪያ መነሻ ገንዘብ ያስገቡ።'),
      });
      return;
    }
    runLocked('issue', () => {
      const result = issueWaiterBonos({
        date: today,
        waiterId: activeIssueWaiterId,
        lines: [],
        cashAmount: amt,
      });
      feedback(
        result,
        label(
          `Morning working cash (${formatETB(amt)}) issued to waiter.`,
          `የጠዋት መስሪያ መነሻ ገንዘብ (${formatETB(amt)}) ለአስተናጋጁ ተሰጥቷል።`
        )
      );
      if (result.ok) {
        setIssueCashAmount('');
      }
    });
  };

  const submitTransferCreditCollection = (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeTcWaiterId) {
      setMessage({ ok: false, text: label('Select an active waiter.', 'ንቁ አስተናጋጅ ይምረጡ።') });
      return;
    }
    if (tcDuplicateRef.duplicate) {
      setMessage({
        ok: false,
        text: label(
          `Duplicate Bank / Telebirr reference "${tcVoucherRef.trim()}": ${tcDuplicateRef.existingSource}`,
          `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ ቁጥር (${tcVoucherRef.trim()})፦ ${tcDuplicateRef.existingSource}`
        ),
      });
      return;
    }
    const isCredit = tcChannel === 'Approved Credit Voucher';
    const method: PaymentMethod = isCredit ? 'Bank Transfer' : tcChannel;
    const amt = roundBonoAmount(Number(tcCollected || 0));
    if (!Number.isFinite(amt) || amt <= 0) {
      setMessage({
        ok: false,
        text: label('Enter a valid collection amount (ETB).', 'ትክክለኛ የተሰበሰበ ገንዘብ መጠን ያስገቡ።'),
      });
      return;
    }
    runLocked('tc_rep', () => {
      const result = replenishWaiterBonos({
        date: today,
        waiterId: activeTcWaiterId,
        paymentMethod: method,
        isCredit,
        creditParty: isCredit ? tcCreditParty.trim() : undefined,
        voucherRef: tcVoucherRef.trim() || undefined,
        collectedAmount: amt,
        lines: [],
        notes: tcNotes.trim() || undefined,
      });
      feedback(
        result,
        isCredit
          ? label(
              `Approved credit collection (${formatETB(amt)}) recorded.`,
              `የተፈቀደ የዱቤ ገቢ (${formatETB(amt)}) ተመዝግቧል።`
            )
          : label(
              `${tcChannel} collection (${formatETB(amt)}) posted to daily revenue.`,
              `በ${tcChannel} (${formatETB(amt)}) የተሰበሰበ ገቢ ወደ ዕለታዊ ገቢ ገብቷል።`
            )
      );
      if (result.ok) {
        setTcCollected('');
        setTcCreditParty('');
        setTcVoucherRef('');
        setTcNotes('');
      }
    });
  };

  const submitRollover = (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeRollFromId || !activeRollToId || activeRollFromId === activeRollToId) {
      setMessage({
        ok: false,
        text: label(
          'Select distinct outgoing and incoming shift waiters.',
          'የሚወጣ እና የሚገባ የተለያዩ አስተናጋጆችን ይምረጡ።'
        ),
      });
      return;
    }
    const amt = roundBonoAmount(Number(rollCashAmount || 0));
    if (!Number.isFinite(amt) || amt <= 0) {
      setMessage({
        ok: false,
        text: label('Enter a valid rollover cash amount.', 'ትክክለኛ የርክክብ ገንዘብ መጠን ያስገቡ።'),
      });
      return;
    }
    runLocked('rollover', () => {
      const result = rolloverWaiterBonos({
        date: today,
        fromWaiterId: activeRollFromId,
        toWaiterId: activeRollToId,
        lines: [],
        cashAmount: amt,
        notes: rollNotes.trim() || undefined,
      });
      feedback(
        result,
        label(
          `Shift working cash rollover (${formatETB(amt)}) recorded with Carryover tag.`,
          `የፈረቃ መጨረሻ የመነሻ ገንዘብ ርክክብ (${formatETB(amt)}) በካሪኦቨር ተላልፏል።`
        )
      );
      if (result.ok) {
        setRollCashAmount('');
        setRollNotes('');
      }
    });
  };

  const handleMatchHeldCash = () => {
    setCollectedCash(settleHeldCash.toFixed(2));
    setVarianceReason('');
  };

  const submitSettlement = (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeSettleWaiterId) return;

    const amt = roundBonoAmount(Number(collectedCash || 0));
    if (!Number.isFinite(amt) || amt < 0) {
      setMessage({
        ok: false,
        text: label('Enter a valid returned cash amount.', 'ትክክለኛ የተመለሰ ገንዘብ መጠን ያስገቡ።'),
      });
      return;
    }

    const diff = roundBonoAmount(amt - settleHeldCash);
    if (Math.abs(diff) >= 0.01 && !settleRemarks.trim()) {
      setMessage({
        ok: false,
        text: label(
          'Remarks explanation is required whenever Actual Returned Cash differs from Opening Float.',
          'ልዩነት ስላለ የምክንያት ማብራሪያ (Remarks) መጻፍ ግዴታ ነው።'
        ),
      });
      return;
    }

    if (!settleSignatureConfirmed) {
      setMessage({
        ok: false,
        text: label(
          'Confirm that the waiter signed the physical paper handover file.',
          'አስተናጋጁ በወረቀት ፋይል ላይ መፈረሙን ያረጋግጡ።'
        ),
      });
      return;
    }

    void runLocked('settle', async () => {
      const result = await settleWaiterBonos({
        date: today,
        waiterId: activeSettleWaiterId,
        returnedByDenomination: {},
        collectedCash: amt,
        varianceReason:
          Math.abs(diff) < 0.01
            ? undefined
            : varianceReason || (diff < 0 ? 'Shortage' : 'Over'),
        remarks: settleRemarks.trim() || undefined,
        signatureConfirmed: true,
      });
      feedback(
        result,
        label(
          `Waiter working cash (${formatETB(amt)}) returned to Cashier Cash Pool.`,
          `የአስተናጋጁ መነሻ ገንዘብ (${formatETB(amt)}) ወደ ካሸር መነሻ ካሽ ተመልሷል።`
        )
      );
      if (result.ok) {
        setCollectedCash('');
        setVarianceReason('');
        setSettleRemarks('');
        setSettleSignatureConfirmed(false);
        setSettleWaiterId('');
      }
    });
  };

  const activeCashierView: CashierSubTab = cashierSubTab;

  const availableSubTabs = useMemo(() => {
    if (section === 'issue_replenish') {
      return [
        {
          id: 'opening_float' as CashierSubTab,
          en: 'Issue Morning Working Cash',
          am: 'ለአስተናጋጅ መነሻ ገንዘብ መስጫ',
          badge: pendingAllocations.length,
        },
      ];
    }
    if (section === 'settlement_rollover') {
      return [
        {
          id: 'settlement' as CashierSubTab,
          en: 'Return & Settle Working Cash',
          am: 'የአስተናጋጅ መነሻ ካሽ መመለሻ',
          badge: 0,
        },
        {
          id: 'rollover' as CashierSubTab,
          en: 'Shift Cash Rollover',
          am: 'የፈረቃ ካሽ ርክክብ',
          badge: pendingCarryovers.length,
        },
        {
          id: 'waiter_summary' as CashierSubTab,
          en: 'Waiter Cash Summary',
          am: 'የአስተናጋጅ ካሽ ማጠቃለያ',
          badge: 0,
        },
      ];
    }
    if (section === 'transfer_credit') {
      return [
        {
          id: 'transfer_credit' as CashierSubTab,
          en: 'Cash / Telebirr / Bank / Credit',
          am: 'ካሽ / ቴሌብር / ባንክ / ዱቤ',
          badge: 0,
        },
      ];
    }
    if (section === 'all') {
      return [
        {
          id: 'opening_float' as CashierSubTab,
          en: 'Morning Working Cash',
          am: 'መነሻ ካሽ መስጫ',
          badge: pendingAllocations.length,
        },
        {
          id: 'transfer_credit' as CashierSubTab,
          en: 'Transfers & Credit',
          am: 'ትራንስፈር / ዱቤ',
          badge: 0,
        },
        {
          id: 'settlement' as CashierSubTab,
          en: 'Settle Working Cash',
          am: 'መነሻ ካሽ መዝጊያ',
          badge: 0,
        },
        {
          id: 'rollover' as CashierSubTab,
          en: 'Rollover',
          am: 'የፈረቃ ርክክብ',
          badge: pendingCarryovers.length,
        },
        {
          id: 'waiter_summary' as CashierSubTab,
          en: 'Waiter Summary',
          am: 'ማጠቃለያ',
          badge: 0,
        },
      ];
    }
    return [];
  }, [section, pendingAllocations.length, pendingCarryovers.length]);

  const exportCashHandoversCsv = () => {
    exportToCSV(
      `cash-custody-handovers-${today}`,
      [
        'Date',
        'Event',
        'Cashier',
        'Waiter / Outgoing',
        'Incoming Waiter',
        'Carryover',
        'Expected Cash (ETB)',
        'Collected / Returned Cash (ETB)',
        'Variance (ETB)',
        'Payment Method',
        'Ref / Credit Party',
        'Status',
      ],
      entries.map((e) => [
        e.date,
        e.eventType,
        e.cashierName,
        e.waiterName ?? '',
        e.targetWaiterName ?? '',
        e.carryover ? (e.carryoverAccepted ? 'Carryover (Accepted)' : 'Carryover (Pending)') : 'No',
        e.expectedCash ?? getEntryCashAmount(e),
        e.collectedCash ?? getEntryCashAmount(e),
        e.variance ?? 0,
        e.paymentMethod ?? '',
        e.voucherRef || e.creditParty || '',
        e.status,
      ])
    );
  };

  return (
    <section className="rounded-xl border border-amber-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="border-b border-amber-100 bg-amber-50/70 px-5 py-4 sm:px-6 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <Banknote className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {mode === 'owner'
                  ? label('Owner → Cashier Starting Cash', 'ከባለቤት ወደ ካሸር መነሻ ገንዘብ')
                  : label('Cashier Starting Pool & Waiter Working Cash', 'የካሸር መነሻ እና የአስተናጋጅ ካሽ ርክክብ')}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {mode === 'owner'
                  ? label(
                      'Assign daily cash float (ETB) to the active Cashier and track acceptance.',
                      'ለካሸሩ የዕለት መነሻ ገንዘብ (ብር) ይላኩ እና መቀበሉን ይከታተሉ።'
                    )
                  : label(
                      'Accept Owner starting cash, issue waiter morning working cash, and settle returns cleanly.',
                      'ከባለቤት መነሻ ገንዘብ ይቀበሉ፣ ለአስተናጋጆች የመስሪያ ካሽ ይስጡ እና በመዝጊያ ይረከቡ።'
                    )}
              </p>
            </div>
          </div>

          {mode === 'cashier' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="rounded-lg border border-emerald-200 bg-[#ECFDF5] px-3 py-1.5 font-mono font-bold text-[#2E5A3D] tabular-nums">
                {label('Cashier Starting Cash Pool', 'የካሸር መነሻ ካሽ ባላንስ')}:{' '}
                {formatETB(cashierAvailableCashPool)}
              </div>
              <button
                type="button"
                onClick={exportCashHandoversCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {label('CSV', 'CSV')}
              </button>
            </div>
          )}
        </div>

        {mode === 'cashier' && availableSubTabs.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-amber-200/70 pt-3">
            {availableSubTabs.map((tab) => {
              const active = activeCashierView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCashierSubTab(tab.id)}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[#D97706] bg-[#D97706] text-white shadow-xs'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  <span>{label(tab.en, tab.am)}</span>
                  {tab.badge > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
                        active ? 'bg-white text-[#D97706]' : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {message && (
        <div
          role="status"
          className={`mx-5 mt-4 rounded-lg border px-3 py-2 text-xs font-medium sm:mx-6 ${
            message.ok
              ? 'border-emerald-200 bg-[#ECFDF5] text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {message.text}
        </div>
      )}

      {mode === 'owner' ? (
        <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(280px,0.9fr)]">
          <form onSubmit={submitAllocation} className="space-y-4">
            <label className="block text-xs font-semibold text-slate-700">
              {label('Select Cashier (LOV)', 'ካሸር ይምረጡ (LOV)')}
              <select
                value={cashierId || cashiers[0]?.id || ''}
                onChange={(event) => setCashierId(event.target.value)}
                required
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                <option value="" disabled>
                  {label('Select cashier', 'ካሸር ይምረጡ')}
                </option>
                {cashiers.map((cashier) => (
                  <option key={cashier.id} value={cashier.id}>
                    {cashier.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">
                {label('Quick Cash Amounts (ETB)', 'ፈጣን የገንዘብ ምርጫ (ብር)')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_OWNER_CASH_AMOUNTS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setStartingCash(String(amt))}
                    className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-bold tabular-nums cursor-pointer ${
                      Number(startingCash) === amt
                        ? 'border-[#D97706] bg-amber-100 text-amber-950'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    {amt.toLocaleString()} ETB
                  </button>
                ))}
              </div>
            </div>

            <label className="block text-xs font-semibold text-slate-700">
              {label('Cashier Starting Cash Amount (ETB)', 'የካሸር መነሻ ገንዘብ መጠን (ብር)')}
              <input
                type="number"
                min="1"
                step="0.01"
                required
                value={startingCash}
                onChange={(event) => setStartingCash(event.target.value)}
                inputMode="decimal"
                placeholder="e.g. 5000"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-base font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </label>

            <button
              type="submit"
              disabled={busyAction !== null || cashiers.length === 0}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#D97706] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-amber-700 cursor-pointer disabled:opacity-50"
            >
              <ArrowUpFromLine className="h-4 w-4" aria-hidden="true" />
              {label('Send Starting Cash to Cashier', 'የመነሻ ገንዘብ ለካሸር ላክ')}
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-4 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              {label('Sent Starting Cash Ledger', 'የተላኩ የካሸር መነሻ ገንዘቦች')}
            </h3>
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {entries.filter((e) => e.eventType === 'allocation').length === 0 ? (
                <p className="text-xs text-slate-500">
                  {label('No starting cash sent to cashier yet.', 'እስካሁን ለካሸር የተላከ መነሻ ገንዘብ የለም።')}
                </p>
              ) : (
                entries
                  .filter((e) => e.eventType === 'allocation')
                  .slice(0, 12)
                  .map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                        <span>{entry.cashierName}</span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                            entry.status === 'Accepted'
                              ? 'bg-[#ECFDF5] text-[#2E5A3D]'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {entry.status === 'Accepted'
                            ? label('Accepted', 'ተቀብሏል')
                            : label('Pending Acceptance', 'መቀበያ በመጠባበቅ ላይ')}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-sm font-bold text-[#D97706] tabular-nums">
                        <span>{formatETB(entry.startingCash ?? getEntryCashAmount(entry))}</span>
                        <span className="text-[11px] font-normal text-slate-500">{entry.date}</span>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5 p-5 sm:p-6">
          {/* Pending Starting Cash Acceptance from Owner */}
          {pendingAllocations.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
                <ArrowDownToLine className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                {label(
                  `Pending Starting Cash from Owner (${pendingAllocations.length})`,
                  `ከባለቤት የተላከ መነሻ ገንዘብ ማረጋገጫ (${pendingAllocations.length})`
                )}
              </div>
              <div className="space-y-2">
                {pendingAllocations.map((entry) => {
                  const cashVal = entry.startingCash ?? getEntryCashAmount(entry);
                  return (
                    <div
                      key={entry.id}
                      className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="text-xs">
                        <div className="font-bold text-slate-900 tabular-nums">
                          {label('Starting Cash', 'መነሻ ገንዘብ')}:{' '}
                          <span className="font-mono text-sm text-[#D97706]">
                            {formatETB(cashVal)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-slate-600">
                          {label('From', 'ላኪ')}: {entry.createdBy} · {entry.date}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          runLocked(`accept-${entry.id}`, () => {
                            const result = acceptBonoAllocation(entry.id);
                            feedback(
                              result,
                              label(
                                `Accepted ${formatETB(cashVal)} into Cashier Cash Pool.`,
                                `${formatETB(cashVal)} ወደ ካሸር መነሻ ካሽ ገብቷል።`
                              )
                            );
                          })
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#4D7C5B] px-4 py-2 text-xs font-bold text-white hover:bg-[#3B6448] cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        {label('Accept Cash', 'ተቀብያለሁ (Accept)')}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 1: Issue Morning Working Cash to Waiters */}
          {activeCashierView === 'opening_float' && (
            <div className="grid gap-5 lg:grid-cols-2">
              <form
                onSubmit={submitIssue}
                className="space-y-4 rounded-xl border border-slate-200 bg-[#F8FAFC] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-bold text-slate-900">
                    {label(
                      'Issue Morning Working Cash to Waiter',
                      'ለአስተናጋጅ የጠዋት መስሪያ መነሻ ገንዘብ መስጫ'
                    )}
                  </div>
                  <span className="font-mono text-[11px] font-bold text-[#2E5A3D] tabular-nums">
                    {label('Available Pool', 'ያለ ካሽ')}: {formatETB(cashierAvailableCashPool)}
                  </span>
                </div>

                <label className="block text-xs font-semibold text-slate-700">
                  {label('Select Waiter (LOV)', 'አስተናጋጅ ይምረጡ (LOV)')}
                  <select
                    value={activeIssueWaiterId}
                    onChange={(event) => setIssueWaiterId(event.target.value)}
                    required
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900"
                  >
                    <option value="" disabled>
                      {label('Select waiter', 'አስተናጋጅ ይምረጡ')}
                    </option>
                    {waiterOptions.map((waiter) => (
                      <option key={waiter.id} value={waiter.id}>
                        {waiter.name} — Held: {formatETB(waiter.heldCash)}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-slate-600">
                    {label('Quick Working Cash (ETB)', 'ፈጣን የመነሻ ካሽ ምርጫ')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_WAITER_CASH_AMOUNTS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setIssueCashAmount(String(amt))}
                        className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums cursor-pointer ${
                          Number(issueCashAmount) === amt
                            ? 'border-[#D97706] bg-amber-100 text-amber-950'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-amber-50'
                        }`}
                      >
                        {amt.toLocaleString()} ETB
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block text-xs font-semibold text-slate-700">
                  {label('Working Cash Amount (ETB)', 'የመስሪያ መነሻ ገንዘብ መጠን (ብር)')}
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={issueCashAmount}
                    onChange={(e) => setIssueCashAmount(e.target.value)}
                    inputMode="decimal"
                    placeholder="e.g. 1000"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-base font-bold text-slate-900 tabular-nums"
                  />
                </label>

                <button
                  type="submit"
                  disabled={
                    busyAction !== null ||
                    waiters.length === 0 ||
                    cashierAvailableCashPool <= 0
                  }
                  className="w-full rounded-lg bg-[#D97706] px-4 py-2.5 text-sm font-bold text-white hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                >
                  {label('Issue Morning Working Cash', 'የጠዋት መስሪያ ገንዘብ ስጥ')}
                </button>
              </form>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  {label('Pending Waiters — Held Working Cash', 'ያልተመለሰ መስሪያ ገንዘብ የያዙ አስተናጋጆች')}
                </h3>
                <div data-testid="pending-waiter-cash-list" className="max-h-80 space-y-2 overflow-y-auto">
                  {pendingWaiterOptions.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {label(
                        'All waiters have settled their working cash (0 pending).',
                        'ሁሉም አስተናጋጆች የመነሻ ካሻቸውን መልሰዋል (0 የሚጠብቅ)።'
                      )}
                    </p>
                  ) : (
                    pendingWaiterOptions.map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2.5 text-xs"
                      >
                        <div className="font-semibold text-slate-900">{w.name}</div>
                        <span className="font-mono font-bold tabular-nums text-[#D97706]">
                          {formatETB(w.heldCash)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Cash / Telebirr / Bank Transfer / Credit Collections */}
          {activeCashierView === 'transfer_credit' && (
            <form
              onSubmit={submitTransferCreditCollection}
              className="space-y-4 rounded-xl border border-slate-200 bg-[#F8FAFC] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <CreditCard className="h-4 w-4 text-[#2E5A3D]" aria-hidden="true" />
                  {label(
                    'Record Cash / Telebirr / Bank Transfer / Credit Receipt',
                    'የካሽ / ቴሌብር / ባንክ ትራንስፈር / ዱቤ ገቢ መመዝገቢያ'
                  )}
                </div>
                {tcWaiterSummary && (
                  <span className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                    {tcWaiterSummary.waiterName}:{' '}
                    {label('Transfer/Credit Today', 'ዛሬ ትራንስፈር/ዱቤ')}{' '}
                    {formatETB(tcWaiterSummary.transferCreditReplenishedValue)}
                  </span>
                )}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  {label('Select Waiter (LOV)', 'አስተናጋጅ ይምረጡ (LOV)')}
                  <select
                    value={activeTcWaiterId}
                    onChange={(e) => setTcWaiterId(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {waiterOptions.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-semibold text-slate-700">
                  {label('Payment Channel', 'የክፍያ ዘዴ')}
                  <select
                    value={tcChannel}
                    onChange={(e) => setTcChannel(e.target.value as CollectionChannel)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="Telebirr">Telebirr</option>
                    <option value="CBE Birr">CBE Birr</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cash">Cash</option>
                    <option value="Approved Credit Voucher">
                      {label('Approved Credit (Unpaid)', 'የተፈቀደ ዱቤ')}
                    </option>
                  </select>
                </label>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  {tcChannel === 'Approved Credit Voucher'
                    ? label('Credit Party / Organization *', 'የዱቤ ደንበኛ / ድርጅት *')
                    : label('Bank / Telebirr Reference # *', 'የባንክ / ቴሌብር ማጣቀሻ ቁጥር *')}
                  {tcChannel === 'Approved Credit Voucher' ? (
                    <input
                      type="text"
                      required
                      value={tcCreditParty}
                      onChange={(e) => setTcCreditParty(e.target.value)}
                      placeholder={label('e.g. Sidama Health Bureau', 'ለምሳሌ፡ ድርጅት ስም')}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  ) : (
                    <input
                      type="text"
                      required={tcChannel !== 'Cash'}
                      value={tcVoucherRef}
                      onChange={(e) => setTcVoucherRef(e.target.value)}
                      placeholder={label('e.g. FT24312XYZ99', 'ለምሳሌ፡ FT24312XYZ99')}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm"
                    />
                  )}
                </label>

                <label className="block text-xs font-semibold text-slate-700">
                  {label('Collected Amount (ETB) *', 'የተሰበሰበ ገንዘብ መጠን (ብር) *')}
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={tcCollected}
                    onChange={(e) => setTcCollected(e.target.value)}
                    inputMode="decimal"
                    placeholder="0.00"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-bold tabular-nums"
                  />
                </label>
              </div>

              {tcDuplicateRef.duplicate && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-900">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  {label(
                    `Duplicate Reference blocked: already used in ${tcDuplicateRef.existingSource}`,
                    `ተደጋጋሚ ማጣቀሻ ቁጥር ተገኝቷል፦ ${tcDuplicateRef.existingSource}`
                  )}
                </div>
              )}

              <label className="block text-xs font-semibold text-slate-700">
                {label('Notes (Optional)', 'ማስታወሻ (አማራጭ)')}
                <input
                  type="text"
                  value={tcNotes}
                  onChange={(e) => setTcNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>

              <button
                type="submit"
                disabled={busyAction !== null || tcDuplicateRef.duplicate}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#2E5A3D] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#23452f] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                {label('Record Receipt to Daily Revenue', 'ገቢውን ወደ ዕለታዊ ሂሳብ መዝግብ')}
              </button>
            </form>
          )}

          {/* TAB 3: End-of-Shift Working Cash Return & Settlement */}
          {activeCashierView === 'settlement' && (
            <form
              onSubmit={submitSettlement}
              className="space-y-4 rounded-xl border border-slate-200 bg-[#F8FAFC] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-slate-900">
                  {label(
                    'End-of-Shift Working Cash Return & Settlement',
                    'የፈረቃ መጨረሻ የአስተናጋጅ መነሻ ካሽ መመለሻ እና መዝጊያ'
                  )}
                </div>
                {activeSettleWaiter && (
                  <span className="font-mono text-xs font-bold text-[#D97706] tabular-nums">
                    {label('Held Working Cash', 'በእጁ ያለ መነሻ ገንዘብ')}:{' '}
                    {formatETB(settleHeldCash)}
                  </span>
                )}
              </div>

              <label className="block text-xs font-semibold text-slate-700">
                {label('Select Pending Waiter (LOV)', 'ያልተመለሰ ካሽ የያዘ አስተናጋጅ ይምረጡ (LOV)')}
                <select
                  value={activeSettleWaiterId}
                  onChange={(event) => setSettleWaiterId(event.target.value)}
                  required
                  disabled={pendingWaiterOptions.length === 0}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900"
                >
                  {pendingWaiterOptions.length === 0 ? (
                    <option value="">
                      {label('No pending waiters', 'ያልተመለሰ ካሽ የያዘ አስተናጋጅ የለም')}
                    </option>
                  ) : (
                    pendingWaiterOptions.map((waiter) => (
                      <option key={waiter.id} value={waiter.id}>
                        {waiter.name} ({formatETB(waiter.heldCash)} held)
                      </option>
                    ))
                  )}
                </select>
              </label>

              {settleHeldCash <= 0 ? (
                <p className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-600">
                  {label(
                    'All waiters have settled their working cash (0.00 ETB pending).',
                    'ሁሉም አስተናጋጆች የመነሻ ካሻቸውን መልሰዋል (0.00 ብር የሚጠብቅ)።'
                  )}
                </p>
              ) : (
                <>
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                      <div className="text-slate-600">
                        {label('Expected Working Cash Return', 'መመለስ ያለበት መነሻ ገንዘብ')}
                      </div>
                      <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                        {formatETB(settleHeldCash)}
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-700">
                          {label('Cash Returned (ETB) *', 'የተመለሰ ጥሬ ገንዘብ (ብር) *')}
                        </span>
                        <button
                          type="button"
                          onClick={handleMatchHeldCash}
                          className="rounded border border-emerald-300 bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#2E5A3D] hover:bg-emerald-100 cursor-pointer"
                        >
                          {label('Match Held Cash', 'ሙሉውን ሙላ')}
                        </button>
                      </div>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        value={collectedCash}
                        onChange={(e) => setCollectedCash(e.target.value)}
                        inputMode="decimal"
                        placeholder={settleHeldCash.toFixed(2)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm font-bold text-slate-900 tabular-nums"
                      />
                    </div>
                  </div>

                  {settlementPreview.variance !== null && Math.abs(settlementPreview.variance) >= 0.01 && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-amber-950">
                          {settlementPreview.variance < 0
                            ? label('Shortage Variance', 'ጉድለት ልዩነት')
                            : label('Over Variance', 'ትርፍ ልዩነት')}
                        </span>
                        <span className="font-mono text-rose-700 tabular-nums">
                          {formatETB(settlementPreview.variance)}
                        </span>
                      </div>
                      <label className="block font-semibold text-slate-700">
                        {label('Variance Reason *', 'የልዩነቱ ምክንያት *')}
                        <select
                          required
                          value={varianceReason}
                          onChange={(e) => setVarianceReason(e.target.value as BonoVarianceReason)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="">
                            {label('Select reason...', 'ምክንያት ይምረጡ...')}
                          </option>
                          {VARIANCE_REASONS.map((reason) => (
                            <option key={reason} value={reason}>
                              {reason}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}

                  <label className="block text-xs font-semibold text-slate-700">
                    {settlementPreview.variance !== null && Math.abs(settlementPreview.variance) >= 0.01
                      ? label('Remarks / Variance Explanation *', 'የልዩነት ምክንያት (Remarks — ግዴታ) *')
                      : label('Remarks (Optional)', 'ማስታወሻ (Remarks — አማራጭ)')}
                    <input
                      type="text"
                      required={
                        settlementPreview.variance !== null &&
                        Math.abs(settlementPreview.variance) >= 0.01
                      }
                      value={settleRemarks}
                      onChange={(e) => setSettleRemarks(e.target.value)}
                      placeholder={label('Explain variance or handover note...', 'የልዩነት ምክንያት ወይም ማስታወሻ...')}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>

                  <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settleSignatureConfirmed}
                      onChange={(e) => setSettleSignatureConfirmed(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#4D7C5B]"
                    />
                    <span>
                      {label(
                        'Paper handover file signed by waiter *',
                        'አስተናጋጁ በወረቀት ፋይል ላይ መፈረሙን አረጋግጣለሁ *'
                      )}
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={busyAction !== null || !settleSignatureConfirmed}
                    className="w-full rounded-lg bg-[#4D7C5B] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#3B6448] cursor-pointer disabled:opacity-50"
                  >
                    {label(
                      'Settle Waiter Working Cash',
                      'የአስተናጋጁን መነሻ ገንዘብ ተረክበህ ዝጋ'
                    )}
                  </button>
                </>
              )}
            </form>
          )}

          {/* TAB 4: Shift Cash Rollover */}
          {activeCashierView === 'rollover' && (
            <div className="space-y-4">
              {pendingCarryovers.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
                    <RotateCcw className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                    {label(
                      `Incoming Shift Cash Carryovers Pending Confirmation (${pendingCarryovers.length})`,
                      `ማረጋገጫ የሚጠብቁ የፈረቃ መነሻ ካሽ ርክክቦች (${pendingCarryovers.length})`
                    )}
                  </div>
                  <div className="space-y-2">
                    {pendingCarryovers.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white p-3 text-xs"
                      >
                        <div>
                          <div className="font-bold text-slate-900">
                            {entry.waiterName} → {entry.targetWaiterName} ·{' '}
                            <span className="font-mono text-[#D97706]">
                              {formatETB(getEntryCashAmount(entry))}
                            </span>
                          </div>
                          <div className="text-slate-500">
                            {entry.date} {entry.notes ? `· ${entry.notes}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            runLocked(`acc-carry-${entry.id}`, () => {
                              const res = acceptCarryoverRollover(entry.id);
                              feedback(
                                res,
                                label(
                                  'Shift cash carryover accepted.',
                                  'የፈረቃ መነሻ ካሽ ርክክብ ተረጋግጧል።'
                                )
                              );
                            })
                          }
                          className="rounded-lg bg-[#4D7C5B] px-3 py-1.5 font-bold text-white hover:bg-[#3B6448] cursor-pointer disabled:opacity-50"
                        >
                          {label('Accept Carryover', 'ተረከብ')}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <form
                onSubmit={submitRollover}
                className="space-y-4 rounded-xl border border-slate-200 bg-[#F8FAFC] p-4"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ArrowRightLeft className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                  {label(
                    'Transfer Waiter Working Cash to Next Shift',
                    'የአስተናጋጅ መነሻ ገንዘብ ወደ ቀጣይ ፈረቃ አስተላልፍ'
                  )}
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Outgoing Waiter (LOV)', 'ከሚወጣው አስተናጋጅ (LOV)')}
                    <select
                      value={activeRollFromId}
                      onChange={(e) => setRollFromWaiterId(e.target.value)}
                      required
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {pendingWaiterOptions.length === 0 ? (
                        <option value="">
                          {label('No waiters with open cash', 'መነሻ ካሽ የያዘ አስተናጋጅ የለም')}
                        </option>
                      ) : (
                        pendingWaiterOptions.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({formatETB(w.heldCash)} held)
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Incoming Shift Waiter (LOV)', 'ወደ ሚገባው አስተናጋጅ (LOV)')}
                    <select
                      value={activeRollToId}
                      onChange={(e) => setRollToWaiterId(e.target.value)}
                      required
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {waiters
                        .filter((w) => w.id !== activeRollFromId)
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Cash Amount to Roll Over (ETB) *', 'የሚተላለፍ ገንዘብ (ብር) *')}
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      max={Math.max(1, activeRollFromWaiter?.heldCash ?? 0)}
                      required
                      value={rollCashAmount}
                      onChange={(e) => setRollCashAmount(e.target.value)}
                      inputMode="decimal"
                      placeholder={String(activeRollFromWaiter?.heldCash ?? 0)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-bold tabular-nums"
                    />
                  </label>

                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Shift Handover Notes (Optional)', 'የፈረቃ ማስታወሻ')}
                    <input
                      type="text"
                      value={rollNotes}
                      onChange={(e) => setRollNotes(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busyAction !== null || (activeRollFromWaiter?.heldCash ?? 0) <= 0}
                  className="w-full rounded-lg bg-[#D97706] px-4 py-2.5 text-sm font-bold text-white hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                >
                  {label('Record Shift Cash Rollover', 'የፈረቃ መነሻ ካሽ ርክክብ መዝግብ')}
                </button>
              </form>
            </div>
          )}

          {/* TAB 5: Live Waiter Working Cash Summary */}
          {activeCashierView === 'waiter_summary' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-[#F8FAFC] px-4 py-3">
                <div className="text-xs font-bold text-slate-900">
                  {label(
                    `Waiter Working Cash Summary (${today})`,
                    `የአስተናጋጆች መስሪያ ካሽ ማጠቃለያ (${today})`
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    exportToCSV(
                      `waiter-working-cash-summary-${today}`,
                      [
                        'Waiter',
                        'Morning Cash Issued (ETB)',
                        'Currently Held Cash (ETB)',
                        'Telebirr / Bank / Credit (ETB)',
                        'Rolled Out (ETB)',
                        'Returned Settled Cash (ETB)',
                        'Accountable Total (ETB)',
                      ],
                      waiterSummaries.map((w) => [
                        w.waiterName,
                        w.openingFloatValue,
                        w.currentHeldValue,
                        w.transferCreditReplenishedValue,
                        w.rolledOutValue,
                        w.settledCollectedValue,
                        w.accountableTotalValue,
                      ])
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-[#F8FAFC] text-[11px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5">{label('Waiter', 'አስተናጋጅ')}</th>
                      <th className="px-4 py-2.5 text-right">{label('Morning Issued', 'ጠዋት የተሰጠ')}</th>
                      <th className="px-4 py-2.5 text-right">{label('Held Cash', 'በእጅ ያለ')}</th>
                      <th className="px-4 py-2.5 text-right">{label('Transfer/Credit', 'ትራንስፈር/ዱቤ')}</th>
                      <th className="px-4 py-2.5 text-right">{label('Returned Settled', 'የተመለሰ')}</th>
                      <th className="px-4 py-2.5 text-right">{label('Accountable', 'ጠቅላላ ድምር')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {waiterSummaries.map((w) => (
                      <tr key={w.waiterId} className="hover:bg-amber-50/30">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{w.waiterName}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatETB(w.openingFloatValue)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold text-[#D97706] tabular-nums">
                          {formatETB(w.currentHeldValue)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                          {formatETB(w.transferCreditReplenishedValue)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-[#2E5A3D] tabular-nums">
                          {formatETB(w.settledCollectedValue)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                          {formatETB(w.accountableTotalValue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Compact History Footer */}
          {cashierEntries.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <span>
                {label(
                  `Cashier cash pool movements logged: ${cashierEntries.length}`,
                  `የተመዘገቡ የካሸር ካሽ እንቅስቃሴዎች: ${cashierEntries.length}`
                )}
              </span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {label('Starting Cash Pool', 'የካሸር መነሻ ካሽ')}: {formatETB(cashierAvailableCashPool)}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
