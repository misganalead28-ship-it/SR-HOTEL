import React, { useEffect, useState } from 'react';
import {
  Banknote,
  Boxes,
  Calendar,
  ChefHat,
  Crown,
  Download,
  Globe,
  KeyRound,
  Landmark,
  LogOut,
  MapPin,
  ShieldCheck,
  Wine,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { AppModule } from '../../types/hotel';
import { formatDisplayDate, getTodayISO } from '../../utils/ethiopianCalendar';
import { WorkspaceLiveBalanceStrip } from '../common/WorkspaceLiveBalanceStrip';

interface AppShellProps {
  children: React.ReactNode;
}

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

const BRAND_LOGO_URL = '/assets/aistudio/Sidama_Rediet_Hotel_Logo_dc875741.png';

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const {
    firebaseUser,
    signOutUser,
    changePassword,
    isPasswordSession,
    t,
    language,
    setLanguage,
    calendarMode,
    setCalendarMode,
    activeUser,
    permissions,
    activeModule,
    setActiveModule,
    headerTasks,
    activeTaskId,
    setActiveTaskId,
  } = useHotel();

  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsStandalone(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') setIsStandalone(true);
      setInstallPrompt(null);
      return;
    }
    setInstallHelpOpen((prev) => !prev);
  };

  const navItems: Array<{
    id: AppModule;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'owner_manager', label: t.nav.owner_manager, icon: Crown },
    { id: 'cashier', label: t.nav.cashier, icon: Banknote },
    { id: 'store', label: t.nav.store, icon: Boxes },
    { id: 'bar', label: t.nav.bar, icon: Wine },
    { id: 'kitchen', label: t.nav.kitchen, icon: ChefHat },
    { id: 'finance', label: t.nav.finance, icon: Landmark },
    { id: 'audit', label: t.nav.audit, icon: ShieldCheck },
  ];

  const allowedNavItems = navItems.filter((item) => permissions.modules.includes(item.id));
  const currentNavLabel =
    navItems.find((n) => n.id === activeModule)?.label ??
    allowedNavItems[0]?.label ??
    t.nav.owner_manager;

  const todayISO = getTodayISO();

  const userInitials = activeUser.name
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  const submitPasswordChange = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordMessage(null);
    if (newPassword.length < 4) {
      setPasswordMessage(
        language === 'am'
          ? 'የይለፍ ቃሉ ቢያንስ 4 ቁምፊ መሆን አለበት።'
          : 'Password must be at least 4 characters.'
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage(language === 'am' ? 'አዲሱ የይለፍ ቃል አይዛመድም።' : 'New passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    const result = await changePassword(currentPassword, newPassword);
    setPasswordBusy(false);
    if (!result.ok) {
      setPasswordMessage(
        result.error ||
          (language === 'am' ? 'የይለፍ ቃል መቀየር አልተቻለም።' : 'Could not change password.')
      );
      return;
    }
    setPasswordMessage(language === 'am' ? 'የይለፍ ቃል ተቀይሯል።' : 'Password changed successfully.');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Crisp White, Warm Gold & Soft Sage Hero Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-amber-200/80 shadow-xs no-print">
        <div className="h-1 w-full bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#4D7C5B]" />

        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-3.5 space-y-3">
          {/* Top Brand + Department + Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Hotel Brand & Active Role */}
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="h-12 w-20 rounded-xl bg-white border border-amber-200 p-1 overflow-hidden flex items-center justify-center shrink-0 shadow-2xs">
                <img
                  src={BRAND_LOGO_URL}
                  alt="Sidama Rediet Hotel"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
                    {language === 'am' ? 'ሲዳማ ረድኤት ሆቴል' : 'Sidama Rediet Hotel'}
                  </h1>
                  <span className="text-xs font-semibold text-[#D97706] truncate">
                    {language === 'am' ? 'Sidama Rediet Hotel' : 'ሲዳማ ረድኤት ሆቴል'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600 mt-0.5">
                  <span className="font-semibold text-[#4D7C5B]">{currentNavLabel}</span>
                  <span className="text-slate-300" aria-hidden="true">•</span>
                  <span className="font-medium text-slate-700">
                    {language === 'am' ? activeUser.amharicName : activeUser.name} ({t.roles[activeUser.role]})
                  </span>
                  <span className="hidden md:inline text-slate-300" aria-hidden="true">•</span>
                  <span className="hidden md:inline-flex items-center gap-1 text-slate-500">
                    <MapPin className="w-3.5 h-3.5 text-[#D97706]" />
                    <span>{language === 'am' ? 'አለታ ወንዶ' : 'Aleta Wondo'}</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Utility Controls */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="hidden xl:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-[#F8FAFC] border border-slate-200 rounded-lg tabular-nums">
                <Calendar className="w-3.5 h-3.5 text-[#D97706]" />
                <span>{formatDisplayDate(todayISO, calendarMode, language)}</span>
              </div>

              <select
                aria-label="Calendar Format"
                value={calendarMode}
                onChange={(e) => setCalendarMode(e.target.value as 'dual' | 'ethiopian' | 'gregorian')}
                className="px-2.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
              >
                <option value="dual">{t.calendar.dual}</option>
                <option value="ethiopian">{t.calendar.ethiopian}</option>
                <option value="gregorian">{t.calendar.gregorian}</option>
              </select>

              <button
                type="button"
                onClick={() => setLanguage(language === 'en' ? 'am' : 'en')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200/80 border border-amber-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5 text-[#D97706]" />
                <span>{language === 'en' ? 'አማርኛ' : 'English'}</span>
              </button>

              {!isStandalone && (
                <button
                  type="button"
                  onClick={handleInstallApp}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#2E5A3D] bg-[#ECFDF5] hover:bg-emerald-100/80 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#4D7C5B]" />
                  <span>{language === 'am' ? 'መተግበሪያ ጫን' : 'Install App'}</span>
                </button>
              )}

              {isPasswordSession && (
                <button
                  type="button"
                  onClick={() => {
                    setPasswordDialogOpen(true);
                    setPasswordMessage(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                  <span className="hidden sm:inline">
                    {language === 'am' ? 'የይለፍ ቃል ቀይር' : 'Password'}
                  </span>
                </button>
              )}

              <div className="flex items-center gap-1.5 pl-1 border-l border-slate-200">
                <div
                  className="w-8 h-8 rounded-lg bg-[#D97706] text-white flex items-center justify-center text-xs font-bold shrink-0"
                  title={firebaseUser?.email || activeUser.name}
                >
                  {userInitials}
                </div>
                <button
                  type="button"
                  onClick={() => signOutUser()}
                  title={language === 'am' ? 'ውጣ (Sign Out)' : 'Sign Out'}
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {language === 'am' ? 'ውጣ' : 'Sign Out'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Module Switcher ONLY when user role has >1 permitted module (e.g., Owner / Manager / Waiter) */}
          {allowedNavItems.length > 1 && (
            <nav
              aria-label="Department Views"
              className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100"
            >
              {allowedNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveModule(item.id)}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#4D7C5B] text-white border-[#4D7C5B] ring-2 ring-emerald-200/80 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50/70 hover:border-emerald-200 hover:text-[#2E5A3D]'
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-white' : 'text-[#4D7C5B]'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          )}

          {/* Active Department Tasks — Laid out directly as clickable Hero Header Task Buttons */}
          {headerTasks.length > 0 && (
            <div
              role="tablist"
              aria-label="Department Tasks"
              className="flex flex-wrap items-center gap-2 pt-2 border-t border-amber-100/90"
            >
              {headerTasks.map((task) => {
                const selected = task.id === activeTaskId;
                return (
                  <button
                    key={task.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTaskId(selected ? '__summary__' : task.id)}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                      selected
                        ? 'bg-[#D97706] text-white border-[#D97706] ring-2 ring-amber-200/90 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-amber-50/80 hover:border-amber-200 hover:text-amber-950'
                    }`}
                  >
                    <span>{task.label}</span>
                    {task.badge !== undefined && task.badge !== '' && Number(task.badge) !== 0 && (
                      <span
                        className={`px-1.5 py-0.5 text-[11px] font-bold rounded tabular-nums ${
                          selected
                            ? 'bg-white/25 text-white'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {task.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {installHelpOpen && !installPrompt && !isStandalone && (
            <div className="p-3 bg-[#ECFDF5] border border-emerald-200 rounded-xl flex items-start justify-between gap-3 text-xs text-slate-700">
              <div>
                <p className="font-semibold text-[#2E5A3D]">
                  {language === 'am'
                    ? 'መተግበሪያውን በስልክ ወይም ኮምፒውተር ለመጫን (PWA)'
                    : 'Install Sidama Rediet Hotel on your device'}
                </p>
                <p className="mt-0.5 text-slate-600">
                  {language === 'am'
                    ? 'Chrome / Edge ውስጥ "Install app" ወይም iPhone Safari ውስጥ Share -> "Add to Home Screen" ይምረጡ።'
                    : 'Open directly in Chrome/Edge and choose "Install app" from the browser address bar/menu, or on iOS Safari tap Share -> "Add to Home Screen".'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInstallHelpOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-800 rounded cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto print-container">
        <WorkspaceLiveBalanceStrip />
        {children}
      </main>

      {/* Change Password Modal */}
      {passwordDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="change-password-title"
            className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="change-password-title" className="text-lg font-bold text-slate-900">
                  {language === 'am' ? 'የይለፍ ቃል ቀይር' : 'Change your password'}
                </h2>
                <p className="text-sm text-slate-600">
                  {language === 'am'
                    ? 'የአሁኑን የይለፍ ቃል ያረጋግጡ።'
                    : 'Confirm your current password to continue.'}
                </p>
              </div>
              <button
                type="button"
                aria-label={language === 'am' ? 'ዝጋ' : 'Close'}
                onClick={() => setPasswordDialogOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {passwordMessage && (
              <p
                role="status"
                className="text-sm text-slate-800 bg-amber-50 border border-amber-200 rounded-lg p-3"
              >
                {passwordMessage}
              </p>
            )}
            <form onSubmit={submitPasswordChange} className="space-y-3">
              <label className="block text-sm font-medium text-slate-700">
                {language === 'am' ? 'የአሁኑ የይለፍ ቃል' : 'Current password'}
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                {language === 'am' ? 'አዲስ የይለፍ ቃል (4+)' : 'New password (4+ characters)'}
                <input
                  required
                  minLength={4}
                  maxLength={128}
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                {language === 'am' ? 'አዲሱን ደግመው ያስገቡ' : 'Confirm new password'}
                <input
                  required
                  minLength={4}
                  maxLength={128}
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordDialogOpen(false)}
                  className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  disabled={passwordBusy}
                  type="submit"
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#D97706] hover:bg-amber-700 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {passwordBusy
                    ? language === 'am'
                      ? 'በመቀየር ላይ...'
                      : 'Updating...'
                    : language === 'am'
                    ? 'ቀይር'
                    : 'Update password'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
};
