import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpFromLine,
  Banknote,
  CheckCircle2,
  Coins,
  CreditCard,
  Download,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { BonoVarianceReason, PaymentMethod, SystemUser } from '../../types/hotel';
import {
  computeCashierBonoStockByDenom,
  computeLinesFaceValue,
  computeWaiterBonoStockByDenom,
  computeWaiterFloatAccountability,
  formatDenominationSummary,
  getEntryDenominations,
  normalizeDenominationLines,
  roundBonoAmount,
  STANDARD_BONO_VALUES,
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

const QUICK_QUANTITIES = [5, 10, 20, 50, 100];
const CUSTOM_BONO_VALUES_STORAGE_KEY = 'srh_custom_bono_values_v1';

type PanelMode = 'owner' | 'cashier';
type CashierSubTab =
  | 'opening_float'
  | 'cash_replenish'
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

type TransferCreditChannel =
  | 'Bank Transfer'
  | 'Telebirr'
  | 'CBE Birr'
  | 'Approved Credit Voucher';

function loadSavedBonoValues(): number[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_BONO_VALUES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((val) => roundBonoAmount(Number(val)))
      .filter((val) => Number.isFinite(val) && val > 0);
  } catch {
    return [];
  }
}

function saveCustomBonoValues(values: number[]): void {
  try {
    window.localStorage.setItem(CUSTOM_BONO_VALUES_STORAGE_KEY, JSON.stringify(values));
  } catch {
    // Ignore storage quota errors
  }
}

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

  const [savedCustomValues, setSavedCustomValues] = useState<number[]>(loadSavedBonoValues);
  const configuredBonoValues = useMemo(() => {
    const set = new Set<number>([...STANDARD_BONO_VALUES, ...savedCustomValues]);
    for (const entry of entries) {
      for (const line of getEntryDenominations(entry)) {
        if (line.bonoValue > 0) set.add(line.bonoValue);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [entries, savedCustomValues]);

  // Owner / Manager allocation state
  const [cashierId, setCashierId] = useState('');
  const [allocValueChoice, setAllocValueChoice] = useState<string>('50');
  const [allocCustomValue, setAllocCustomValue] = useState('');
  const [allocQtyInput, setAllocQtyInput] = useState('');
  const [allocBatchLines, setAllocBatchLines] = useState<
    Array<{ bonoValue: number; quantity: number }>
  >([]);
  const [startingCash, setStartingCash] = useState('');

  // Cashier Opening Float issuance state
  const [issueWaiterId, setIssueWaiterId] = useState('');
  const [issueDenomChoice, setIssueDenomChoice] = useState<string>('');
  const [issueQtyInput, setIssueQtyInput] = useState('');
  const [issueBatchLines, setIssueBatchLines] = useState<
    Array<{ bonoValue: number; quantity: number }>
  >([]);

  // Cashier Cash Replenishment state
  const [cashRepWaiterId, setCashRepWaiterId] = useState('');
  const [cashRepDenomChoice, setCashRepDenomChoice] = useState<string>('50');
  const [cashRepQtyInput, setCashRepQtyInput] = useState('');
  const [cashRepBatchLines, setCashRepBatchLines] = useState<
    Array<{ bonoValue: number; quantity: number }>
  >([]);
  const [cashRepCollected, setCashRepCollected] = useState('');
  const [cashRepNotes, setCashRepNotes] = useState('');

  // Cashier Transfer / Telebirr / Approved Credit Voucher Replenishment state
  const [tcWaiterId, setTcWaiterId] = useState('');
  const [tcChannel, setTcChannel] = useState<TransferCreditChannel>('Telebirr');
  const [tcCreditParty, setTcCreditParty] = useState('');
  const [tcVoucherRef, setTcVoucherRef] = useState('');
  const [tcDenomChoice, setTcDenomChoice] = useState<string>('50');
  const [tcQtyInput, setTcQtyInput] = useState('');
  const [tcBatchLines, setTcBatchLines] = useState<
    Array<{ bonoValue: number; quantity: number }>
  >([]);
  const [tcCollected, setTcCollected] = useState('');
  const [tcNotes, setTcNotes] = useState('');

  // Shift Closing Rollover state
  const [rollFromWaiterId, setRollFromWaiterId] = useState('');
  const [rollToWaiterId, setRollToWaiterId] = useState('');
  const [rollDenomChoice, setRollDenomChoice] = useState<string>('');
  const [rollQtyInput, setRollQtyInput] = useState('');
  const [rollBatchLines, setRollBatchLines] = useState<
    Array<{ bonoValue: number; quantity: number }>
  >([]);
  const [rollNotes, setRollNotes] = useState('');

  // Cashier End-of-Shift Settlement state
  const [settleWaiterId, setSettleWaiterId] = useState('');
  const [returnedByDenom, setReturnedByDenom] = useState<Record<string, string>>({});
  const [collectedCash, setCollectedCash] = useState('');
  const [varianceReason, setVarianceReason] = useState<BonoVarianceReason | ''>('');

  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const busyActionRef = useRef(false);

  const defaultTabForSection = (sec: PanelSection): CashierSubTab => {
    if (sec === 'transfer_credit') return 'transfer_credit';
    if (sec === 'settlement_rollover' || sec === 'settlement') return 'settlement';
    if (sec === 'rollover') return 'rollover';
    if (sec === 'cash_replenish') return 'cash_replenish';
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
        : result.error ?? label('Unable to complete handover.', 'ርክክቡን ማጠናቀቅ አልተቻለም።'),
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
  const cashierStockByDenom = useMemo(
    () => computeCashierBonoStockByDenom(entries, isMyCashierEntry),
    [entries, isMyCashierEntry]
  );
  const availableStockDenoms = useMemo(
    () =>
      Array.from(cashierStockByDenom.entries()).map(([bonoValue, quantity]) => ({
        bonoValue,
        quantity,
      })),
    [cashierStockByDenom]
  );
  const totalCashierStockQty = useMemo(
    () => availableStockDenoms.reduce((sum, item) => sum + item.quantity, 0),
    [availableStockDenoms]
  );
  const totalCashierStockValue = useMemo(
    () =>
      roundBonoAmount(
        availableStockDenoms.reduce((sum, item) => sum + item.quantity * item.bonoValue, 0)
      ),
    [availableStockDenoms]
  );

  const shiftCashBalance = useMemo(
    () =>
      roundBonoAmount(
        cashierEntries
          .filter((entry) => entry.date === today)
          .reduce((sum, entry) => {
            if (entry.eventType === 'allocation' && entry.status === 'Accepted') {
              return sum + (entry.startingCash ?? 0);
            }
            if (entry.eventType === 'settlement') {
              return sum + (entry.collectedCash ?? 0);
            }
            if (entry.eventType === 'replenish_cash') {
              return sum + (entry.collectedCash ?? entry.expectedCash ?? 0);
            }
            if (entry.eventType === 'replenish_transfer_credit' && !entry.creditParty) {
              return sum + (entry.collectedCash ?? 0);
            }
            return sum;
          }, 0)
      ),
    [cashierEntries, today]
  );

  // Live Waiter Float Accountability summaries for today
  const waiterSummaries = useMemo(
    () =>
      waiters.map((w) => computeWaiterFloatAccountability(entries, w.id, w.name, today)),
    [waiters, entries, today]
  );

  const activeIssueDenomValue = useMemo(() => {
    const parsed = Number(issueDenomChoice);
    if (
      issueDenomChoice &&
      Number.isFinite(parsed) &&
      availableStockDenoms.some((d) => d.bonoValue === parsed)
    ) {
      return parsed;
    }
    return availableStockDenoms[0]?.bonoValue ?? 0;
  }, [issueDenomChoice, availableStockDenoms]);

  // Waiters with overall denomination-tracked held bonos (across shift)
  const waiterOptions = useMemo(
    () =>
      waiters.map((waiter) => {
        const heldMap = computeWaiterBonoStockByDenom(entries, isMyCashierEntry, waiter.id);
        const heldLines = Array.from(heldMap.entries()).map(([bonoValue, quantity]) => ({
          bonoValue,
          quantity,
        }));
        const totalHeld = heldLines.reduce((sum, l) => sum + l.quantity, 0);
        const totalHeldValue = roundBonoAmount(
          heldLines.reduce((sum, l) => sum + l.quantity * l.bonoValue, 0)
        );
        return {
          ...waiter,
          heldMap,
          heldLines,
          held: totalHeld,
          heldValue: totalHeldValue,
        };
      }),
    [waiters, entries, isMyCashierEntry]
  );

  const activeIssueWaiterId = issueWaiterId || waiters[0]?.id || '';
  const activeCashRepWaiterId =
    cashRepWaiterId || waiterOptions.find((w) => w.held > 0)?.id || waiters[0]?.id || '';
  const activeTcWaiterId =
    tcWaiterId || waiterOptions.find((w) => w.held > 0)?.id || waiters[0]?.id || '';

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

  const cashRepWaiterSummary = useMemo(() => {
    const w = waiters.find((item) => item.id === activeCashRepWaiterId);
    return w ? computeWaiterFloatAccountability(entries, w.id, w.name, today) : null;
  }, [waiters, activeCashRepWaiterId, entries, today]);

  const tcWaiterSummary = useMemo(() => {
    const w = waiters.find((item) => item.id === activeTcWaiterId);
    return w ? computeWaiterFloatAccountability(entries, w.id, w.name, today) : null;
  }, [waiters, activeTcWaiterId, entries, today]);

  const tcDuplicateRef = useMemo(() => {
    const method: PaymentMethod =
      tcChannel === 'Approved Credit Voucher' ? 'Bank Transfer' : tcChannel;
    return hasDuplicatePaymentReference(
      tcVoucherRef,
      method,
      db.transactions,
      entries
    );
  }, [tcVoucherRef, tcChannel, db.transactions, entries]);

  const activeRollFromWaiter = useMemo(() => {
    if (rollFromWaiterId) {
      const found = waiterOptions.find((w) => w.id === rollFromWaiterId);
      if (found) return found;
    }
    return waiterOptions.find((w) => w.held > 0) ?? waiterOptions[0];
  }, [waiterOptions, rollFromWaiterId]);
  const activeRollFromId = activeRollFromWaiter?.id ?? '';
  const activeRollToId = useMemo(() => {
    if (rollToWaiterId && rollToWaiterId !== activeRollFromId) return rollToWaiterId;
    return waiters.find((w) => w.id !== activeRollFromId)?.id ?? '';
  }, [rollToWaiterId, waiters, activeRollFromId]);

  const rollHeldLines = activeRollFromWaiter?.heldLines ?? [];
  const activeRollDenomValue = useMemo(() => {
    const parsed = Number(rollDenomChoice);
    if (
      rollDenomChoice &&
      Number.isFinite(parsed) &&
      rollHeldLines.some((d) => d.bonoValue === parsed)
    ) {
      return parsed;
    }
    return rollHeldLines[0]?.bonoValue ?? 0;
  }, [rollDenomChoice, rollHeldLines]);

  const activeSettleWaiter = useMemo(() => {
    if (settleWaiterId) {
      const found = waiterOptions.find((w) => w.id === settleWaiterId);
      if (found) return found;
    }
    return waiterOptions.find((w) => w.held > 0) ?? waiterOptions[0];
  }, [waiterOptions, settleWaiterId]);

  const activeSettleWaiterId = activeSettleWaiter?.id ?? '';
  const settleHeldLines = activeSettleWaiter?.heldLines ?? [];

  useEffect(() => {
    const nextMap: Record<string, string> = {};
    for (const line of settleHeldLines) {
      nextMap[String(line.bonoValue)] = '0';
    }
    setReturnedByDenom(nextMap);
    setCollectedCash('');
    setVarianceReason('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSettleWaiterId]);

  useEffect(() => {
    setRollBatchLines([]);
    setRollQtyInput('');
  }, [activeRollFromId]);

  const settlementPreview = useMemo(() => {
    let hasValidationError = false;
    const rows = settleHeldLines.map((line) => {
      const key = String(line.bonoValue);
      const rawStr = returnedByDenom[key] ?? '0';
      const parsed = rawStr.trim() === '' ? 0 : Number(rawStr);
      const invalid = !Number.isInteger(parsed) || parsed < 0 || parsed > line.quantity;
      if (invalid) hasValidationError = true;
      const safeReturned = invalid
        ? Math.min(Math.max(0, Math.floor(parsed || 0)), line.quantity)
        : parsed;
      const usedBonos = line.quantity - safeReturned;
      const expectedCash = roundBonoAmount(usedBonos * line.bonoValue);
      return {
        bonoValue: line.bonoValue,
        issued: line.quantity,
        rawReturned: rawStr,
        invalid,
        returned: safeReturned,
        usedBonos,
        expectedCash,
      };
    });

    const totalIssued = rows.reduce((s, r) => s + r.issued, 0);
    const totalReturned = rows.reduce((s, r) => s + r.returned, 0);
    const totalUsed = rows.reduce((s, r) => s + r.usedBonos, 0);
    const totalExpectedCash = roundBonoAmount(rows.reduce((s, r) => s + r.expectedCash, 0));
    const collectedTrimmed = collectedCash.trim();
    const collectedNum = collectedTrimmed === '' ? null : Number(collectedTrimmed);
    const validCollected =
      collectedNum !== null && Number.isFinite(collectedNum) && collectedNum >= 0;
    const variance =
      validCollected && collectedNum !== null
        ? roundBonoAmount(collectedNum - totalExpectedCash)
        : null;

    return {
      rows,
      hasValidationError,
      totalIssued,
      totalReturned,
      totalUsed,
      totalExpectedCash,
      validCollected,
      variance,
    };
  }, [settleHeldLines, returnedByDenom, collectedCash]);

  // Helpers for Owner denomination builder
  const activeAllocValueNum =
    allocValueChoice === '__custom__'
      ? roundBonoAmount(Number(allocCustomValue || 0))
      : roundBonoAmount(Number(allocValueChoice || 0));

  const pendingAllocLines = useMemo(() => {
    const qty = Number(allocQtyInput);
    if (activeAllocValueNum > 0 && Number.isInteger(qty) && qty > 0) {
      return normalizeDenominationLines([
        ...allocBatchLines,
        { bonoValue: activeAllocValueNum, quantity: qty },
      ]);
    }
    return allocBatchLines;
  }, [allocBatchLines, activeAllocValueNum, allocQtyInput]);

  // Helpers for Cashier Issuance builder
  const pendingIssueLines = useMemo(() => {
    const qty = Number(issueQtyInput);
    if (activeIssueDenomValue > 0 && Number.isInteger(qty) && qty > 0) {
      return normalizeDenominationLines([
        ...issueBatchLines,
        { bonoValue: activeIssueDenomValue, quantity: qty },
      ]);
    }
    return issueBatchLines;
  }, [issueBatchLines, activeIssueDenomValue, issueQtyInput]);

  // Helpers for Cash Replenishment builder
  const cashRepValNum = roundBonoAmount(Number(cashRepDenomChoice || 0));
  const pendingCashRepLines = useMemo(() => {
    const qty = Number(cashRepQtyInput);
    if (cashRepValNum > 0 && Number.isInteger(qty) && qty > 0) {
      return normalizeDenominationLines([
        ...cashRepBatchLines,
        { bonoValue: cashRepValNum, quantity: qty },
      ]);
    }
    return cashRepBatchLines;
  }, [cashRepBatchLines, cashRepValNum, cashRepQtyInput]);
  const cashRepFaceValue = useMemo(
    () =>
      roundBonoAmount(
        pendingCashRepLines.reduce((s, l) => s + l.quantity * l.bonoValue, 0)
      ),
    [pendingCashRepLines]
  );

  // Helpers for Transfer / Credit Replenishment builder
  const tcValNum = roundBonoAmount(Number(tcDenomChoice || 0));
  const pendingTcLines = useMemo(() => {
    const qty = Number(tcQtyInput);
    if (tcValNum > 0 && Number.isInteger(qty) && qty > 0) {
      return normalizeDenominationLines([
        ...tcBatchLines,
        { bonoValue: tcValNum, quantity: qty },
      ]);
    }
    return tcBatchLines;
  }, [tcBatchLines, tcValNum, tcQtyInput]);
  const tcFaceValue = useMemo(
    () =>
      roundBonoAmount(pendingTcLines.reduce((s, l) => s + l.quantity * l.bonoValue, 0)),
    [pendingTcLines]
  );

  // Helpers for Shift Rollover builder
  const pendingRollLines = useMemo(() => {
    const qty = Number(rollQtyInput);
    if (activeRollDenomValue > 0 && Number.isInteger(qty) && qty > 0) {
      return normalizeDenominationLines([
        ...rollBatchLines,
        { bonoValue: activeRollDenomValue, quantity: qty },
      ]);
    }
    return rollBatchLines;
  }, [rollBatchLines, activeRollDenomValue, rollQtyInput]);

  if (mode === 'owner' && activeUser.role !== 'owner' && activeUser.role !== 'manager') return null;
  if (mode === 'cashier' && activeUser.role !== 'cashier') return null;

  const saveCustomPresetIfNeeded = (val: number) => {
    if (val > 0 && !configuredBonoValues.includes(val)) {
      const next = Array.from(new Set([...savedCustomValues, val])).sort((a, b) => a - b);
      setSavedCustomValues(next);
      saveCustomBonoValues(next);
    }
  };

  const handleAddAllocLine = () => {
    const val = activeAllocValueNum;
    const qty = Number(allocQtyInput);
    if (!Number.isFinite(val) || val <= 0) {
      setMessage({
        ok: false,
        text: label('Enter a valid bono value greater than zero ETB.', 'ከዜሮ በላይ የሆነ የቦኖ ዋጋ ያስገቡ።'),
      });
      return;
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      setMessage({
        ok: false,
        text: label('Enter a whole bono quantity greater than zero.', 'ከዜሮ በላይ ሙሉ የቦኖ ብዛት ያስገቡ።'),
      });
      return;
    }
    saveCustomPresetIfNeeded(val);
    setAllocBatchLines((prev) => normalizeDenominationLines([...prev, { bonoValue: val, quantity: qty }]));
    if (allocValueChoice === '__custom__') {
      setAllocValueChoice(String(val));
      setAllocCustomValue('');
    }
    setAllocQtyInput('');
    setMessage(null);
  };

  const allocTotalBonos = pendingAllocLines.reduce((s, l) => s + l.quantity, 0);
  const allocTotalFaceValue = roundBonoAmount(
    pendingAllocLines.reduce((s, l) => s + l.quantity * l.bonoValue, 0)
  );

  const submitAllocation = (event: React.FormEvent) => {
    event.preventDefault();
    const targetCashierId = cashierId || cashiers[0]?.id || '';
    const qtyInputNum = Number(allocQtyInput || 0);
    if (allocQtyInput.trim() !== '' && (!Number.isInteger(qtyInputNum) || qtyInputNum < 0)) {
      setMessage({
        ok: false,
        text: label('Bono quantity must be a whole number.', 'የቦኖ ብዛት ሙሉ ቁጥር መሆን አለበት።'),
      });
      return;
    }
    if (activeAllocValueNum > 0 && qtyInputNum > 0) {
      saveCustomPresetIfNeeded(activeAllocValueNum);
    }

    runLocked('alloc', () => {
      const result = createBonoAllocation({
        date: today,
        cashierId: targetCashierId,
        lines: pendingAllocLines,
        startingCash: Number(startingCash || 0),
      });

      feedback(
        result,
        label('Allocation sent to cashier for acceptance.', 'ምደባው ለካሸሩ ማረጋገጫ ተልኳል።')
      );
      if (result.ok) {
        setAllocBatchLines([]);
        setAllocQtyInput('');
        setAllocCustomValue('');
        setStartingCash('');
      }
    });
  };

  const getStagedQtyForDenom = (denomVal: number) =>
    issueBatchLines.find((l) => l.bonoValue === denomVal)?.quantity ?? 0;
  const activeDenomTotalStock = cashierStockByDenom.get(activeIssueDenomValue) ?? 0;
  const activeDenomRemainingToAdd = Math.max(
    0,
    activeDenomTotalStock - getStagedQtyForDenom(activeIssueDenomValue)
  );

  const handleAddIssueLine = () => {
    const val = activeIssueDenomValue;
    const qty = Number(issueQtyInput);
    if (!val || val <= 0) {
      setMessage({
        ok: false,
        text: label('Select an available bono denomination.', 'ያለ የቦኖ ዋጋ ይምረጡ።'),
      });
      return;
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      setMessage({
        ok: false,
        text: label('Enter a whole quantity greater than zero.', 'ከዜሮ በላይ ሙሉ ብዛት ያስገቡ።'),
      });
      return;
    }
    if (getStagedQtyForDenom(val) + qty > activeDenomTotalStock) {
      setMessage({
        ok: false,
        text: label(
          `Only ${activeDenomRemainingToAdd} × ${val} ETB bonos remaining to issue.`,
          `${activeDenomRemainingToAdd} × ${val} ብር ቦኖዎች ብቻ ይገኛሉ።`
        ),
      });
      return;
    }
    setIssueBatchLines((prev) =>
      normalizeDenominationLines([...prev, { bonoValue: val, quantity: qty }])
    );
    setIssueQtyInput('');
    setMessage(null);
  };

  const submitIssue = (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeIssueWaiterId) {
      setMessage({ ok: false, text: label('Select an active waiter.', 'ንቁ አስተናጋጅ ይምረጡ።') });
      return;
    }
    runLocked('issue', () => {
      const result = issueWaiterBonos({
        date: today,
        waiterId: activeIssueWaiterId,
        lines: pendingIssueLines,
      });
      feedback(result, label('Opening float bonos issued to waiter.', 'የመነሻ ቦኖ ለአስተናጋጁ ተሰጥቷል።'));
      if (result.ok) {
        setIssueBatchLines([]);
        setIssueQtyInput('');
      }
    });
  };

  const handleAddCashRepLine = () => {
    const qty = Number(cashRepQtyInput);
    if (!cashRepValNum || cashRepValNum <= 0 || !Number.isInteger(qty) || qty <= 0) {
      setMessage({
        ok: false,
        text: label('Select a denomination and whole quantity > 0.', 'ትክክለኛ ዋጋ እና ብዛት ያስገቡ።'),
      });
      return;
    }
    setCashRepBatchLines((prev) =>
      normalizeDenominationLines([...prev, { bonoValue: cashRepValNum, quantity: qty }])
    );
    setCashRepQtyInput('');
    setMessage(null);
  };

  const submitCashReplenish = (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeCashRepWaiterId) {
      setMessage({ ok: false, text: label('Select an active waiter.', 'ንቁ አስተናጋጅ ይምረጡ።') });
      return;
    }
    const amt = cashRepCollected.trim() ? Number(cashRepCollected) : cashRepFaceValue;
    runLocked('cash_rep', () => {
      const result = replenishWaiterBonos({
        date: today,
        waiterId: activeCashRepWaiterId,
        paymentMethod: 'Cash',
        collectedAmount: amt,
        lines: pendingCashRepLines,
        notes: cashRepNotes.trim() || undefined,
      });
      feedback(
        result,
        label(
          `Cash replenishment (${formatETB(amt)}) completed and posted to revenue.`,
          `የጥሬ ገንዘብ ቦኖ ምትክ (${formatETB(amt)}) ተመዝግቦ ወደ ገቢ ገብቷል።`
        )
      );
      if (result.ok) {
        setCashRepBatchLines([]);
        setCashRepQtyInput('');
        setCashRepCollected('');
        setCashRepNotes('');
      }
    });
  };

  const handleAddTcLine = () => {
    const qty = Number(tcQtyInput);
    if (!tcValNum || tcValNum <= 0 || !Number.isInteger(qty) || qty <= 0) {
      setMessage({
        ok: false,
        text: label('Select a denomination and whole quantity > 0.', 'ትክክለኛ ዋጋ እና ብዛት ያስገቡ።'),
      });
      return;
    }
    setTcBatchLines((prev) =>
      normalizeDenominationLines([...prev, { bonoValue: tcValNum, quantity: qty }])
    );
    setTcQtyInput('');
    setMessage(null);
  };

  const submitTransferCreditReplenish = (event: React.FormEvent) => {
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
    const amt = tcCollected.trim() ? Number(tcCollected) : tcFaceValue;
    runLocked('tc_rep', () => {
      const result = replenishWaiterBonos({
        date: today,
        waiterId: activeTcWaiterId,
        paymentMethod: method,
        isCredit,
        creditParty: isCredit ? tcCreditParty.trim() : undefined,
        voucherRef: tcVoucherRef.trim() || undefined,
        collectedAmount: amt,
        lines: pendingTcLines,
        notes: tcNotes.trim() || undefined,
      });
      feedback(
        result,
        isCredit
          ? label(
              `Approved credit voucher (${formatETB(amt)}) replenished for waiter.`,
              `የተፈቀደ የዱቤ ቦኖ ምትክ (${formatETB(amt)}) ተመዝግቧል።`
            )
          : label(
              `${tcChannel} replenishment (${formatETB(amt)}) completed and posted.`,
              `በ${tcChannel} (${formatETB(amt)}) ቦኖ ምትክ ተመዝግቧል።`
            )
      );
      if (result.ok) {
        setTcBatchLines([]);
        setTcQtyInput('');
        setTcCollected('');
        setTcCreditParty('');
        setTcVoucherRef('');
        setTcNotes('');
      }
    });
  };

  const rollAvailForActiveDenom = activeRollFromWaiter?.heldMap.get(activeRollDenomValue) ?? 0;
  const rollStagedForActiveDenom =
    rollBatchLines.find((l) => l.bonoValue === activeRollDenomValue)?.quantity ?? 0;
  const rollRemainingToAdd = Math.max(0, rollAvailForActiveDenom - rollStagedForActiveDenom);

  const handleAddRollLine = () => {
    const qty = Number(rollQtyInput);
    if (!activeRollDenomValue || !Number.isInteger(qty) || qty <= 0) {
      setMessage({
        ok: false,
        text: label('Enter a valid whole rollover quantity.', 'ትክክለኛ የርክክብ ብዛት ያስገቡ።'),
      });
      return;
    }
    if (rollStagedForActiveDenom + qty > rollAvailForActiveDenom) {
      setMessage({
        ok: false,
        text: label(
          `Only ${rollRemainingToAdd} × ${activeRollDenomValue} ETB bonos remaining to roll over.`,
          `${rollRemainingToAdd} × ${activeRollDenomValue} ብር ቦኖ ብቻ ይቀራል።`
        ),
      });
      return;
    }
    setRollBatchLines((prev) =>
      normalizeDenominationLines([
        ...prev,
        { bonoValue: activeRollDenomValue, quantity: qty },
      ])
    );
    setRollQtyInput('');
    setMessage(null);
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
    runLocked('rollover', () => {
      const result = rolloverWaiterBonos({
        date: today,
        fromWaiterId: activeRollFromId,
        toWaiterId: activeRollToId,
        lines: pendingRollLines,
        notes: rollNotes.trim() || undefined,
      });
      feedback(
        result,
        label(
          'Shift closing rollover recorded with Carryover tag.',
          'የፈረቃ መጨረሻ የቦኖ ርክክብ በካሪኦቨር መለያ ተላልፏል።'
        )
      );
      if (result.ok) {
        setRollBatchLines([]);
        setRollQtyInput('');
        setRollNotes('');
      }
    });
  };

  const handleAllSold = () => {
    const next: Record<string, string> = {};
    for (const line of settleHeldLines) {
      next[String(line.bonoValue)] = '0';
    }
    setReturnedByDenom(next);
  };

  const handleMatchExpectedCash = () => {
    setCollectedCash(settlementPreview.totalExpectedCash.toFixed(2));
    setVarianceReason('');
  };

  const submitSettlement = (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeSettleWaiterId) return;

    const returnedPayload: Record<string, number> = {};
    for (const line of settleHeldLines) {
      const raw = returnedByDenom[String(line.bonoValue)] ?? '0';
      const parsed = raw.trim() === '' ? 0 : Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > line.quantity) {
        setMessage({
          ok: false,
          text: label(
            `Returned ${line.bonoValue} ETB bonos must be between 0 and ${line.quantity}.`,
            `የተመለሰው የ${line.bonoValue} ብር ቦኖ ከ 0 እስከ ${line.quantity} መሆን አለበት።`
          ),
        });
        return;
      }
      returnedPayload[String(line.bonoValue)] = parsed;
    }

    void runLocked('settle', async () => {
      const result = await settleWaiterBonos({
        date: today,
        waiterId: activeSettleWaiterId,
        returnedByDenomination: returnedPayload,
        collectedCash: Number(collectedCash || 0),
        varianceReason: varianceReason || undefined,
      });
      feedback(
        result,
        label(
          'Waiter shift settled, unused bonos returned, and cash added to daily balance.',
          'የአስተናጋጁ ሂሳብ ተዘግቷል፣ ያልተጠቀሙ ቦኖዎች ተመልሰዋል፣ ገንዘቡም ወደ ዕለታዊ ባላንስ ገብቷል።'
        )
      );
      if (result.ok) {
        const resetMap: Record<string, string> = {};
        for (const line of settleHeldLines) {
          resetMap[String(line.bonoValue)] = '0';
        }
        setReturnedByDenom(resetMap);
        setCollectedCash('');
        setVarianceReason('');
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
          en: 'Opening Float',
          am: 'መነሻ ቦኖ መስጫ',
          badge: pendingAllocations.length,
        },
        {
          id: 'cash_replenish' as CashierSubTab,
          en: 'Cash Replenish (Par Swap)',
          am: 'በጥሬ ገንዘብ ቦኖ ምትክ',
          badge: 0,
        },
        {
          id: 'waiter_summary' as CashierSubTab,
          en: 'Waiter Float Summary',
          am: 'የአስተናጋጅ ቦኖ ዝርዝር',
          badge: 0,
        },
      ];
    }
    if (section === 'settlement_rollover') {
      return [
        {
          id: 'settlement' as CashierSubTab,
          en: 'End-of-Shift Settlement',
          am: 'የፈረቃ መጨረሻ ሂሳብ መዝጊያ',
          badge: 0,
        },
        {
          id: 'rollover' as CashierSubTab,
          en: 'Shift Rollover & Carryovers',
          am: 'የፈረቃ ርክክብ እና ካሪኦቨር',
          badge: pendingCarryovers.length,
        },
        {
          id: 'waiter_summary' as CashierSubTab,
          en: 'Waiter Float Summary',
          am: 'የአስተናጋጅ ቦኖ ዝርዝር',
          badge: 0,
        },
      ];
    }
    if (section === 'transfer_credit') {
      return [
        {
          id: 'transfer_credit' as CashierSubTab,
          en: 'Transfer / Telebirr / Credit Swap',
          am: 'ትራንስፈር / ቴሌብር / ዱቤ ምትክ',
          badge: 0,
        },
        {
          id: 'waiter_summary' as CashierSubTab,
          en: 'Waiter Float Summary',
          am: 'የአስተናጋጅ ቦኖ ዝርዝር',
          badge: 0,
        },
      ];
    }
    if (section === 'all') {
      return [
        {
          id: 'opening_float' as CashierSubTab,
          en: 'Opening Float',
          am: 'መነሻ ቦኖ',
          badge: pendingAllocations.length,
        },
        {
          id: 'cash_replenish' as CashierSubTab,
          en: 'Cash Replenish',
          am: 'ጥሬ ምትክ',
          badge: 0,
        },
        {
          id: 'transfer_credit' as CashierSubTab,
          en: 'Transfer / Credit',
          am: 'ትራንስፈር / ዱቤ',
          badge: 0,
        },
        {
          id: 'settlement' as CashierSubTab,
          en: 'Settlement',
          am: 'መዝጊያ',
          badge: 0,
        },
        {
          id: 'rollover' as CashierSubTab,
          en: 'Rollover',
          am: 'ርክክብ',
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

  const exportBonoHandoversCsv = () => {
    exportToCSV(
      `bono-handovers-${today}`,
      [
        'Date',
        'Event',
        'Cashier',
        'Waiter / Outgoing',
        'Target Waiter',
        'Carryover',
        'Denominations',
        'Expected Cash (ETB)',
        'Collected Cash (ETB)',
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
        formatDenominationSummary(getEntryDenominations(e)),
        e.expectedCash ?? computeLinesFaceValue(getEntryDenominations(e)),
        e.collectedCash ?? 0,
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
              <Coins className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {label('Bono & Cash Handover (Multi-Denomination)', 'የቦኖ እና ገንዘብ ርክክብ (በተለያዩ ዋጋዎች)')}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {mode === 'owner'
                  ? label(
                      'Configure bono denominations (ETB), assign cashier float & bono stock, and track receipt.',
                      'የቦኖ ዋጋዎችን ይምረጡ ወይም ያስተካክሉ፣ ለካሸሩ መነሻ ገንዘብ እና ቦኖ ይመድቡ።'
                    )
                  : label(
                      'Switch tasks in place below — one focused action panel at a time.',
                      'ከታች ባሉት ቁልፎች አንድ የስራ ክፍል ብቻ ይምረጡ።'
                    )}
              </p>
            </div>
          </div>

          {mode === 'cashier' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={exportBonoHandoversCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {label('CSV', 'CSV')}
              </button>
            </div>
          )}
        </div>

        {mode === 'cashier' && availableSubTabs.length > 0 && (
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
        <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(260px,0.85fr)]">
          <form onSubmit={submitAllocation} className="space-y-4">
            <label className="block text-xs font-semibold text-slate-700">
              {label('Cashier (LOV)', 'ካሸር (LOV)')}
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

            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">
                  {label('Bono Value (LOV) & Quantity', 'የቦኖ ዋጋ (LOV) እና ብዛት')}
                </span>
                <span className="font-mono text-[11px] font-semibold tabular-nums text-[#D97706]">
                  {allocTotalBonos} {label('bonos', 'ቦኖዎች')} · {formatETB(allocTotalFaceValue)}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {configuredBonoValues.map((val) => {
                  const selected = allocValueChoice === String(val);
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setAllocValueChoice(String(val))}
                      aria-pressed={selected}
                      className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#D97706] bg-amber-100 text-amber-950'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {val} ETB
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setAllocValueChoice('__custom__')}
                  aria-pressed={allocValueChoice === '__custom__'}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    allocValueChoice === '__custom__'
                      ? 'border-[#D97706] bg-amber-100 text-amber-950'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {label('+ Custom ETB', '+ ሌላ ዋጋ')}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <label className="block text-xs font-semibold text-slate-700">
                  {label('Denomination (LOV)', 'የቦኖ ዋጋ (LOV)')}
                  <select
                    value={allocValueChoice}
                    onChange={(event) => setAllocValueChoice(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                  >
                    {configuredBonoValues.map((val) => (
                      <option key={val} value={String(val)}>
                        {val} ETB
                      </option>
                    ))}
                    <option value="__custom__">{label('Custom value (ETB)...', 'ሌላ ዋጋ (ብር)...')}</option>
                  </select>
                </label>

                {allocValueChoice === '__custom__' ? (
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Custom Value (ETB)', 'ልዩ የቦኖ ዋጋ (ብር)')}
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      value={allocCustomValue}
                      onChange={(event) => setAllocCustomValue(event.target.value)}
                      inputMode="decimal"
                      placeholder="e.g. 250"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                    />
                  </label>
                ) : (
                  <div className="flex flex-col justify-end">
                    <span className="text-[11px] font-semibold text-slate-600 mb-1">
                      {label('Quick Qty', 'ፈጣን ብዛት')}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {QUICK_QUANTITIES.slice(0, 4).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => setAllocQtyInput(String(q))}
                          className={`rounded-md border px-2 py-1.5 font-mono text-xs font-semibold tabular-nums cursor-pointer ${
                            allocQtyInput === String(q)
                              ? 'border-[#4D7C5B] bg-[#ECFDF5] text-[#2E5A3D]'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <label className="min-w-0 flex-1 text-xs font-semibold text-slate-700">
                    {label('Quantity', 'ብዛት')}
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={allocQtyInput}
                      onChange={(event) => setAllocQtyInput(event.target.value)}
                      inputMode="numeric"
                      placeholder="0"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleAddAllocLine}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-50 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {label('Add', 'ጨምር')}
                  </button>
                </div>
              </div>

              {allocBatchLines.length > 0 && (
                <div className="space-y-1.5 border-t border-slate-200 pt-2.5">
                  <p className="text-[11px] font-semibold text-slate-600">
                    {label('Queued denominations', 'የተመረጡ ቦኖዎች')}
                  </p>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {allocBatchLines.map((line) => (
                      <div
                        key={line.bonoValue}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {line.quantity} × {line.bonoValue} ETB = {formatETB(line.quantity * line.bonoValue)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAllocBatchLines((prev) =>
                              prev.filter((l) => l.bonoValue !== line.bonoValue)
                            )
                          }
                          aria-label={`Remove ${line.bonoValue} ETB`}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <label className="block text-xs font-semibold text-slate-700">
              {label('Starting cash float (ETB)', 'የመነሻ ጥሬ ገንዘብ (ብር)')}
              <input
                type="number"
                min="0"
                step="0.01"
                value={startingCash}
                onChange={(event) => setStartingCash(event.target.value)}
                inputMode="decimal"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-sm"
                placeholder="0.00"
              />
            </label>

            <button
              type="submit"
              disabled={cashiers.length === 0 || busyAction === 'alloc'}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#D97706] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              <ArrowUpFromLine className="h-4 w-4" aria-hidden="true" />
              {label('Confirm allocation', 'ምደባውን አረጋግጥ')}
            </button>
          </form>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                {label('Pending Cashier Acceptance', 'የካሸር ማረጋገጫ የሚጠብቁ')}
              </h3>
              <button
                type="button"
                onClick={exportBonoHandoversCsv}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="h-3 w-3" />
                {label('Export CSV', 'CSV አውርድ')}
              </button>
            </div>
            {entries
              .filter(
                (entry) =>
                  entry.eventType === 'allocation' &&
                  entry.status === 'Pending Cashier Acceptance'
              )
              .map((entry) => {
                const denoms = getEntryDenominations(entry);
                const faceValue = roundBonoAmount(
                  denoms.reduce((s, l) => s + l.quantity * l.bonoValue, 0)
                );
                return (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/40 p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">{entry.cashierName}</p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                        {denoms.length > 0 ? formatDenominationSummary(denoms) : '0 bonos'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                        {label('Bono', 'ቦኖ')}: {formatETB(faceValue)} · {label('Cash', 'ጥሬ ገንዘብ')}:{' '}
                        {formatETB(entry.startingCash ?? 0)}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-md px-2 py-1 text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                      {label('Awaiting', 'በመጠባበቅ ላይ')}
                    </span>
                  </div>
                );
              })}
            {entries.filter(
              (entry) =>
                entry.eventType === 'allocation' &&
                entry.status === 'Pending Cashier Acceptance'
            ).length === 0 && (
              <p className="rounded-lg bg-[#F8FAFC] px-3 py-4 text-xs text-slate-500">
                {label(
                  'No pending allocations. Export CSV for archived assignment records.',
                  'በመጠባበቅ ላይ ያለ ምደባ የለም። ታሪክን ለማየት CSV ያውርዱ።'
                )}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4 p-5 sm:p-6">
          {/* Pending Allocations — only inside Opening Float view */}
          {activeCashierView === 'opening_float' && pendingAllocations.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                {label('Awaiting your receipt', 'ርክክብዎን የሚጠብቁ')}
              </h3>
              {pendingAllocations.map((entry) => {
                const denoms = getEntryDenominations(entry);
                return (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5"
                  >
                    <div className="text-xs space-y-0.5">
                      <div className="font-bold text-slate-900">
                        {entry.createdBy} · {formatETB(entry.startingCash ?? 0)}{' '}
                        {label('starting cash', 'መነሻ ገንዘብ')}
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-slate-700">
                        {denoms.length > 0 ? formatDenominationSummary(denoms) : '0 bonos'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction === `accept-${entry.id}`}
                      onClick={() =>
                        runLocked(`accept-${entry.id}`, () =>
                          feedback(
                            acceptBonoAllocation(entry.id),
                            label('Receipt accepted into denomination stock.', 'ርክክቡ ወደ ስቶክ ተቀብሏል።')
                          )
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#4D7C5B] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#3B6448] disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      {label('Accept receipt', 'ርክክብ ተቀበል')}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pending Shift-to-Shift Table Carryover Tags — only inside Rollover view */}
          {activeCashierView === 'rollover' && pendingCarryovers.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-amber-800">
                {label(
                  'Pending Shift Carryover Acceptances (Unpaid Tables)',
                  'ማረጋገጫ የሚጠብቁ የፈረቃ ካሪኦቨር ቦኖዎች'
                )}
              </h3>
              {pendingCarryovers.map((entry) => {
                const denoms = getEntryDenominations(entry);
                const faceValue = computeLinesFaceValue(denoms);
                return (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50/70 p-3.5"
                  >
                    <div className="text-xs space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-amber-200/80 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-950">
                          Carryover
                        </span>
                        <span className="font-bold text-slate-900">
                          {label('From', 'ከ')}: {entry.waiterName || entry.waiterId} →{' '}
                          {label('Incoming', 'ለ')}: {entry.targetWaiterName || entry.targetWaiterId}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-slate-700">
                        {formatDenominationSummary(denoms)} ·{' '}
                        <strong className="text-slate-900">{formatETB(faceValue)}</strong>
                        {entry.notes ? ` · ${entry.notes}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction === `carry-${entry.id}`}
                      onClick={() =>
                        runLocked(`carry-${entry.id}`, () =>
                          feedback(
                            acceptCarryoverRollover(entry.id),
                            label(
                              'Carryover table bonos confirmed by incoming shift.',
                              'የተረካቢው አስተናጋጅ ካሪኦቨር ቦኖ ተረጋግጧል።'
                            )
                          )
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97706] px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      {label('Accept Carryover', 'ካሪኦቨር ተቀበል')}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* SINGLE VIEW 1A: Opening Float Issuance */}
          {activeCashierView === 'opening_float' && (
            <form
              onSubmit={submitIssue}
              className="space-y-3.5 rounded-lg border border-slate-200 p-4 sm:p-5"
            >
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ArrowUpFromLine className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                  {label('Opening Float Issuance to Waiter', 'ለአስተናጋጅ የመነሻ ቦኖ መስጫ')}
                </h3>

                <label className="block text-xs font-semibold text-slate-700">
                  {label('Waiter (LOV)', 'አስተናጋጅ (LOV)')}
                  <select
                    value={activeIssueWaiterId}
                    onChange={(event) => setIssueWaiterId(event.target.value)}
                    required
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  >
                    <option value="" disabled>
                      {label('Select waiter', 'አስተናጋጅ ይምረጡ')}
                    </option>
                    {waiterOptions.map((waiter) => (
                      <option key={waiter.id} value={waiter.id}>
                        {waiter.badgeLabel}
                        {waiter.held > 0 ? ` (${formatDenominationSummary(waiter.heldLines)})` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-2 rounded-lg border border-slate-200 bg-[#F8FAFC] p-3">
                  <div className="text-xs font-semibold text-slate-700">
                    {label('Select Bono Value (LOV)', 'የቦኖ ዋጋ ይምረጡ (LOV)')}
                  </div>
                  {availableStockDenoms.length > 0 ? (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        {availableStockDenoms.map((item) => {
                          const selected = activeIssueDenomValue === item.bonoValue;
                          return (
                            <button
                              key={item.bonoValue}
                              type="button"
                              onClick={() => setIssueDenomChoice(String(item.bonoValue))}
                              aria-pressed={selected}
                              className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums cursor-pointer ${
                                selected
                                  ? 'border-[#D97706] bg-amber-100 text-amber-950'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {item.bonoValue} ETB ({item.quantity})
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="block text-xs font-semibold text-slate-700">
                          {label('Bono Value (LOV)', 'የቦኖ ዋጋ (LOV)')}
                          <select
                            value={String(activeIssueDenomValue || '')}
                            onChange={(event) => setIssueDenomChoice(event.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                          >
                            {availableStockDenoms.map((item) => (
                              <option key={item.bonoValue} value={String(item.bonoValue)}>
                                {item.bonoValue} ETB ({item.quantity} {label('avail', 'ቀሪ')})
                              </option>
                            ))}
                          </select>
                        </label>

                        <div className="flex items-end gap-2">
                          <label className="min-w-0 flex-1 text-xs font-semibold text-slate-700">
                            {label('Qty', 'ብዛት')} ({label('max', 'ከፍተኛ')} {activeDenomRemainingToAdd})
                            <input
                              type="number"
                              min="0"
                              max={activeDenomRemainingToAdd}
                              step="1"
                              value={issueQtyInput}
                              onChange={(event) => setIssueQtyInput(event.target.value)}
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                              placeholder="0"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={handleAddIssueLine}
                            disabled={activeDenomRemainingToAdd <= 0}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-50 disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            {label('Add', 'ጨምር')}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-slate-500">
                          {label('Quick Qty:', 'ፈጣን ብዛት:')}
                        </span>
                        {QUICK_QUANTITIES.filter((q) => q <= activeDenomRemainingToAdd || q <= 20).map(
                          (q) => (
                            <button
                              key={q}
                              type="button"
                              disabled={q > activeDenomRemainingToAdd}
                              onClick={() => setIssueQtyInput(String(q))}
                              className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] font-semibold tabular-nums text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                            >
                              {q}
                            </button>
                          )
                        )}
                        {activeDenomRemainingToAdd > 0 && (
                          <button
                            type="button"
                            onClick={() => setIssueQtyInput(String(activeDenomRemainingToAdd))}
                            className="rounded-md border border-emerald-300 bg-[#ECFDF5] px-2 py-1 font-mono text-[11px] font-semibold tabular-nums text-[#2E5A3D] hover:bg-emerald-100 cursor-pointer"
                          >
                            {label('All', 'ሁሉም')} ({activeDenomRemainingToAdd})
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500">
                      {label(
                        'Accept an owner allocation first to issue bonos.',
                        'ቦኖ ለመስጠት መጀመሪያ የባለቤት ምደባን ይቀበሉ።'
                      )}
                    </p>
                  )}

                  {issueBatchLines.length > 0 && (
                    <div className="space-y-1 border-t border-slate-200 pt-2">
                      {issueBatchLines.map((line) => (
                        <div
                          key={line.bonoValue}
                          className="flex items-center justify-between rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs"
                        >
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {line.quantity} × {line.bonoValue} ETB
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setIssueBatchLines((prev) =>
                                prev.filter((l) => l.bonoValue !== line.bonoValue)
                              )
                            }
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={
                    busyAction === 'issue' ||
                    waiters.length === 0 ||
                    totalCashierStockQty <= 0 ||
                    pendingIssueLines.length === 0
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#D97706] px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  <ArrowUpFromLine className="h-4 w-4" aria-hidden="true" />
                  {label('Issue Opening Float to Waiter', 'መነሻ ቦኖ ለአስተናጋጅ ስጥ')}
                </button>
              </form>
          )}

          {/* SINGLE VIEW 1B: Cash Replenishment (Par Swap) */}
          {activeCashierView === 'cash_replenish' && (
              <form
                onSubmit={submitCashReplenish}
                className="space-y-3.5 rounded-lg border border-emerald-200 bg-[#ECFDF5]/40 p-4 sm:p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <RefreshCw className="h-4 w-4 text-[#4D7C5B]" aria-hidden="true" />
                    {label('Cash Replenishment (Par Swap)', 'በጥሬ ገንዘብ ቦኖ ምትክ (Cash Swap)')}
                  </h3>
                  <span className="font-mono text-[11px] font-bold tabular-nums text-[#2E5A3D]">
                    {formatETB(cashRepFaceValue)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  {label(
                    'Collect cash from waiter against dropped bonos and issue matching fresh plastic bonos without altering total float.',
                    'አስተናጋጁ ከሸጠው ቦኖ ጥሬ ገንዘብ ተቀብለው ተመጣጣኝ ቦኖ ይመልሱ (ጠቅላላ መነሻ ቦኖ አይቀየርም)።'
                  )}
                </p>

                <label className="block text-xs font-semibold text-slate-700">
                  {label('Waiter (LOV)', 'አስተናጋጅ (LOV)')}
                  <select
                    value={activeCashRepWaiterId}
                    onChange={(event) => setCashRepWaiterId(event.target.value)}
                    required
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  >
                    <option value="" disabled>
                      {label('Select waiter', 'አስተናጋጅ ይምረጡ')}
                    </option>
                    {waiterOptions.map((waiter) => (
                      <option key={waiter.id} value={waiter.id}>
                        {waiter.badgeLabel}
                        {waiter.held > 0 ? ` (${formatDenominationSummary(waiter.heldLines)})` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                {cashRepWaiterSummary && (
                  <div className="rounded-lg border border-emerald-200 bg-white px-3 py-2.5 text-[11px] space-y-1">
                    <div className="flex items-center justify-between font-bold text-[#2E5A3D]">
                      <span>
                        {label('Running Float Accountability Check', 'የአስተናጋጁ የቦኖ ሂሳብ ቁጥጥር')}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatETB(cashRepWaiterSummary.currentHeldValue)} {label('held', 'በእጅ')}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-slate-600">
                      <span>
                        {label('Open:', 'መነሻ:')} {formatETB(cashRepWaiterSummary.openingFloatValue)}
                      </span>
                      <span>
                        {label('Rep/Set:', 'ምትክ/መዝጊያ:')}{' '}
                        {formatETB(
                          cashRepWaiterSummary.cashReplenishedValue +
                            cashRepWaiterSummary.transferCreditReplenishedValue +
                            cashRepWaiterSummary.settledCollectedValue
                        )}
                      </span>
                      <span className="font-semibold text-slate-900 text-right">
                        {label('Acct:', 'ተጠያቂ:')} {formatETB(cashRepWaiterSummary.accountableTotalValue)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="space-y-2 rounded-lg border border-emerald-200 bg-white p-3">
                  <div className="flex flex-wrap gap-1.5">
                    {configuredBonoValues.map((val) => {
                      const selected = cashRepDenomChoice === String(val);
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setCashRepDenomChoice(String(val))}
                          className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums cursor-pointer ${
                            selected
                              ? 'border-[#4D7C5B] bg-[#ECFDF5] text-[#2E5A3D]'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {val} ETB
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      {label('Bono Value (LOV)', 'የቦኖ ዋጋ (LOV)')}
                      <select
                        value={cashRepDenomChoice}
                        onChange={(event) => setCashRepDenomChoice(event.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                      >
                        {configuredBonoValues.map((val) => (
                          <option key={val} value={String(val)}>
                            {val} ETB
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex items-end gap-2">
                      <label className="min-w-0 flex-1 text-xs font-semibold text-slate-700">
                        {label('Replenish Qty', 'የሚተካ ብዛት')}
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={cashRepQtyInput}
                          onChange={(event) => setCashRepQtyInput(event.target.value)}
                          placeholder="0"
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleAddCashRepLine}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-300 bg-[#ECFDF5] px-2.5 py-2 text-xs font-bold text-[#2E5A3D] hover:bg-emerald-100 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        {label('Add', 'ጨምር')}
                      </button>
                    </div>
                  </div>

                  {cashRepBatchLines.length > 0 && (
                    <div className="space-y-1 border-t border-slate-200 pt-2">
                      {cashRepBatchLines.map((line) => (
                        <div
                          key={line.bonoValue}
                          className="flex items-center justify-between rounded-md border border-slate-200 bg-[#F8FAFC] px-2.5 py-1 text-xs"
                        >
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {line.quantity} × {line.bonoValue} ETB = {formatETB(line.quantity * line.bonoValue)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setCashRepBatchLines((prev) =>
                                prev.filter((l) => l.bonoValue !== line.bonoValue)
                              )
                            }
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Cash Collected (ETB)', 'የተሰበሰበ ጥሬ ገንዘብ (ብር)')}
                    <div className="mt-1 flex gap-1.5">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={cashRepCollected}
                        onChange={(event) => setCashRepCollected(event.target.value)}
                        placeholder={cashRepFaceValue > 0 ? cashRepFaceValue.toFixed(2) : '0.00'}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                      />
                      {cashRepFaceValue > 0 && (
                        <button
                          type="button"
                          onClick={() => setCashRepCollected(cashRepFaceValue.toFixed(2))}
                          className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          {label('Match', 'እኩል')}
                        </button>
                      )}
                    </div>
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Note (Optional)', 'ማስታወሻ (አማራጭ)')}
                    <input
                      type="text"
                      value={cashRepNotes}
                      onChange={(event) => setCashRepNotes(event.target.value)}
                      placeholder={label('e.g., Mid-shift swap', 'ለምሳሌ፡ የእኩለ ቀን ምትክ')}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={
                    busyAction === 'cash_rep' ||
                    waiters.length === 0 ||
                    pendingCashRepLines.length === 0
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#4D7C5B] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#3B6448] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  {label('Accept Cash & Replenish Bonos', 'ጥሬ ገንዘብ ተቀብለህ ቦኖ ስጥ')}
                </button>
              </form>
          )}

          {/* SINGLE VIEW 2: Bank Transfer / Telebirr / Approved Credit Voucher Replenishment */}
          {activeCashierView === 'transfer_credit' && (
            <form
              onSubmit={submitTransferCreditReplenish}
              className="space-y-4 rounded-xl border border-amber-200 bg-amber-50/35 p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-slate-900">
                    {label(
                      'Bank Transfer / Telebirr / Approved Credit Voucher Replenishment',
                      'በባንክ ትራንስፈር / ቴሌብር / የተፈቀደ የዱቤ ቫውቸር ቦኖ ምትክ'
                    )}
                  </h3>
                </div>
                <span className="font-mono text-xs font-bold tabular-nums text-[#D97706]">
                  {formatETB(tcFaceValue)}
                </span>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  {label('Waiter (LOV)', 'አስተናጋጅ (LOV)')}
                  <select
                    value={activeTcWaiterId}
                    onChange={(event) => setTcWaiterId(event.target.value)}
                    required
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  >
                    <option value="" disabled>
                      {label('Select waiter', 'አስተናጋጅ ይምረጡ')}
                    </option>
                    {waiterOptions.map((waiter) => (
                      <option key={waiter.id} value={waiter.id}>
                        {waiter.badgeLabel}
                        {waiter.held > 0 ? ` (${formatDenominationSummary(waiter.heldLines)})` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {label('Settlement Channel', 'የክፍያ / የቫውቸር መንገድ')}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        'Bank Transfer',
                        'Telebirr',
                        'CBE Birr',
                        'Approved Credit Voucher',
                      ] as const
                    ).map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => setTcChannel(ch)}
                        className={`rounded-lg border px-2.5 py-2 text-xs font-bold cursor-pointer transition-colors ${
                          tcChannel === ch
                            ? 'border-[#D97706] bg-[#D97706] text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-amber-50'
                        }`}
                      >
                        {ch}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {tcWaiterSummary && (
                <div className="rounded-lg border border-amber-200 bg-white px-3 py-2.5 text-[11px] space-y-1">
                  <div className="flex items-center justify-between font-bold text-amber-950">
                    <span>
                      {label('Running Float Accountability Check', 'የአስተናጋጁ የቦኖ ሂሳብ ቁጥጥር')}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatETB(tcWaiterSummary.currentHeldValue)} {label('held', 'በእጅ')}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-slate-600">
                    <span>
                      {label('Open:', 'መነሻ:')} {formatETB(tcWaiterSummary.openingFloatValue)}
                    </span>
                    <span>
                      {label('Rep/Set:', 'ምትክ/መዝጊያ:')}{' '}
                      {formatETB(
                        tcWaiterSummary.cashReplenishedValue +
                          tcWaiterSummary.transferCreditReplenishedValue +
                          tcWaiterSummary.settledCollectedValue
                      )}
                    </span>
                    <span className="font-semibold text-slate-900 text-right">
                      {label('Acct:', 'ተጠያቂ:')} {formatETB(tcWaiterSummary.accountableTotalValue)}
                    </span>
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                {tcChannel === 'Approved Credit Voucher' && (
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Approved Credit Party / Company (Required)', 'የተፈቀደ የዱቤ ደንበኛ / ድርጅት (ግዴታ)')}
                    <input
                      type="text"
                      required
                      value={tcCreditParty}
                      onChange={(event) => setTcCreditParty(event.target.value)}
                      placeholder={label('e.g., Sidama Development Corp', 'ለምሳሌ፡ ሲዳማ ልማት ቢሮ')}
                      className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>
                )}
                <label className="block text-xs font-semibold text-slate-700">
                  {label('Transfer / Voucher Ref #', 'የትራንስፈር / ቫውቸር ቁጥር')}
                  <input
                    type="text"
                    value={tcVoucherRef}
                    onChange={(event) => setTcVoucherRef(event.target.value)}
                    placeholder={label('e.g., FT2603... or VCH-102', 'ለምሳሌ፡ FT2603...')}
                    className={`mt-1 w-full rounded-lg border bg-white px-3 py-2 font-mono text-sm ${
                      tcDuplicateRef.duplicate ? 'border-rose-500 bg-rose-50 text-rose-900' : 'border-slate-300'
                    }`}
                  />
                  {tcDuplicateRef.duplicate && (
                    <span className="mt-1 flex items-center gap-1 text-[11px] font-bold text-rose-700">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      {label(
                        `Duplicate Ref Blocked: already used in ${tcDuplicateRef.existingSource}`,
                        `ተደጋጋሚ ማጣቀሻ ቁጥር ተከልክሏል፦ ${tcDuplicateRef.existingSource}`
                      )}
                    </span>
                  )}
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  {label('Notes (Optional)', 'ማስታወሻ (አማራጭ)')}
                  <input
                    type="text"
                    value={tcNotes}
                    onChange={(event) => setTcNotes(event.target.value)}
                    placeholder={label('Table or shift reference', 'የጠረጴዛ ወይም የፈረቃ ማስታወሻ')}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <div className="space-y-2 rounded-lg border border-amber-200 bg-white p-3">
                <div className="flex flex-wrap gap-1.5">
                  {configuredBonoValues.map((val) => {
                    const selected = tcDenomChoice === String(val);
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setTcDenomChoice(String(val))}
                        className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums cursor-pointer ${
                          selected
                            ? 'border-[#D97706] bg-amber-100 text-amber-950'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {val} ETB
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Bono Value (LOV)', 'የቦኖ ዋጋ (LOV)')}
                    <select
                      value={tcDenomChoice}
                      onChange={(event) => setTcDenomChoice(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                    >
                      {configuredBonoValues.map((val) => (
                        <option key={val} value={String(val)}>
                          {val} ETB
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex items-end gap-2">
                    <label className="min-w-0 flex-1 text-xs font-semibold text-slate-700">
                      {label('Qty', 'ብዛት')}
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={tcQtyInput}
                        onChange={(event) => setTcQtyInput(event.target.value)}
                        placeholder="0"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handleAddTcLine}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      {label('Add', 'ጨምር')}
                    </button>
                  </div>
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Transfer / Voucher Amount (ETB)', 'የተረጋገጠ መጠን (ብር)')}
                    <div className="mt-1 flex gap-1.5">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={tcCollected}
                        onChange={(event) => setTcCollected(event.target.value)}
                        placeholder={tcFaceValue > 0 ? tcFaceValue.toFixed(2) : '0.00'}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                      />
                      {tcFaceValue > 0 && (
                        <button
                          type="button"
                          onClick={() => setTcCollected(tcFaceValue.toFixed(2))}
                          className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          {label('Match', 'እኩል')}
                        </button>
                      )}
                    </div>
                  </label>
                </div>

                {tcBatchLines.length > 0 && (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 border-t border-slate-200 pt-2">
                    {tcBatchLines.map((line) => (
                      <div
                        key={line.bonoValue}
                        className="flex items-center justify-between rounded-md border border-slate-200 bg-[#F8FAFC] px-2.5 py-1 text-xs"
                      >
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {line.quantity} × {line.bonoValue} ETB = {formatETB(line.quantity * line.bonoValue)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setTcBatchLines((prev) =>
                              prev.filter((l) => l.bonoValue !== line.bonoValue)
                            )
                          }
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={
                  busyAction === 'tc_rep' ||
                  waiters.length === 0 ||
                  pendingTcLines.length === 0 ||
                  tcDuplicateRef.duplicate
                }
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#D97706] px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              >
                <CreditCard className="h-4 w-4" aria-hidden="true" />
                {tcChannel === 'Approved Credit Voucher'
                  ? label('Record Approved Credit & Replenish Bonos', 'የተፈቀደ ዱቤ መዝግብ እና ቦኖ ስጥ')
                  : label(`Verify ${tcChannel} & Replenish Bonos`, `${tcChannel} አረጋግጥ እና ቦኖ ስጥ`)}
              </button>
            </form>
          )}

          {/* SINGLE VIEW 3A: End-of-Shift Settlement */}
          {activeCashierView === 'settlement' && (
              <form
                onSubmit={submitSettlement}
                className="space-y-3.5 rounded-lg border border-slate-200 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <RotateCcw className="h-4 w-4 text-[#4D7C5B]" aria-hidden="true" />
                    {label('End-of-shift settlement', 'የፈረቃ መጨረሻ ሂሳብ መዝጊያ')}
                  </h3>
                  {settleHeldLines.length > 0 && (
                    <button
                      type="button"
                      onClick={handleAllSold}
                      className="rounded-md border border-emerald-300 bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-bold text-[#2E5A3D] hover:bg-emerald-100 cursor-pointer"
                    >
                      {label('All Sold / 0 Returned', 'ሁሉም ተሽጧል / 0 ተመላሽ')}
                    </button>
                  )}
                </div>

                <label className="block text-xs font-semibold text-slate-700">
                  {label('Waiter (LOV)', 'አስተናጋጅ (LOV)')}
                  <select
                    value={activeSettleWaiterId}
                    onChange={(event) => setSettleWaiterId(event.target.value)}
                    required
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  >
                    <option value="" disabled>
                      {label('Select waiter', 'አስተናጋጅ ይምረጡ')}
                    </option>
                    {waiterOptions
                      .filter((waiter) => waiter.held > 0)
                      .map((waiter) => (
                        <option key={waiter.id} value={waiter.id}>
                          {waiter.name} · {formatDenominationSummary(waiter.heldLines)}
                        </option>
                      ))}
                    {waiterOptions
                      .filter((waiter) => waiter.held <= 0)
                      .map((waiter) => (
                        <option key={waiter.id} value={waiter.id} disabled>
                          {waiter.name} · 0 {label('held', 'በእጅ')}
                        </option>
                      ))}
                  </select>
                </label>

                {settleHeldLines.length > 0 ? (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-[#F8FAFC] text-[11px] font-bold text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2">{label('Value', 'ዋጋ')}</th>
                          <th className="px-2 py-2 text-right">{label('Held', 'በእጅ')}</th>
                          <th className="px-2 py-2 text-right">{label('Returned', 'የተመለሰ')}</th>
                          <th className="px-2 py-2 text-right">{label('Used', 'የተሸጠ')}</th>
                          <th className="px-2.5 py-2 text-right">{label('Expected', 'የሚጠበቅ')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        {settlementPreview.rows.map((row) => (
                          <tr key={row.bonoValue} className="bg-white">
                            <td className="px-2.5 py-2 font-bold text-slate-900">
                              {row.bonoValue} ETB
                            </td>
                            <td className="px-2 py-2 text-right text-slate-700">{row.issued}</td>
                            <td className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                min="0"
                                max={row.issued}
                                step="1"
                                value={row.rawReturned}
                                onChange={(event) =>
                                  setReturnedByDenom((prev) => ({
                                    ...prev,
                                    [String(row.bonoValue)]: event.target.value,
                                  }))
                                }
                                aria-label={`Returned ${row.bonoValue} ETB bonos`}
                                className={`w-16 rounded-md border px-2 py-1 text-right font-mono text-xs ${
                                  row.invalid
                                    ? 'border-rose-500 bg-rose-50 text-rose-900'
                                    : 'border-slate-300 bg-white text-slate-900'
                                }`}
                              />
                            </td>
                            <td className="px-2 py-2 text-right font-semibold text-slate-900">
                              {row.usedBonos}
                            </td>
                            <td className="px-2.5 py-2 text-right font-bold text-slate-900">
                              {formatETB(row.expectedCash)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="rounded-lg bg-[#F8FAFC] px-3 py-4 text-xs text-slate-500">
                    {label(
                      'No active bonos held by the selected waiter.',
                      'የተመረጠው አስተናጋጅ በእጁ ቦኖ የለውም።'
                    )}
                  </p>
                )}

                {settlementPreview.hasValidationError && (
                  <p className="text-xs font-semibold text-rose-700">
                    {label(
                      'Returned unused quantity must be a whole number and cannot exceed held quantity.',
                      'የተመለሰው ብዛት ሙሉ ቁጥር እና በእጅ ካለው ብዛት መብለጥ የለበትም።'
                    )}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2 rounded-lg bg-[#F8FAFC] p-3 text-[11px] sm:grid-cols-4">
                  <div>
                    <div className="text-slate-500">{label('Held', 'በእጅ')}</div>
                    <div className="mt-0.5 font-mono font-bold tabular-nums text-slate-900">
                      {settlementPreview.totalIssued}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{label('Returned', 'ተመላሽ')}</div>
                    <div className="mt-0.5 font-mono font-bold tabular-nums text-slate-900">
                      {settlementPreview.totalReturned}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{label('Used', 'የተሸጠ')}</div>
                    <div className="mt-0.5 font-mono font-bold tabular-nums text-slate-900">
                      {settlementPreview.totalUsed}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{label('Total Expected', 'ጠቅላላ የሚጠበቅ')}</div>
                    <div className="mt-0.5 font-mono font-bold tabular-nums text-slate-950">
                      {formatETB(settlementPreview.totalExpectedCash)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Actual Collected Cash (ETB)', 'የተሰበሰበ ትክክለኛ ገንዘብ (ብር)')}
                    <div className="mt-1.5 flex gap-2">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        value={collectedCash}
                        onChange={(event) => setCollectedCash(event.target.value)}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                        placeholder="0.00"
                      />
                      {settleHeldLines.length > 0 && (
                        <button
                          type="button"
                          onClick={handleMatchExpectedCash}
                          className="shrink-0 rounded-lg border border-slate-300 bg-[#F8FAFC] px-2.5 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          {label('Match', 'እኩል አድርግ')}
                        </button>
                      )}
                    </div>
                  </label>

                  <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-right">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {label('Variance', 'ልዩነት')}
                    </div>
                    <div
                      className={`font-mono text-sm font-bold tabular-nums ${
                        settlementPreview.variance === null || settlementPreview.variance === 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {settlementPreview.variance === null
                        ? '—'
                        : formatETB(settlementPreview.variance)}
                    </div>
                  </div>
                </div>

                {settlementPreview.variance !== null && settlementPreview.variance !== 0 && (
                  <fieldset className="space-y-2 rounded-lg border border-rose-200 bg-rose-50/50 p-3">
                    <legend className="px-1 text-xs font-bold text-rose-900">
                      {label('Variance reason (required LOV)', 'የልዩነት ምክንያት (ግዴታ LOV)')}
                    </legend>
                    <div className="flex flex-wrap gap-1.5">
                      {VARIANCE_REASONS.map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          onClick={() => setVarianceReason(reason)}
                          aria-pressed={varianceReason === reason}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                            varianceReason === reason
                              ? 'border-[#D97706] bg-amber-100 text-amber-950'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {reason}
                        </button>
                      ))}
                    </div>
                    <select
                      required
                      value={varianceReason}
                      onChange={(event) =>
                        setVarianceReason(event.target.value as BonoVarianceReason | '')
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="">{label('Select a reason', 'ምክንያት ይምረጡ')}</option>
                      {VARIANCE_REASONS.map((reason) => (
                        <option key={reason} value={reason}>
                          {reason}
                        </option>
                      ))}
                    </select>
                  </fieldset>
                )}

                <button
                  type="submit"
                  disabled={
                    busyAction === 'settle' ||
                    !activeSettleWaiter ||
                    settleHeldLines.length === 0 ||
                    settlementPreview.hasValidationError ||
                    !settlementPreview.validCollected ||
                    (settlementPreview.variance !== 0 && !varianceReason)
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#4D7C5B] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#3B6448] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
                  {label('Settle & Accept', 'ሂሳብ ዝጋ እና ተቀበል')}
                </button>
              </form>
          )}

          {/* SINGLE VIEW 3B: Shift Closing Rollover */}
          {activeCashierView === 'rollover' && (
              <form
                onSubmit={submitRollover}
                className="space-y-3.5 rounded-lg border border-amber-200 bg-amber-50/35 p-4 sm:p-5"
              >
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ArrowRightLeft className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                  {label(
                    'Shift Closing Rollover (Outgoing → Incoming Waiter)',
                    'የፈረቃ መጨረሻ የቦኖ ርክክብ (ከሚወጣ → ለሚገባ አስተናጋጅ)'
                  )}
                </h3>
                <p className="text-[11px] text-slate-600">
                  {label(
                    'Transfer held bonos cleanly for open/unpaid customer tables when shifts change.',
                    'ፈረቃ ሲቀየር ያልተከፈሉ ጠረጴዛዎች ቦኖን በተመሳሳይ ዋጋ ለሚተካው አስተናጋጅ ያስተላልፉ።'
                  )}
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Outgoing Waiter (LOV)', 'የሚወጣ አስተናጋጅ (LOV)')}
                    <select
                      value={activeRollFromId}
                      onChange={(event) => setRollFromWaiterId(event.target.value)}
                      required
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                    >
                      {waiterOptions.map((waiter) => (
                        <option key={waiter.id} value={waiter.id} disabled={waiter.held <= 0}>
                          {waiter.name} ({waiter.held > 0 ? formatDenominationSummary(waiter.heldLines) : '0'})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-xs font-semibold text-slate-700">
                    {label('Incoming Waiter (LOV)', 'የሚገባ አስተናጋጅ (LOV)')}
                    <select
                      value={activeRollToId}
                      onChange={(event) => setRollToWaiterId(event.target.value)}
                      required
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                    >
                      {waiters
                        .filter((w) => w.id !== activeRollFromId)
                        .map((waiter) => (
                          <option key={waiter.id} value={waiter.id}>
                            {waiter.badgeLabel}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>

                {rollHeldLines.length > 0 ? (
                  <div className="space-y-2 rounded-lg border border-amber-200 bg-white p-3">
                    <div className="flex flex-wrap gap-1.5">
                      {rollHeldLines.map((line) => (
                        <button
                          key={line.bonoValue}
                          type="button"
                          onClick={() => setRollDenomChoice(String(line.bonoValue))}
                          className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums cursor-pointer ${
                            activeRollDenomValue === line.bonoValue
                              ? 'border-[#D97706] bg-amber-100 text-amber-950'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {line.bonoValue} ETB ({line.quantity})
                        </button>
                      ))}
                    </div>

                    <div className="flex items-end gap-2">
                      <label className="min-w-0 flex-1 text-xs font-semibold text-slate-700">
                        {label('Rollover Qty', 'የርክክብ ብዛት')} ({label('max', 'ከፍተኛ')} {rollRemainingToAdd})
                        <input
                          type="number"
                          min="0"
                          max={rollRemainingToAdd}
                          step="1"
                          value={rollQtyInput}
                          onChange={(event) => setRollQtyInput(event.target.value)}
                          placeholder="0"
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleAddRollLine}
                        disabled={rollRemainingToAdd <= 0}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-40 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        {label('Add', 'ጨምር')}
                      </button>
                    </div>

                    {rollBatchLines.length > 0 && (
                      <div className="space-y-1 border-t border-slate-200 pt-2">
                        {rollBatchLines.map((line) => (
                          <div
                            key={line.bonoValue}
                            className="flex items-center justify-between rounded-md border border-slate-200 bg-[#F8FAFC] px-2.5 py-1 text-xs"
                          >
                            <span className="font-mono font-semibold tabular-nums text-slate-900">
                              {line.quantity} × {line.bonoValue} ETB
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setRollBatchLines((prev) =>
                                  prev.filter((l) => l.bonoValue !== line.bonoValue)
                                )
                              }
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="rounded-lg bg-white px-3 py-4 text-xs text-slate-500 border border-amber-100">
                    {label(
                      'No waiters currently hold bonos eligible for rollover.',
                      'ለርክክብ የሚተላለፍ ቦኖ በአስተናጋጅ እጅ የለም።'
                    )}
                  </p>
                )}

                <input
                  type="text"
                  value={rollNotes}
                  onChange={(event) => setRollNotes(event.target.value)}
                  placeholder={label('Open table / handover note', 'ያልተዘጋ ጠረጴዛ / ማስታወሻ')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />

                <button
                  type="submit"
                  disabled={
                    busyAction === 'rollover' ||
                    !activeRollFromId ||
                    !activeRollToId ||
                    pendingRollLines.length === 0
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#D97706] px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
                  {label('Execute Shift Rollover', 'የፈረቃ ርክክብ አከናውን')}
                </button>
              </form>
          )}

          {/* SINGLE VIEW 4: Live Waiter Float Accountability Summary & Stock Breakdown */}
          {activeCashierView === 'waiter_summary' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-[#ECFDF5] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs font-semibold text-[#2E5A3D]">
                    <Coins className="h-4 w-4 text-[#4D7C5B]" aria-hidden="true" />
                    {label('Cashier Bono Stock by Value', 'የካሸር ቦኖ ክምችት በዋጋ')}
                  </span>
                  <span className="font-mono text-xs font-bold tabular-nums text-[#2E5A3D]">
                    {totalCashierStockQty} {label('pcs', 'ቁጥር')} · {formatETB(totalCashierStockValue)}
                  </span>
                </div>
                {availableStockDenoms.length > 0 ? (
                  <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                    {availableStockDenoms.map((item) => (
                      <div
                        key={item.bonoValue}
                        className="rounded-md border border-emerald-200 bg-white px-2.5 py-2"
                      >
                        <div className="font-mono text-[11px] font-semibold text-slate-500">
                          {item.bonoValue} ETB
                        </div>
                        <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900">
                          {item.quantity}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-600">
                    {label('No bonos currently in stock.', 'በአሁኑ ጊዜ ምንም ቦኖ የለም።')}
                  </p>
                )}
              </div>

              <div className="overflow-hidden rounded-lg border border-slate-200">
                <div className="border-b border-slate-200 bg-[#F8FAFC] px-4 py-2.5 text-xs font-bold text-slate-800 flex items-center justify-between">
                  <span>
                    {label(
                      "Today's Waiter Float Accountability Summary",
                      'የዛሬ የአስተናጋጆች ቦኖ ተጠያቂነት ማጠቃለያ'
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={exportBonoHandoversCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    {label('Export Bono Log (CSV)', 'የቦኖ ታሪክ አውርድ (CSV)')}
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#F8FAFC] text-[11px] font-semibold text-slate-600 uppercase">
                        <th className="px-3.5 py-2">{label('Waiter', 'አስተናጋጅ')}</th>
                        <th className="px-3 py-2 text-right">{label('Opening', 'መነሻ')}</th>
                        <th className="px-3 py-2 text-right">{label('Cash Rep.', 'ጥሬ ምትክ')}</th>
                        <th className="px-3 py-2 text-right">{label('Transfer/Credit', 'ትራንስፈር/ዱቤ')}</th>
                        <th className="px-3 py-2 text-right">{label('Roll In/Out', 'ርክክብ')}</th>
                        <th className="px-3 py-2 text-right">{label('Held Now', 'አሁን በእጅ')}</th>
                        <th className="px-3.5 py-2 text-right">{label('Settled Cash', 'የተዘጋ ገንዘብ')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {waiterSummaries.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-4 text-center font-sans text-slate-500">
                            {label('No active waiters registered.', 'ምንም ንቁ አስተናጋጅ አልተመዘገበም።')}
                          </td>
                        </tr>
                      ) : (
                        waiterSummaries.map((ws) => (
                          <tr key={ws.waiterId} className="hover:bg-amber-50/40">
                            <td className="px-3.5 py-2 font-sans font-bold text-slate-900">
                              {ws.waiterName}
                            </td>
                            <td className="px-3 py-2 text-right">{formatETB(ws.openingFloatValue)}</td>
                            <td className="px-3 py-2 text-right text-[#2E5A3D] font-semibold">
                              {formatETB(ws.cashReplenishedValue)}
                            </td>
                            <td className="px-3 py-2 text-right text-[#D97706] font-semibold">
                              {formatETB(ws.transferCreditReplenishedValue)}
                            </td>
                            <td className="px-3 py-2 text-right text-slate-600">
                              +{formatETB(ws.rolledInValue, false)} / -{formatETB(ws.rolledOutValue, false)}
                            </td>
                            <td className="px-3 py-2 text-right font-bold text-slate-900">
                              {formatETB(ws.currentHeldValue)}
                            </td>
                            <td className="px-3.5 py-2 text-right font-bold text-[#2E5A3D]">
                              {formatETB(ws.settledCollectedValue)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
