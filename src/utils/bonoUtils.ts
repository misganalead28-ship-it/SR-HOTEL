import {
  BarSale,
  BonoDenominationLine,
  BonoHandoverEntry,
  BonoStation,
  FinancialTransaction,
  KitchenBonoOrder,
} from '../types/hotel';

export const STANDARD_BONO_VALUES: number[] = [50, 100, 200, 500];

export function roundBonoAmount(value: number): number {
  return Math.round(value * 100) / 100;
}

export function normalizeDenominationLines(
  lines: Array<{
    bonoValue: number;
    quantity: number;
    returnedUnusedQuantity?: number;
    usedBonos?: number;
    expectedCash?: number;
  }>
): BonoDenominationLine[] {
  const byValue = new Map<number, BonoDenominationLine>();
  for (const raw of lines) {
    const val = roundBonoAmount(Number(raw.bonoValue) || 0);
    const qty = Math.floor(Number(raw.quantity) || 0);
    if (val <= 0 || qty <= 0) continue;

    const existing = byValue.get(val);
    if (!existing) {
      byValue.set(val, {
        bonoValue: val,
        quantity: qty,
        ...(typeof raw.returnedUnusedQuantity === 'number'
          ? { returnedUnusedQuantity: Math.max(0, Math.floor(raw.returnedUnusedQuantity)) }
          : {}),
        ...(typeof raw.usedBonos === 'number'
          ? { usedBonos: Math.max(0, Math.floor(raw.usedBonos)) }
          : {}),
        ...(typeof raw.expectedCash === 'number'
          ? { expectedCash: roundBonoAmount(raw.expectedCash) }
          : {}),
      });
    } else {
      const nextQty = existing.quantity + qty;
      const nextReturned =
        typeof existing.returnedUnusedQuantity === 'number' ||
        typeof raw.returnedUnusedQuantity === 'number'
          ? (existing.returnedUnusedQuantity ?? 0) +
            Math.max(0, Math.floor(raw.returnedUnusedQuantity ?? 0))
          : undefined;
      const nextUsed =
        typeof existing.usedBonos === 'number' || typeof raw.usedBonos === 'number'
          ? (existing.usedBonos ?? 0) + Math.max(0, Math.floor(raw.usedBonos ?? 0))
          : undefined;
      const nextExpected =
        typeof existing.expectedCash === 'number' || typeof raw.expectedCash === 'number'
          ? roundBonoAmount((existing.expectedCash ?? 0) + (raw.expectedCash ?? 0))
          : undefined;

      byValue.set(val, {
        bonoValue: val,
        quantity: nextQty,
        ...(nextReturned !== undefined ? { returnedUnusedQuantity: nextReturned } : {}),
        ...(nextUsed !== undefined ? { usedBonos: nextUsed } : {}),
        ...(nextExpected !== undefined ? { expectedCash: nextExpected } : {}),
      });
    }
  }

  return Array.from(byValue.values()).sort((a, b) => a.bonoValue - b.bonoValue);
}

export function getEntryDenominations(entry: BonoHandoverEntry): BonoDenominationLine[] {
  if (Array.isArray(entry.denominations) && entry.denominations.length > 0) {
    return normalizeDenominationLines(entry.denominations);
  }
  const qty = Math.floor(Number(entry.bonoQuantity) || 0);
  const val = roundBonoAmount(Number(entry.bonoValue) || 0);
  if (qty <= 0 || val <= 0) return [];
  return [
    {
      bonoValue: val,
      quantity: qty,
      ...(typeof entry.returnedUnusedQuantity === 'number'
        ? { returnedUnusedQuantity: Math.max(0, Math.floor(entry.returnedUnusedQuantity)) }
        : {}),
      ...(typeof entry.usedBonos === 'number'
        ? { usedBonos: Math.max(0, Math.floor(entry.usedBonos)) }
        : {}),
      ...(typeof entry.expectedCash === 'number'
        ? { expectedCash: roundBonoAmount(entry.expectedCash) }
        : {}),
    },
  ];
}

export function computeLinesFaceValue(
  lines: Array<{ bonoValue: number; quantity: number }>
): number {
  return roundBonoAmount(lines.reduce((s, l) => s + l.bonoValue * l.quantity, 0));
}

