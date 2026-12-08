import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  FileCheck2,
  Lock,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { computeWaiterHeldCashFloat, roundBonoAmount } from '../../utils/bonoUtils';
import { formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import { resolveWaitersWithoutSystemAccess } from '../../utils/staffHelpers';

export const WaiterFloatReturnModal: React.FC = () => {
  const {
    activeUser,
    db,
    language,
    isDateLocked,
    waiterFloatReturnOpen,
    setWaiterFloatReturnOpen,
    setWaiterFloatToast,
    setActiveTaskId,
    settleWaiterBonos,
  } = useHotel();

  const today = getTodayISO();
  const todayLocked = isDateLocked(today);

  const [selectedWaiterId, setSelectedWaiterId] = useState('');
  const [actualReturnedCash, setActualReturnedCash] = useState('');
  const [remarks, setRemarks] = useState('');
  const [signatureConfirmed, setSignatureConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submitLockRef = useRef(false);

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

  const pendingNonSystemWaiters = useMemo(() => {
    const entries = db.bonoHandoverEntries ?? [];
    return resolveWaitersWithoutSystemAccess(db.employees, db.users)
      .map((waiter) => ({
        ...waiter,
        heldCash: computeWaiterHeldCashFloat(entries, isMyCashierEntry, waiter.id),
      }))
      .filter((waiter) => waiter.heldCash > 0);
  }, [db.bonoHandoverEntries, db.employees, db.users, isMyCashierEntry]);

  const selectedWaiter = useMemo(() => {
    if (pendingNonSystemWaiters.length === 0) return undefined;
    return (
      pendingNonSystemWaiters.find((w) => w.id === selectedWaiterId) ??
      pendingNonSystemWaiters[0]
    );
  }, [pendingNonSystemWaiters, selectedWaiterId]);

  const activeWaiterId = selectedWaiter?.id ?? '';
  const openingFloat = selectedWaiter?.heldCash ?? 0;

  useEffect(() => {
    if (!waiterFloatReturnOpen) return;
    setErrorMsg(null);
    setActualReturnedCash('');
    setRemarks('');
    setSignatureConfirmed(false);
  }, [waiterFloatReturnOpen, activeWaiterId]);

  useEffect(() => {
    if (!waiterFloatReturnOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        setWaiterFloatReturnOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [waiterFloatReturnOpen, submitting, setWaiterFloatReturnOpen]);

  const parsedActual = useMemo(() => {
    const trimmed = actualReturnedCash.trim();
    if (trimmed === '') return null;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    return roundBonoAmount(num);
  }, [actualReturnedCash]);

  const variance = useMemo(() => {
    if (parsedActual === null) return null;
    return roundBonoAmount(parsedActual - openingFloat);
  }, [parsedActual, openingFloat]);

  const hasVariance = variance !== null && Math.abs(variance) >= 0.01;

  if (!waiterFloatReturnOpen || activeUser.role !== 'cashier') {
    return null;
  }

  const label = (en: string, am: string) => (language === 'am' ? am : en);

  const handleClose = () => {
    if (submitting) return;
    setWaiterFloatReturnOpen(false);
  };

  const handleMatchOpeningFloat = () => {
    setActualReturnedCash(openingFloat.toFixed(2));
    setErrorMsg(null);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitLockRef.current || submitting || !selectedWaiter || todayLocked) return;
    setErrorMsg(null);

    if (parsedActual === null) {
      setErrorMsg(
        label(
          'Enter a valid non-negative Actual Returned Cash amount (ETB).',
          'ትክክለኛ የተቆጠረ ተመላሽ ካሽ መጠን (ብር) ያስገቡ።'
        )
      );
      return;
    }

    if (hasVariance && !remarks.trim()) {
      setErrorMsg(
        label(
          'Remarks / explanation is required whenever Actual Returned Cash differs from Opening Float.',
          'በመነሻ ካሽ እና በተመላሽ ካሽ መካከል ልዩነት ስላለ የምክንያት ማብራሪያ (Remarks) መጻፍ ግዴታ ነው።'
        )
      );
      return;
    }

    if (!signatureConfirmed) {
      setErrorMsg(
        label(
          'Confirm that the waiter signed the physical paper handover file.',
          'አስተናጋጁ በወረቀት ፋይል ላይ መፈረሙን ያረጋግጡ።'
        )
      );
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const result = await settleWaiterBonos({
        date: today,
        waiterId: selectedWaiter.id,
        collectedCash: parsedActual,
        varianceReason: !hasVariance
          ? undefined
          : variance! < 0
          ? 'Shortage'
          : 'Over',
        remarks: remarks.trim() || undefined,
        signatureConfirmed: true,
      });

      if (!result.ok) {
        setErrorMsg(
          result.error ||
            label('Could not complete waiter float return.', 'የአስተናጋጅ ካሽ መመለሻ አልተሳካም።')
        );
        return;
      }

      setWaiterFloatToast({
        ok: true,
        text: label(
          `Settled Opening Float for ${selectedWaiter.name}: returned ${formatETB(parsedActual)} added to Cashier Cash Pool.`,
          `ለ ${selectedWaiter.name} የመነሻ ካሽ ርክክብ ተዘግቷል፦ ${formatETB(parsedActual)} ወደ ካሸር ካሽ ባላንስ ተደምሯል።`
        ),
      });
      setActualReturnedCash('');
      setRemarks('');
      setSignatureConfirmed(false);
      setSelectedWaiterId('');
      setWaiterFloatReturnOpen(false);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1.5px] p-3 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="waiter-float-return-title"
      data-testid="waiter-float-return-modal"
    >
      <div className="w-full max-w-lg rounded-2xl border border-amber-200 bg-white shadow-2xl overflow-hidden">
        <div className="h-1 w-full bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#4D7C5B]" />

        <div className="flex items-start justify-between gap-3 border-b border-amber-100 px-5 py-4">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-[#D97706]">
              <Banknote className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="waiter-float-return-title"
                className="text-base font-bold text-slate-900"
              >
                {label('Waiter Float Return', 'የአስተናጋጅ መነሻ ካሽ መመለሻ (Float Return)')}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {label(
                  'Return signed opening working cash float only (no sales revenue).',
                  'የሽያጭ ገንዘብ ሳይሆን የተሰጠውን መስሪያ መነሻ ገንዘብ (Float) ብቻ መዝጋት።'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            aria-label={label('Close modal', 'ዝጋ')}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {todayLocked && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950">
              <Lock className="h-4 w-4 text-[#D97706] shrink-0" />
              <span>
                {label(
                  `Day ${today} is locked. Owner/Manager must unlock before posting settlements.`,
                  `የዛሬ ቀን (${today}) ተቆልፏል። ባለቤት / ሥራ አስኪያጅ መክፈት አለባቸው።`
                )}
              </span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-900"
            >
              <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {pendingNonSystemWaiters.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-6 text-center space-y-3">
              <CheckCircle2 className="h-8 w-8 text-[#4D7C5B] mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">
                  {label(
                    'No pending floats for waiters without system access',
                    'ያልተመለሰ መነሻ ካሽ ያለበት የሲስተም መግቢያ የሌለው አስተናጋጅ የለም'
                  )}
                </p>
                <p className="text-xs text-slate-600">
                  {label(
                    'Only HR-registered waiters without an active system login who currently hold an issued Opening Float appear here.',
                    'የሲስተም መግቢያ የሌላቸውና የተሰጣቸውን መነሻ ገንዘብ ገና ያልመለሱ አስተናጋጆች ብቻ እዚህ ይታያሉ።'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTaskId('issue_cash');
                    setWaiterFloatReturnOpen(false);
                  }}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100 cursor-pointer"
                >
                  {label('Go to Issue Working Cash', 'ወደ መነሻ ካሽ መስጫ ሂድ')}
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {label('Close', 'ዝጋ')}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Waiter LOV (Strictly Non-System-Access Waiters with Open Float) */}
              <label className="block text-xs font-semibold text-slate-700">
                {label(
                  'Waiter Without System Access (LOV) *',
                  'የሲስተም አክሰስ የሌለው አስተናጋጅ ይምረጡ (LOV) *'
                )}
                <select
                  value={activeWaiterId}
                  onChange={(e) => setSelectedWaiterId(e.target.value)}
                  required
                  disabled={submitting}
                  data-testid="float-return-waiter-select"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-[#D97706] focus:outline-none focus:ring-2 focus:ring-amber-200"
                >
                  {pendingNonSystemWaiters.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.badgeLabel} — {label('Opening Float', 'መነሻ ካሽ')}: {formatETB(w.heldCash)}
                    </option>
                  ))}
                </select>
              </label>

              {/* Opening Float (Read-Only Signed Paper File Value) */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-semibold text-amber-950">
                    {label(
                      'Opening Float (Signed on Paper File)',
                      'በፋይል ፈርሞ የተቀበለው መስሪያ ገንዘብ (Opening Float)'
                    )}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {selectedWaiter?.name}
                  </div>
                </div>
                <div
                  data-testid="float-return-opening-amount"
                  className="font-mono text-lg font-bold text-[#D97706] tabular-nums"
                >
                  {formatETB(openingFloat)}
                </div>
              </div>

              {/* Actual Returned Cash (Counted in Hand) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="actual-returned-cash-input"
                    className="text-xs font-semibold text-slate-700"
                  >
                    {label(
                      'Actual Returned Cash Counted in Hand (ETB) *',
                      'በእጅ የተቆጠረው ተመላሽ ካሽ (Actual Returned Cash) *'
                    )}
                  </label>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleMatchOpeningFloat}
                    className="rounded-md border border-emerald-300 bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-bold text-[#2E5A3D] hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                  >
                    {label('Match Opening Float', 'ሙሉውን ሙላ')}
                  </button>
                </div>
                <input
                  id="actual-returned-cash-input"
                  data-testid="float-return-actual-input"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  disabled={submitting}
                  inputMode="decimal"
                  value={actualReturnedCash}
                  onChange={(e) => {
                    setActualReturnedCash(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder={openingFloat.toFixed(2)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-base font-bold text-slate-900 tabular-nums focus:border-[#D97706] focus:outline-none focus:ring-2 focus:ring-amber-200"
                />
              </div>

              {/* Live Variance Indicator (Actual - Opening Float) */}
              <div
                data-testid="float-return-variance-box"
                className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${
                  variance === null
                    ? 'border-slate-200 bg-[#F8FAFC] text-slate-700'
                    : !hasVariance
                    ? 'border-emerald-200 bg-[#ECFDF5] text-emerald-950'
                    : variance! < 0
                    ? 'border-rose-200 bg-rose-50 text-rose-950'
                    : 'border-amber-300 bg-amber-50 text-amber-950'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold">
                  {variance === null ? (
                    <Banknote className="h-4 w-4 text-slate-500 shrink-0" />
                  ) : !hasVariance ? (
                    <CheckCircle2 className="h-4 w-4 text-[#4D7C5B] shrink-0" />
                  ) : (
                    <AlertTriangle
                      className={`h-4 w-4 shrink-0 ${
                        variance < 0 ? 'text-rose-600' : 'text-[#D97706]'
                      }`}
                    />
                  )}
                  <div>
                    <div>
                      {label('Variance (Actual − Opening Float)', 'ልዩነት (ተመላሽ − መነሻ ካሽ)')}
                    </div>
                    <div className="text-[11px] font-medium opacity-85">
                      {variance === null
                        ? label('Enter counted cash above', 'የተቆጠረውን ካሽ ያስገቡ')
                        : !hasVariance
                        ? label('Balanced — exact match', 'ተመጣጣኝ — ትክክለኛ መጠን')
                        : variance < 0
                        ? label('Shortage — Remarks required', 'ጉድለት — ምክንያት መጻፍ ግዴታ ነው')
                        : label('Overage — Remarks required', 'ትርፍ — ምክንያት መጻፍ ግዴታ ነው')}
                    </div>
                  </div>
                </div>
                <span className="font-mono text-base font-bold tabular-nums">
                  {variance === null
                    ? '—'
                    : `${variance > 0 ? '+' : ''}${formatETB(variance)}`}
                </span>
              </div>

              {/* Mandatory Remarks when Variance != 0 */}
              <div>
                <label
                  htmlFor="float-return-remarks"
                  className={`block text-xs font-semibold ${
                    hasVariance ? 'text-rose-800' : 'text-slate-700'
                  }`}
                >
                  {hasVariance
                    ? label(
                        'Remarks / Reason for Variance (Required) *',
                        'የልዩነት ምክንያት (Remarks — ግዴታ) *'
                      )
                    : label('Remarks (Optional)', 'ማስታወሻ (Remarks — አማራጭ)')}
                </label>
                <textarea
                  id="float-return-remarks"
                  data-testid="float-return-remarks-input"
                  rows={2}
                  required={hasVariance}
                  disabled={submitting}
                  maxLength={350}
                  value={remarks}
                  onChange={(e) => {
                    setRemarks(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder={
                    hasVariance
                      ? label(
                          'Explain cash shortage or overage...',
                          'የጉድለቱን ወይም የትርፉን ምክንያት ይግለጹ...'
                        )
                      : label('Optional handover note...', 'አማራጭ ማስታወሻ...')
                  }
                  className={`mt-1.5 w-full rounded-xl border px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 ${
                    hasVariance
                      ? 'border-rose-300 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-200'
                      : 'border-slate-300 bg-white focus:border-[#D97706] focus:ring-amber-200'
                  }`}
                />
              </div>

              {/* Physical File Signature Confirmation */}
              <label
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs cursor-pointer transition-colors ${
                  signatureConfirmed
                    ? 'border-emerald-300 bg-[#ECFDF5]/80 text-emerald-950'
                    : 'border-slate-200 bg-[#F8FAFC] text-slate-800 hover:bg-amber-50/50'
                }`}
              >
                <input
                  type="checkbox"
                  data-testid="float-return-signature-checkbox"
                  checked={signatureConfirmed}
                  disabled={submitting}
                  onChange={(e) => {
                    setSignatureConfirmed(e.target.checked);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#4D7C5B] focus:ring-[#4D7C5B]"
                />
                <span className="flex items-start gap-1.5 font-semibold leading-snug">
                  <FileCheck2 className="h-4 w-4 text-[#4D7C5B] shrink-0 mt-0.5" />
                  <span>
                    {label(
                      'I verify the waiter signed the physical paper float return file *',
                      'አስተናጋጁ በወረቀት ፋይል ላይ መፈረሙን አረጋግጣለሁ *'
                    )}
                  </span>
                </span>
              </label>

              {/* Actions */}
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={submitting}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  {label('Cancel', 'ተው')}
                </button>
                <button
                  type="submit"
                  data-testid="float-return-submit-btn"
                  disabled={
                    submitting ||
                    todayLocked ||
                    parsedActual === null ||
                    (hasVariance && !remarks.trim()) ||
                    !signatureConfirmed
                  }
                  className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4D7C5B] px-5 py-2 text-xs font-bold text-white hover:bg-[#3B6448] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submitting
                    ? label('Saving Settlement...', 'በመመዝገብ ላይ...')
                    : label(
                        'Confirm Return & Add to Cash Pool',
                        'መመለሱን አረጋግጥ እና ወደ ካሽ ደምር'
                      )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
