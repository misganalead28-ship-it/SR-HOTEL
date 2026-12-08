import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Lock,
  PackageCheck,
  RotateCcw,
  Send,
  Wine,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { isExcludedCatalogItem, isExcludedMenuItem } from '../../utils/catalogLoader';
import { formatDisplayDate, formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import { exportToCSV } from '../../utils/exportUtils';
import { PrintHeader } from '../common/PrintHeader';
import { TableExportBar } from '../common/TableExportBar';

const WASTAGE_REASONS = ['Broken Bottle', 'Expired', 'Spilled', 'Other'];

export const BarModule: React.FC = () => {
  const {
    db,
    language,
    calendarMode,
    isDateLocked,
    registerHeaderTasks,
    activeTaskId,
    setActiveTaskId,
    confirmRequisitionReceipt,
    createRequisition,
    handoverBarBonosToCashier,
    recordWastage,
    recordBottleReturn,
    updateBottleReturnProgress,
    markMenuUnavailableToday,
  } = useHotel();

  const todayISO = getTodayISO();
  const todayLocked = isDateLocked(todayISO);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const runLocked = (key: string, fn: () => void) => {
    if (busyKey !== null) return;
    setBusyKey(key);
    try {
      fn();
    } finally {
      window.setTimeout(() => setBusyKey(null), 350);
    }
  };

  // Daily Aggregate Bar Drinks Sales Cash Handover state
  const [handoverCountedAmount, setHandoverCountedAmount] = useState('');
  const handoverLockRef = useRef(false);
  const [handoverNotes, setHandoverNotes] = useState('');

  // Bar Stock & Wastage subview
  const [stockSubView, setStockSubView] = useState<'balance' | 'deliveries' | 'wastage_qr'>(
    'balance'
  );

  // Request from Store Modal
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [reqItemId, setReqItemId] = useState<string>('');
  const [reqQty, setReqQty] = useState<string>('1');
  const [reqNotes, setReqNotes] = useState<string>('');

  // Broken Bottles / Wastage Modal
  const [showWastageModal, setShowWastageModal] = useState(false);
  const [wasteItemId, setWasteItemId] = useState<string>('');
  const [wasteQty, setWasteQty] = useState<string>('1');
  const [wasteReason, setWasteReason] = useState<string>(WASTAGE_REASONS[0]);
  const [wasteNotes, setWasteNotes] = useState<string>('');

  // Bottle Returns Modal (Given to Customer OR Return to Store)
  const [showBottleReturnModal, setShowBottleReturnModal] = useState(false);
  const [retSide, setRetSide] = useState<'Customer' | 'Bar'>('Customer');
  const [retCustomerName, setRetCustomerName] = useState('');
  const [retItemId, setRetItemId] = useState<string>('');
  const [retQty, setRetQty] = useState<string>('1');
  const [retUnit, setRetUnit] = useState<'Bottle' | 'Crate'>('Bottle');
  const [retNotes, setRetNotes] = useState<string>('');
  const [bottleUnitFilter, setBottleUnitFilter] = useState<'ALL' | 'Bottle' | 'Crate'>('ALL');

  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const pendingDeliveries = useMemo(
    () => db.requisitions.filter((r) => r.department === 'Bar' && r.status === 'Issued'),
    [db.requisitions]
  );

  const barInventoryItems = useMemo(
    () =>
      db.inventory.filter(
        (i) =>
          !i.archivedAt &&
          i.category === 'beverages_bar' &&
          i.id !== 'inv-coffee' &&
          !i.name.toLowerCase().includes('coffee') &&
          !isExcludedCatalogItem(i.name, i.subCategory, i.brandOrLocation)
      ),
    [db.inventory]
  );

  const allBarMenuItems = useMemo(
    () =>
      db.menuItems.filter(
        (m) =>
          m.station === 'bar' &&
          m.category !== 'Coffee Only' &&
          !isExcludedMenuItem(m.name, m.amharicName, m.category)
      ),
    [db.menuItems]
  );

  const todayBarHandovers = useMemo(
    () =>
      (db.bonoHandoverEntries ?? []).filter(
        (e) => e.eventType === 'bar_handover' && e.date === todayISO
      ),
    [db.bonoHandoverEntries, todayISO]
  );

  const handoverStats = useMemo(() => {
    const pendingEntries = todayBarHandovers.filter((e) => e.status === 'PENDING_CASHIER_AUTH');
    const authorizedEntries = todayBarHandovers.filter((e) => e.status === 'AUTHORIZED');
    const pendingAmount = pendingEntries.reduce((sum, e) => sum + (e.collectedCash ?? 0), 0);
    const authorizedAmount = authorizedEntries.reduce((sum, e) => sum + (e.collectedCash ?? 0), 0);
    return {
      pendingCount: pendingEntries.length,
      authorizedCount: authorizedEntries.length,
      pendingAmount,
      authorizedAmount,
      totalSubmitted: pendingAmount + authorizedAmount,
    };
  }, [todayBarHandovers]);

  const submitBarmanHandover = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyKey !== null || handoverLockRef.current) return;
    const countedBonoAmount = Number(handoverCountedAmount);
    if (
      handoverCountedAmount.trim() === '' ||
      !Number.isFinite(countedBonoAmount) ||
      countedBonoAmount <= 0
    ) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? 'በእጅዎ ላይ ያለውን በዕለቱ የተሸጠ መጠጥ ካሽ (ETB) ያስገቡ።'
            : 'Enter the total counted cash in hand from daily Bar drinks sales (ETB).',
      });
      return;
    }

    handoverLockRef.current = true;
    setBusyKey('handover-all');
    try {
      const result = await handoverBarBonosToCashier({
        countedBonoAmount,
        notes: handoverNotes.trim() || undefined,
      });
      setFeedback({
        ok: result.ok,
        text: result.ok
          ? language === 'am'
            ? `በዕለቱ የተሸጠ መጠጥ (${formatETB(result.totalAmount ?? countedBonoAmount)}) ወደ ካሸር ማረጋገጫ ተልኳል።`
            : `Daily Bar drinks sales cash (${formatETB(result.totalAmount ?? countedBonoAmount)}) submitted for Cashier acceptance.`
          : result.error ?? 'Cash handover failed.',
      });
      if (result.ok) {
        setHandoverCountedAmount('');
        setHandoverNotes('');
      }
    } finally {
      window.setTimeout(() => {
        handoverLockRef.current = false;
        setBusyKey((current) => (current === 'handover-all' ? null : current));
      }, 350);
    }
  };

  const customerBottleEntries = useMemo(
    () =>
      db.bottleReturns.filter(
        (b) =>
          b.partyType === 'Customer' &&
          (bottleUnitFilter === 'ALL' || b.unit === bottleUnitFilter)
      ),
    [db.bottleReturns, bottleUnitFilter]
  );

  const openCustomerBottlesCount = useMemo(
    () =>
      db.bottleReturns.filter(
        (b) => b.partyType === 'Customer' && b.returnStatus !== 'Full Return'
      ).length,
    [db.bottleReturns]
  );

  useEffect(() => {
    registerHeaderTasks(
      'bar',
      [
        {
          id: 'sales',
          label: language === 'am' ? 'በዕለቱ የተሸጠ መጠጥ (ርክክብ)' : 'Daily Drinks Sales Cash',
        },
        {
          id: 'stock',
          label: language === 'am' ? 'የባር ስቶክ፣ ጥያቄ እና ብልሽት' : 'Bar Stock, Requests & Wastage',
        },
        {
          id: 'bottle_returns',
          label: language === 'am' ? 'ጠርሙስ እና መመለሻ' : 'Customer Bottles & Returns',
        },
      ],
      'sales'
    );
  }, [registerHeaderTasks, language]);

  useEffect(() => {
    setStockSubView('balance');
  }, [activeTaskId]);

  const barWastageLogs = useMemo(
    () => db.movements.filter((m) => m.type === 'wastage' && m.department === 'Bar'),
    [db.movements]
  );

  const handleOpenRequestModal = () => {
    setReqItemId(barInventoryItems[0]?.id ?? '');
    setReqQty('1');
    setReqNotes('');
    setShowRequestModal(true);
  };

  const handleOpenWastageModal = () => {
    setWasteItemId(barInventoryItems[0]?.id ?? '');
    setWasteQty('1');
    setWasteReason(WASTAGE_REASONS[0]);
    setWasteNotes('');
    setShowWastageModal(true);
  };

  const handleOpenBottleReturnModal = () => {
    setRetItemId(barInventoryItems[0]?.id ?? '');
    setRetSide('Customer');
    setRetCustomerName('');
    setRetQty('1');
    setRetUnit('Bottle');
    setRetNotes('');
    setShowBottleReturnModal(true);
  };

  const handleSubmitRequisition = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(reqQty);
    if (!reqItemId || q <= 0) return;
    runLocked('req', () => {
      createRequisition({
        itemId: reqItemId,
        quantity: q,
        department: 'Bar',
        requestTarget: 'storekeeper',
        date: todayISO,
        notes: reqNotes.trim() || undefined,
      });
      setShowRequestModal(false);
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? 'የመጠጥ ጥያቄ ወደ ስቶር ኪፐር ተልኳል።'
            : 'Drink requisition sent to Storekeeper.',
      });
    });
  };

  const handleSubmitWastage = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(wasteQty);
    if (!wasteItemId || q <= 0) return;
    runLocked('wastage', () => {
      const res = recordWastage({
        itemId: wasteItemId,
        quantity: q,
        wastageReason: wasteReason,
        date: todayISO,
        department: 'Bar',
        notes: wasteNotes.trim() || undefined,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record bar wastage.' });
        return;
      }
      setShowWastageModal(false);
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `የባር ብልሽት/ስብራት (${q}) ተመዝግቦ ከመደርደሪያ ተቀንሷል።`
            : `Recorded Bar wastage (${q} · ${wasteReason}) and deducted shelf stock.`,
      });
    });
  };

  const handleSubmitBottleReturn = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(retQty);
    if (!retItemId || q <= 0) return;
    if (retSide === 'Customer' && !retCustomerName.trim()) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? 'የደንበኛውን ስም ያስገቡ።'
            : 'Please enter the customer name or table.',
      });
      return;
    }
    runLocked('bottle', () => {
      const res = recordBottleReturn({
        date: todayISO,
        itemId: retItemId,
        partyType: retSide,
        partyName: retSide === 'Customer' ? retCustomerName.trim() : 'Bar Counter',
        direction: retSide === 'Customer' ? 'Issued Out' : 'Returned',
        quantity: q,
        unit: retUnit,
        notes: retNotes.trim() || undefined,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record bottle entry.' });
        return;
      }
      setShowBottleReturnModal(false);
      setFeedback({
        ok: true,
        text:
          retSide === 'Customer'
            ? language === 'am'
              ? `${q} ${retUnit} ለደንበኛ (${retCustomerName.trim()}) የተሰጠ ጠርሙስ ተመዝግቧል።`
              : `Recorded ${q} ${retUnit}(s) given to Customer (${retCustomerName.trim()}).`
            : language === 'am'
            ? `${q} ${retUnit} ባዶ ጠርሙስ ወደ ስቶር መመለሻ ተልኳል።`
            : `Sent ${q} empty ${retUnit}(s) to Storekeeper for return confirmation.`,
      });
    });
  };

  const currentTask = activeTaskId === 'wastage_voids' ? 'stock' : activeTaskId || 'sales';

  return (
    <div className="space-y-6">
      <PrintHeader
        reportTitle="Sidama Rediet Hotel — Bar Operations & Daily Drinks Cash Handover"
        reportSubtitle={`Date: ${formatDisplayDate(todayISO, calendarMode, language)}`}
      />

      {todayLocked && (
        <div className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs font-medium flex items-center gap-2.5 no-print">
          <Lock className="w-4 h-4 text-[#D97706] shrink-0" />
          <span>
            {language === 'am'
              ? `የዛሬ ቀን (${formatDisplayDate(todayISO, calendarMode, language)}) በፋይናንስ ተዘግቷል (Day Locked)። አዲስ ርክክብ ለመላክ ባለቤት ወይም ሥራ አስኪያጅ ቀኑን መክፈት አለባቸው።`
              : `Today (${formatDisplayDate(todayISO, calendarMode, language)}) is Day Locked after Finance handover. Owner or Manager must unlock the day before submitting new handovers.`}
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

      {/* WORKSPACE SUMMARY */}
      {currentTask === '__summary__' && (
        <div className="bg-white border border-amber-200 rounded-xl p-6 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-amber-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-[#D97706] flex items-center justify-center shrink-0">
                <Wine className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {language === 'am' ? 'የባር ስራ ማጠቃለያ' : 'Bar Workspace Summary'}
                </h2>
                <p className="text-xs text-slate-600">
                  {language === 'am'
                    ? 'ከላይ ከሚገኙት የባር ተግባራት አንዱን ይምረጡ ወይም ከታች በቀጥታ ይጀምሩ።'
                    : 'Select a Bar task from the drawer or jump directly below.'}
                </p>
              </div>
            </div>
            <div className="text-xs font-mono font-bold text-[#2E5A3D] bg-[#ECFDF5] border border-emerald-200 px-3 py-1.5 rounded-lg tabular-nums">
              {language === 'am' ? 'ዛሬ የተላከ ካሽ' : 'Submitted Today'}:{' '}
              {formatETB(handoverStats.totalSubmitted)}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <button
              type="button"
              onClick={() => setActiveTaskId('sales')}
              className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'በዕለቱ የተሸጠ መጠጥ (ርክክብ)' : 'Daily Drinks Sales Cash'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#D97706] tabular-nums">
                {formatETB(handoverStats.totalSubmitted)} ({todayBarHandovers.length}{' '}
                {language === 'am' ? 'ርክክቦች' : 'handovers'})
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('stock')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'የባር ስቶክ፣ ጥያቄ እና ብልሽት' : 'Bar Stock, Requests & Wastage'}
              </div>
              <div className="mt-1 font-mono font-bold text-slate-700 tabular-nums">
                {pendingDeliveries.length} {language === 'am' ? 'የመጡ ርክክቦች' : 'incoming deliveries'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('bottle_returns')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ጠርሙስ እና መመለሻ' : 'Customer Bottles & Returns'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#2E5A3D] tabular-nums">
                {openCustomerBottlesCount} {language === 'am' ? 'ያልተመለሱ' : 'open loans'}
              </div>
            </button>
          </div>
        </div>
      )}

      {/* TASK 1: Daily Aggregate Bar Drinks Sales Cash Handover */}
      {currentTask === 'sales' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 5 Cols: Counted Cash in Hand Aggregate Submission */}
          <form
            onSubmit={submitBarmanHandover}
            className="lg:col-span-5 bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print"
          >
            <div className="flex items-start gap-3 pb-3 border-b border-amber-100">
              <div className="w-9 h-9 rounded-xl bg-amber-100 text-[#D97706] flex items-center justify-center shrink-0">
                <Wine className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {language === 'am'
                    ? 'በዕለቱ የተሸጠ መጠጥ — ካሽ ርክክብ'
                    : 'Daily Bar Drinks Sales — Cash Handover'}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {language === 'am'
                    ? 'በእጅዎ ላይ ያለውን ገንዘብ ቆጥረው በዕለቱ የተሸጠ መጠጥ በሚል ጠቅላላ ድምሩን ወደ ካሸር ይላኩ።'
                    : 'Count the physical cash collected in hand from today’s drink sales and submit the aggregate total directly to Cashier.'}
                </p>
              </div>
            </div>

            <div className="space-y-4 text-xs">
              <label className="block font-semibold text-slate-700">
                {language === 'am'
                  ? 'በዕለቱ የተሸጠ መጠጥ (በእጅ የተቆጠረ ካሽ - ETB) *'
                  : 'Daily Drinks Sales Cash Counted in Hand (ETB) *'}
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  disabled={todayLocked}
                  inputMode="decimal"
                  value={handoverCountedAmount}
                  onChange={(e) => setHandoverCountedAmount(e.target.value)}
                  data-testid="bar-daily-cash-input"
                  placeholder="0.00"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 font-mono text-xl font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:bg-slate-50"
                />
              </label>

              <label className="block font-semibold text-slate-700">
                {language === 'am' ? 'ማስታወሻ / ፈረቃ (አማራጭ)' : 'Shift / Handover Note (Optional)'}
                <input
                  type="text"
                  disabled={todayLocked}
                  value={handoverNotes}
                  onChange={(e) => setHandoverNotes(e.target.value)}
                  placeholder={
                    language === 'am'
                      ? 'ለምሳሌ፡ ሙሉ ቀን የተሸጠ መጠጥ / ምሽት ፈረቃ'
                      : 'e.g., Full day drinks cash / Evening shift'
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:bg-slate-50"
                />
              </label>

              <button
                type="submit"
                disabled={todayLocked || busyKey !== null}
                data-testid="bar-submit-cash-btn"
                className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 bg-[#D97706] hover:bg-amber-700 text-white text-sm font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>
                  {busyKey === 'handover-all'
                    ? language === 'am'
                      ? 'በማስረከብ ላይ...'
                      : 'Sending...'
                    : language === 'am'
                      ? 'በዕለቱ የተሸጠ መጠጥ ወደ ካሸር ላክ'
                      : 'Submit Daily Drinks Cash to Cashier'}
                </span>
              </button>
            </div>
          </form>

          {/* Right 7 Cols: Today's Submitted Handover Ledger */}
          <div className="lg:col-span-7 bg-white border border-amber-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="px-5 py-4 border-b border-amber-100 bg-amber-50/50 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {language === 'am'
                    ? 'የዛሬ የተላኩ የመጠጥ ሽያጭ ካሽ ርክክቦች'
                    : "Today's Bar Drinks Cash Submissions"}
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                  {language === 'am'
                    ? `ካሸር የሚጠብቅ ${formatETB(handoverStats.pendingAmount)} · የተረጋገጠ ${formatETB(
                        handoverStats.authorizedAmount
                      )}`
                    : `Pending accept ${formatETB(handoverStats.pendingAmount)} · Authorized ${formatETB(
                        handoverStats.authorizedAmount
                      )}`}
                </p>
              </div>
              <TableExportBar
                onExportCsv={() =>
                  exportToCSV(
                    `bar-drinks-cash-handovers-${todayISO}`,
                    ['Date', 'Submitted By', 'Notes', 'Cash Amount (ETB)', 'Status', 'Accepted By'],
                    todayBarHandovers.map((entry) => [
                      entry.date,
                      entry.createdBy,
                      entry.notes ?? (language === 'am' ? 'በዕለቱ የተሸጠ መጠጥ' : 'Daily Bar Drinks Sales Cash'),
                      entry.collectedCash ?? 0,
                      entry.status,
                      entry.acceptedBy ?? '',
                    ])
                  )
                }
              />
            </div>

            {todayBarHandovers.length === 0 ? (
              <div className="py-14 px-6 text-center text-xs text-slate-500 space-y-2">
                <Wine className="w-7 h-7 text-amber-400 mx-auto" />
                <p className="font-semibold text-slate-700">
                  {language === 'am'
                    ? 'ዛሬ የተላከ በዕለቱ የተሸጠ መጠጥ ካሽ የለም።'
                    : 'No daily Bar drinks cash submitted yet today.'}
                </p>
                <p>
                  {language === 'am'
                    ? 'በእጅዎ ያለውን ካሽ ቆጥረው በግራ በኩል ባለው ቅፅ ወደ ካሸር ይላኩ።'
                    : 'Count the cash in hand and submit the total using the form on the left.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
                {todayBarHandovers.map((entry) => {
                  const isAuthorized = entry.status === 'AUTHORIZED';
                  return (
                    <div
                      key={entry.id}
                      className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-amber-50/30"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-slate-900">
                          {entry.notes ||
                            (language === 'am'
                              ? 'በዕለቱ የተሸጠ መጠጥ'
                              : 'Daily Bar Drinks Sales Cash')}
                        </div>
                        <div className="text-slate-500 tabular-nums">
                          {entry.createdBy} ·{' '}
                          {new Date(entry.createdAt).toLocaleTimeString(
                            language === 'am' ? 'am-ET' : 'en-ET',
                            { hour: '2-digit', minute: '2-digit' }
                          )}
                          {entry.acceptedBy ? ` · ${entry.acceptedBy}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatETB(entry.collectedCash ?? 0)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold ${
                            isAuthorized
                              ? 'bg-[#ECFDF5] text-[#2E5A3D] border border-emerald-200'
                              : 'bg-amber-50 text-amber-900 border border-amber-200'
                          }`}
                        >
                          {isAuthorized ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#4D7C5B]" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                          )}
                          <span>
                            {isAuthorized
                              ? language === 'am'
                                ? 'ካሸር ተቀብሏል'
                                : 'Authorized'
                              : language === 'am'
                              ? 'ካሸር የሚጠብቅ'
                              : 'Pending Accept'}
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TASK 2: Bar Stock, Store Requests & Wastage */}
      {currentTask === 'stock' && (
        <div className="space-y-4">
          <div className="bg-white border border-amber-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="inline-flex flex-wrap gap-1.5 p-1 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => setStockSubView('balance')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  stockSubView === 'balance'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'የባር መደርደሪያ ክምችት' : 'Bar Shelf Balance'}
              </button>
              <button
                type="button"
                onClick={() => setStockSubView('deliveries')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  stockSubView === 'deliveries'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am'
                  ? `ከስቶር የመጡ መጠጦች (${pendingDeliveries.length})`
                  : `Store Deliveries (${pendingDeliveries.length})`}
              </button>
              <button
                type="button"
                onClick={() => setStockSubView('wastage_qr')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  stockSubView === 'wastage_qr'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'ስብራት/ብልሽት እና QR ሜኑ' : 'Wastage & QR Menu'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleOpenWastageModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'የተሰበረ / ብልሽት መዝግብ' : 'Record Wastage'}</span>
              </button>
              <button
                type="button"
                onClick={handleOpenRequestModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'ከስቶር መጠጥ ጠይቅ' : 'Request Drinks from Store'}</span>
              </button>
            </div>
          </div>

          {stockSubView === 'deliveries' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-center justify-between pb-3 border-b border-amber-100">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <PackageCheck className="w-5 h-5 text-[#D97706]" />
                  <span>
                    {language === 'am'
                      ? 'ከስቶር የመጡ መጠጦችን መረከብ'
                      : 'Incoming Store Deliveries to Bar'}
                  </span>
                </div>
              </div>

              {pendingDeliveries.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  {language === 'am'
                    ? 'በመጠባበቅ ላይ ያለ የስቶር ርክክብ የለም።'
                    : 'No pending Store deliveries to Bar.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {pendingDeliveries.map((req) => (
                    <div
                      key={req.id}
                      className="p-3.5 bg-amber-50/40 border border-amber-200 rounded-lg flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-bold text-slate-900">
                          {req.quantity} {req.unit} · {req.itemName}
                        </div>
                        <div className="text-slate-500">
                          {formatDisplayDate(req.date, calendarMode, language)} ·{' '}
                          {req.handledBy || 'Storekeeper'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          runLocked(`recv-${req.id}`, () => {
                            const r = confirmRequisitionReceipt(req.id);
                            setFeedback({
                              ok: r.ok,
                              text: r.ok
                                ? language === 'am'
                                  ? `${req.quantity} ${req.unit} ${req.itemName} በባር ተረክቧል።`
                                  : `Confirmed receipt of ${req.quantity} ${req.unit} ${req.itemName} in Bar.`
                                : r.error ?? 'Error',
                            });
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4D7C5B] hover:bg-[#3B6448] text-white font-bold rounded-lg cursor-pointer shrink-0 no-print disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{language === 'am' ? 'ተረክቤያለሁ' : 'Confirm Receipt'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {stockSubView === 'balance' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-bold text-slate-900">
                  {language === 'am' ? 'የባር መደርደሪያ ክምችት (Bar Shelf)' : 'Bar Shelf Balance'}
                </span>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `bar-shelf-balance-${todayISO}`,
                      ['Item', 'Unit', 'Bar Shelf (barQty)', 'Main Store'],
                      barInventoryItems.map((item) => [
                        item.name,
                        item.unit,
                        item.barQty ?? 0,
                        item.quantity,
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#F8FAFC] border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Item</th>
                      <th className="py-2.5 px-4 text-right">Bar Shelf (barQty)</th>
                      <th className="py-2.5 px-4 text-right">Main Store</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {barInventoryItems.map((item) => (
                      <tr key={item.id} className="hover:bg-amber-50/40">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {language === 'am' ? item.amharicName || item.name : item.name}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                          {item.barQty ?? 0} {item.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          {item.quantity} {item.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {stockSubView === 'wastage_qr' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="px-5 py-3.5 border-b border-slate-200 bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {language === 'am' ? 'የባር ስብራት እና ብልሽት መዝገብ' : 'Bar Wastage & Breakage Log'}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {barWastageLogs.length} {language === 'am' ? 'መዝገቦች' : 'entries'}
                    </div>
                  </div>
                  <TableExportBar
                    onExportCsv={() =>
                      exportToCSV(
                        `bar-wastage-${todayISO}`,
                        ['Date', 'Item', 'Qty', 'Unit', 'Reason', 'Recorded By', 'Notes'],
                        barWastageLogs.map((m) => [
                          m.date,
                          m.itemName,
                          m.quantity,
                          m.unit,
                          m.wastageReason ?? '',
                          m.recordedBy,
                          m.notes ?? '',
                        ])
                      )
                    }
                  />
                </div>
                <div className="overflow-x-auto max-h-64 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#F8FAFC] border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                      <tr>
                        <th className="py-2 px-4">Date</th>
                        <th className="py-2 px-4">Item</th>
                        <th className="py-2 px-4 text-right">Qty</th>
                        <th className="py-2 px-4">Reason</th>
                        <th className="py-2 px-4">Recorded By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {barWastageLogs.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-500">
                            {language === 'am' ? 'የተመዘገበ ስብራት ወይም ብልሽት የለም።' : 'No breakage or wastage recorded.'}
                          </td>
                        </tr>
                      ) : (
                        barWastageLogs.map((m) => (
                          <tr key={m.id} className="hover:bg-amber-50/40">
                            <td className="py-2 px-4 tabular-nums">
                              {formatDisplayDate(m.date, calendarMode, language)}
                            </td>
                            <td className="py-2 px-4 font-semibold text-slate-900">{m.itemName}</td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums">
                              {m.quantity} {m.unit}
                            </td>
                            <td className="py-2 px-4 text-rose-700 font-semibold">{m.wastageReason}</td>
                            <td className="py-2 px-4 text-slate-600">{m.recordedBy}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {language === 'am'
                      ? 'የዛሬ QR ሜኑ ሁኔታ (ያለቀ መጠጥ መዝጊያ)'
                      : 'QR Menu Availability Today — Bar'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {language === 'am'
                      ? 'ያለቀ መጠጥ ሲነካ በQR ሜኑ ላይ ለዛሬ አይታይም።'
                      : 'Click any item to toggle its availability for today on the public QR menu.'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 max-h-60 overflow-y-auto">
                  {allBarMenuItems.map((m) => {
                    const isOut = !m.available || m.unavailableDate === todayISO;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => runLocked(`avail-${m.id}`, () => markMenuUnavailableToday(m.id))}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer disabled:opacity-50 ${
                          isOut
                            ? 'bg-rose-50 text-rose-800 border-rose-300'
                            : 'bg-[#ECFDF5] text-[#2E5A3D] border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        {language === 'am' ? m.amharicName || m.name : m.name} ·{' '}
                        {isOut
                          ? language === 'am'
                            ? 'ለዛሬ አልቋል'
                            : 'Unavailable Today'
                          : language === 'am'
                          ? 'አለ'
                          : 'Available'}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TASK 3: Customer Bottles & Returns */}
      {currentTask === 'bottle_returns' && (
        <div className="bg-white border border-amber-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="px-5 py-4 border-b border-amber-100 bg-amber-50/60 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {language === 'am'
                    ? 'ለደንበኛ የተሰጡ ጠርሙሶች እና ወደ ስቶር መመለሻ'
                    : 'Empty Bottles Given to Customers & Store Returns'}
                </h2>
                <p className="text-xs text-slate-600">
                  {language === 'am'
                    ? 'ለደንበኛ የተሰጠ ወይም ወደ ስቶር የሚመለስ ባዶ ጠርሙስ እና ሳጥን ይመዝግቡ።'
                    : 'Track empty bottles loaned to customers (Partial / Full Return) or returned from Bar to Store.'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 no-print">
                {(
                  [
                    { id: 'ALL', en: 'All Units', am: 'ሁሉም (ጠርሙስ እና ሳጥን)' },
                    { id: 'Bottle', en: 'Single Bottles', am: 'ነጠላ ጠርሙስ' },
                    { id: 'Crate', en: 'Crates', am: 'ሳጥን (Crate)' },
                  ] as const
                ).map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setBottleUnitFilter(u.id)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border cursor-pointer ${
                      bottleUnitFilter === u.id
                        ? 'bg-[#D97706] text-white border-[#D97706]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                    }`}
                  >
                    {language === 'am' ? u.am : u.en}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={handleOpenBottleReturnModal}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#D97706] hover:bg-amber-700 text-white text-xs font-bold rounded-lg cursor-pointer no-print"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{language === 'am' ? '+ የጠርሙስ ውሰት / መመለሻ መዝግብ' : '+ Record Loan / Store Return'}</span>
            </button>
          </div>
          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#F8FAFC] border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Customer</th>
                  <th className="py-2.5 px-4">Beverage</th>
                  <th className="py-2.5 px-4 text-right">Returned / Total</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right no-print">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customerBottleEntries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      {language === 'am'
                        ? 'ለደንበኛ የተሰጠ ጠርሙስ የለም።'
                        : 'No customer empty bottle loans recorded.'}
                    </td>
                  </tr>
                ) : (
                  customerBottleEntries.map((b) => {
                    const returned = b.returnedQty ?? 0;
                    const progress = b.returnStatus ?? 'Pending';
                    return (
                      <tr key={b.id} className="hover:bg-amber-50/40">
                        <td className="py-2.5 px-4 tabular-nums">
                          {formatDisplayDate(b.date, calendarMode, language)}
                        </td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">{b.partyName}</td>
                        <td className="py-2.5 px-4 font-semibold text-slate-800">{b.itemName}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                          {returned}/{b.quantity} {b.unit}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">
                          <span
                            className={
                              progress === 'Full Return'
                                ? 'text-[#2E5A3D]'
                                : progress === 'Partial Return'
                                ? 'text-[#D97706]'
                                : 'text-rose-700'
                            }
                          >
                            {progress}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right no-print">
                          {progress === 'Full Return' ? (
                            <span className="text-[#2E5A3D] font-semibold">
                              {language === 'am' ? 'ተመልሷል' : 'Completed'}
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  runLocked(`ret-p-${b.id}`, () =>
                                    updateBottleReturnProgress({ entryId: b.id, action: 'partial' })
                                  )
                                }
                                className="px-2.5 py-1 bg-white border border-amber-300 text-amber-800 hover:bg-amber-50 font-bold rounded cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                {language === 'am' ? 'ተመለሰ በከፊል' : 'Partial Return'}
                              </button>
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  runLocked(`ret-f-${b.id}`, () =>
                                    updateBottleReturnProgress({ entryId: b.id, action: 'full' })
                                  )
                                }
                                className="px-2.5 py-1 bg-[#4D7C5B] hover:bg-[#3B6448] text-white font-bold rounded cursor-pointer whitespace-nowrap disabled:opacity-50"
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

      {/* Request Drinks from Store Modal */}
      {showRequestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {language === 'am' ? 'ከስቶር መጠጥ መጠየቂያ' : 'Request Drinks from Store'}
              </h3>
              <button
                type="button"
                onClick={() => setShowRequestModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitRequisition} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'መጠጥ ይምረጡ (LOV)' : 'Select Beverage Item (LOV)'}
                </label>
                <select
                  value={reqItemId}
                  onChange={(e) => setReqItemId(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                >
                  {barInventoryItems.map((i) => (
                    <option key={i.id} value={i.id}>
                      {language === 'am' ? i.amharicName || i.name : i.name} (Store: {i.quantity}{' '}
                      {i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'ብዛት' : 'Quantity'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={reqQty}
                  onChange={(e) => setReqQty(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'ማስታወሻ' : 'Notes (Optional)'}
                </label>
                <input
                  type="text"
                  value={reqNotes}
                  onChange={(e) => setReqNotes(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRequestModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold cursor-pointer"
                >
                  {language === 'am' ? 'ተው' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="px-4 py-2 bg-[#D97706] hover:bg-amber-700 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {language === 'am' ? 'ጥያቄ ላክ' : 'Send to Storekeeper'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Broken Bottles / Wastage Modal */}
      {showWastageModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {language === 'am' ? 'የተሰበረ ጠርሙስ / ብልሽት መመዝገቢያ' : 'Record Broken Bottles / Bar Wastage'}
              </h3>
              <button
                type="button"
                onClick={() => setShowWastageModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitWastage} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'መጠጥ (LOV)' : 'Beverage Item (LOV)'}
                </label>
                <select
                  value={wasteItemId}
                  onChange={(e) => setWasteItemId(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                >
                  {barInventoryItems.map((i) => (
                    <option key={i.id} value={i.id}>
                      {language === 'am' ? i.amharicName || i.name : i.name} (Bar: {i.barQty ?? 0} {i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'ምክንያት' : 'Reason'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {WASTAGE_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setWasteReason(r)}
                      className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                        wasteReason === r
                          ? 'bg-[#D97706] text-white border-[#D97706]'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'ብዛት' : 'Quantity'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={wasteQty}
                  onChange={(e) => setWasteQty(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'ማስታወሻ' : 'Notes (Optional)'}
                </label>
                <input
                  type="text"
                  value={wasteNotes}
                  onChange={(e) => setWasteNotes(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowWastageModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold cursor-pointer"
                >
                  {language === 'am' ? 'ተው' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {language === 'am' ? 'ብልሽት መዝግብ' : 'Record Wastage'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bottle Loan / Return Modal */}
      {showBottleReturnModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {language === 'am' ? 'የጠርሙስ ውሰት እና መመለሻ' : 'Empty Bottle Loan / Store Return'}
              </h3>
              <button
                type="button"
                onClick={() => setShowBottleReturnModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitBottleReturn} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRetSide('Customer')}
                  className={`py-2 px-3 rounded-lg font-bold border cursor-pointer ${
                    retSide === 'Customer'
                      ? 'bg-[#D97706] text-white border-[#D97706]'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {language === 'am' ? 'ለደንበኛ የተሰጠ' : 'Given to Customer'}
                </button>
                <button
                  type="button"
                  onClick={() => setRetSide('Bar')}
                  className={`py-2 px-3 rounded-lg font-bold border cursor-pointer ${
                    retSide === 'Bar'
                      ? 'bg-[#D97706] text-white border-[#D97706]'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {language === 'am' ? 'ከባር ወደ ስቶር መመለሻ' : 'Return Bar -> Store'}
                </button>
              </div>

              {retSide === 'Customer' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'የደንበኛ ስም' : 'Customer Name / Phone'}
                  </label>
                  <input
                    type="text"
                    required
                    value={retCustomerName}
                    onChange={(e) => setRetCustomerName(e.target.value)}
                    placeholder={language === 'am' ? 'ለምሳሌ፡ አቶ አበበ' : 'e.g., Ato Abebe'}
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'መጠጥ (LOV)' : 'Beverage Item (LOV)'}
                </label>
                <select
                  value={retItemId}
                  onChange={(e) => setRetItemId(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                >
                  {barInventoryItems.map((i) => (
                    <option key={i.id} value={i.id}>
                      {language === 'am' ? i.amharicName || i.name : i.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'ብዛት' : 'Quantity'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={retQty}
                    onChange={(e) => setRetQty(e.target.value)}
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'መለኪያ' : 'Unit'}
                  </label>
                  <div className="flex gap-1.5">
                    {(['Bottle', 'Crate'] as const).map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setRetUnit(u)}
                        className={`flex-1 py-2.5 rounded-lg font-semibold border cursor-pointer ${
                          retUnit === u
                            ? 'bg-[#D97706] text-white border-[#D97706]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'ማስታወሻ' : 'Notes (Optional)'}
                </label>
                <input
                  type="text"
                  value={retNotes}
                  onChange={(e) => setRetNotes(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBottleReturnModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold cursor-pointer"
                >
                  {language === 'am' ? 'ተው' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="px-4 py-2 bg-[#4D7C5B] hover:bg-[#3B6448] text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {retSide === 'Customer'
                    ? language === 'am'
                      ? 'መዝግብ'
                      : 'Record Customer Loan'
                    : language === 'am'
                    ? 'መመለሻ ላክ'
                    : 'Send to Store'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