export function computeCashierBonoStockByDenom(
  entries: BonoHandoverEntry[],
  cashierId: string | ((id: string) => boolean)
): Map<number, number> {
  const stock = new Map<number, number>();
  if (!cashierId) return stock;
  const matchCashier = typeof cashierId === 'function' ? cashierId : (id: string) => id === cashierId;

  for (const entry of entries) {
    if (!matchCashier(entry.cashierId)) continue;
    const lines = getEntryDenominations(entry);

    if (entry.eventType === 'allocation' && entry.status === 'Accepted') {
      for (const line of lines) {
        stock.set(line.bonoValue, (stock.get(line.bonoValue) ?? 0) + line.quantity);
      }
    } else if (entry.eventType === 'settlement') {
      for (const line of lines) {
        const returned = Math.max(0, Math.floor(line.returnedUnusedQuantity ?? 0));
        if (returned > 0) {
          stock.set(line.bonoValue, (stock.get(line.bonoValue) ?? 0) + returned);
        }
      }
    } else if (entry.eventType === 'waiter_issue') {
      for (const line of lines) {
        stock.set(line.bonoValue, (stock.get(line.bonoValue) ?? 0) - line.quantity);
      }
    }
    // Note: replenish_cash & replenish_transfer_credit swap Cashier cash/transfer bonos back out
    // cleanly at par: Cashier receives used bonos from station/cashier drop or re-issues equivalent plastic bonos.
  }

  for (const [val, qty] of Array.from(stock.entries())) {
    if (qty <= 0) stock.delete(val);
  }
  return new Map(Array.from(stock.entries()).sort((a, b) => a[0] - b[0]));
}

export function computeWaiterBonoStockByDenom(
  entries: BonoHandoverEntry[],
  cashierId: string | ((id: string) => boolean),
  waiterId: string
): Map<number, number> {
  const held = new Map<number, number>();
  if (!waiterId) return held;
  const matchCashier =
    typeof cashierId === 'function'
      ? cashierId
      : cashierId
      ? (id: string) => id === cashierId
      : () => true;

  for (const entry of entries) {
    if (!matchCashier(entry.cashierId)) continue;
    const lines = getEntryDenominations(entry);

    if (entry.eventType === 'waiter_issue' && entry.waiterId === waiterId) {
      for (const line of lines) {
        held.set(line.bonoValue, (held.get(line.bonoValue) ?? 0) + line.quantity);
      }
    } else if (entry.eventType === 'settlement' && entry.waiterId === waiterId) {
      for (const line of lines) {
        held.set(line.bonoValue, (held.get(line.bonoValue) ?? 0) - line.quantity);
      }
    } else if (entry.eventType === 'shift_rollover') {
      if (entry.waiterId === waiterId) {
        for (const line of lines) {
          held.set(line.bonoValue, (held.get(line.bonoValue) ?? 0) - line.quantity);
        }
      } else if (entry.targetWaiterId === waiterId) {
        for (const line of lines) {
          held.set(line.bonoValue, (held.get(line.bonoValue) ?? 0) + line.quantity);
        }
      }
    }
  }

  for (const [val, qty] of Array.from(held.entries())) {
    if (qty <= 0) held.delete(val);
  }
  return new Map(Array.from(held.entries()).sort((a, b) => a[0] - b[0]));
}

export interface WaiterFloatSummary {
  waiterId: string;
  waiterName: string;
  openingFloatValue: number;
  currentHeldValue: number;
  cashReplenishedValue: number;
  transferCreditReplenishedValue: number;
  rolledOutValue: number;
  rolledInValue: number;
  settledCollectedValue: number;
  settledReturnedValue: number;
  accountableTotalValue: number;
  heldByDenom: Array<{ bonoValue: number; quantity: number }>;
}

