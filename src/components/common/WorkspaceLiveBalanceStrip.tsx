import React, { useMemo } from 'react';
import { CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import {
  computeCashierAvailableCashPool,
  computeThreeWayAuditSummary,
  computeWaiterHeldCashFloat,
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
}

export const WorkspaceLiveBalanceStrip: React.FC = () => {
  const {
    db,
    activeModule,
    activeUser,
    language,
  } = useHotel();
  const todayISO = getTodayISO();
  const isAm = language === 'am';

  const strip = useMemo<{ title: string; cells: StripCell[] } | null>(() => {
    const entries = db.bonoHandoverEntries ?? [];

    // 1. BAR LIVE BALANCE STRIP
    if (activeModule === 'bar') {
      const barItems = db.inventory.filter(
        (i) =>
          !i.archivedAt &&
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

      // Aggregate daily Bar drinks cash handovers awaiting Cashier acceptance (resets to 0 upon Cashier accept)
      const pendingBarHandovers = entries.filter(
        (e) => e.eventType === 'bar_handover' && e.status === 'PENDING_CASHIER_AUTH'
      );
      const pendingAggregateBarTotal = roundBonoAmount(
        pendingBarHandovers
          .filter((e) => !(Array.isArray(e.sourceSaleIds) && e.sourceSaleIds.length > 0))
          .reduce((sum, e) => sum + (e.collectedCash ?? e.bonoValue ?? 0), 0)
      );

      // Legacy per-item unsubmitted sales (kept only for backward compatibility with older records)
      const unsubmittedBonos = db.barSales.filter(
        (s) =>
          s.date === todayISO &&
          !s.voided &&
          s.cashierStatus !== 'Voided' &&
          (s.cashierStatus ?? 'Synced with Cashier') === 'Pending Cashier' &&
          !s.handedOverToCashier
      );
      const unsubmittedLegacyTotal = roundBonoAmount(
        unsubmittedBonos.reduce((sum, s) => sum + s.totalAmount, 0)
      );
      const pendingHandoverTotal = roundBonoAmount(pendingAggregateBarTotal + unsubmittedLegacyTotal);
      const pendingSubmissionCount = pendingBarHandovers.length + unsubmittedBonos.length;

      const todayBarSales = db.barSales.filter(
        (s) => s.date === todayISO && !s.voided && s.cashierStatus !== 'Voided'
      );
      const syncedLegacyTodayTotal = roundBonoAmount(
        todayBarSales
          .filter((s) => (s.cashierStatus ?? 'Synced with Cashier') === 'Synced with Cashier')
          .reduce((sum, s) => sum + s.totalAmount, 0)
      );
      const authorizedAggregateToday = entries.filter(
        (e) =>
          e.eventType === 'bar_handover' &&
          e.status === 'AUTHORIZED' &&
          e.date === todayISO &&
          !(Array.isArray(e.sourceSaleIds) && e.sourceSaleIds.length > 0)
      );
      const authorizedAggregateTodayTotal = roundBonoAmount(
        authorizedAggregateToday.reduce((sum, e) => sum + (e.collectedCash ?? e.bonoValue ?? 0), 0)
      );
      const authorizedTodayTotal = roundBonoAmount(
        authorizedAggregateTodayTotal + syncedLegacyTodayTotal
      );
      const authorizedTodayCount =
        authorizedAggregateToday.length +
        todayBarSales.filter((s) => (s.cashierStatus ?? 'Synced with Cashier') === 'Synced with Cashier').length;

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
              ? 'ካሸር ማረጋገጫ የሚጠብቅ ካሽ'
              : 'Pending Cashier Acceptance',
            value: formatETB(pendingHandoverTotal),
            sublabel:
              pendingSubmissionCount > 0
                ? isAm
                  ? `${pendingSubmissionCount} የባር ሽያጭ ርክክብ ወደ ካሸር ተልኳል · ማረጋገጫ ይጠብቃል`
                  : `${pendingSubmissionCount} bar sales submission(s) awaiting Cashier approval`
                : isAm
                ? 'ወደ 0.00 ብር ተመልሷል · በዕለቱ የተሸጠ መጠጥ ለመመዝገብ ዝግጁ'
                : 'Reset to 0.00 ETB · Ready to submit daily drinks sales',
            tone: pendingSubmissionCount > 0 ? 'gold' : 'sage',
            statusIcon: pendingSubmissionCount === 0 ? 'ok' : undefined,
          },
          {
            label: isAm ? 'ዛሬ በካሸር የተረጋገጠ ሽያጭ' : 'Authorized Bar Drinks Sales Today',
            value: formatETB(authorizedTodayTotal),
            sublabel: isAm
              ? `${authorizedTodayCount} ርክክብ በካሸር ተረጋግጧል`
              : `${authorizedTodayCount} authorized handover(s) today`,
            tone: 'sage',
          },
          {
            label: isAm
              ? 'የባር መደርደሪያ ዋጋ እና ባዶ ጠርሙስ'
              : 'Bar Shelf Stock Value & Empty Bottles',
            value: formatETB(barShelfValue),
            sublabel: isAm
              ? `${barShelfUnits} ፍሬ በመደርደሪያ${
                  barWastageToday > 0 ? ` · ብልሽት ${formatETB(barWastageToday, false)}` : ''
                } · ባዶ ጠርሙስ: ${emptyLabel}`
              : `${barShelfUnits} units on shelf${
                  barWastageToday > 0 ? ` · Wastage ${formatETB(barWastageToday, false)}` : ''
                } · Empty: ${emptyLabel}`,
            tone: pendingBottles + pendingCrates > 0 ? 'warn' : 'neutral',
          },
        ],
      };
    }

    // 2. CASHIER LIVE BALANCE STRIP
    if (activeModule === 'cashier') {
      const hasDefaultCashierUser = db.users.some((u) => u.id === 'usr-cashier' && u.active);
      const cashierMatcher =
        activeUser.role === 'cashier'
          ? (cid: string) =>
              cid === activeUser.id ||
              (cid === 'usr-cashier' &&
                (activeUser.id === 'usr-cashier' || !hasDefaultCashierUser))
          : () => true;

      const poolValue = computeCashierAvailableCashPool(entries, cashierMatcher);
      const pendingFromOwnerCount = entries.filter(
        (e) =>
          e.eventType === 'allocation' &&
          e.status === 'Pending Cashier Acceptance' &&
          cashierMatcher(e.cashierId)
      ).length;

      const waiters = resolveActiveWaiters(db.employees, db.users);
      let waiterFloatValue = 0;
      let unsettledWaiterCount = 0;
      for (const w of waiters) {
        const held = computeWaiterHeldCashFloat(entries, cashierMatcher, w.id);
        if (held > 0) {
          unsettledWaiterCount += 1;
          waiterFloatValue += held;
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

      const pendingAggregateBarSyncTotal = roundBonoAmount(
        entries
          .filter(
            (e) =>
              e.eventType === 'bar_handover' &&
              e.status === 'PENDING_CASHIER_AUTH' &&
              !(Array.isArray(e.sourceSaleIds) && e.sourceSaleIds.length > 0) &&
              cashierMatcher(e.cashierId)
          )
          .reduce((s, e) => s + (e.collectedCash ?? e.bonoValue ?? 0), 0)
      );
      const pendingBarSyncTotal = roundBonoAmount(
        pendingAggregateBarSyncTotal +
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
            label: isAm ? 'የካሸር መነሻ ካሽ ባላንስ' : 'Cashier Starting Cash Pool',
            value: formatETB(poolValue),
            sublabel: isAm
              ? pendingFromOwnerCount > 0
                ? `${pendingFromOwnerCount} ከባለቤት የሚጠብቅ መነሻ ገንዘብ አለ`
                : 'ለአስተናጋጆች መስሪያ ካሽ ለመስጠት ዝግጁ'
              : pendingFromOwnerCount > 0
              ? `${pendingFromOwnerCount} pending starting cash from Owner`
              : 'Available cash pool for waiter working cash',
            tone: 'sage',
          },
          {
            label: isAm ? 'በአስተናጋጆች እጅ ያለ መነሻ ካሽ' : 'Waiter Working Cash Held & Pending',
            value: formatETB(waiterFloatValue),
            sublabel: isAm
              ? `${unsettledWaiterCount} አስተናጋጆች ይዘዋል${
                  pendingSyncTotal > 0 ? ` · የሚጠብቅ ${formatETB(pendingSyncTotal, false)}` : ''
                }`
              : `${unsettledWaiterCount} waiter(s) holding cash${
                  pendingSyncTotal > 0 ? ` · Pending sync ${formatETB(pendingSyncTotal, false)}` : ''
                }`,
            tone: waiterFloatValue > 0 || pendingSyncTotal > 0 ? 'warn' : 'neutral',
          },
        ],
      };
    }

    // 3. STORE LIVE BALANCE STRIP
    if (activeModule === 'store') {
      const consumableInventory = db.inventory.filter(
        (i) => i.category !== 'fixed_assets' && !i.archivedAt
      );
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
      const validTodayKitchen = db.kitchenBonos.filter(
        (k) => k.date === todayISO && !k.voided && k.cashierStatus !== 'Voided'
      );
      const kitchenButcheryOrders = validTodayKitchen.filter((k) => k.ticketType !== 'jebena_buna');
      const kitchenButcherySalesToday = roundBonoAmount(
        kitchenButcheryOrders.reduce((s, k) => s + k.totalAmount, 0)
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
              ? 'የዛሬ የኪችን እና ስጋ ቤት ትዕዛዞች'
              : 'Kitchen & Butchery Orders Today',
            value: formatETB(kitchenButcherySalesToday),
            sublabel: isAm
              ? `${kitchenButcheryOrders.length} ትዕዛዞች ዛሬ ተመዝግበዋል`
              : `${kitchenButcheryOrders.length} orders logged today`,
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
              ? `${jebenaOrdersCount} ትዕዛዞች · ${jebenaBatchCount} የተፈላ ጀበና`
              : `${jebenaOrdersCount} orders · ${jebenaBatchCount} brewed batches`,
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
          !i.archivedAt &&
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
              ? `ካሸር ${formatETB(threeWayToday.cashierTotalRevenue, false)} · ክፍሎች ${formatETB(
                  threeWayToday.issuedGoodsTotal,
                  false
                )} · ስቶር ${formatETB(storeIssuedToday, false)}`
              : `Cashier ${formatETB(threeWayToday.cashierTotalRevenue, false)} · Depts ${formatETB(
                  threeWayToday.issuedGoodsTotal,
                  false
                )} · Store ${formatETB(storeIssuedToday, false)}`,
            tone: !hasActivity ? 'neutral' : fourWayOk ? 'sage' : 'warn',
            statusIcon: !hasActivity ? 'idle' : fourWayOk ? 'ok' : 'warn',
          },
        ],
      };
    }

    return null;
  }, [db, activeModule, activeUser, todayISO, isAm]);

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
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums truncate" title={cell.sublabel}>
                {cell.sublabel}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
