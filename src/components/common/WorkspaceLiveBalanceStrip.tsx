import React, { useMemo } from 'react';
import { CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import {
  computeCashierBonoStockByDenom,
  computeDropBoxTotalsByStation,
  computeThreeWayAuditSummary,
  computeWaiterBonoStockByDenom,
  roundBonoAmount,
} from '../../utils/bonoUtils';
import { isExcludedCatalogItem } from '../../utils/catalogLoader';
import { formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import { resolveActiveWaiters } from '../../utils/staffHelpers';

interface StripCell {
  label: string;
  value: string;
  sublabel: string;
  tone?: 'gold' | 'sage' | 'neutral' | 'warn';
  statusIcon?: 'ok' | 'warn' | 'idle';
  action?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
  };
}

export const WorkspaceLiveBalanceStrip: React.FC = () => {
  const {
    db,
    activeModule,
    activeUser,
    language,
    isDateLocked,
    handoverBarBonosToCashier,
  } = useHotel();
  const [handoverNotice, setHandoverNotice] = React.useState<{ ok: boolean; text: string } | null>(
    null
  );
  const todayISO = getTodayISO();
  const isAm = language === 'am';
  const todayLocked = isDateLocked(todayISO);

  const handleBarHandover = React.useCallback(() => {
    const res = handoverBarBonosToCashier();
    if (!res.ok) {
      setHandoverNotice({ ok: false, text: res.error ?? 'Handover failed.' });
      return;
    }
    setHandoverNotice({
      ok: true,
      text: isAm
        ? `${res.count ?? 0} ቦኖዎች (${formatETB(res.totalAmount ?? 0)}) ወደ ካሸር ተረክበዋል — ያልተረከበ ባላንስ ወደ 0.00 ETB ተመልሷል።`
        : `Handed over ${res.count ?? 0} bono(s) (${formatETB(res.totalAmount ?? 0)}) to Cashier — unsubmitted balance reset to 0.00 ETB.`,
    });
  }, [handoverBarBonosToCashier, isAm]);

  const strip = useMemo<{ title: string; cells: StripCell[] } | null>(() => {
    const entries = db.bonoHandoverEntries ?? [];

    // 1. BAR LIVE BALANCE STRIP
    if (activeModule === 'bar') {
      const barItems = db.inventory.filter(
        (i) =>
          i.category !== 'fixed_assets' &&
          (i.category === 'beverages_bar' || (i.barQty ?? 0) > 0) &&
          i.id !== 'inv-coffee' &&
          !i.name.toLowerCase().includes('coffee') &&
          !isExcludedCatalogItem(i.name, i.subCategory, i.brandOrLocation)
      );
      const barShelfValue = roundBonoAmount(
        barItems.reduce((sum, item) => sum + (item.barQty ?? 0) * item.wacCost, 0)
      );
      const barShelfUnits = roundBonoAmount(
        barItems.reduce((sum, item) => sum + (item.barQty ?? 0), 0)
      );
      const barWastageToday = roundBonoAmount(
        db.movements
          .filter((m) => m.type === 'wastage' && m.department === 'Bar' && m.date === todayISO)
          .reduce((sum, m) => sum + m.totalValue, 0)
      );

      // Unsubmitted bonos collected from waiters (resets to 0 upon handover or Cashier sync)
      const unsubmittedBonos = db.barSales.filter(
        (s) =>
          s.date === todayISO &&
          !s.voided &&
          s.cashierStatus !== 'Voided' &&
          (s.cashierStatus ?? 'Synced with Cashier') === 'Pending Cashier' &&
          !s.handedOverToCashier
      );
      const unsubmittedTotal = roundBonoAmount(
        unsubmittedBonos.reduce((sum, s) => sum + s.totalAmount, 0)
      );
      const unsubmittedCount = unsubmittedBonos.length;

      const todayBarSales = db.barSales.filter(
        (s) => s.date === todayISO && !s.voided && s.cashierStatus !== 'Voided'
      );
      const handedOverTodayTotal = roundBonoAmount(
        todayBarSales
          .filter(
            (s) =>
              Boolean(s.handedOverToCashier) ||
              (s.cashierStatus ?? 'Synced with Cashier') === 'Synced with Cashier'
          )
          .reduce((sum, s) => sum + s.totalAmount, 0)
      );
      const syncedTodayTotal = roundBonoAmount(
        todayBarSales
          .filter((s) => (s.cashierStatus ?? 'Synced with Cashier') === 'Synced with Cashier')
          .reduce((sum, s) => sum + s.totalAmount, 0)
      );
      const awaitingCashierAcceptTotal = roundBonoAmount(
        todayBarSales
          .filter(
            (s) =>
              Boolean(s.handedOverToCashier) &&
              (s.cashierStatus ?? 'Synced with Cashier') === 'Pending Cashier'
          )
          .reduce((sum, s) => sum + s.totalAmount, 0)
      );

      const openCustomerBottles = db.bottleReturns.filter(
        (b) => b.partyType === 'Customer' && (b.returnStatus ?? 'Pending') !== 'Full Return'
      );
      let pendingBottles = 0;
      let pendingCrates = 0;
      for (const b of openCustomerBottles) {
        const rem = Math.max(0, b.quantity - (b.returnedQty ?? 0));
        if (b.unit === 'Crate') pendingCrates += rem;
        else pendingBottles += rem;
      }

      const emptyLabel =
        pendingCrates > 0
          ? isAm
            ? `${pendingBottles} ጠርሙስ · ${pendingCrates} ሳጥን`
            : `${pendingBottles} btl · ${pendingCrates} cr`
          : isAm
          ? `${pendingBottles} ጠርሙስ`
          : `${pendingBottles} btl`;

      return {
        title: isAm ? 'የባር ቀጥታ ባላንስ' : 'Bar Live Balance',
        cells: [
          {
            label: isAm
              ? 'ያልተረከቡ ከአስተናጋጅ የተሰበሰቡ ቦኖዎች'
              : 'Unsubmitted Bonos Collected (Waiters)',
            value: formatETB(unsubmittedTotal),
            sublabel:
              unsubmittedCount > 0
                ? isAm
                  ? `${unsubmittedCount} ቦኖዎች ተሰብስበዋል · ለካሸር ርክክብ ዝግጁ`
                  : `${unsubmittedCount} bono(s) collected · Ready for handover`
                : isAm
                ? 'ሁሉም ተረክበዋል · ወደ 0.00 ብር ተመልሷል'
                : 'Reset to 0.00 ETB · All bonos handed over',
            tone: unsubmittedCount > 0 ? 'gold' : 'sage',
            statusIcon: unsubmittedCount === 0 ? 'ok' : undefined,
            action:
              unsubmittedCount > 0
                ? {
                    label: isAm ? 'ቦኖ አስረክብ' : 'Hand Over',
                    onClick: handleBarHandover,
                    disabled: todayLocked,
                  }
                : undefined,
          },
          {
            label: isAm ? 'የባር መደርደሪያ ጠቅላላ ዋጋ' : 'Bar Shelf Stock Value',
            value: formatETB(barShelfValue),
            sublabel: isAm
              ? `${barShelfUnits} ፍሬ በመደርደሪያ${
                  barWastageToday > 0 ? ` · ብልሽት ${formatETB(barWastageToday, false)}` : ''
                }`
              : `${barShelfUnits} units on shelf${
                  barWastageToday > 0 ? ` · Wastage ${formatETB(barWastageToday, false)}` : ''
                }`,
            tone: 'sage',
          },
          {
            label: isAm
              ? 'ዛሬ የተረከቡ ቦኖዎች እና ባዶ ጠርሙስ'
              : 'Handed Over Today & Empty Bottles',
            value: formatETB(handedOverTodayTotal),
            sublabel: isAm
              ? `የተናበበ ${formatETB(syncedTodayTotal, false)}${
                  awaitingCashierAcceptTotal > 0
                    ? ` · ካሸር የሚጠብቅ ${formatETB(awaitingCashierAcceptTotal, false)}`
                    : ''
                } · ባዶ ጠርሙስ: ${emptyLabel}`
              : `Synced ${formatETB(syncedTodayTotal, false)}${
                  awaitingCashierAcceptTotal > 0
                    ? ` · Awaiting accept ${formatETB(awaitingCashierAcceptTotal, false)}`
                    : ''
                } · Empty: ${emptyLabel}`,
            tone: pendingBottles + pendingCrates > 0 ? 'warn' : 'neutral',
          },
        ],
      };
    }

    // 2. CASHIER LIVE BALANCE STRIP
    if (activeModule === 'cashier') {
      const cashierIdSet = new Set<string>();
      if (activeUser.role === 'cashier') {
        cashierIdSet.add(activeUser.id);
      } else {
        db.users.filter((u) => u.role === 'cashier' && u.active).forEach((u) => cashierIdSet.add(u.id));
        entries.forEach((e) => e.cashierId && cashierIdSet.add(e.cashierId));
      }
      const scopedCashierIds = cashierIdSet.size > 0 ? Array.from(cashierIdSet) : [activeUser.id];

      let poolQty = 0;
      let poolValue = 0;
      for (const cid of scopedCashierIds) {
        const stockMap = computeCashierBonoStockByDenom(entries, cid);
        for (const [val, qty] of stockMap.entries()) {
          poolQty += qty;
          poolValue += val * qty;
        }
      }
      poolValue = roundBonoAmount(poolValue);

      const waiters = resolveActiveWaiters(db.employees, db.users);
      const scopeCashierId = activeUser.role === 'cashier' ? activeUser.id : '';
      let waiterFloatValue = 0;
      let waiterFloatQty = 0;
      let unsettledWaiterCount = 0;
      for (const w of waiters) {
        const held = computeWaiterBonoStockByDenom(entries, scopeCashierId, w.id);
        if (held.size > 0) {
          unsettledWaiterCount += 1;
          for (const [val, qty] of held.entries()) {
            waiterFloatQty += qty;
            waiterFloatValue += val * qty;
          }
        }
      }
      waiterFloatValue = roundBonoAmount(waiterFloatValue);

      const todayTx = db.transactions.filter(
        (tx) => tx.date === todayISO && tx.status !== 'Rejected'
      );
      const todayIncomeTx = todayTx.filter((tx) => tx.type === 'income');
      const todayExpenses = roundBonoAmount(
        todayTx.filter((tx) => tx.type === 'expense').reduce((s, tx) => s + tx.amount, 0)
      );
      const cashCollected = roundBonoAmount(
        todayIncomeTx
          .filter((tx) => tx.paymentMethod === 'Cash' && (!tx.isCredit || tx.creditSettled))
          .reduce((s, tx) => s + tx.amount, 0)
      );
      const bankTelebirrCollected = roundBonoAmount(
        todayIncomeTx
          .filter((tx) => tx.paymentMethod !== 'Cash' && (!tx.isCredit || tx.creditSettled))
          .reduce((s, tx) => s + tx.amount, 0)
      );
      const approvedCredit = roundBonoAmount(
        todayIncomeTx
          .filter((tx) => tx.isCredit && !tx.creditSettled && tx.status === 'Approved')
          .reduce((s, tx) => s + tx.amount, 0)
      );
      const collectedTotal = roundBonoAmount(
        cashCollected + bankTelebirrCollected + approvedCredit
      );

      const pendingBarSyncTotal = roundBonoAmount(
        db.barSales
          .filter(
            (s) =>
              !s.voided &&
              s.cashierStatus !== 'Voided' &&
              (s.cashierStatus ?? 'Synced with Cashier') === 'Pending Cashier'
          )
          .reduce((s, b) => s + b.totalAmount, 0)
      );
      const pendingKitchenSyncTotal = roundBonoAmount(
        db.kitchenBonos
          .filter((k) => !k.voided && k.cashierStatus === 'Pending Cashier')
          .reduce((s, k) => s + k.totalAmount, 0)
      );
      const pendingSyncTotal = roundBonoAmount(pendingBarSyncTotal + pendingKitchenSyncTotal);

      return {
        title: isAm ? 'የካሸር ቀጥታ ባላንስ' : 'Cashier Live Balance',
        cells: [
          {
            label: isAm
              ? 'የዛሬ የተሰበሰበ ጠቅላላ (ጥሬ + ባንክ + ዱቤ)'
              : "Today's Collected Total",
            value: formatETB(collectedTotal),
            sublabel: isAm
              ? `ጥሬ ${formatETB(cashCollected, false)} · ባንክ ${formatETB(
                  bankTelebirrCollected,
                  false
                )} · ዱቤ ${formatETB(approvedCredit, false)}${
                  todayExpenses > 0 ? ` · ወጪ ${formatETB(todayExpenses, false)}` : ''
                }`
              : `Cash ${formatETB(cashCollected, false)} · Bank ${formatETB(
                  bankTelebirrCollected,
                  false
                )} · Credit ${formatETB(approvedCredit, false)}${
                  todayExpenses > 0 ? ` · Exp ${formatETB(todayExpenses, false)}` : ''
                }`,
            tone: 'gold',
          },
          {
            label: isAm ? 'የካሸር ቦኖ ገንዳ ባላንስ' : 'Cashier Bono Pool Balance',
            value: formatETB(poolValue),
            sublabel: isAm
              ? `በመሳቢያ ውስጥ: ${poolQty} ቦኖዎች`
              : `${poolQty} bonos available in pool`,
            tone: 'sage',
          },
          {
            label: isAm ? 'ያልተዘጉ ፍሎቶች እና የሚጠብቁ ቦኖዎች' : 'Open Floats & Pending Sync',
            value: formatETB(waiterFloatValue),
            sublabel: isAm
              ? `${unsettledWaiterCount} አስተናጋጅ (${waiterFloatQty} ቦኖ)${
                  pendingSyncTotal > 0 ? ` · የሚጠብቅ ${formatETB(pendingSyncTotal, false)}` : ''
                }`
              : `${unsettledWaiterCount} waiter(s) (${waiterFloatQty} bonos)${
                  pendingSyncTotal > 0 ? ` · Pending sync ${formatETB(pendingSyncTotal, false)}` : ''
                }`,
            tone: waiterFloatValue > 0 || pendingSyncTotal > 0 ? 'warn' : 'neutral',
          },
        ],
      };
    }

    // 3. STORE LIVE BALANCE STRIP
    if (activeModule === 'store') {
      const consumableInventory = db.inventory.filter((i) => i.category !== 'fixed_assets');
      const totalStoreValue = roundBonoAmount(
        consumableInventory.reduce((s, i) => s + i.quantity * i.wacCost, 0)
      );
      const lowStockCount = consumableInventory.filter((i) => i.quantity <= i.minThreshold).length;

      const todayOut = db.movements.filter(
        (m) => m.type === 'stock_out' && m.date === todayISO
      );
      const barOut = roundBonoAmount(
        todayOut.filter((m) => m.department === 'Bar').reduce((s, m) => s + m.totalValue, 0)
      );
      const kitchenOut = roundBonoAmount(
        todayOut.filter((m) => m.department === 'Kitchen').reduce((s, m) => s + m.totalValue, 0)
      );
      const bunaOut = roundBonoAmount(
        todayOut.filter((m) => m.department === 'Jebena Buna').reduce((s, m) => s + m.totalValue, 0)
      );
      const issuedTodayTotal = roundBonoAmount(
        todayOut.reduce((s, m) => s + m.totalValue, 0)
      );

      let openCrates = 0;
      let openBottles = 0;
      for (const b of db.bottleReturns) {
        const rem = Math.max(0, b.quantity - (b.returnedQty ?? 0));
        if ((b.returnStatus ?? 'Pending') === 'Full Return' || rem === 0) continue;
        if (b.unit === 'Crate') openCrates += rem;
        else openBottles += rem;
      }

      return {
        title: isAm ? 'የስቶር ቀጥታ ባላንስ' : 'Store Live Balance',
        cells: [
          {
            label: isAm ? 'ጠቅላላ የስቶር ክምችት ዋጋ' : 'Total Store Inventory Value',
            value: formatETB(totalStoreValue),
            sublabel: isAm
              ? `${consumableInventory.length} ዕቃዎች · ${lowStockCount} ዝቅተኛ ክምችት`
              : `${consumableInventory.length} items · ${lowStockCount} low stock`,
            tone: 'sage',
          },
          {
            label: isAm
              ? 'ዛሬ የወጣ (ባር / ኪችን / ቡና)'
              : 'Issued Today (Bar / Kitchen / Buna)',
            value: formatETB(issuedTodayTotal),
            sublabel: isAm
              ? `ባር ${formatETB(barOut, false)} · ኪችን ${formatETB(
                  kitchenOut,
                  false
                )} · ቡና ${formatETB(bunaOut, false)}`
              : `Bar ${formatETB(barOut, false)} · Kitchen ${formatETB(
                  kitchenOut,
                  false
                )} · Buna ${formatETB(bunaOut, false)}`,
            tone: 'gold',
          },
          {
            label: isAm
              ? 'ያልተመለሱ ባዶ ጠርሙሶች / ሳጥኖች'
              : 'Net Unreturned Empty Bottles / Crates',
            value: isAm
              ? `${openCrates} ሳጥን · ${openBottles} ጠርሙስ`
              : `${openCrates} Crates · ${openBottles} Bottles`,
            sublabel: isAm
              ? 'ከደንበኞች እና ከቢራ አከፋፋዮች ያልተዘጉ'
              : 'Open balance across Customers & Distributors',
            tone: openCrates + openBottles > 0 ? 'warn' : 'neutral',
          },
        ],
      };
    }

    // 4. KITCHEN LIVE BALANCE STRIP
    if (activeModule === 'kitchen') {
      const dropBoxes = computeDropBoxTotalsByStation(entries, todayISO);
      const kitchenDropBoxTotal = dropBoxes.Kitchen.totalValue;
      const jebenaDropBoxTotal = dropBoxes['Jebena Buna'].totalValue;

      const validTodayKitchen = db.kitchenBonos.filter(
        (k) => k.date === todayISO && !k.voided && k.cashierStatus !== 'Voided'
      );
      const kitchenButcherySalesToday = roundBonoAmount(
        validTodayKitchen
          .filter((k) => k.ticketType !== 'jebena_buna')
          .reduce((s, k) => s + k.totalAmount, 0)
      );
      const jebenaSalesToday = roundBonoAmount(
        validTodayKitchen
          .filter((k) => k.ticketType === 'jebena_buna')
          .reduce((s, k) => s + k.totalAmount, 0)
      );
      const jebenaOrdersCount = validTodayKitchen.filter(
        (k) => k.ticketType === 'jebena_buna'
      ).length;
      const jebenaBatchCount = (db.jebenaBatches ?? [])
        .filter((b) => b.date === todayISO)
        .reduce((s, b) => s + b.batchCount, 0);

      const receivedReqsToday = db.requisitions.filter(
        (r) =>
          (r.department === 'Kitchen' || r.department === 'Jebena Buna') &&
          r.status === 'Received' &&
          (r.handledDate === todayISO || r.date === todayISO)
      );
      const pendingReqs = db.requisitions.filter(
        (r) =>
          (r.department === 'Kitchen' || r.department === 'Jebena Buna') &&
          r.status === 'Issued'
      );
      const receivedValFromReqs = roundBonoAmount(
        receivedReqsToday.reduce((s, r) => s + r.estimatedValue, 0)
      );

      return {
        title: isAm ? 'የኪችን ቀጥታ ባላንስ' : 'Kitchen Live Balance',
        cells: [
          {
            label: isAm
              ? 'የኪችን እና ስጋ ቤት ድሮፕ ቦክስ'
              : 'Kitchen & Butchery Drop Box Total',
            value: formatETB(kitchenDropBoxTotal),
            sublabel: isAm
              ? `የዛሬ የኪችን/ስጋ ቤት ቲኬቶች: ${formatETB(kitchenButcherySalesToday)}`
              : `Kitchen & Butchery Bonos Today: ${formatETB(kitchenButcherySalesToday)}`,
            tone: 'gold',
          },
          {
            label: isAm
              ? 'የጀበና ቡና ሽያጭ እና የጀበና ቆጠራ'
              : 'Standalone Jebena Buna Sales & Count',
            value: `${formatETB(jebenaSalesToday)} · ${jebenaBatchCount} ${
              isAm ? 'ጀበና' : 'Jebenas'
            }`,
            sublabel: isAm
              ? `${jebenaOrdersCount} ትዕዛዞች · ድሮፕ ቦክስ ${formatETB(jebenaDropBoxTotal)}`
              : `${jebenaOrdersCount} orders · Drop Box ${formatETB(jebenaDropBoxTotal)}`,
            tone: 'sage',
          },
          {
            label: isAm ? 'ዛሬ የተረከቡ ግብዓቶች' : 'Ingredients Received Today',
            value: formatETB(receivedValFromReqs),
            sublabel: isAm
              ? `${receivedReqsToday.length} ርክክቦች ተረጋግጠዋል · ${pendingReqs.length} የሚጠብቁ`
              : `${receivedReqsToday.length} confirmed today · ${pendingReqs.length} incoming`,
            tone: pendingReqs.length > 0 ? 'warn' : 'neutral',
          },
        ],
      };
    }

    // 5. OWNER / MANAGER & FINANCE LIVE BALANCE STRIP
    if (activeModule === 'owner_manager' || activeModule === 'finance') {
      const consumableItems = db.inventory.filter(
        (i) =>
          i.category !== 'fixed_assets' &&
          !isExcludedCatalogItem(i.name, i.subCategory, i.brandOrLocation)
      );
      const storeStockVal = roundBonoAmount(
        consumableItems.reduce((s, i) => s + i.quantity * i.wacCost, 0)
      );
      const barShelfVal = roundBonoAmount(
        consumableItems.reduce((s, i) => s + (i.barQty ?? 0) * i.wacCost, 0)
      );
      const totalHotelStockVal = roundBonoAmount(storeStockVal + barShelfVal);

      const todayTx = db.transactions.filter(
        (tx) => tx.date === todayISO && tx.status !== 'Rejected'
      );
      const todayIncome = roundBonoAmount(
        todayTx.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0)
      );
      const todayExpense = roundBonoAmount(
        todayTx.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0)
      );
      const todayNetIncome = roundBonoAmount(todayIncome - todayExpense);

      const threeWayToday = computeThreeWayAuditSummary({
        date: todayISO,
        bonoHandoverEntries: entries,
        barSales: db.barSales,
        kitchenBonos: db.kitchenBonos,
        transactions: db.transactions,
      });
      const storeIssuedToday = roundBonoAmount(
        db.movements
          .filter((m) => m.type === 'stock_out' && m.date === todayISO)
          .reduce((s, m) => s + m.totalValue, 0)
      );
      const pendingStoreReconciliations = db.storeReconciliations.filter(
        (r) => r.status === 'Pending Confirmation'
      ).length;

      const hasActivity =
        threeWayToday.cashierTotalRevenue > 0 ||
        threeWayToday.dropBoxPhysicalTotal > 0 ||
        threeWayToday.issuedGoodsTotal > 0 ||
        storeIssuedToday > 0;
      const fourWayOk = threeWayToday.isBalanced && pendingStoreReconciliations === 0;

      const reconValue = !hasActivity
        ? isAm
          ? 'የዛሬ እንቅስቃሴ በመጠባበቅ ላይ'
          : 'Awaiting Today Activity'
        : fourWayOk
        ? isAm
          ? '4-መንገድ ሚዛኑ ትክክል ነው'
          : '4-Way Balanced'
        : pendingStoreReconciliations > 0 && threeWayToday.isBalanced
        ? isAm
          ? `${pendingStoreReconciliations} የስቶር ርክክብ ይጠብቃል`
          : `${pendingStoreReconciliations} Store Check Pending`
        : isAm
        ? `ልዩነት: ${formatETB(Math.abs(threeWayToday.discrepancyRevenueVsDropBox))}`
        : `Variance: ${formatETB(Math.abs(threeWayToday.discrepancyRevenueVsDropBox))}`;

      return {
        title: isAm ? 'የሆቴሉ ቀጥታ ባላንስ' : 'Hotel Live Balance',
        cells: [
          {
            label: isAm
              ? 'ጠቅላላ የሆቴል ስቶክ ዋጋ (ስቶር + ባር)'
              : 'Total Hotel Stock Value (Store + Bar Shelf)',
            value: formatETB(totalHotelStockVal),
            sublabel: isAm
              ? `ዋና ስቶር ${formatETB(storeStockVal, false)} + ባር መደርደሪያ ${formatETB(
                  barShelfVal,
                  false
                )}`
              : `Store ${formatETB(storeStockVal, false)} + Bar Shelf ${formatETB(
                  barShelfVal,
                  false
                )}`,
            tone: 'sage',
          },
          {
            label: isAm ? 'የዛሬ የተጣራ ገቢ (ETB)' : "Today's Net Income (ETB)",
            value: formatETB(todayNetIncome),
            sublabel: isAm
              ? `ገቢ ${formatETB(todayIncome, false)} - ወጪ ${formatETB(todayExpense, false)}`
              : `Income ${formatETB(todayIncome, false)} - Expense ${formatETB(todayExpense, false)}`,
            tone: todayNetIncome >= 0 ? 'gold' : 'warn',
          },
          {
            label: isAm ? 'ባለ 4-መንገድ ማተሳሰብ ሁኔታ' : '4-Way Reconciliation Status',
            value: reconValue,
            sublabel: isAm
              ? `ካሸር ${formatETB(threeWayToday.cashierTotalRevenue, false)} · ሣጥን ${formatETB(
                  threeWayToday.dropBoxPhysicalTotal,
                  false
                )} · ክፍሎች ${formatETB(threeWayToday.issuedGoodsTotal, false)} · ስቶር ${formatETB(
                  storeIssuedToday,
                  false
                )}`
              : `Cashier ${formatETB(threeWayToday.cashierTotalRevenue, false)} · Box ${formatETB(
                  threeWayToday.dropBoxPhysicalTotal,
                  false
                )} · Depts ${formatETB(threeWayToday.issuedGoodsTotal, false)} · Store ${formatETB(
                  storeIssuedToday,
                  false
                )}`,
            tone: !hasActivity ? 'neutral' : fourWayOk ? 'sage' : 'warn',
            statusIcon: !hasActivity ? 'idle' : fourWayOk ? 'ok' : 'warn',
          },
        ],
      };
    }

    return null;
  }, [db, activeModule, activeUser, todayISO, isAm, todayLocked, handleBarHandover]);

  if (!strip) return null;

  return (
    <section
      aria-label={strip.title}
      className="mb-4 bg-white border border-amber-200/90 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden no-print"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-amber-100/80">
        {strip.cells.map((cell) => {
          const valueColor =
            cell.tone === 'gold'
              ? 'text-[#B45309]'
              : cell.tone === 'sage'
              ? 'text-[#2E5A3D]'
              : cell.tone === 'warn'
              ? 'text-rose-700'
              : 'text-slate-900';

          const accentBg =
            cell.tone === 'gold'
              ? 'bg-amber-50/40'
              : cell.tone === 'sage'
              ? 'bg-[#ECFDF5]/45'
              : cell.tone === 'warn'
              ? 'bg-rose-50/35'
              : 'bg-[#F8FAFC]/60';

          return (
            <div key={cell.label} className={`px-3.5 py-2.5 ${accentBg} min-w-0`}>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 truncate">
                {cell.label}
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-2 min-w-0">
                <div
                  className={`flex items-center gap-1.5 text-base sm:text-lg font-bold font-mono tabular-nums ${valueColor} min-w-0 truncate`}
                >
                  {cell.statusIcon === 'ok' && (
                    <CheckCircle2 className="w-4 h-4 text-[#4D7C5B] shrink-0" />
                  )}
                  {cell.statusIcon === 'warn' && (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  {cell.statusIcon === 'idle' && (
                    <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span className="truncate">{cell.value}</span>
                </div>
                {cell.action && (
                  <button
                    type="button"
                    disabled={cell.action.disabled}
                    onClick={cell.action.onClick}
                    className="px-2.5 py-1 bg-[#D97706] hover:bg-amber-700 text-white text-[11px] font-bold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
                  >
                    {cell.action.label}
                  </button>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums truncate" title={cell.sublabel}>
                {cell.sublabel}
              </div>
            </div>
          );
        })}
      </div>
      {handoverNotice && (
        <div
          role="status"
          className={`px-3.5 py-2 border-t text-xs font-medium flex items-center justify-between gap-2 ${
            handoverNotice.ok
              ? 'bg-[#ECFDF5] border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{handoverNotice.text}</span>
          <button
            type="button"
            onClick={() => setHandoverNotice(null)}
            className="text-[11px] font-semibold underline cursor-pointer shrink-0"
          >
            {isAm ? 'ዝጋ' : 'Dismiss'}
          </button>
        </div>
      )}
    </section>
  );
};