export function computeWaiterFloatAccountability(
  entries: BonoHandoverEntry[],
  waiterId: string,
  waiterName: string,
  dateFilter?: string
): WaiterFloatSummary {
  let openingFloatValue = 0;
  let cashReplenishedValue = 0;
  let transferCreditReplenishedValue = 0;
  let rolledOutValue = 0;
  let rolledInValue = 0;
  let settledCollectedValue = 0;
  let settledReturnedValue = 0;

  const held = new Map<number, number>();
  const scoped = dateFilter ? entries.filter((e) => e.date === dateFilter) : entries;

  for (const entry of scoped) {
    const lines = getEntryDenominations(entry);
    const face = computeLinesFaceValue(lines);

    if (entry.eventType === 'waiter_issue' && entry.waiterId === waiterId) {
      openingFloatValue += face;
      for (const line of lines) {
        held.set(line.bonoValue, (held.get(line.bonoValue) ?? 0) + line.quantity);
      }
    } else if (entry.eventType === 'replenish_cash' && entry.waiterId === waiterId) {
      cashReplenishedValue += Number(entry.collectedCash ?? face) || face;
    } else if (entry.eventType === 'replenish_transfer_credit' && entry.waiterId === waiterId) {
      transferCreditReplenishedValue += Number(entry.collectedCash ?? face) || face;
    } else if (entry.eventType === 'shift_rollover') {
      if (entry.waiterId === waiterId) {
        rolledOutValue += face;
        for (const line of lines) {
          held.set(line.bonoValue, (held.get(line.bonoValue) ?? 0) - line.quantity);
        }
      } else if (entry.targetWaiterId === waiterId) {
        rolledInValue += face;
        for (const line of lines) {
          held.set(line.bonoValue, (held.get(line.bonoValue) ?? 0) + line.quantity);
        }
      }
    } else if (entry.eventType === 'settlement' && entry.waiterId === waiterId) {
      settledCollectedValue += Number(entry.collectedCash ?? 0) || 0;
      for (const line of lines) {
        held.set(line.bonoValue, (held.get(line.bonoValue) ?? 0) - line.quantity);
        const ret = Math.max(0, Math.floor(line.returnedUnusedQuantity ?? 0));
        settledReturnedValue += ret * line.bonoValue;
      }
    }
  }

  const heldByDenom = Array.from(held.entries())
    .filter(([, q]) => q > 0)
    .sort((a, b) => a[0] - b[0])
    .map(([bonoValue, quantity]) => ({ bonoValue, quantity }));

  const currentHeldValue = computeLinesFaceValue(heldByDenom);
  return {
    waiterId,
    waiterName,
    openingFloatValue: roundBonoAmount(openingFloatValue),
    currentHeldValue: roundBonoAmount(currentHeldValue),
    cashReplenishedValue: roundBonoAmount(cashReplenishedValue),
    transferCreditReplenishedValue: roundBonoAmount(transferCreditReplenishedValue),
    rolledOutValue: roundBonoAmount(rolledOutValue),
    rolledInValue: roundBonoAmount(rolledInValue),
    settledCollectedValue: roundBonoAmount(settledCollectedValue),
    settledReturnedValue: roundBonoAmount(settledReturnedValue),
    accountableTotalValue: roundBonoAmount(
      currentHeldValue + rolledOutValue + settledReturnedValue
    ),
    heldByDenom,
  };
}

export function getEntryCashAmount(entry: BonoHandoverEntry): number {
  const numericCandidates = [
    entry.startingCash,
    entry.expectedCash,
    entry.collectedCash,
  ];
  for (const val of numericCandidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return roundBonoAmount(val);
    }
  }
  const face = computeLinesFaceValue(getEntryDenominations(entry));
  if (face > 0) return face;
  const legacyFace = roundBonoAmount((Number(entry.bonoValue) || 0) * (Number(entry.bonoQuantity) || 0));
  return legacyFace > 0 ? legacyFace : 0;
}

export function computeCashierAvailableCashPool(
  entries: BonoHandoverEntry[],
  cashierId: string | ((id: string) => boolean)
): number {
  if (!cashierId) return 0;
  const matchCashier = typeof cashierId === 'function' ? cashierId : (id: string) => id === cashierId;
  let pool = 0;

  for (const entry of entries) {
    if (!matchCashier(entry.cashierId)) continue;
    if (entry.eventType === 'allocation' && entry.status === 'Accepted') {
      pool += Number(entry.startingCash ?? getEntryCashAmount(entry)) || 0;
    } else if (entry.eventType === 'settlement') {
      pool += Number(entry.collectedCash ?? entry.expectedCash ?? getEntryCashAmount(entry)) || 0;
    } else if (entry.eventType === 'waiter_issue') {
      pool -= getEntryCashAmount(entry);
    }
  }

  return roundBonoAmount(Math.max(0, pool));
}

export function computeWaiterHeldCashFloat(
  entries: BonoHandoverEntry[],
  cashierId: string | ((id: string) => boolean),
  waiterId: string
): number {
  if (!waiterId) return 0;
  const matchCashier =
    typeof cashierId === 'function'
      ? cashierId
      : cashierId
      ? (id: string) => id === cashierId
      : () => true;
  let held = 0;

  for (const entry of entries) {
    if (!matchCashier(entry.cashierId)) continue;
    const amt = getEntryCashAmount(entry);

    if (entry.eventType === 'waiter_issue' && entry.waiterId === waiterId) {
      held += amt;
    } else if (entry.eventType === 'settlement' && entry.waiterId === waiterId) {
      const settledExpected = Math.max(Number(entry.expectedCash ?? 0) || 0, amt);
      held -= settledExpected;
    } else if (entry.eventType === 'shift_rollover') {
      if (entry.waiterId === waiterId) {
        held -= amt;
      } else if (entry.targetWaiterId === waiterId) {
        held += amt;
      }
    }
  }

  return roundBonoAmount(Math.max(0, held));
}

