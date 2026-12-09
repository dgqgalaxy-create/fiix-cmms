import { useEffect, useState, type MouseEvent } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyText } from '../../utils/copyText';
import { notify } from '../../utils/feedback';

type Props = {
  text: string;
  /** Qué se copia, para el aviso y la ayuda: «nombre», «código»… */
  what?: string;
  size?: number;
  className?: string;
};

/**
 * Botón pequeño para copiar un texto (p. ej. el nombre de un repuesto).
 * No abre la fila o tarjeta donde está.
 */
export function CopyTextButton({ text, what = 'texto', size = 14, className = '' }: Props) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleClick = async (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      notify(`${what.charAt(0).toUpperCase()}${what.slice(1)} copiado`, 'success');
    } else {
      notify(`No se pudo copiar el ${what}. Mantén presionado el texto para seleccionarlo.`, 'error');
    }
  };

  return (
    <button
      type="button"
      onClick={(event) => void handleClick(event)}
      onContextMenu={(event) => event.stopPropagation()}
      title={`Copiar ${what}`}
      aria-label={`Copiar ${what}`}
      className={`inline-flex shrink-0 items-center justify-center rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-400 dark:hover:bg-slate-800 ${className}`}
    >
      {copied ? <Check size={size} className="text-emerald-600" /> : <Copy size={size} />}
    </button>
  );
}
