import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  Lock,
  Minus,
  PackageCheck,
  Plus,
  RotateCcw,
  Send,
  Wine,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { BarSale, MenuCategory, PaymentMethod } from '../../types/hotel';
import { isExcludedCatalogItem, isExcludedMenuItem } from '../../utils/catalogLoader';
import { formatDisplayDate, formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import { exportToCSV } from '../../utils/exportUtils';
import { PrintHeader } from '../common/PrintHeader';
import { TableExportBar } from '../common/TableExportBar';

const BAR_CATEGORIES: Array<{ id: 'All' | MenuCategory; labelEn: string; labelAm: string }> = [
  { id: 'All', labelEn: 'All Bar Drinks', labelAm: 'ሁሉም የባር መጠጦች' },
  { id: 'Beers', labelEn: 'Beers', labelAm: 'ቢራዎች' },
  { id: 'Spirits & Wines', labelEn: 'Spirits & Wines', labelAm: 'ወይን እና አልኮል' },
  { id: 'Soft Drinks & Water', labelEn: 'Soft Drinks & Water', labelAm: 'ለስላሳ እና ውሃ' },
];

const PAYMENT_METHODS: PaymentMethod[] = [
  'Cash',
  'Telebirr',
  'CBE Birr',
  'Bank Transfer',
  'POS',
];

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
    recordBarSale,
    handoverBarBonosToCashier,
    voidBarSale,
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

  // Menu & Bar Bono Form state
  const [selectedCategory, setSelectedCategory] = useState<'All' | MenuCategory>('All');
  const [selectedMenuId, setSelectedMenuId] = useState<string>('');
  const [salesSubView, setSalesSubView] = useState<'pos' | 'availability'>('pos');
  const [stockSubView, setStockSubView] = useState<'balance' | 'deliveries'>('balance');
  const [wastageSubView, setWastageSubView] = useState<'pending' | 'summaries'>('pending');
  const [bonoNumber, setBonoNumber] = useState<string>(
    () => `BAR-${String(db.barSales.length + 101).padStart(3, '0')}`
  );
  const [saleQty, setSaleQty] = useState<number>(1);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [isCreditSale, setIsCreditSale] = useState(false);
  const [creditParty, setCreditParty] = useState('');
  const [handoverCountedAmount, setHandoverCountedAmount] = useState('');
  const handoverLockRef = useRef(false);

  // Void Bar Bono modal
  const [voidTarget, setVoidTarget] = useState<BarSale | null>(null);
  const [voidReason, setVoidReason] = useState('');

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

  const barMenuItems = useMemo(
    () => allBarMenuItems.filter((m) => m.available && m.unavailableDate !== todayISO),
    [allBarMenuItems, todayISO]
  );

  const filteredMenuItems = useMemo(() => {
    if (selectedCategory === 'All') return barMenuItems;
    return barMenuItems.filter((m) => m.category === selectedCategory);
  }, [barMenuItems, selectedCategory]);

  const activeMenuItem = useMemo(
    () =>
      filteredMenuItems.find((m) => m.id === selectedMenuId) ??
      barMenuItems.find((m) => m.id === selectedMenuId) ??
      filteredMenuItems[0] ??
      barMenuItems[0],
    [filteredMenuItems, barMenuItems, selectedMenuId]
  );

  const todaySalesSummary = useMemo(() => {
    const activeRows = db.barSales.filter(
      (s) => s.date === todayISO && !s.voided && s.cashierStatus !== 'Voided'
    );
    const total = activeRows.reduce((sum, s) => sum + s.totalAmount, 0);
    const pendingCashier = db.barSales.filter(
      (s) =>
        s.date === todayISO &&
        !s.voided &&
        s.cashierStatus !== 'Voided' &&
        (s.cashierStatus ?? 'Synced with Cashier') === 'Pending Cashier'
    );
    const unsubmittedBonos = pendingCashier.filter((s) => !s.handedOverToCashier);
    const unsubmittedTotal = unsubmittedBonos.reduce((sum, s) => sum + s.totalAmount, 0);
    return {
      count: activeRows.length,
      total,
      activeRows,
      pendingCashier,
      unsubmittedBonos,
      unsubmittedTotal,
    };
  }, [db.barSales, todayISO]);

  const submitBarmanHandover = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyKey !== null || handoverLockRef.current) return;
    const countedBonoAmount = Number(handoverCountedAmount);
    if (handoverCountedAmount.trim() === '' || !Number.isFinite(countedBonoAmount) || countedBonoAmount < 0) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? 'በእጅ ያለውን ጠቅላላ የቦኖ መጠን ያስገቡ።'
            : 'Enter the total Bono amount physically counted in hand.',
      });
      return;
    }

    handoverLockRef.current = true;
    setBusyKey('handover-all');
    try {
      const result = await handoverBarBonosToCashier({ countedBonoAmount });
      setFeedback({
        ok: result.ok,
        text: result.ok
          ? language === 'am'
            ? `${result.count ?? 0} ቦኖዎች (${formatETB(result.totalAmount ?? 0)}) ለካሸር ማረጋገጫ ተልከዋል። የተጠበቀው መጠን ${formatETB(result.expectedAmount ?? 0)} ነው።`
            : `${result.count ?? 0} Bono(s) (${formatETB(result.totalAmount ?? 0)}) submitted for Cashier authorization. Expected sales: ${formatETB(result.expectedAmount ?? 0)}.`
          : result.error ?? 'Handover failed.',
      });
      if (result.ok) setHandoverCountedAmount('');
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
          label: language === 'am' ? 'የባር ቦኖ እና ሽያጭ' : 'Issue Bar Bono & Sales',
        },
        {
          id: 'stock',
          label: language === 'am' ? 'የባር ስቶክ እና ጥያቄ' : 'Bar Stock & Requests',
        },
        {
          id: 'wastage_voids',
          label: language === 'am' ? 'ብልሽት እና የተሰረዙ' : 'Wastage & Voided Bonos',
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
    setSalesSubView('pos');
    setStockSubView('balance');
    setWastageSubView('pending');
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

  const handleRecordBarSale = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMenuItem || saleQty <= 0) return;
    if (isCreditSale && !creditParty.trim()) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? 'የዱቤ ደንበኛ / ድርጅት ስም ያስገቡ።'
            : 'Please enter the customer or corporate name for credit sale.',
      });
      return;
    }
    runLocked('sale', () => {
      const usedBono =
        bonoNumber.trim() || `BAR-${String(db.barSales.length + 101).padStart(3, '0')}`;
      const res = recordBarSale({
        menuItemId: activeMenuItem.id,
        quantity: saleQty,
        paymentMethod,
        date: todayISO,
        isCredit: isCreditSale,
        creditParty: isCreditSale ? creditParty.trim() : undefined,
        bonoNumber: usedBono,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record bar bono.' });
        return;
      }
      const total = activeMenuItem.price * saleQty;
      const nextBono = `BAR-${String(db.barSales.length + 102).padStart(3, '0')}`;
      setFeedback({
        ok: true,
        text: isCreditSale
          ? language === 'am'
            ? `የባር ቦኖ ${usedBono}: ${saleQty}x ${activeMenuItem.amharicName || activeMenuItem.name} (${formatETB(total)}) ከባር መደርደሪያ ተቀንሶ በዱቤ (${creditParty.trim()}) ወደ ካሸር ሪፖርት ተልኳል።`
            : `Bar Bono ${usedBono}: ${saleQty}x ${activeMenuItem.name} (${formatETB(total)}) deducted from Bar Shelf on credit (${creditParty.trim()}) & reported to Cashier.`
          : language === 'am'
          ? `የባር ቦኖ ${usedBono}: ${saleQty}x ${activeMenuItem.amharicName || activeMenuItem.name} (${formatETB(total)}) ከባር መደርደሪያ ተቀንሶ ወደ ካሸር ሪፖርት ተልኳል።`
          : `Bar Bono ${usedBono}: ${saleQty}x ${activeMenuItem.name} (${formatETB(total)}) deducted from Bar Shelf & reported to Cashier.`,
      });
      setSaleQty(1);
      setPaymentMethod('Cash');
      setBonoNumber(nextBono);
      setIsCreditSale(false);
      setCreditParty('');
    });
  };

  const currentTask = activeTaskId || 'sales';

  return (
    <div className="space-y-6">
      <PrintHeader
        reportTitle="Sidama Rediet Hotel — Bar Operations & Beverage Sales"
        reportSubtitle={`Date: ${formatDisplayDate(todayISO, calendarMode, language)}`}
      />

      {todayLocked && (
        <div className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs font-medium flex items-center gap-2.5 no-print">
          <Lock className="w-4 h-4 text-[#D97706] shrink-0" />
          <span>
            {language === 'am'
              ? `የዛሬ ቀን (${formatDisplayDate(todayISO, calendarMode, language)}) በፋይናንስ ተዘግቷል (Day Locked)። አዲስ ሽያጭ ለመመዝገብ ባለቤት ወይም ሥራ አስኪያጅ ቀኑን መክፈት አለባቸው።`
              : `Today (${formatDisplayDate(todayISO, calendarMode, language)}) is Day Locked after Finance handover. Owner or Manager must unlock the day before recording new Bar sales.`}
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
                    : 'Select any Bar task from the Header above or open a workspace view below.'}
                </p>
              </div>
            </div>
            <div className="text-xs font-mono font-bold text-[#2E5A3D] bg-[#ECFDF5] border border-emerald-200 px-3 py-1.5 rounded-lg tabular-nums">
              {language === 'am' ? 'የዛሬ ባር ሽያጭ' : 'Bar Today'}: {formatETB(todaySalesSummary.total)}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <button
              type="button"
              onClick={() => setActiveTaskId('sales')}
              className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'የባር ቦኖ እና ሽያጭ' : 'Issue Bar Bono & Sales'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#D97706] tabular-nums">
                {todaySalesSummary.count} {language === 'am' ? 'ሽያጮች' : 'sales today'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('stock')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'የባር ስቶክ እና ጥያቄ' : 'Bar Stock & Requests'}
              </div>
              <div className="mt-1 font-mono font-bold text-slate-700 tabular-nums">
                {pendingDeliveries.length} {language === 'am' ? 'የመጡ ርክክቦች' : 'incoming deliveries'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('wastage_voids')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ብልሽት እና የተሰረዙ' : 'Wastage & Voided Bonos'}
              </div>
              <div className="mt-1 font-mono font-bold text-rose-700 tabular-nums">
                {todaySalesSummary.pendingCashier.length} {language === 'am' ? 'ካሸር የሚጠብቁ' : 'pending sync'}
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

      {/* TASK 1: Issue Bar Bono & Sales */}
      {currentTask === 'sales' && (
        <div className="space-y-4">
          {salesSubView === 'availability' ? (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-amber-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {language === 'am'
                      ? 'የተሸጡ/ያለቁ መጠጦችን ለዛሬ ብቻ ይዝጉ (QR ሜኑ)'
                      : 'QR Menu "Unavailable Today" Toggles — Bar (Prices Unchanged)'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {language === 'am'
                      ? 'ያለቀ መጠጥ ሲነካ በQR ሜኑ ላይ ለዛሬ አይታይም።'
                      : 'Click any item to toggle its availability for today on the public QR menu.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSalesSubView('pos')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{language === 'am' ? 'ወደ ባር ሽያጭ ተመለስ' : 'Back to Bar Sales'}</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2 max-h-[420px] overflow-y-auto">
                {allBarMenuItems.map((m) => {
                  const isOut = !m.available || m.unavailableDate === todayISO;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => runLocked(`avail-${m.id}`, () => markMenuUnavailableToday(m.id))}
                      className={`px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer disabled:opacity-50 ${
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
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 no-print">
              {/* Left 2 Cols: Category Filter & Quick Drink Buttons */}
              <div className="lg:col-span-2 bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-amber-100">
                  <div className="flex items-center gap-2">
                    <Wine className="w-5 h-5 text-[#D97706]" />
                    <h2 className="text-base font-bold text-slate-900">
                      {language === 'am'
                        ? 'መጠጥ ይምረጡ (ቢራ፣ ወይን እና ለስላሳ — ቡና ለብቻው ነው)'
                        : 'Select Bar Beverage (Jebena Buna is separate)'}
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSalesSubView('availability')}
                      className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 cursor-pointer"
                    >
                      {language === 'am' ? 'የዛሬ ሜኑ ሁኔታ (QR)' : 'QR Menu Availability Today'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {BAR_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                        selectedCategory === cat.id
                          ? 'bg-[#D97706] text-white border-[#D97706]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                      }`}
                    >
                      {language === 'am' ? cat.labelAm : cat.labelEn}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-96 overflow-y-auto pr-1">
                  {filteredMenuItems.map((item) => {
                    const isSelected = activeMenuItem?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedMenuId(item.id)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-amber-100 text-amber-950 border-[#D97706] shadow-xs ring-1 ring-[#D97706]/30'
                            : 'bg-[#F8FAFC] hover:bg-amber-50/60 border-slate-200 text-slate-900'
                        }`}
                      >
                        <div className="text-xs font-bold leading-snug line-clamp-2">
                          {language === 'am' ? item.amharicName || item.name : item.name}
                        </div>
                        <div
                          className={`mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums ${
                            isSelected ? 'text-amber-900' : 'text-slate-600'
                          }`}
                        >
                          <span>{item.code}</span>
                          <strong className={isSelected ? 'text-[#B45309]' : 'text-slate-900'}>
                            {formatETB(item.price)}
                          </strong>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Col: Record Sale & Deduct Shelf Form */}
              <form
                onSubmit={handleRecordBarSale}
                className="bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <div className="pb-3 border-b border-amber-100">
                  <h2 className="text-base font-bold text-slate-900">
                    {language === 'am'
                      ? 'የባር ቦኖ መመዝገቢያ እና መቀነስ'
                      : 'Issue Bar Bono & Deduct Shelf'}
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {language === 'am'
                      ? 'ከባር መደርደሪያ ይቀንሳል እና ለካሸር ማረጋገጫ ይላካል'
                      : 'Deducts Bar shelf stock & sends Bar Bono to Cashier queue'}
                  </p>
                </div>

                <div className="space-y-3.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'የባር ቦኖ ቁጥር' : 'Bar Bono #'}
                    </label>
                    <input
                      type="text"
                      required
                      value={bonoNumber}
                      onChange={(e) => setBonoNumber(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-sm font-bold"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'መጠጥ (LOV)' : 'Beverage Item (LOV)'}
                    </label>
                    <select
                      value={activeMenuItem?.id ?? ''}
                      onChange={(e) => setSelectedMenuId(e.target.value)}
                      className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-medium"
                    >
                      {barMenuItems.map((m) => (
                        <option key={m.id} value={m.id}>
                          {language === 'am' ? m.amharicName || m.name : m.name} — {formatETB(m.price)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'ብዛት (Quantity)' : 'Quantity'}
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSaleQty((q) => Math.max(1, q - 1))}
                        className="w-10 h-10 rounded-lg border border-slate-300 bg-[#F8FAFC] hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        required
                        value={saleQty}
                        onChange={(e) => setSaleQty(Math.max(1, Number(e.target.value) || 1))}
                        className="flex-1 h-10 px-3 text-center border border-slate-300 rounded-lg font-mono text-base font-bold tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => setSaleQty((q) => q + 1)}
                        className="w-10 h-10 rounded-lg border border-slate-300 bg-[#F8FAFC] hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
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
                          disabled={isCreditSale}
                          onClick={() => setPaymentMethod(pm)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-45 ${
                            paymentMethod === pm && !isCreditSale
                              ? 'bg-[#D97706] text-white border-[#D97706]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                          }`}
                        >
                          {pm}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isCreditSale}
                        onChange={(e) => setIsCreditSale(e.target.checked)}
                        className="rounded border-slate-300 text-[#D97706] focus:ring-amber-500"
                      />
                      <span>{language === 'am' ? 'የዱቤ ሽያጭ (Credit Sale)' : 'Credit / Corporate Sale'}</span>
                    </label>

                    {isCreditSale && (
                      <input
                        type="text"
                        required
                        value={creditParty}
                        onChange={(e) => setCreditParty(e.target.value)}
                        placeholder={language === 'am' ? 'የደንበኛ / ድርጅት ስም' : 'Customer / Corporate Name'}
                        className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm"
                      />
                    )}
                  </div>

                  {activeMenuItem && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-slate-900 flex items-center justify-between tabular-nums">
                      <span className="font-semibold text-amber-950">
                        {language === 'am' ? 'ጠቅላላ ዋጋ' : 'Total Sale'}
                      </span>
                      <span className="text-lg font-mono font-bold text-[#D97706]">
                        {formatETB(activeMenuItem.price * saleQty)}
                      </span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={!activeMenuItem || todayLocked || busyKey !== null}
                    className="w-full py-3 bg-[#D97706] hover:bg-amber-700 text-white text-sm font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {language === 'am'
                      ? 'የባር ቦኖ መዝግብ እና ወደ ካሸር ላክ'
                      : 'Record Bar Bono & Send to Cashier'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* TASK 2: Bar Stock & Requests */}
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
                  ? 'ከስቶር የመጡ መጠጦች'
                  : 'Incoming Store Deliveries'}
              </button>
            </div>
            <button
              type="button"
              onClick={handleOpenRequestModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>{language === 'am' ? 'ከስቶር መጠጥ ጠይቅ' : 'Request Drinks from Store'}</span>
            </button>
          </div>

          {stockSubView === 'deliveries' ? (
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
          ) : (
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
        </div>
      )}

      {/* TASK 3: Wastage & Voided Bonos + Sales Log */}
      {currentTask === 'wastage_voids' && (
        <div className="space-y-4">
          <div className="bg-white border border-amber-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="inline-flex flex-wrap gap-1.5 p-1 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => setWastageSubView('pending')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  wastageSubView === 'pending'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am'
                  ? 'ካሸር የሚጠብቁ ቦኖዎች'
                  : 'Pending Cashier Sync'}
              </button>
              <button
                type="button"
                onClick={() => setWastageSubView('summaries')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  wastageSubView === 'summaries'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'ማጠቃለያ እና CSV ወጪ' : 'Bar Summaries & CSV Exports'}
              </button>
            </div>
            <button
              type="button"
              onClick={handleOpenWastageModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg cursor-pointer"
            >
              <AlertTriangle className="w-4 h-4" />
              <span>{language === 'am' ? 'የተሰበረ / ብልሽት መዝግብ' : 'Record Broken Bottle / Wastage'}</span>
            </button>
          </div>

          {wastageSubView === 'pending' ? (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-amber-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {language === 'am'
                      ? 'ካሸር ማረጋገጫ የሚጠብቁ የባር ቦኖዎች'
                      : 'Bar Bonos Awaiting Cashier Sync'}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    {language === 'am'
                      ? `ያልተረከቡ ከአስተናጋጅ የተሰበሰቡ ቦኖዎች፡ ${todaySalesSummary.unsubmittedBonos.length} (${formatETB(
                          todaySalesSummary.unsubmittedTotal
                        )})`
                      : `Unsubmitted bonos collected from waiters: ${todaySalesSummary.unsubmittedBonos.length} (${formatETB(
                          todaySalesSummary.unsubmittedTotal
                        )})`}
                  </p>
                </div>
                {todaySalesSummary.unsubmittedBonos.length > 0 && (
                  <form onSubmit={submitBarmanHandover} className="flex flex-wrap items-end gap-2">
                    <label className="text-[11px] font-semibold text-slate-700">
                      {language === 'am' ? 'በእጅ የተቆጠረ ቦኖ (ETB)' : 'Bono counted in hand (ETB)'}
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        value={handoverCountedAmount}
                        onChange={(event) => setHandoverCountedAmount(event.target.value)}
                        className="mt-1 block w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={todayLocked || busyKey !== null}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#D97706] hover:bg-amber-700 text-white text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 no-print"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {busyKey === 'handover-all'
                          ? language === 'am'
                            ? 'በማስረከብ ላይ...'
                            : 'Sending...'
                          : language === 'am'
                            ? `ለካሸር አስረክብ (${formatETB(todaySalesSummary.unsubmittedTotal)})`
                            : `Submit to Cashier (${formatETB(todaySalesSummary.unsubmittedTotal)})`}
                      </span>
                    </button>
                  </form>
                )}
              </div>
              {todaySalesSummary.pendingCashier.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  {language === 'am'
                    ? 'ሁሉም የባር ቦኖዎች ከካሸር ጋር ተናበዋል።'
                    : 'All Bar Bonos are synced with the Cashier.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {todaySalesSummary.pendingCashier.map((s) => (
                    <div
                      key={s.id}
                      className={`p-3 rounded-lg border flex items-center justify-between gap-2 text-xs tabular-nums ${
                        s.handedOverToCashier
                          ? 'bg-[#ECFDF5]/60 border-emerald-200'
                          : 'bg-amber-50/50 border-amber-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">
                          {s.bonoNumber || s.id.toUpperCase()} · {s.quantity}x {s.itemName}
                        </div>
                        <div className="text-slate-600">
                          <strong className="font-mono text-slate-900">{formatETB(s.totalAmount)}</strong> ·{' '}
                          {s.isCredit
                            ? `Credit · ${s.creditParty || 'Customer'}`
                            : s.handedOverToCashier
                            ? language === 'am'
                              ? 'ተረክቧል · ካሸር የሚጠብቅ'
                              : 'Handed Over · Awaiting Cashier'
                            : language === 'am'
                            ? 'ያልተረከበ (ባር ላይ)'
                            : 'Unsubmitted (Barman)'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={todayLocked}
                        onClick={() => {
                          setVoidTarget(s);
                          setVoidReason('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 font-bold rounded-lg cursor-pointer shrink-0 disabled:opacity-45"
                      >
                        <Ban className="w-3 h-3" />
                        <span>{language === 'am' ? 'ሰርዝ' : 'Void'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="space-y-1 text-xs">
                  <div className="text-sm font-bold text-slate-900">
                    {language === 'am' ? 'የባር ቦኖ ሽያጭ ማጠቃለያ' : 'Bar Bono Sales Summary'}
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    {db.barSales.length} {language === 'am' ? 'ጠቅላላ መዝገቦች' : 'total entries'} ·{' '}
                    {language === 'am' ? 'የዛሬ ገቢ' : 'Today'}:{' '}
                    <strong className="font-mono text-[#2E5A3D]">{formatETB(todaySalesSummary.total)}</strong> ·{' '}
                    {db.barSales.filter((s) => s.voided || s.cashierStatus === 'Voided').length}{' '}
                    {language === 'am' ? 'የተሰረዙ' : 'voided'}
                  </div>
                </div>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `bar-bonos-${todayISO}`,
                      ['Bono #', 'Date', 'Beverage', 'Qty', 'Payment', 'Cashier Status', 'Void Reason', 'Total (ETB)'],
                      db.barSales.map((s) => [
                        s.bonoNumber ?? s.id,
                        s.date,
                        s.itemName,
                        s.quantity,
                        s.isCredit ? `Credit (${s.creditParty ?? 'Customer'})` : s.paymentMethod,
                        s.cashierStatus ?? 'Synced with Cashier',
                        s.voidReason ?? '',
                        s.totalAmount,
                      ])
                    )
                  }
                />
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="space-y-1 text-xs">
                  <div className="text-sm font-bold text-slate-900">
                    {language === 'am' ? 'የባር ስብራት እና ብልሽት ማጠቃለያ' : 'Bar Wastage & Breakage Summary'}
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    {barWastageLogs.length}{' '}
                    {language === 'am' ? 'የተመዘገቡ ስብራቶች/ብልሽቶች (በCSV ማውረድ ይቻላል)' : 'recorded breakage entries (archived for CSV export)'}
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
            </div>
          )}
        </div>
      )}

      {/* TASK 4: Customer Bottles & Returns */}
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

      {/* Void Bar Bono Modal (Mandatory Reason) */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {language === 'am'
                  ? `የባር ቦኖ መሰረዣ (${voidTarget.bonoNumber || voidTarget.id})`
                  : `Void Bar Bono (${voidTarget.bonoNumber || voidTarget.id})`}
              </h3>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              {voidTarget.quantity}x {voidTarget.itemName} ·{' '}
              <strong className="font-mono">{formatETB(voidTarget.totalAmount)}</strong>
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runLocked(`void-${voidTarget.id}`, () => {
                  const res = voidBarSale({ bonoId: voidTarget.id, reason: voidReason });
                  setFeedback({
                    ok: res.ok,
                    text: res.ok
                      ? language === 'am'
                        ? `የባር ቦኖ ${voidTarget.bonoNumber || voidTarget.id} ተሰርዟል።`
                        : `Voided Bar Bono ${voidTarget.bonoNumber || voidTarget.id} with logged reason.`
                      : res.error ?? 'Failed to void Bar Bono.',
                  });
                  if (res.ok) {
                    setVoidTarget(null);
                    setVoidReason('');
                  }
                });
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'የመሰረዣ ምክንያት (ግዴታ)' : 'Void Reason (Mandatory)'}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder={
                    language === 'am'
                      ? 'ለምሳሌ፡ የተሳሳተ ትዕዛዝ / ደንበኛ ሰርዟል'
                      : 'e.g., Wrong order entered / Customer cancelled'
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
                  disabled={busyKey !== null}
                  className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {language === 'am' ? 'ቦኖውን ሰርዝ' : 'Confirm Void'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