export function computeWaiterCashSummary(
  entries: BonoHandoverEntry[],
  waiterId: string,
  waiterName: string,
  dateFilter?: string
): WaiterFloatSummary {
  let openingFloatValue = 0;
  let cashReplenishedValue = 0;
  let transferCreditReplenishedValue = 0;
  let rolledOutValue = 0;
  let rolledInValue = 0;
  let settledCollectedValue = 0;
  let settledClearedValue = 0;

  const scoped = dateFilter ? entries.filter((e) => e.date === dateFilter) : entries;
  let netHeldAllDates = computeWaiterHeldCashFloat(entries, () => true, waiterId);
  if (dateFilter) {
    netHeldAllDates = computeWaiterHeldCashFloat(scoped, () => true, waiterId);
  }

  for (const entry of scoped) {
    const amt = getEntryCashAmount(entry);

    if (entry.eventType === 'waiter_issue' && entry.waiterId === waiterId) {
      openingFloatValue += amt;
    } else if (entry.eventType === 'replenish_cash' && entry.waiterId === waiterId) {
      cashReplenishedValue += Number(entry.collectedCash ?? amt) || amt;
    } else if (entry.eventType === 'replenish_transfer_credit' && entry.waiterId === waiterId) {
      transferCreditReplenishedValue += Number(entry.collectedCash ?? amt) || amt;
    } else if (entry.eventType === 'shift_rollover') {
      if (entry.waiterId === waiterId) {
        rolledOutValue += amt;
      } else if (entry.targetWaiterId === waiterId) {
        rolledInValue += amt;
      }
    } else if (entry.eventType === 'settlement' && entry.waiterId === waiterId) {
      settledCollectedValue += Number(entry.collectedCash ?? 0) || 0;
      settledClearedValue += Math.max(Number(entry.expectedCash ?? 0) || 0, amt);
    }
  }

  const currentHeldValue = roundBonoAmount(Math.max(0, netHeldAllDates));
  return {
    waiterId,
    waiterName,
    openingFloatValue: roundBonoAmount(openingFloatValue),
    currentHeldValue,
    cashReplenishedValue: roundBonoAmount(cashReplenishedValue),
    transferCreditReplenishedValue: roundBonoAmount(transferCreditReplenishedValue),
    rolledOutValue: roundBonoAmount(rolledOutValue),
    rolledInValue: roundBonoAmount(rolledInValue),
    settledCollectedValue: roundBonoAmount(settledCollectedValue),
    settledReturnedValue: roundBonoAmount(settledClearedValue),
    accountableTotalValue: roundBonoAmount(
      currentHeldValue + rolledOutValue + settledCollectedValue
    ),
    heldByDenom: [],
  };
}

export function computeDropBoxTotalsByStation(
  entries: BonoHandoverEntry[],
  dateFilter?: string
): Record<BonoStation, { totalValue: number; count: number; entries: BonoHandoverEntry[] }> {
  const result: Record<BonoStation, { totalValue: number; count: number; entries: BonoHandoverEntry[] }> = {
    Bar: { totalValue: 0, count: 0, entries: [] },
    Kitchen: { totalValue: 0, count: 0, entries: [] },
    'Jebena Buna': { totalValue: 0, count: 0, entries: [] },
  };
  const scoped = dateFilter ? entries.filter((e) => e.date === dateFilter) : entries;
  for (const e of scoped) {
    if (e.eventType !== 'dropbox_count') continue;
    const station: BonoStation =
      e.station === 'Bar' || e.station === 'Kitchen' || e.station === 'Jebena Buna'
        ? e.station
        : 'Kitchen';
    const val = Number(e.collectedCash ?? e.expectedCash ?? computeLinesFaceValue(getEntryDenominations(e))) || 0;
    result[station].totalValue = roundBonoAmount(result[station].totalValue + val);
    result[station].count += 1;
    result[station].entries.push(e);
  }
  return result;
}

export interface ThreeWayAuditSummary {
  date: string;
  cashierTotalRevenue: number;
  cashReplenishTotal: number;
  transferCreditReplenishTotal: number;
  cashierSettlementTotal: number;
  directCashierSalesTotal: number;
  dropBoxPhysicalTotal: number;
  dropBoxByStation: Record<BonoStation, number>;
  issuedGoodsTotal: number;
  issuedByStation: Record<BonoStation, number>;
  discrepancyRevenueVsDropBox: number;
  discrepancyDropBoxVsIssued: number;
  exceptionCount: number;
  isBalanced: boolean;
}

