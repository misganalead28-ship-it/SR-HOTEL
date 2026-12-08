import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Boxes,
  Calendar,
  CheckCircle2,
  ChefHat,
  ChevronRight,
  Crown,
  Download,
  Globe,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Wine,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import { AppModule } from '../../types/hotel';
import { computeWaiterHeldCashFloat } from '../../utils/bonoUtils';
import { formatDisplayDate, getTodayISO } from '../../utils/ethiopianCalendar';
import { resolveWaitersWithoutSystemAccess } from '../../utils/staffHelpers';
import { WaiterFloatReturnModal } from '../cashier/WaiterFloatReturnModal';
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
    db,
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
    setWaiterFloatReturnOpen,
    waiterFloatToast,
    setWaiterFloatToast,
  } = useHotel();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);

  const pendingNonSystemWaiterCount = useMemo(() => {
    if (activeUser.role !== 'cashier') return 0;
    const entries = db.bonoHandoverEntries ?? [];
    const hasDefaultCashier = db.users.some((u) => u.id === 'usr-cashier' && u.active);
    const matchCashier = (entryCashierId: string) =>
      entryCashierId === activeUser.id ||
      (entryCashierId === 'usr-cashier' && (activeUser.id === 'usr-cashier' || !hasDefaultCashier));
    return resolveWaitersWithoutSystemAccess(db.employees, db.users).filter(
      (w) => computeWaiterHeldCashFloat(entries, matchCashier, w.id) > 0
    ).length;
  }, [activeUser.id, activeUser.role, db.bonoHandoverEntries, db.employees, db.users]);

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

  useEffect(() => {
    if (!drawerOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [drawerOpen]);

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
  ];

  const allowedNavItems = navItems.filter((item) => permissions.modules.includes(item.id));
  const currentNavLabel =
    navItems.find((n) => n.id === activeModule)?.label ??
    allowedNavItems[0]?.label ??
    t.nav.owner_manager;

  const activeTaskLabel =
    activeTaskId === '__summary__'
      ? language === 'am'
        ? 'ቀጥታ ባላንስ እና አጠቃላይ ዕይታ'
        : 'Overview & Live Balance'
      : headerTasks.find((task) => task.id === activeTaskId)?.label ?? currentNavLabel;

  const todayISO = getTodayISO();

  const userInitials = activeUser.name
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  const handleSelectModule = (moduleId: AppModule) => {
    setActiveModule(moduleId);
    setDrawerOpen(false);
  };

  const handleSelectTask = (taskId: string) => {
    setActiveTaskId(taskId);
    setDrawerOpen(false);
  };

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
    if (newPassword.trim() === '1234') {
      setPasswordMessage(
        language === 'am'
          ? 'እባክዎ ከመነሻው ፓስወርድ (1234) የተለየ የግል ፓስወርድ ይምረጡ።'
          : 'Please choose a personal password different from default 1234.'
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
      {/* Compact Single-Row Sticky Top Header (Mobile-Friendly <= 58px) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-amber-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
        <div className="h-0.5 w-full bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#4D7C5B]" />

        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
          {/* Left Zone: Hamburger Trigger + Brand Wordmark */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={language === 'am' ? 'ማውጫ ክፈት' : 'Open navigation menu'}
              aria-expanded={drawerOpen}
              aria-controls="hotel-nav-drawer"
              className="min-h-[44px] min-w-[44px] -ml-1.5 inline-flex items-center justify-center rounded-xl text-slate-700 hover:text-[#B45309] hover:bg-amber-50/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 transition-colors cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('__summary__')}
              className="flex items-center gap-2.5 min-w-0 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
              title={language === 'am' ? 'ወደ አጠቃላይ ዕይታ ተመለስ' : 'Back to Overview'}
            >
              <div className="h-8 w-11 rounded-lg bg-white border border-amber-200/90 p-0.5 overflow-hidden flex items-center justify-center shrink-0">
                <img
                  src={BRAND_LOGO_URL}
                  alt="Sidama Rediet Hotel"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <span className="text-sm sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
                {language === 'am' ? 'ሲዳማ ረድኤት ሆቴል' : 'Sidama Rediet Hotel'}
              </span>
            </button>
          </div>

          {/* Center Zone: Clean Unboxed Active Context */}
          <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 min-w-0 truncate">
            <span className="font-semibold text-[#4D7C5B] whitespace-nowrap">{currentNavLabel}</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="font-medium text-slate-800 truncate max-w-[260px]">
              {activeTaskLabel}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-slate-500 whitespace-nowrap">
              {language === 'am' ? activeUser.amharicName : activeUser.name}
            </span>
          </div>

          {/* Right Zone: Cashier Waiter Float Return Action + Language Toggle */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {activeUser.role === 'cashier' && (
              <button
                type="button"
                onClick={() => setWaiterFloatReturnOpen(true)}
                data-testid="topbar-waiter-float-return-btn"
                className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <Banknote className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {language === 'am' ? 'የአስተናጋጅ ካሽ መመለሻ' : 'Waiter Float Return'}
                </span>
                {pendingNonSystemWaiterCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-white/20 font-mono text-[10px] font-bold tabular-nums">
                    {pendingNonSystemWaiterCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setLanguage(language === 'en' ? 'am' : 'en')}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-amber-950 bg-amber-50 hover:bg-amber-100 border border-amber-200/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              <Globe className="w-3.5 h-3.5 text-[#D97706]" />
              <span>{language === 'en' ? 'አማርኛ' : 'English'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Slide-out Navigation Drawer & Backdrop */}
      <div
        className={`fixed inset-0 z-50 no-print transition-opacity duration-200 ${
          drawerOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!drawerOpen}
      >
        {/* Backdrop */}
        <div
          onClick={() => setDrawerOpen(false)}
          className="absolute inset-0 bg-slate-900/40 backdrop-blur-[1.5px]"
        />

        {/* Drawer Panel */}
        <aside
          id="hotel-nav-drawer"
          role="dialog"
          aria-modal="true"
          aria-label={language === 'am' ? 'የሆቴሉ ማውጫ' : 'Hotel navigation drawer'}
          className={`relative h-full w-[310px] sm:w-[340px] max-w-[88vw] bg-white border-r border-amber-200/80 shadow-2xl flex flex-col transform transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
            drawerOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="h-1 w-full bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#4D7C5B] shrink-0" />

          {/* Drawer Brand Header */}
          <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-10 w-14 rounded-lg bg-white border border-amber-200 p-1 overflow-hidden flex items-center justify-center shrink-0">
                <img
                  src={BRAND_LOGO_URL}
                  alt="Sidama Rediet Hotel"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">
                  {language === 'am' ? 'ሲዳማ ረድኤት ሆቴል' : 'Sidama Rediet Hotel'}
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500 truncate">
                  <MapPin className="w-3 h-3 text-[#D97706] shrink-0" />
                  <span>{language === 'am' ? 'አለታ ወንዶ' : 'Aleta Wondo'}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label={language === 'am' ? 'ማውጫ ዝጋ' : 'Close navigation menu'}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Active User & Date Strip */}
          <div className="px-4 py-3 bg-[#F8FAFC] border-b border-slate-100 flex items-center gap-3 shrink-0">
            <div
              className="w-9 h-9 rounded-lg bg-[#D97706] text-white flex items-center justify-center text-xs font-bold shrink-0"
              title={firebaseUser?.email || activeUser.name}
            >
              {userInitials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-900 truncate">
                {language === 'am' ? activeUser.amharicName : activeUser.name}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-600 truncate tabular-nums">
                <span className="font-semibold text-[#4D7C5B]">{t.roles[activeUser.role]}</span>
                <span aria-hidden="true">·</span>
                <span>{formatDisplayDate(todayISO, calendarMode, language)}</span>
              </div>
            </div>
          </div>

          {/* Scrollable Navigation Body */}
          <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
            {/* Overview & Live Balance Entry */}
            <div>
              <button
                type="button"
                onClick={() => handleSelectTask('__summary__')}
                className={`w-full min-h-[44px] flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-sm font-semibold rounded-xl transition-colors cursor-pointer ${
                  activeTaskId === '__summary__'
                    ? 'bg-amber-50 text-[#B45309] border border-amber-200'
                    : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <LayoutDashboard
                    className={`w-4 h-4 shrink-0 ${
                      activeTaskId === '__summary__' ? 'text-[#D97706]' : 'text-slate-500'
                    }`}
                  />
                  <span className="truncate">
                    {language === 'am' ? 'ቀጥታ ባላንስ እና አጠቃላይ ዕይታ' : 'Live Balance & Overview'}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 opacity-50 shrink-0" />
              </button>
            </div>

            {/* Department Switcher (Only when user role has >1 permitted module) */}
            {allowedNavItems.length > 1 && (
              <div className="space-y-1.5">
                <div className="px-2 text-[11px] font-semibold text-slate-500 tracking-wide">
                  {language === 'am' ? 'የሥራ ክፍሎች' : 'Departments'}
                </div>
                <nav aria-label="Department Views" className="space-y-1">
                  {allowedNavItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeModule === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectModule(item.id)}
                        className={`w-full min-h-[44px] flex items-center justify-between gap-2.5 px-3.5 py-2 text-sm font-semibold rounded-xl transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#4D7C5B] text-white shadow-xs'
                            : 'text-slate-700 hover:bg-emerald-50/70 hover:text-[#2E5A3D]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-white' : 'text-[#4D7C5B]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </nav>
              </div>
            )}

            {/* Active Department Tasks */}
            {headerTasks.length > 0 && (
              <div className="space-y-1.5">
                <div className="px-2 text-[11px] font-semibold text-slate-500 tracking-wide">
                  {currentNavLabel} — {language === 'am' ? 'ተግባራት' : 'Tasks'}
                </div>
                <div role="tablist" aria-label="Department Tasks" className="space-y-1">
                  {headerTasks.map((task) => {
                    const selected = task.id === activeTaskId;
                    return (
                      <button
                        key={task.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => handleSelectTask(task.id)}
                        className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3.5 py-2 text-sm font-semibold rounded-xl transition-colors cursor-pointer text-left ${
                          selected
                            ? 'bg-[#D97706] text-white shadow-xs'
                            : 'text-slate-700 hover:bg-amber-50/80 hover:text-amber-950'
                        }`}
                      >
                        <span className="truncate">{task.label}</span>
                        <ChevronRight
                          className={`w-4 h-4 shrink-0 ${
                            selected ? 'text-white/90' : 'text-slate-300'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Drawer Footer Settings & Account Actions */}
          <div className="p-3 border-t border-slate-100 bg-[#F8FAFC] space-y-2 shrink-0">
            {/* Calendar Format */}
            <label className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-slate-600">
              <span className="flex items-center gap-1.5 font-medium shrink-0">
                <Calendar className="w-3.5 h-3.5 text-[#D97706]" />
                <span>{language === 'am' ? 'ቀን አቆጣጠር' : 'Calendar'}</span>
              </span>
              <select
                aria-label="Calendar Format"
                value={calendarMode}
                onChange={(e) =>
                  setCalendarMode(e.target.value as 'dual' | 'ethiopian' | 'gregorian')
                }
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
              >
                <option value="dual">{t.calendar.dual}</option>
                <option value="ethiopian">{t.calendar.ethiopian}</option>
                <option value="gregorian">{t.calendar.gregorian}</option>
              </select>
            </label>

            {!isStandalone && (
              <button
                type="button"
                onClick={handleInstallApp}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-[#2E5A3D] bg-[#ECFDF5] hover:bg-emerald-100/80 border border-emerald-200 rounded-xl transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#4D7C5B]" />
                <span>{language === 'am' ? 'መተግበሪያ ጫን' : 'Install App'}</span>
              </button>
            )}

            {installHelpOpen && !installPrompt && !isStandalone && (
              <div className="p-2.5 bg-[#ECFDF5] border border-emerald-200 rounded-xl flex items-start justify-between gap-2 text-[11px] text-slate-700">
                <div>
                  <p className="font-semibold text-[#2E5A3D]">
                    {language === 'am'
                      ? 'መተግበሪያውን በስልክ ለመጫን'
                      : 'Install on your device'}
                  </p>
                  <p className="mt-0.5 text-slate-600">
                    {language === 'am'
                      ? 'Chrome/Edge "Install app" ወይም iPhone Safari Share -> "Add to Home Screen" ይምረጡ።'
                      : 'Use Chrome/Edge "Install app" or iOS Safari Share -> "Add to Home Screen".'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInstallHelpOpen(false)}
                  className="p-1 text-slate-500 hover:text-slate-800 rounded cursor-pointer"
                  aria-label="Close install instructions"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              {isPasswordSession && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setPasswordDialogOpen(true);
                    setPasswordMessage(null);
                  }}
                  className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                  <span>{language === 'am' ? 'ፓስወርድ ቀይር' : 'Password'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  signOutUser();
                }}
                className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'ውጣ' : 'Sign Out'}</span>
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* Main Content Container */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto print-container">
        {waiterFloatToast && activeUser.role === 'cashier' && (
          <div
            role="status"
            data-testid="waiter-float-toast"
            className={`mb-4 px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 no-print ${
              waiterFloatToast.ok
                ? 'bg-[#ECFDF5] border-emerald-200 text-emerald-950'
                : 'bg-rose-50 border-rose-200 text-rose-950'
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#4D7C5B] shrink-0" />
              <span>{waiterFloatToast.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setWaiterFloatToast(null)}
              aria-label={language === 'am' ? 'ዝጋ' : 'Dismiss'}
              className="p-1 rounded hover:bg-black/5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {(activeTaskId === '__summary__' ||
          activeModule === 'cashier' ||
          activeModule === 'bar') && <WorkspaceLiveBalanceStrip />}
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

      {activeUser.role === 'cashier' && <WaiterFloatReturnModal />}
    </div>
  );
};
