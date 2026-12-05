import { HotelDatabase } from '../types/hotel';

/**
 * Exports tabular data to an Excel-compatible CSV file using UTF-8 BOM
 * so Amharic / Ethiopic script renders cleanly when opened in Microsoft Excel.
 */
export function exportToCSV(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): void {
  const escapeCell = (val: string | number | boolean | null | undefined): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const csvLines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ];

  // UTF-8 BOM (\uFEFF) ensures Excel reads Ethiopic characters properly
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportDatabaseJSON(db: HotelDatabase): void {
  const payload = {
    app: 'Sidama Rediet Hotel Management System',
    exportedAt: new Date().toISOString(),
    version: 1,
    data: db,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const datePart = new Date().toISOString().slice(0, 10);
  link.setAttribute('download', `sidama-rediet-hotel-backup-${datePart}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function parseDatabaseBackupJSON(rawText: string): HotelDatabase | null {
  try {
    const parsed = JSON.parse(rawText);
    const candidate = parsed?.data ? parsed.data : parsed;
    if (
      candidate &&
      Array.isArray(candidate.inventory) &&
      Array.isArray(candidate.employees) &&
      Array.isArray(candidate.transactions) &&
      Array.isArray(candidate.users)
    ) {
      return {
        ...candidate,
        tables: Array.isArray(candidate.tables) ? candidate.tables : [],
        menuItems: Array.isArray(candidate.menuItems) ? candidate.menuItems : [],
        orders: Array.isArray(candidate.orders) ? candidate.orders : [],
        bills: Array.isArray(candidate.bills) ? candidate.bills : [],
        requisitions: Array.isArray(candidate.requisitions) ? candidate.requisitions : [],
        movements: Array.isArray(candidate.movements) ? candidate.movements : [],
        loans: Array.isArray(candidate.loans) ? candidate.loans : [],
        payrollRuns: Array.isArray(candidate.payrollRuns) ? candidate.payrollRuns : [],
        auditLogs: Array.isArray(candidate.auditLogs) ? candidate.auditLogs : [],
      } as HotelDatabase;
    }
    return null;
  } catch {
    return null;
  }
}

export function triggerA4Print(): void {
  window.print();
}
