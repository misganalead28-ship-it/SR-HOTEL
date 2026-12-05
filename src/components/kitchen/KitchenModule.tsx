import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  ChefHat,
  Coffee,
  Flame,
  Lock,
  Minus,
  PackageCheck,
  Plus,
  ReceiptText,
  Send,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { BonoTicketType, KitchenBonoOrder, MenuCategory } from '../../types/hotel';
import { isExcludedCatalogItem, isExcludedMenuItem } from '../../utils/catalogLoader';
import { formatDisplayDate, formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import { exportToCSV } from '../../utils/exportUtils';
import { PrintHeader } from '../common/PrintHeader';
import { TableExportBar } from '../common/TableExportBar';

const KITCHEN_CATEGORIES: Array<{ id: 'All' | MenuCategory; labelEn: string; labelAm: string }> = [
  { id: 'All', labelEn: 'All Dishes', labelAm: 'ሁሉም ምግቦች' },
  {
    id: 'Non-Fasting & Meat Dishes',
    labelEn: 'Non-Fasting & Meat Dishes',
    labelAm: 'የፍስክ እና የስጋ ምግቦች',
  },
  { id: 'Fasting Dishes', labelEn: 'Fasting Dishes', labelAm: 'የፆም ምግቦች' },
];

const FLOW_PREFIX: Record<BonoTicketType, string> = {
  kitchen_ticket: 'BN',
  butchery_bono: 'BT',
  jebena_buna: 'JB',
};

const KITCHEN_WASTAGE_REASONS = ['Spoilage', 'Burnt', 'Spilled', 'Expired', 'Other'];

export const KitchenModule: React.FC = () => {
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
    recordKitchenBono,
    voidKitchenBono,
    recordWastage,
    markMenuUnavailableToday,
    recordJebenaBatch,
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

  const [activeFlow, setActiveFlow] = useState<BonoTicketType>('kitchen_ticket');
  const [selectedCategory, setSelectedCategory] = useState<'All' | MenuCategory>('All');
  const [selectedMenuId, setSelectedMenuId] = useState<string>('');
  const [flowSubView, setFlowSubView] = useState<'tickets' | 'availability' | 'batches'>('tickets');
  const [stockSubView, setStockSubView] = useState<'balance' | 'deliveries' | 'pending'>('balance');
  const [bonoNumber, setBonoNumber] = useState<string>(
    () => `BN-${String(db.kitchenBonos.length + 101).padStart(3, '0')}`
  );
  const [bonoQty, setBonoQty] = useState<number>(1);
  const [bonoIsCredit, setBonoIsCredit] = useState(false);
  const [bonoCreditParty, setBonoCreditParty] = useState('');

  // Jebena Buna Batch Count state
  const [batchCount, setBatchCount] = useState('1');
  const [batchCups, setBatchCups] = useState('10');
  const [batchCoffeeKg, setBatchCoffeeKg] = useState('0.25');
  const [batchNotes, setBatchNotes] = useState('');

  const [voidTarget, setVoidTarget] = useState<KitchenBonoOrder | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const [showRequestModal, setShowRequestModal] = useState(false);
  const [reqItemId, setReqItemId] = useState<string>('');
  const [reqQty, setReqQty] = useState<string>('1');
  const [reqNotes, setReqNotes] = useState<string>('');

  const [showWastageModal, setShowWastageModal] = useState(false);
  const [wasteItemId, setWasteItemId] = useState<string>('');
  const [wasteQty, setWasteQty] = useState<string>('1');
  const [wasteReason, setWasteReason] = useState<string>(KITCHEN_WASTAGE_REASONS[0]);
  const [wasteNotes, setWasteNotes] = useState<string>('');

  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const pendingDeliveries = useMemo(
    () =>
      db.requisitions.filter(
        (r) =>
          (r.department === 'Kitchen' || r.department === 'Jebena Buna') &&
          r.status === 'Issued'
      ),
    [db.requisitions]
  );

  const bonoStats = useMemo(() => {
    const pending = db.kitchenBonos.filter(
      (b) => !b.voided && b.cashierStatus === 'Pending Cashier'
    );
    const syncedToday = db.kitchenBonos.filter(
      (b) => !b.voided && b.cashierStatus === 'Synced with Cashier' && b.date === todayISO
    );
    const voidedCount = db.kitchenBonos.filter(
      (b) => b.voided || b.cashierStatus === 'Voided'
    ).length;
    return { pending, syncedToday, voidedCount };
  }, [db.kitchenBonos, todayISO]);

  const todayJebenaBatches = useMemo(() => {
    const rows = (db.jebenaBatches ?? []).filter((b) => b.date === todayISO);
    const totalBatches = rows.reduce((s, b) => s + b.batchCount, 0);
    const totalCups = rows.reduce((s, b) => s + (b.cupsEstimated ?? 0), 0);
    const totalCoffeeKg = rows.reduce((s, b) => s + (b.coffeeKgUsed ?? 0), 0);
    return { count: rows.length, totalBatches, totalCups, totalCoffeeKg };
  }, [db.jebenaBatches, todayISO]);

  useEffect(() => {
    const pendingTotal = pendingDeliveries.length + bonoStats.pending.length;
    registerHeaderTasks(
      'kitchen',
      [
        {
          id: 'kitchen_ticket',
          label: language === 'am' ? 'ኪችን ቲኬት (BN-)' : 'Kitchen Tickets (BN-)',
        },
        {
          id: 'butchery_bono',
          label: language === 'am' ? 'ስጋ ቤት ቦኖ (BT-)' : 'Butchery Bonos (BT-)',
        },
        {
          id: 'jebena_buna',
          label: language === 'am' ? 'የጀበና ቡና ብቻ (JB-)' : 'Jebena Buna Only (JB-)',
        },
        {
          id: 'stock_sync',
          label: language === 'am' ? 'የኪችን ስቶክ እና ዝርዝር' : 'Kitchen Stock & Log',
          badge: pendingTotal > 0 ? pendingTotal : undefined,
        },
      ],
      'kitchen_ticket'
    );
  }, [registerHeaderTasks, language, pendingDeliveries.length, bonoStats.pending.length]);

  useEffect(() => {
    setFlowSubView('tickets');
    setStockSubView('balance');
    if (
      activeTaskId === 'kitchen_ticket' ||
      activeTaskId === 'butchery_bono' ||
      activeTaskId === 'jebena_buna'
    ) {
      setActiveFlow(activeTaskId);
      setSelectedMenuId('');
      setSelectedCategory('All');
      setBonoNumber(
        `${FLOW_PREFIX[activeTaskId]}-${String(db.kitchenBonos.length + 101).padStart(3, '0')}`
      );
    }
  }, [activeTaskId, db.kitchenBonos.length]);

  const kitchenIngredients = useMemo(
    () =>
      db.inventory.filter(
        (i) =>
          i.category === 'food_kitchen' &&
          !isExcludedCatalogItem(i.name, i.subCategory, i.brandOrLocation)
      ),
    [db.inventory]
  );

  const jebenaIngredients = useMemo(() => {
    const coffeeMatches = kitchenIngredients.filter((i) =>
      `${i.name} ${i.amharicName} ${i.subCategory ?? ''}`.toLowerCase().match(/coffee|buna|jebena|ቡና|ጀበና/)
    );
    return coffeeMatches.length > 0 ? coffeeMatches : kitchenIngredients;
  }, [kitchenIngredients]);

  const activeIngredients = activeFlow === 'jebena_buna' ? jebenaIngredients : kitchenIngredients;

  const allFlowMenuItems = useMemo(() => {
    const valid = db.menuItems.filter(
      (m) => !isExcludedMenuItem(m.name, m.amharicName, m.category)
    );
    if (activeFlow === 'butchery_bono') {
      return valid.filter((m) => m.category === 'Butchery & Meat');
    }
    if (activeFlow === 'jebena_buna') {
      return valid.filter((m) => m.station === 'jebena_buna' || m.category === 'Coffee Only');
    }
    return valid.filter((m) => m.station === 'kitchen' && m.category !== 'Butchery & Meat');
  }, [db.menuItems, activeFlow]);

  const flowMenuItems = useMemo(
    () => allFlowMenuItems.filter((m) => m.available && m.unavailableDate !== todayISO),
    [allFlowMenuItems, todayISO]
  );

  const filteredDishes = useMemo(() => {
    if (activeFlow !== 'kitchen_ticket' || selectedCategory === 'All') {
      return flowMenuItems;
    }
    return flowMenuItems.filter((m) => m.category === selectedCategory);
  }, [flowMenuItems, activeFlow, selectedCategory]);

  const activeDish = useMemo(
    () =>
      filteredDishes.find((m) => m.id === selectedMenuId) ??
      flowMenuItems.find((m) => m.id === selectedMenuId) ??
      filteredDishes[0] ??
      flowMenuItems[0],
    [filteredDishes, flowMenuItems, selectedMenuId]
  );

  const formatStreamLabel = (ticketType?: BonoTicketType) => {
    if (ticketType === 'butchery_bono') {
      return language === 'am' ? 'የስጋ ቤት / ቁርጥ ቦኖ' : 'Butchery Bono';
    }
    if (ticketType === 'jebena_buna') {
      return language === 'am' ? 'የጀበና ቡና (ራሱን የቻለ)' : 'Jebena Buna';
    }
    return language === 'am' ? 'ኪችን ቲኬት' : 'Kitchen Ticket';
  };

  const handleOpenRequestModal = () => {
    setReqItemId(activeIngredients[0]?.id ?? '');
    setReqQty('1');
    setReqNotes('');
    setShowRequestModal(true);
  };

  const handleOpenWastageModal = () => {
    setWasteItemId(activeIngredients[0]?.id ?? '');
    setWasteQty('1');
    setWasteReason(KITCHEN_WASTAGE_REASONS[0]);
    setWasteNotes('');
    setShowWastageModal(true);
  };

  const handleSubmitRequisition = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(reqQty);
    if (!reqItemId || q <= 0) return;
    runLocked('req', () => {
      const dept = activeFlow === 'jebena_buna' ? 'Jebena Buna' : 'Kitchen';
      createRequisition({
        itemId: reqItemId,
        quantity: q,
        department: dept,
        requestTarget: 'storekeeper',
        date: todayISO,
        notes: reqNotes.trim() || undefined,
      });
      setShowRequestModal(false);
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `የ${dept === 'Jebena Buna' ? 'ጀበና ቡና' : 'ኪችን'} ግብዓት ጥያቄ ወደ ስቶር ኪፐር ተልኳል።`
            : `${dept} ingredient request sent to Storekeeper.`,
      });
    });
  };

  const handleSubmitWastage = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(wasteQty);
    if (!wasteItemId || q <= 0) return;
    runLocked('wastage', () => {
      const dept = activeFlow === 'jebena_buna' ? 'Jebena Buna' : 'Kitchen';
      const res = recordWastage({
        itemId: wasteItemId,
        quantity: q,
        wastageReason: wasteReason,
        date: todayISO,
        department: dept,
        notes: wasteNotes.trim() || undefined,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record wastage.' });
        return;
      }
      setShowWastageModal(false);
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `የ${dept === 'Jebena Buna' ? 'ጀበና ቡና' : 'ኪችን'} ብክነት (${q}) ተመዝግቦ ከስቶክ ተቀንሷል።`
            : `Recorded ${dept} wastage (${q} · ${wasteReason}) and deducted stock.`,
      });
    });
  };

  const handleRecordBono = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDish || bonoQty <= 0) return;
    if (bonoIsCredit && !bonoCreditParty.trim()) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? 'ለዱቤ ሽያጭ የደንበኛ / ድርጅት ስም ያስገቡ።'
            : 'Please enter the credit customer or corporate party name.',
      });
      return;
    }
    runLocked('bono', () => {
      const prefix = FLOW_PREFIX[activeFlow];
      const nextNum = `${prefix}-${String(db.kitchenBonos.length + 102).padStart(3, '0')}`;
      const usedBono = bonoNumber.trim() || nextNum;

      const res = recordKitchenBono({
        bonoNumber: usedBono,
        menuItemId: activeDish.id,
        quantity: bonoQty,
        ticketType: activeFlow,
        date: todayISO,
        isCredit: bonoIsCredit,
        creditParty: bonoIsCredit ? bonoCreditParty.trim() : undefined,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to record ticket/bono.' });
        return;
      }

      const bonoTotal = Math.round(activeDish.price * bonoQty * 100) / 100;
      const stockLabel =
        activeFlow === 'jebena_buna'
          ? language === 'am'
            ? 'ከጀበና ቡና ክምችት'
            : 'Jebena Buna stock'
          : language === 'am'
          ? 'ከኪችን ክምችት'
          : 'Kitchen stock';
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `${formatStreamLabel(activeFlow)} ${usedBono} (${bonoQty}x ${activeDish.amharicName || activeDish.name} · ${formatETB(bonoTotal)}) ${stockLabel} ተቀንሶ ወደ ካሸር ሪፖርት ተልኳል።`
            : `${formatStreamLabel(activeFlow)} ${usedBono} (${bonoQty}x ${activeDish.name} · ${formatETB(bonoTotal)}) deducted from ${stockLabel} & reported to Cashier.`,
      });
      setBonoQty(1);
      setBonoIsCredit(false);
      setBonoCreditParty('');
      setBonoNumber(nextNum);
    });
  };

  const handleConfirmVoid = (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    runLocked(`void-${voidTarget.id}`, () => {
      const res = voidKitchenBono({ bonoId: voidTarget.id, reason: voidReason });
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
    });
  };

  const handleRecordJebenaBatch = (e: React.FormEvent) => {
    e.preventDefault();
    const count = Math.max(1, Number(batchCount) || 0);
    const cups = Number(batchCups) > 0 ? Number(batchCups) : undefined;
    const coffeeKg = Number(batchCoffeeKg) > 0 ? Number(batchCoffeeKg) : undefined;
    runLocked('jebena-batch', () => {
      const res = recordJebenaBatch({
        date: todayISO,
        batchCount: count,
        cupsEstimated: cups,
        coffeeKgUsed: coffeeKg,
        notes: batchNotes.trim() || undefined,
      });
      setFeedback({
        ok: res.ok,
        text: res.ok
          ? language === 'am'
            ? `${count} የጀበና ቡና ዙር ተመዝግቧል።`
            : `Recorded ${count} Jebena Buna brewed batch(es).`
          : res.error ?? 'Failed to record batch.',
      });
      if (res.ok) {
        setBatchCount('1');
        setBatchNotes('');
      }
    });
  };

  const currentTask = activeTaskId || 'kitchen_ticket';
  const isFlowView =
    currentTask === 'kitchen_ticket' ||
    currentTask === 'butchery_bono' ||
    currentTask === 'jebena_buna';
  const isJebena = activeFlow === 'jebena_buna';

  return (
    <div className="space-y-6">
      <PrintHeader
        reportTitle="Sidama Rediet Hotel — Kitchen, Butchery & Jebena Buna Operations"
        reportSubtitle={`Date: ${formatDisplayDate(todayISO, calendarMode, language)}`}
      />

      {todayLocked && (
        <div className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs font-medium flex items-center gap-2.5 no-print">
          <Lock className="w-4 h-4 text-[#D97706] shrink-0" />
          <span>
            {language === 'am'
              ? `የዛሬ ቀን (${formatDisplayDate(todayISO, calendarMode, language)}) በፋይናንስ ተዘግቷል (Day Locked)። አዲስ ቦኖ ለመመዝገብ ባለቤት ወይም ኦዲት ቀኑን መክፈት አለባቸው።`
              : `Today (${formatDisplayDate(todayISO, calendarMode, language)}) is Day Locked after Finance handover. Owner or Audit must unlock the day before recording new tickets/bonos.`}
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
                <ChefHat className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {language === 'am'
                    ? 'የኪችን፣ ስጋ ቤት እና ጀበና ቡና ማጠቃለያ'
                    : 'Kitchen, Butchery & Jebena Buna Summary'}
                </h2>
                <p className="text-xs text-slate-600">
                  {language === 'am'
                    ? 'ከላይ ከሚገኙት የኪችን ተግባራት አንዱን ይምረጡ ወይም ከታች በቀጥታ ይጀምሩ።'
                    : 'Select any station or stock view from the Header above or launch directly below.'}
                </p>
              </div>
            </div>
            <div className="text-xs font-mono font-bold text-[#2E5A3D] bg-[#ECFDF5] border border-emerald-200 px-3 py-1.5 rounded-lg tabular-nums">
              {language === 'am' ? 'ዛሬ የተናበቡ' : 'Synced Today'}: {bonoStats.syncedToday.length}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <button
              type="button"
              onClick={() => setActiveTaskId('kitchen_ticket')}
              className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ኪችን ቲኬት (BN-)' : 'Kitchen Tickets (BN-)'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#D97706] tabular-nums">
                {db.kitchenBonos.filter((b) => (b.ticketType ?? 'kitchen_ticket') === 'kitchen_ticket' && b.date === todayISO).length}{' '}
                {language === 'am' ? 'ዛሬ' : 'today'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('butchery_bono')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ስጋ ቤት ቦኖ (BT-)' : 'Butchery Bonos (BT-)'}
              </div>
              <div className="mt-1 font-mono font-bold text-slate-700 tabular-nums">
                {db.kitchenBonos.filter((b) => b.ticketType === 'butchery_bono' && b.date === todayISO).length}{' '}
                {language === 'am' ? 'ዛሬ' : 'today'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('jebena_buna')}
              className="p-4 rounded-xl border border-emerald-200 bg-[#ECFDF5]/60 hover:bg-[#ECFDF5] text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'የጀበና ቡና ብቻ (JB-)' : 'Jebena Buna Only (JB-)'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#2E5A3D] tabular-nums">
                {todayJebenaBatches.totalBatches} {language === 'am' ? 'ዙሮች ዛሬ' : 'batches today'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('stock_sync')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'የኪችን ስቶክ እና ዝርዝር' : 'Kitchen Stock & Log'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#D97706] tabular-nums">
                {pendingDeliveries.length + bonoStats.pending.length}{' '}
                {language === 'am' ? 'በመጠባበቅ ላይ' : 'pending actions'}
              </div>
            </button>
          </div>
        </div>
      )}

      {/* FLOW TASKS: Kitchen Tickets / Butchery Bonos / Standalone Jebena Buna */}
      {isFlowView && (
        <div className="space-y-4">
          <div className="bg-white border border-amber-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  isJebena ? 'bg-[#ECFDF5] text-[#4D7C5B]' : 'bg-amber-100 text-[#D97706]'
                }`}
              >
                {isJebena ? (
                  <Coffee className="w-5 h-5" />
                ) : activeFlow === 'butchery_bono' ? (
                  <Flame className="w-5 h-5" />
                ) : (
                  <ChefHat className="w-5 h-5" />
                )}
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {formatStreamLabel(activeFlow)}
                </h2>
                <div className="text-xs text-slate-600 tabular-nums">
                  {language === 'am' ? 'ካሸር የሚጠብቁ' : 'Pending'}:{' '}
                  <strong className="font-mono text-[#D97706]">{bonoStats.pending.length}</strong> ·{' '}
                  {language === 'am' ? 'ዛሬ የተናበቡ' : 'Synced'}:{' '}
                  <strong className="font-mono text-[#2E5A3D]">{bonoStats.syncedToday.length}</strong>
                  {bonoStats.voidedCount > 0 && (
                    <>
                      {' '}
                      · {language === 'am' ? 'የተሰረዙ' : 'Voided'}:{' '}
                      <strong className="font-mono text-rose-700">{bonoStats.voidedCount}</strong>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex flex-wrap gap-1 p-1 bg-[#F8FAFC] border border-slate-200 rounded-xl">
                <button
                  type="button"
                  onClick={() => setFlowSubView('tickets')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer transition-colors ${
                    flowSubView === 'tickets'
                      ? isJebena
                        ? 'bg-[#4D7C5B] text-white'
                        : 'bg-[#D97706] text-white'
                      : 'text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  {language === 'am' ? 'ቲኬት / ቦኖ መዝግብ' : 'Issue Tickets'}
                </button>
                {isJebena && (
                  <button
                    type="button"
                    onClick={() => setFlowSubView('batches')}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer transition-colors ${
                      flowSubView === 'batches'
                        ? 'bg-[#4D7C5B] text-white'
                        : 'text-slate-700 hover:bg-emerald-50'
                    }`}
                  >
                    {language === 'am'
                      ? `የጀበና ዙር (${todayJebenaBatches.totalBatches})`
                      : `Jebena Batches (${todayJebenaBatches.totalBatches})`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFlowSubView('availability')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer transition-colors ${
                    flowSubView === 'availability'
                      ? 'bg-[#D97706] text-white'
                      : 'text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  {language === 'am' ? 'የዛሬ ሜኑ ሁኔታ (QR)' : 'QR Availability'}
                </button>
              </div>
              <button
                type="button"
                onClick={handleOpenRequestModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {isJebena
                    ? language === 'am'
                      ? 'ከስቶር ቡና ጠይቅ'
                      : 'Request Coffee'
                    : language === 'am'
                    ? 'ከስቶር ግብዓት ጠይቅ'
                    : 'Request Stock'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleOpenWastageModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'ብክነት' : 'Wastage'}</span>
              </button>
            </div>
          </div>

          {flowSubView === 'availability' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-4 no-print shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-amber-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {language === 'am'
                      ? 'የተሸጡ/ያለቁ የሜኑ ዝርዝሮችን ለዛሬ ብቻ ይዝጉ (ዋጋ አይቀየርም)'
                      : 'Toggle QR Menu "Unavailable Today" for this Station (Prices Unchanged)'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setFlowSubView('tickets')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{language === 'am' ? 'ወደ ቲኬት መመዝገቢያ' : 'Back to Tickets'}</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2 max-h-96 overflow-y-auto">
                {allFlowMenuItems.map((m) => {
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
          )}

          {flowSubView === 'batches' && isJebena && (
            <div className="bg-white border border-emerald-200 rounded-xl p-5 space-y-4 no-print shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-emerald-100">
                <div className="flex items-center gap-2">
                  <Coffee className="w-4 h-4 text-[#4D7C5B]" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {language === 'am'
                        ? 'የጀበና ቡና ዙር ቆጠራ (Batch Count)'
                        : 'Jebena Buna Brewed Batch Count'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {language === 'am'
                        ? `ዛሬ: ${todayJebenaBatches.totalBatches} ጀበና (~${todayJebenaBatches.totalCups} ስኒ · ${todayJebenaBatches.totalCoffeeKg.toFixed(2)} ኪ.ግ ቡና)`
                        : `Today: ${todayJebenaBatches.totalBatches} brewed Jebenas (~${todayJebenaBatches.totalCups} cups · ${todayJebenaBatches.totalCoffeeKg.toFixed(2)} kg coffee)`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <TableExportBar
                    onExportCsv={() =>
                      exportToCSV(
                        `jebena-batches-${todayISO}`,
                        ['Date', 'Batches', 'Estimated Cups', 'Coffee (kg)', 'Recorded By', 'Notes'],
                        (db.jebenaBatches ?? []).map((b) => [
                          b.date,
                          b.batchCount,
                          b.cupsEstimated ?? '',
                          b.coffeeKgUsed ?? '',
                          b.recordedBy,
                          b.notes ?? '',
                        ])
                      )
                    }
                  />
                  <button
                    type="button"
                    onClick={() => setFlowSubView('tickets')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-emerald-50 rounded-lg cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'ወደ ቲኬት' : 'Back to Tickets'}</span>
                  </button>
                </div>
              </div>

              <form onSubmit={handleRecordJebenaBatch} className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'የጀበና ብዛት' : 'Jebena Batches'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={batchCount}
                    onChange={(e) => setBatchCount(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'ግምት ስኒ (Cups)' : 'Est. Cups'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={batchCups}
                    onChange={(e) => setBatchCups(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'የቡና ኪ.ግ' : 'Coffee (kg)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.05"
                    value={batchCoffeeKg}
                    onChange={(e) => setBatchCoffeeKg(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'ማስታወሻ' : 'Notes'}
                  </label>
                  <input
                    type="text"
                    value={batchNotes}
                    onChange={(e) => setBatchNotes(e.target.value)}
                    placeholder={language === 'am' ? 'ጠዋት / ከሰዓት ዙር' : 'Morning / Afternoon'}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={todayLocked || busyKey !== null}
                    className="w-full py-2.5 bg-[#4D7C5B] hover:bg-[#3B6448] text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {language === 'am' ? '+ ዙር መዝግብ' : '+ Log Batch'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {flowSubView === 'tickets' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 no-print">
              {/* Left 2 Cols: Item Selection */}
              <div className="lg:col-span-2 bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center gap-2 pb-3 border-b border-amber-100">
                  <UtensilsCrossed className="w-5 h-5 text-[#D97706]" />
                  <h3 className="text-base font-bold text-slate-900">
                    {activeFlow === 'butchery_bono'
                      ? language === 'am'
                        ? 'የስጋ ቤት / ቁርጥ ምርጫ'
                        : 'Select Butchery / Meat Item'
                      : isJebena
                      ? language === 'am'
                        ? 'የጀበና ቡና አገልግሎት (የጀበና ቡና ብቻ)'
                        : 'Jebena Buna Service (Coffee Only — Separated from Bar)'
                      : language === 'am'
                      ? 'የምግብ ዝርዝር (የፍስክ እና የፆም)'
                      : 'Select Dish (Non-Fasting & Fasting)'}
                  </h3>
                </div>

                {activeFlow === 'kitchen_ticket' && (
                  <div className="flex flex-wrap gap-1.5">
                    {KITCHEN_CATEGORIES.map((cat) => (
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
                )}

                {isJebena && (
                  <div className="p-3 rounded-lg bg-[#ECFDF5] border border-emerald-200 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#2E5A3D]">
                      {language === 'am'
                        ? 'የጀበና ቡና ከባር ተለይቶ ይሰራል (የጀበና ቡና ብቻ)'
                        : 'Standalone Jebena Buna Station (Jebena Buna Only · Separated from Bar)'}
                    </span>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {jebenaIngredients
                        .slice(0, 2)
                        .map(
                          (i) =>
                            `${language === 'am' ? i.amharicName || i.name : i.name}: ${
                              i.jebenaQty ?? 0
                            } ${i.unit}`
                        )
                        .join(' · ')}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-96 overflow-y-auto pr-1">
                  {filteredDishes.map((dish) => {
                    const isSelected = activeDish?.id === dish.id;
                    return (
                      <button
                        key={dish.id}
                        type="button"
                        onClick={() => setSelectedMenuId(dish.id)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? isJebena
                              ? 'bg-[#ECFDF5] text-[#1E3F2B] border-[#4D7C5B] ring-1 ring-[#4D7C5B]/30 shadow-xs'
                              : 'bg-amber-100 text-amber-950 border-[#D97706] ring-1 ring-[#D97706]/30 shadow-xs'
                            : 'bg-[#F8FAFC] hover:bg-amber-50/60 border-slate-200 text-slate-900'
                        }`}
                      >
                        <div className="text-xs font-bold leading-snug line-clamp-2">
                          {language === 'am' ? dish.amharicName || dish.name : dish.name}
                        </div>
                        <div
                          className={`mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums ${
                            isSelected
                              ? isJebena
                                ? 'text-[#2E5A3D]'
                                : 'text-amber-900'
                              : 'text-slate-600'
                          }`}
                        >
                          <span>
                            {dish.category === 'Fasting Dishes'
                              ? language === 'am'
                                ? 'ፆም'
                                : 'Fasting'
                              : dish.category === 'Butchery & Meat'
                              ? language === 'am'
                                ? 'ስጋ ቤት'
                                : 'Butchery'
                              : dish.category === 'Coffee Only'
                              ? language === 'am'
                                ? 'ጀበና ቡና'
                                : 'Jebena'
                              : language === 'am'
                              ? 'ፍስክ'
                              : 'Non-Fasting'}
                          </span>
                          <strong>{formatETB(dish.price)}</strong>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Col: Bono / Ticket Entry Form */}
              <form
                onSubmit={handleRecordBono}
                className="bg-white border border-amber-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <div className="flex items-center gap-2 pb-3 border-b border-amber-100">
                  <ReceiptText className="w-5 h-5 text-[#D97706]" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {activeFlow === 'butchery_bono'
                        ? language === 'am'
                          ? 'የስጋ ቤት ቦኖ መመዝገቢያ'
                          : 'Record Butchery Bono'
                        : isJebena
                        ? language === 'am'
                          ? 'የጀበና ቡና ቲኬት / ቦኖ'
                          : 'Record Jebena Buna Ticket'
                        : language === 'am'
                        ? 'የኪችን ቲኬት መመዝገቢያ'
                        : 'Record Kitchen Ticket'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {isJebena
                        ? language === 'am'
                          ? 'ወደ ካሸር ይላካል እና የጀበና ቡና ስቶክ ይቀንሳል'
                          : 'Syncs to Cashier & deducts standalone Jebena Buna stock'
                        : language === 'am'
                        ? 'ወደ ካሸር በቀጥታ ይላካል እና የኪችን ግብዓት ይቀንሳል'
                        : 'Syncs to Cashier queue & deducts kitchen ingredients'}
                    </p>
                  </div>
                </div>

                <div className="space-y-3.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'ቦኖ / ቲኬት ቁጥር' : 'Ticket / Bono Number'}
                    </label>
                    <input
                      type="text"
                      required
                      value={bonoNumber}
                      onChange={(e) => setBonoNumber(e.target.value)}
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg font-mono text-sm font-bold"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {language === 'am' ? 'ዝርዝር ይምረጡ (LOV)' : 'Select Item (LOV)'}
                    </label>
                    <select
                      value={activeDish?.id ?? ''}
                      onChange={(e) => setSelectedMenuId(e.target.value)}
                      className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-medium"
                    >
                      {flowMenuItems.map((d) => (
                        <option key={d.id} value={d.id}>
                          {language === 'am' ? d.amharicName || d.name : d.name} — {formatETB(d.price)}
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
                        onClick={() => setBonoQty((q) => Math.max(1, q - 1))}
                        className="w-10 h-10 rounded-lg border border-slate-300 bg-[#F8FAFC] hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        required
                        value={bonoQty}
                        onChange={(e) => setBonoQty(Math.max(1, Number(e.target.value) || 1))}
                        className="flex-1 h-10 px-3 text-center border border-slate-300 rounded-lg font-mono text-base font-bold tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => setBonoQty((q) => q + 1)}
                        className="w-10 h-10 rounded-lg border border-slate-300 bg-[#F8FAFC] hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="pt-1 space-y-2">
                    <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bonoIsCredit}
                        onChange={(e) => setBonoIsCredit(e.target.checked)}
                        className="rounded border-slate-300 text-[#D97706]"
                      />
                      <span>
                        {language === 'am' ? 'በዱቤ ትዕዛዝ (Credit Order)' : 'Credit Sale (Unpaid)'}
                      </span>
                    </label>
                    {bonoIsCredit && (
                      <input
                        type="text"
                        required
                        value={bonoCreditParty}
                        onChange={(e) => setBonoCreditParty(e.target.value)}
                        placeholder={
                          language === 'am'
                            ? 'የደንበኛ / ድርጅት ስም...'
                            : 'Customer or Corporate name...'
                        }
                        className="w-full px-3 py-2 border border-amber-300 bg-amber-50/40 rounded-lg text-sm"
                      />
                    )}
                  </div>

                  {activeDish && (
                    <div
                      className={`p-3.5 rounded-xl border flex items-center justify-between tabular-nums ${
                        isJebena
                          ? 'bg-[#ECFDF5] border-emerald-200 text-[#2E5A3D]'
                          : 'bg-amber-50 border-amber-200 text-slate-900'
                      }`}
                    >
                      <span className="font-semibold">
                        {language === 'am' ? 'የቦኖ ጠቅላላ' : 'Ticket Total'}
                      </span>
                      <span
                        className={`text-lg font-mono font-bold ${
                          isJebena ? 'text-[#2E5A3D]' : 'text-[#D97706]'
                        }`}
                      >
                        {formatETB(activeDish.price * bonoQty)}
                      </span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={!activeDish || todayLocked || busyKey !== null}
                    className={`w-full py-3 text-white text-sm font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-50 ${
                      isJebena
                        ? 'bg-[#4D7C5B] hover:bg-[#3B6448]'
                        : 'bg-[#D97706] hover:bg-amber-700'
                    }`}
                  >
                    {language === 'am' ? 'መዝግብ እና ወደ ካሸር ላክ' : 'Record & Send to Cashier'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* STOCK & LOG TASK */}
      {currentTask === 'stock_sync' && (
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
                {language === 'am' ? 'የግብዓት ክምችት' : 'Ingredient Balances'}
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
                  ? `ከስቶር የመጡ (${pendingDeliveries.length})`
                  : `Incoming Deliveries (${pendingDeliveries.length})`}
              </button>
              <button
                type="button"
                onClick={() => setStockSubView('pending')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  stockSubView === 'pending'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am'
                  ? `ካሸር የሚጠብቁ (${bonoStats.pending.length})`
                  : `Pending Cashier Tickets (${bonoStats.pending.length})`}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <TableExportBar
                onExportCsv={() =>
                  exportToCSV(
                    `kitchen-bonos-${todayISO}`,
                    [
                      'Bono #',
                      'Stream',
                      'Date',
                      'Item',
                      'Qty',
                      'Total (ETB)',
                      'Cashier Status',
                      'Void Reason',
                    ],
                    db.kitchenBonos.map((b) => [
                      b.bonoNumber,
                      b.ticketType ?? 'kitchen_ticket',
                      b.date,
                      b.dishName,
                      b.quantity,
                      b.totalAmount,
                      b.cashierStatus,
                      b.voidReason ?? '',
                    ])
                  )
                }
              />
              <button
                type="button"
                onClick={handleOpenRequestModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'ከስቶር ግብዓት ጠይቅ' : 'Request Stock'}</span>
              </button>
              <button
                type="button"
                onClick={handleOpenWastageModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'ብክነት መዝግብ' : 'Wastage'}</span>
              </button>
            </div>
          </div>

          {stockSubView === 'deliveries' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-center justify-between pb-2.5 border-b border-amber-100">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <PackageCheck className="w-5 h-5 text-[#D97706]" />
                  <span>
                    {language === 'am'
                      ? 'ከስቶር የመጡ ግብዓቶችን መረከብ (ኪችን እና ጀበና ቡና)'
                      : 'Incoming Store Deliveries (Kitchen & Jebena Buna)'}
                  </span>
                </div>
                <span className="text-xs font-mono font-bold text-[#D97706]">
                  {pendingDeliveries.length}
                </span>
              </div>

              {pendingDeliveries.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  {language === 'am'
                    ? 'በመጠባበቅ ላይ ያለ የስቶር ርክክብ የለም።'
                    : 'No pending incoming deliveries.'}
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
                          {req.department} · {req.quantity} {req.unit} · {req.itemName}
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
                                  ? `${req.quantity} ${req.unit} ${req.itemName} በ${req.department} ተረክቧል።`
                                  : `Confirmed receipt of ${req.quantity} ${req.unit} ${req.itemName} in ${req.department}.`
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

          {stockSubView === 'pending' && (
            <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-center justify-between pb-2.5 border-b border-amber-100">
                <h3 className="text-sm font-bold text-slate-900">
                  {language === 'am'
                    ? 'ካሸር ማረጋገጫ የሚጠብቁ ቲኬቶች / ቦኖዎች'
                    : 'Tickets & Bonos Awaiting Cashier Sync'}
                </h3>
                <span className="text-xs font-mono font-bold text-[#D97706]">
                  {bonoStats.pending.length}
                </span>
              </div>
              {bonoStats.pending.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  {language === 'am'
                    ? 'ሁሉም የኪችን፣ ስጋ ቤት እና ጀበና ቡና ቲኬቶች ከካሸር ጋር ተናበዋል።'
                    : 'All Kitchen, Butchery & Jebena Buna tickets are synced with Cashier.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {bonoStats.pending.map((b) => (
                    <div
                      key={b.id}
                      className="p-3 rounded-lg bg-amber-50/50 border border-amber-200 text-xs flex items-center justify-between gap-2 tabular-nums"
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold text-slate-900">
                          {b.bonoNumber} · {b.quantity}x {b.dishName}
                        </div>
                        <div className="text-slate-600">
                          <strong className="font-mono text-slate-900">{formatETB(b.totalAmount)}</strong>{' '}
                          · {formatStreamLabel(b.ticketType)}
                          {b.isCredit ? ` · Credit (${b.creditParty})` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={todayLocked}
                        onClick={() => {
                          setVoidTarget(b);
                          setVoidReason('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold rounded-lg cursor-pointer shrink-0 no-print disabled:opacity-50"
                      >
                        <Ban className="w-3 h-3" />
                        <span>{language === 'am' ? 'ሰርዝ' : 'Void'}</span>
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
                  {language === 'am'
                    ? 'የኪችን እና የጀበና ቡና ስቶክ ክምችት'
                    : 'Kitchen & Jebena Buna Stock Balance'}
                </span>
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `kitchen-jebena-stock-${todayISO}`,
                      ['Ingredient', 'Unit', 'Kitchen Bal', 'Jebena Buna Bal', 'Main Store'],
                      kitchenIngredients.map((item) => [
                        item.name,
                        item.unit,
                        item.kitchenQty ?? 0,
                        item.jebenaQty ?? 0,
                        item.quantity,
                      ])
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#F8FAFC] border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Ingredient</th>
                      <th className="py-2.5 px-4 text-right">Kitchen Bal</th>
                      <th className="py-2.5 px-4 text-right">Jebena Buna Bal</th>
                      <th className="py-2.5 px-4 text-right">Main Store</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {kitchenIngredients.map((item) => (
                      <tr key={item.id} className="hover:bg-amber-50/40">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {language === 'am' ? item.amharicName || item.name : item.name}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                          {item.kitchenQty ?? 0} {item.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-[#2E5A3D]">
                          {item.jebenaQty ?? 0} {item.unit}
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

      {/* Void Bono Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Ban className="w-5 h-5 text-rose-600" />
                <h3 className="text-base font-bold text-slate-900">
                  {language === 'am'
                    ? `ቦኖ መሰረዣ (${voidTarget.bonoNumber})`
                    : `Void Ticket (${voidTarget.bonoNumber})`}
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
                {voidTarget.quantity}x {voidTarget.dishName} · {formatETB(voidTarget.totalAmount)}
              </div>
              <div className="text-slate-500">
                {formatStreamLabel(voidTarget.ticketType)} · {voidTarget.cashierStatus}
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
                      ? 'ለምሳሌ፡ ደንበኛ ትዕዛዝ ሰረዘ / የተሳሳተ ብዛት...'
                      : 'e.g., Customer cancelled order or wrong item entry'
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

      {/* Request Ingredients Modal */}
      {showRequestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {isJebena
                  ? language === 'am'
                    ? 'ለጀበና ቡና ከስቶር ቡና መጠየቂያ'
                    : 'Request Coffee Stock for Jebena Buna'
                  : language === 'am'
                  ? 'ከስቶር ግብዓት መጠየቂያ'
                  : 'Request Ingredients from Store'}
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
                  {language === 'am' ? 'ግብዓት ይምረጡ (LOV)' : 'Select Ingredient (LOV)'}
                </label>
                <select
                  value={reqItemId}
                  onChange={(e) => setReqItemId(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                >
                  {activeIngredients.map((i) => (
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

      {/* Wastage Modal */}
      {showWastageModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {isJebena
                  ? language === 'am'
                    ? 'የጀበና ቡና ብክነት መመዝገቢያ'
                    : 'Record Jebena Buna Wastage'
                  : language === 'am'
                  ? 'የኪችን ብክነት / ብልሽት መመዝገቢያ'
                  : 'Record Kitchen Wastage / Spoilage'}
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
                  {language === 'am' ? 'ግብዓት (LOV)' : 'Ingredient (LOV)'}
                </label>
                <select
                  value={wasteItemId}
                  onChange={(e) => setWasteItemId(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                >
                  {activeIngredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {language === 'am' ? i.amharicName || i.name : i.name} (
                      {isJebena ? `Jebena: ${i.jebenaQty ?? 0}` : `Kitchen: ${i.kitchenQty ?? 0}`}{' '}
                      {i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {language === 'am' ? 'ምክንያት' : 'Reason'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {KITCHEN_WASTAGE_REASONS.map((r) => (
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
                  {language === 'am' ? 'ብክነት መዝግብ' : 'Record Wastage'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
