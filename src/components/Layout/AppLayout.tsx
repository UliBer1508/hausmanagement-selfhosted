import { ReactNode, useEffect } from 'react';
import InstallPrompt from '@/components/PWA/InstallPrompt';
import { useProviderMessageNotifications } from '@/hooks/useProviderMessageNotifications';
import { useGuestContactReminders } from '@/hooks/useGuestContactReminders';
import { useAppVersionCheck } from '@/hooks/useAppVersionCheck';
import { useToast } from '@/hooks/use-toast';
import { format } from 'date-fns';
import pkg from '../../../package.json';

// Build-Zeitpunkt in deutscher Zeit, z. B. „15.12.2026, 06:48" (leer, falls nicht gesetzt)
const BUILD_ZEIT = (() => {
  try {
    if (typeof __BUILD_TIME__ === 'undefined') return '';
    return new Date(__BUILD_TIME__).toLocaleString('de-DE', {
      timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return '';
  }
})();

interface AppLayoutProps {
  children: ReactNode;
}

const AppLayout = ({ children }: AppLayoutProps) => {
  // Global listener for provider message notifications
  useProviderMessageNotifications();
  // Force refresh installed PWA when a new build is deployed
  useAppVersionCheck();
  
  // Guest contact reminder notification on app start
  const { guestsToContact, isLoading } = useGuestContactReminders();
  const { toast } = useToast();

  useEffect(() => {
    const today = format(new Date(), 'yyyy-MM-dd');
    const lastShown = localStorage.getItem('guest-contact-toast-shown');
    
    if (lastShown !== today && !isLoading && guestsToContact.length > 0) {
      toast({
        title: `📞 ${guestsToContact.length} ${guestsToContact.length === 1 ? 'Gast' : 'Gäste'} kontaktieren`,
        description: `Check-in in ca. 8 Tagen. Jetzt vor Anreise kontaktieren!`,
        duration: 10000,
      });
      
      localStorage.setItem('guest-contact-toast-shown', today);
    }
  }, [guestsToContact, isLoading, toast]);

  return (
    <div className="layout-container min-h-screen flex flex-col">
      {/* Simplified Layout - No Sidebar */}
      <main className="content-main flex-1">
        {children}
      </main>

      {/* Global Copyright Footer */}
      <footer className="py-4 border-t border-border/50 px-4 flex items-center justify-center">
        <p className="text-xs text-muted-foreground text-center">
          © {new Date().getFullYear()} Steinbock Chalets · v{pkg.version}
          {BUILD_ZEIT && <span title="Zeitpunkt, zu dem diese Version gebaut wurde"> · {BUILD_ZEIT} Uhr</span>}
        </p>
      </footer>

      {/* PWA Components */}
      <InstallPrompt />
    </div>
  );
};

export default AppLayout;