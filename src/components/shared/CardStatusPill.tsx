import { AlertCircle, Check, Clock, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CardStatus, CardStatusTone } from '@/lib/cardStatus';

/**
 * Status-Schild im Kopfbalken von Buchungs-, Reinigungs- und Wäschekarte.
 * Welche Farbe wann gilt, entscheidet allein `@/lib/cardStatus`.
 * Der weiße Rand hebt das Schild von jedem Kopfbalken ab (die Wäschekarte
 * ist selbst grün).
 */
const TONES: Record<CardStatusTone, { className: string; icon?: LucideIcon }> = {
  done: { className: 'bg-green-700 text-white', icon: Check },
  planned: { className: 'bg-yellow-100 text-yellow-900' },
  review: { className: 'bg-[#ff9f1c] text-[#3b1d00]', icon: AlertCircle },
  overdue: { className: 'bg-red-700 text-white', icon: Clock },
  neutral: { className: 'bg-white text-gray-700' },
};

interface CardStatusPillProps {
  status: CardStatus;
}

const CardStatusPill = ({ status }: CardStatusPillProps) => {
  const { className, icon: Icon } = TONES[status.tone];
  return (
    <span
      title={`Status: ${status.statusLabel}`}
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full border-2 border-white px-2 py-0.5 text-[11px] font-bold shrink-0',
        className,
      )}
    >
      {Icon && <Icon className="w-3 h-3 shrink-0" strokeWidth={3} aria-hidden="true" />}
      {status.label}
    </span>
  );
};

export default CardStatusPill;
