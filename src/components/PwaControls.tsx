import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Share, WifiOff, X } from 'lucide-react';
import { useI18n } from '../i18n/index.tsx';
import { useOnlineStatus } from '../lib/useOnlineStatus.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function detectIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
}

export function OfflineIndicator() {
  const { isOnline, justReconnected } = useOnlineStatus();
  const { t } = useI18n();

  if (isOnline && !justReconnected) return null;

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="bg-amber-900 text-amber-50 px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 print:hidden"
      >
        <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t('offline.banner')}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-emerald-800 text-emerald-50 px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 print:hidden"
    >
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{t('offline.reconnected')}</span>
    </div>
  );
}

export function PWAInstallButton() {
  const { t } = useI18n();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(() => isStandaloneMode());
  const [showIosTip, setShowIosTip] = useState(false);

  const isIos = detectIosSafari();

  useEffect(() => {
    if (standalone) return;

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onInstalled = () => {
      setDeferredPrompt(null);
      setStandalone(true);
      setShowIosTip(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [standalone]);

  if (standalone) return null;

  if (!deferredPrompt && !isIos) return null;

  async function handleInstall() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  }

  return (
    <div className="relative flex items-center">
      {deferredPrompt ? (
        <button
          type="button"
          onClick={() => void handleInstall()}
          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('pwa.installApp')}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setShowIosTip((prev) => !prev)}
          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg whitespace-nowrap shrink-0"
        >
          <Share className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('pwa.addToHome')}</span>
        </button>
      )}

      {showIosTip && (
        <div
          role="dialog"
          aria-label={t('pwa.iosModalTitle')}
          className="absolute right-0 top-11 z-40 w-64 bg-white border border-slate-200 rounded-xl shadow-lg p-3.5 text-xs text-slate-700 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">{t('pwa.iosModalTitle')}</span>
            <button
              type="button"
              onClick={() => setShowIosTip(false)}
              aria-label={t('pwa.close')}
              className="p-1 text-slate-500 hover:text-slate-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="leading-relaxed">{t('pwa.iosModalBody')}</p>
        </div>
      )}
    </div>
  );
}
