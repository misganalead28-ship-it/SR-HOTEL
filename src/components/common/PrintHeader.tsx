import React from 'react';
import { useHotel } from '../../context/HotelContext';
import { formatDisplayDate, getTodayISO } from '../../utils/ethiopianCalendar';

interface PrintHeaderProps {
  reportTitle: string;
  reportSubtitle?: string;
}

const BRAND_LOGO_URL = '/assets/aistudio/Sidama_Rediet_Hotel_Logo_dc875741.png';

export const PrintHeader: React.FC<PrintHeaderProps> = ({ reportTitle, reportSubtitle }) => {
  const { calendarMode, language, activeUser } = useHotel();
  const today = getTodayISO();

  return (
    <div className="hidden print-only mb-6 border-b-2 border-slate-900 pb-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-20 h-14 rounded bg-white border border-amber-200 p-0.5 overflow-hidden flex items-center justify-center shrink-0">
            <img
              src={BRAND_LOGO_URL}
              alt="Sidama Rediet Hotel"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-950">
              ሲዳማ ረድኤት ሆቴል · SIDAMA REDIET HOTEL
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              Aleta Wondo, Sidama Region, Ethiopia (አለታ ወንዶ) · Owner: Kidist Zenebe (ቅድስት ዘነበ)
            </p>
          </div>
        </div>
        <div className="text-right text-xs text-slate-600 tabular-nums">
          <div className="font-semibold text-slate-950">{reportTitle}</div>
          <div>Printed: {formatDisplayDate(today, calendarMode, language)}</div>
          <div>Prepared By: {activeUser.name}</div>
        </div>
      </div>
      {reportSubtitle && (
        <div className="mt-2 text-xs font-medium text-slate-700">{reportSubtitle}</div>
      )}
    </div>
  );
};