export function computeThreeWayAuditSummary(params: {
  date: string;
  bonoHandoverEntries: BonoHandoverEntry[];
  barSales: BarSale[];
  kitchenBonos: KitchenBonoOrder[];
  transactions: FinancialTransaction[];
}): ThreeWayAuditSummary {
  const { date, bonoHandoverEntries, barSales, kitchenBonos, transactions } = params;
  const dayEntries = bonoHandoverEntries.filter((e) => e.date === date);

  const cashReplenishTotal = roundBonoAmount(
    dayEntries
      .filter((e) => e.eventType === 'replenish_cash')
      .reduce((s, e) => s + (Number(e.collectedCash ?? e.expectedCash ?? 0) || 0), 0)
  );
  const transferCreditReplenishTotal = roundBonoAmount(
    dayEntries
      .filter((e) => e.eventType === 'replenish_transfer_credit')
      .reduce((s, e) => s + (Number(e.collectedCash ?? e.expectedCash ?? 0) || 0), 0)
  );
  const cashierSettlementTotal = roundBonoAmount(
    dayEntries
      .filter((e) => e.eventType === 'settlement')
      .reduce((s, e) => s + (Number(e.collectedCash ?? 0) || 0), 0)
  );

  const daySyncedIncomeTx = roundBonoAmount(
    transactions
      .filter((t) => t.date === date && t.type === 'income' && t.status !== 'Rejected')
      .reduce((s, t) => s + t.amount, 0)
  );
  const directCashierSalesTotal = roundBonoAmount(
    Math.max(0, daySyncedIncomeTx - cashReplenishTotal - transferCreditReplenishTotal)
  );

  const cashierTotalRevenue = roundBonoAmount(daySyncedIncomeTx);

  const legacyBarIssued = barSales
    .filter((s) => s.date === date && !s.voided && s.cashierStatus !== 'Voided')
    .reduce((sum, s) => sum + s.totalAmount, 0);
  const aggregateBarHandovers = dayEntries
    .filter(
      (e) =>
        e.eventType === 'bar_handover' &&
        !(Array.isArray(e.sourceSaleIds) && e.sourceSaleIds.length > 0)
    )
    .reduce((sum, e) => sum + (Number(e.collectedCash ?? 0) || 0), 0);
  const barIssued = roundBonoAmount(legacyBarIssued + aggregateBarHandovers);
  const kitchenIssued = roundBonoAmount(
    kitchenBonos
      .filter(
        (k) =>
          k.date === date &&
          !k.voided &&
          k.cashierStatus !== 'Voided' &&
          k.ticketType !== 'jebena_buna'
      )
      .reduce((sum, k) => sum + k.totalAmount, 0)
  );
  const jebenaIssued = roundBonoAmount(
    kitchenBonos
      .filter(
        (k) =>
          k.date === date &&
          !k.voided &&
          k.cashierStatus !== 'Voided' &&
          k.ticketType === 'jebena_buna'
      )
      .reduce((sum, k) => sum + k.totalAmount, 0)
  );

  const issuedByStation: Record<BonoStation, number> = {
    Bar: barIssued,
    Kitchen: kitchenIssued,
    'Jebena Buna': jebenaIssued,
  };
  const issuedGoodsTotal = roundBonoAmount(barIssued + kitchenIssued + jebenaIssued);

  const discrepancyRevenueVsIssued = roundBonoAmount(cashierTotalRevenue - issuedGoodsTotal);

  return {
    date,
    cashierTotalRevenue,
    cashReplenishTotal,
    transferCreditReplenishTotal,
    cashierSettlementTotal,
    directCashierSalesTotal,
    dropBoxPhysicalTotal: issuedGoodsTotal,
    dropBoxByStation: issuedByStation,
    issuedGoodsTotal,
    issuedByStation,
    discrepancyRevenueVsDropBox: discrepancyRevenueVsIssued,
    discrepancyDropBoxVsIssued: 0,
    exceptionCount: 0,
    isBalanced: Math.abs(discrepancyRevenueVsIssued) < 0.01,
  };
}

export function formatDenominationSummary(
  lines: Array<{ bonoValue: number; quantity: number }>,
  currencyLabel = 'ETB'
): string {
  if (lines.length === 0) return `0 ${currencyLabel}`;
  return lines
    .map((line) => `${line.quantity}×${line.bonoValue} ${currencyLabel}`)
    .join(' · ');
}
