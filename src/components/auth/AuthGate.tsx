import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { Language } from '../../types/hotel';
import { QrMenuModal } from '../menu/PublicQrMenu';

interface AuthGateProps {
  language: Language;
  onToggleLanguage: () => void;
  externalError?: string | null;
  pendingUserEmail?: string | null;
  onRetryWorkspace?: () => void;
  onSignOut?: () => Promise<void>;
  needsAdminSetup?: boolean;
  onPasswordLogin: (
    username: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onGoogleSignIn: () => Promise<{ ok: boolean; error?: string }>;
  onSetupAdmin: (payload: {
    username: string;
    password: string;
    name?: string;
    createStarterStaff?: boolean;
    staffPassword?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onOpenPublicMenu?: () => void;
}

const BRAND_LOGO_URL =
  '/assets/aistudio/Sidama_Rediet_Hotel_Logo_dc875741.png';

export const AuthGate: React.FC<AuthGateProps> = ({
  language,
  onToggleLanguage,
  externalError,
  pendingUserEmail,
  onRetryWorkspace,
  onSignOut,
  needsAdminSetup = false,
  onPasswordLogin,
  onGoogleSignIn,
  onSetupAdmin,
  onOpenPublicMenu,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [showCloudSync, setShowCloudSync] = useState(false);

  // First-run Admin Setup state
  const [setupUsername, setSetupUsername] = useState('owner');
  const [setupFullName, setSetupFullName] = useState('Kidist Zenebe');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [createStarterStaff, setCreateStarterStaff] = useState(true);
  const [staffPassword, setStaffPassword] = useState('');

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!username.trim() || !password) {
      setErrorMsg(
        language === 'am'
          ? 'እባክዎ የተጠቃሚ ስም እና ፓስወርድ ያስገቡ።'
          : 'Please enter both username and password.'
      );
      return;
    }
    setSigningIn(true);
    const res = await onPasswordLogin(username.trim(), password.trim());
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Invalid username or password.');
    }
    setSigningIn(false);
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setSigningIn(true);
    try {
      const result = await onGoogleSignIn();
      if (!result.ok) setErrorMsg(result.error ?? 'Unable to sign in with Google.');
    } catch {
      setErrorMsg('Unable to sign in with Google. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleAdminSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (setupPassword.length < 4) {
      setErrorMsg(
        language === 'am'
          ? 'የባለቤት ፓስወርድ ቢያንስ 4 ቁምፊዎች መሆን አለበት።'
          : 'Owner password must be at least 4 characters.'
      );
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setErrorMsg(
        language === 'am' ? 'ፓስወርዶቹ አይመሳሰሉም።' : 'Passwords do not match.'
      );
      return;
    }
    if (createStarterStaff && staffPassword.trim() && staffPassword.trim().length < 4) {
      setErrorMsg(
        language === 'am'
          ? 'ለሰራተኞች የሚሰጠው መነሻ ፓስወርድ ቢያንስ 4 ቁምፊዎች መሆን አለበት።'
          : 'Starter password for staff roles must be at least 4 characters.'
      );
      return;
    }

    setSigningIn(true);
    const res = await onSetupAdmin({
      username: setupUsername.trim().toLowerCase(),
      name: setupFullName.trim() || 'Kidist Zenebe',
      password: setupPassword,
      createStarterStaff,
      staffPassword: createStarterStaff ? staffPassword.trim() : undefined,
    });
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Failed to initialize admin account.');
    }
    setSigningIn(false);
  };

  const formattedExternalError = React.useMemo(() => {
    if (!externalError) return null;
    if (externalError === 'ACCESS_PENDING_ADMIN') {
      const emailLabel = pendingUserEmail ? ` (${pendingUserEmail})` : '';
      return language === 'am'
        ? `ይህ የGoogle መለያ${emailLabel} ገና አልጸደቀም። ባለቤቱ (Misganalead28@gmail.com) በAdministration -> Staff Login Accounts ውስጥ ፈቃድ እንዲሰጡ ይጠይቁ ወይም ከታች በUsername እና Password ይግቡ።`
        : `This Google account${emailLabel} is not approved yet. Ask the Owner (Misganalead28@gmail.com) to approve/add this email under Staff Login Accounts, or sign in with Username & Password below.`;
    }
    if (externalError === 'EMAIL_NOT_VERIFIED') {
      return language === 'am'
        ? 'የGoogle ኢሜይልዎ ገና አልተረጋገጠም። እባክዎ ኢሜይልዎን ያረጋግጡ ወይም ከታች በUsername እና Password ይግቡ።'
        : 'Your Google account email is not verified. Verify your email or sign in with Username & Password below.';
    }
    return externalError;
  }, [externalError, language, pendingUserEmail]);

  const activeError = errorMsg ?? formattedExternalError ?? null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between p-4 sm:p-8 text-slate-900">
      {/* Top Light Utility Bar */}
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between gap-4 py-2">
        <div className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          {language === 'am' ? 'ሲዳማ ረድኤት ሆቴል' : 'Sidama Rediet Hotel'}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onOpenPublicMenu && (
            <button
              type="button"
              onClick={() => setQrModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-900 bg-[#ECFDF5] hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5 text-[#4D7C5B]" />
              <span>{language === 'am' ? 'ዲጂታል QR ሜኑ' : 'Digital QR Menu'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleLanguage}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{language === 'en' ? 'አማርኛ' : 'English'}</span>
          </button>
        </div>
      </header>

      {/* Clean Light Hospitality Sign-In Card */}
      <div className="max-w-md w-full mx-auto bg-white border border-amber-200/80 rounded-2xl overflow-hidden shadow-sm my-6">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#4D7C5B]" />

        <div className="bg-[#FFFBEB]/60 px-6 pt-6 pb-4 flex flex-col items-center border-b border-amber-100">
          <div className="w-44 h-24 rounded-xl bg-white border border-amber-200/70 p-2 flex items-center justify-center shadow-xs">
            <img
              src={BRAND_LOGO_URL}
              alt="Sidama Rediet Hotel"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <h1 className="mt-3 text-xl font-bold tracking-tight text-slate-900 text-center">
            {language === 'am' ? 'ሲዳማ ረድኤት ሆቴል' : 'Sidama Rediet Hotel'}
          </h1>
          <p className="mt-1 text-xs text-slate-600 flex items-center justify-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
            <span>
              {language === 'am'
                ? 'አለታ ወንዶ፣ ሲዳማ · የሰራተኞች መግቢያ'
                : 'Aleta Wondo, Sidama · Staff Sign In'}
            </span>
          </p>
        </div>

        <div className="p-6 sm:p-7 space-y-5 bg-white">
          {activeError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 break-words leading-relaxed">
              {activeError}
            </div>
          )}

          {pendingUserEmail && onRetryWorkspace && (
            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
              <div className="text-[11px] font-semibold text-slate-700 truncate">
                {language === 'am' ? 'የGoogle መለያ:' : 'Signed-in Google account:'}{' '}
                <span className="font-mono text-slate-900">{pendingUserEmail}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onRetryWorkspace}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{language === 'am' ? 'እንደገና ሞክር' : 'Retry Connection'}</span>
                </button>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => void onSignOut()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{language === 'am' ? 'Google ውጣ' : 'Sign Out Google'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {needsAdminSetup ? (
            <form onSubmit={handleAdminSetupSubmit} className="space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-[#ECFDF5] border border-emerald-200 text-emerald-950 leading-relaxed flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#4D7C5B] shrink-0 mt-0.5" />
                <span>
                  {language === 'am'
                    ? 'የመጀመሪያውን የባለቤት ፓስወርድ ያዘጋጁ።'
                    : 'Set your initial Owner password to initialize the hotel workspace.'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'Username' : 'Username'}
                  </label>
                  <input
                    type="text"
                    required
                    value={setupUsername}
                    onChange={(e) => setSetupUsername(e.target.value)}
                    placeholder="owner"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'ሙሉ ስም' : 'Full Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={setupFullName}
                    onChange={(e) => setSetupFullName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'የባለቤት ፓስወርድ' : 'Owner Password'}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="••••••"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {language === 'am' ? 'ፓስወርድ አረጋግጥ' : 'Confirm Password'}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={setupConfirmPassword}
                    onChange={(e) => setSetupConfirmPassword(e.target.value)}
                    placeholder="••••••"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <label className="flex items-start gap-2 font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createStarterStaff}
                    onChange={(e) => setCreateStarterStaff(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span>
                    {language === 'am'
                      ? 'ለሁሉም የስራ ክፍሎች መነሻ ፓስወርድ አዘጋጅ'
                      : 'Create starter accounts for department roles'}
                  </span>
                </label>
                {createStarterStaff && (
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">
                      {language === 'am'
                        ? 'የአስተናጋጅ መነሻ ፓስወርድ (አማራጭ)'
                        : 'Waiter Starter Password (Optional)'}
                    </label>
                    <input
                      type="password"
                      minLength={4}
                      value={staffPassword}
                      onChange={(e) => setStaffPassword(e.target.value)}
                      placeholder="Optional (defaults: manager123, cashier123, store123...)"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={signingIn}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-[#D97706] hover:bg-amber-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>
                  {signingIn
                    ? language === 'am'
                      ? 'በማዘጋጀት ላይ...'
                      : 'Setting up...'
                    : language === 'am'
                    ? 'አስጀምር እና ግባ'
                    : 'Initialize & Enter'}
                </span>
              </button>
            </form>
          ) : (
            <form onSubmit={handlePasswordSubmit} className="space-y-4 text-xs">
              <div>
                <label htmlFor="login-username" className="block font-semibold text-slate-700 mb-1.5">
                  {language === 'am' ? 'የተጠቃሚ ስም (Username)' : 'Username'}
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-[#D97706] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-username"
                    type="text"
                    required
                    autoFocus
                    autoComplete="username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder={
                      language === 'am'
                        ? 'Hotel ወይም የተጠቃሚ ስም (Username)'
                        : 'Hotel or username (e.g. Hotel, owner, cashier)'
                    }
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-lg bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="login-password" className="block font-semibold text-slate-700 mb-1.5">
                  {language === 'am' ? 'የይለፍ ቃል (Password)' : 'Password'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#D97706] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-lg bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={signingIn}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-[#D97706] hover:bg-amber-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>
                  {signingIn
                    ? language === 'am'
                      ? 'በመግባት ላይ...'
                      : 'Signing in...'
                    : language === 'am'
                    ? 'ግባ (Sign In)'
                    : 'Sign In'}
                </span>
              </button>
            </form>
          )}

          {!needsAdminSetup && (
            <div className="pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowCloudSync((prev) => !prev)}
                className="w-full inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-500 hover:text-slate-800 py-1 cursor-pointer"
              >
                <span>
                  {language === 'am'
                    ? 'በGoogle Cloud አካውንት መግባት (አማራጭ)'
                    : 'Cloud Backup Sign-In (Optional)'}
                </span>
                {showCloudSync ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
              {showCloudSync && (
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={signingIn}
                  className="mt-2 flex min-h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                >
                  <span aria-hidden="true" className="font-bold text-[#4D7C5B]">G</span>
                  <span>
                    {language === 'am' ? 'በGoogle ይግቡ' : 'Continue with Google'}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <footer className="text-center text-xs text-slate-500">
        {language === 'am'
          ? 'ሲዳማ ረድኤት ሆቴል · አለታ ወንዶ'
          : 'Sidama Rediet Hotel · Aleta Wondo'}
      </footer>

      {onOpenPublicMenu && (
        <QrMenuModal
          isOpen={qrModalOpen}
          onClose={() => setQrModalOpen(false)}
          language={language}
          onOpenPublicMenu={onOpenPublicMenu}
        />
      )}
    </div>
  );
};
