import React from 'react';
import { Download, Printer } from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { triggerA4Print } from '../../utils/exportUtils';

interface TableExportBarProps {
  onExportCsv: () => void;
  onPrint?: () => void;
}

export const TableExportBar: React.FC<TableExportBarProps> = ({ onExportCsv, onPrint }) => {
  const { t } = useHotel();

  return (
    <div className="flex items-center gap-2 no-print">
      <button
        type="button"
        onClick={onExportCsv}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 text-slate-500" />
        <span>{t.common.exportCsv}</span>
      </button>
      <button
        type="button"
        onClick={onPrint ?? triggerA4Print}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Printer className="w-3.5 h-3.5 text-slate-500" />
        <span>{t.common.printPdf}</span>
      </button>
    </div>
  );
};
