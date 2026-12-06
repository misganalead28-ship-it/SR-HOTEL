import React, { useEffect, useState } from 'react';
import { AuthGate, ForcePersonalPasswordScreen } from './components/auth/AuthGate';
import { BarModule } from './components/bar/BarModule';
import { CashierModule } from './components/cashier/CashierModule';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { PwaInstallPrompt } from './components/common/PwaInstallPrompt';
import { FinanceModule } from './components/finance/FinanceModule';
import { KitchenModule } from './components/kitchen/KitchenModule';
import { AppShell } from './components/layout/AppShell';
import { PublicQrMenu } from './components/menu/PublicQrMenu';
import { OwnerManagerModule } from './components/owner/OwnerManagerModule';
import { StoreModule } from './components/store/StoreModule';
import { HotelProvider, useHotel } from './context/HotelContext';

function checkIsMenuRoute(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.pathname === '/menu' || window.location.hash === '#/menu';
}

const ActiveModuleView: React.FC = () => {
  const { activeModule, permissions } = useHotel();

  const resolved = permissions.modules.includes(activeModule)
    ? activeModule
    : permissions.modules[0];

  switch (resolved) {
    case 'owner_manager':
      return <OwnerManagerModule />;
    case 'cashier':
      return <CashierModule />;
    case 'store':
      return <StoreModule />;
    case 'bar':
      return <BarModule />;
    case 'kitchen':
      return <KitchenModule />;
    case 'finance':
      return <FinanceModule />;
    case 'audit':
    default:
      return <OwnerManagerModule />;
  }
};

const AuthenticatedApp: React.FC = () => {
  const {
    authReady,
    firebaseUser,
    isPasswordSession,
    requiresPasswordChange,
    needsAdminSetup,
    workspaceLoading,
    authError,
    retryWorkspaceConnection,
    loginWithPassword,
    changePassword,
    signInWithGoogle,
    setupAdminPassword,
    signOutUser,
    activeUser,
    language,
    setLanguage,
  } = useHotel();

  const [isMenuRoute, setIsMenuRoute] = useState<boolean>(checkIsMenuRoute);

  useEffect(() => {
    const syncRoute = () => setIsMenuRoute(checkIsMenuRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  const openPublicMenu = () => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/menu');
    }
    setIsMenuRoute(true);
  };

  const closePublicMenu = () => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/');
    }
    setIsMenuRoute(false);
  };

  if (isMenuRoute) {
    return <PublicQrMenu initialLanguage={language} onBackToApp={closePublicMenu} />;
  }

  if (!authReady || (workspaceLoading && !authError)) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="bg-white border border-amber-200/80 rounded-2xl px-6 py-5 shadow-sm flex items-center gap-3.5 text-sm font-medium text-slate-900">
          <div className="w-5 h-5 border-2 border-amber-600 border-t-transparent rounded-full animate-spin" />
          <span>
            {language === 'am'
              ? 'ሲዳማ ረድኤት ሆቴል — በመገናኘት ላይ...'
              : 'Sidama Rediet Hotel — Loading workspace...'}
          </span>
        </div>
      </div>
    );
  }

  const hasSession = Boolean(firebaseUser || isPasswordSession);

  if (!hasSession || authError) {
    return (
      <AuthGate
        language={language}
        onToggleLanguage={() => setLanguage(language === 'en' ? 'am' : 'en')}
        externalError={authError}
        pendingUserEmail={firebaseUser?.email ?? null}
        onRetryWorkspace={firebaseUser ? retryWorkspaceConnection : undefined}
        onSignOut={hasSession ? signOutUser : undefined}
        needsAdminSetup={needsAdminSetup}
        onPasswordLogin={loginWithPassword}
        onGoogleSignIn={signInWithGoogle}
        onSetupAdmin={setupAdminPassword}
        onOpenPublicMenu={openPublicMenu}
      />
    );
  }

  if (isPasswordSession && requiresPasswordChange) {
    return (
      <ForcePersonalPasswordScreen
        language={language}
        onToggleLanguage={() => setLanguage(language === 'en' ? 'am' : 'en')}
        activeUser={activeUser}
        onSavePersonalPassword={changePassword}
        onSignOut={signOutUser}
      />
    );
  }

  return (
    <AppShell>
      <ActiveModuleView />
    </AppShell>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <HotelProvider>
        <AuthenticatedApp />
      </HotelProvider>
      <PwaInstallPrompt />
    </ErrorBoundary>
  );
}
