import { useEffect, useRef, useState } from 'react';
import { Eraser } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Unterschrift mit Finger oder Maus (30.11.2026, SQL 79) — für die Unterschrift des Vermieters im
 * Mietvertrag-Dialog. Zeichenfläche 3:1 (wie das Feld im PDF), Ergebnis als PNG data-URL.
 * Gleiches Prinzip auf der Website (web-takeover-buddy `SignaturePad.tsx`) — eigenes Repo.
 */
interface SignaturePadProps {
  onChange: (dataUrl: string | null) => void;
}

const BREITE = 900;
const HOEHE = 300;

const SignaturePad = ({ onChange }: SignaturePadProps) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const zeichnet = useRef(false);
  const [leer, setLeer] = useState(true);

  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1f2937';
  }, []);

  const punkt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * BREITE, y: ((e.clientY - r.top) / r.height) * HOEHE };
  };

  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    zeichnet.current = true;
    const p = punkt(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const bewegen = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!zeichnet.current) return;
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const p = punkt(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    setLeer(false);
  };
  const ende = () => {
    if (!zeichnet.current) return;
    zeichnet.current = false;
    if (!leer && ref.current) onChange(ref.current.toDataURL('image/png'));
  };
  const loeschen = () => {
    const c = ref.current;
    c?.getContext('2d')?.clearRect(0, 0, BREITE, HOEHE);
    setLeer(true);
    onChange(null);
  };

  return (
    <div className="space-y-1">
      <canvas
        ref={ref}
        width={BREITE}
        height={HOEHE}
        className="w-full aspect-[3/1] rounded-md border-2 border-dashed border-slate-300 bg-white touch-none cursor-crosshair"
        onPointerDown={start}
        onPointerMove={bewegen}
        onPointerUp={ende}
        onPointerLeave={ende}
        aria-label="Unterschriftsfeld"
      />
      <div className="flex justify-between items-center text-xs text-muted-foreground">
        <span>{leer ? 'Mit Finger oder Maus unterschreiben' : 'Unterschrift erfasst'}</span>
        <Button type="button" size="sm" variant="ghost" onClick={loeschen} disabled={leer}>
          <Eraser className="h-4 w-4 mr-1" />Löschen
        </Button>
      </div>
    </div>
  );
};

export default SignaturePad;
