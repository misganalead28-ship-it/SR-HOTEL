import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function PwaInstallPrompt() {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setInstalled(isInstalled());

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') setInstalled(true);
    setInstallPrompt(null);
  };

  if (installed || dismissed) return null;

  return (
    <aside
      className="fixed inset-x-3 bottom-3 z-[100] mx-auto flex max-w-xl items-start gap-3 rounded-xl border border-amber-200 bg-white p-4 shadow-xl sm:inset-x-auto sm:bottom-5"
      aria-label="Install Sidama Rediet Hotel"
    >
      <div className="mt-0.5 rounded-lg bg-amber-50 border border-amber-200 p-2 text-[#D97706]" aria-hidden="true">
        <Download size={18} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-900">Install Sidama Rediet Hotel</p>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          {installPrompt
            ? 'Add the app to your device for a convenient, full-screen experience.'
            : 'No prompt? Open this page directly in your browser, then choose Install app or Add to Home Screen from its menu. On iPhone or iPad, tap Share, then Add to Home Screen.'}
        </p>
        {installPrompt && (
          <button
            type="button"
            onClick={install}
            className="mt-3 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#D97706] px-4 text-sm font-semibold text-white transition-colors hover:bg-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D97706] focus-visible:ring-offset-2 cursor-pointer"
          >
            Install app
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="rounded-md p-1 text-slate-500 hover:bg-amber-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D97706] cursor-pointer"
        aria-label="Dismiss install instructions"
      >
        <X size={18} />
      </button>
    </aside>
  );
}
