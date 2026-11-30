import * as React from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * Betragsfeld in deutscher €-Darstellung (Uli 30.11.2026).
 *
 * - Ohne Fokus: „2.600,00“ mit €-Zeichen rechts.
 * - Mit Fokus: bearbeitbar als „2600“ bzw. „2600,50“ (Komma oder Punkt als Dezimalzeichen).
 * - `value` / `onChange` arbeiten mit einem Zahl-String mit Punkt als Dezimalzeichen
 *   („2600.5“) bzw. '' für leer – so bleibt die bisherige Speicherlogik unverändert.
 */

const anzeige = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Deutsche Eingabe → Zahl-String mit Punkt („2.600,50“ → „2600.5“). '' bei leer/ungültig. */
const parseEuro = (text: string): string => {
  let t = text.replace(/[€\s]/g, '');
  if (!t) return '';
  if (t.includes(',')) {
    t = t.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, ''); // „9.390“ = Tausenderpunkt
  }
  const n = Number(t);
  return Number.isFinite(n) ? String(n) : '';
};

const zuBearbeiten = (v: number | string) => {
  if (v === '' || v === null || v === undefined || !Number.isFinite(Number(v))) return '';
  return String(Number(v)).replace('.', ',');
};

const zuAnzeige = (v: number | string) =>
  v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? '' : anzeige.format(Number(v));

export interface EuroInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: number | string | null | undefined;
  onChange: (value: string) => void;
  wrapperClassName?: string;
}

const EuroInput = React.forwardRef<HTMLInputElement, EuroInputProps>(
  ({ value, onChange, className, wrapperClassName, onFocus, onBlur, ...rest }, ref) => {
    const [entwurf, setEntwurf] = React.useState<string | null>(null);
    const wert = value ?? '';

    return (
      <div className={cn('relative', wrapperClassName)}>
        <Input
          ref={ref}
          {...rest}
          type="text"
          inputMode="decimal"
          className={cn('pr-7 text-right', className)}
          value={entwurf ?? zuAnzeige(wert)}
          onFocus={e => { setEntwurf(zuBearbeiten(wert)); onFocus?.(e); }}
          onChange={e => {
            const t = e.target.value.replace(/[^\d.,-]/g, '');
            setEntwurf(t);
            onChange(parseEuro(t));
          }}
          onBlur={e => { setEntwurf(null); onBlur?.(e); }}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">€</span>
      </div>
    );
  },
);
EuroInput.displayName = 'EuroInput';
export default EuroInput;
