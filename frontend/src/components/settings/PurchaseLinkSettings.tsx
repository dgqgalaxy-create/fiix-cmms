import { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Save } from 'lucide-react';
import { getPurchaseLink, savePurchaseLink } from '../../api/settings';
import { apiErrorText } from '../../utils/apiError';
import { notify } from '../../utils/feedback';

/**
 * Configuración → Empresa: botón de Compras hacia el sistema externo de la empresa
 * (ERP, portal de compras). Sin enlace no se muestra el botón.
 */
export function PurchaseLinkSettings() {
  const [saved, setSaved] = useState<{ url: string; label: string } | null>(null);
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getPurchaseLink()
      .then((link) => {
        if (!alive) return;
        const next = { url: link.url ?? '', label: link.url ? link.label ?? '' : '' };
        setSaved(next);
        setUrl(next.url);
        setLabel(next.label);
      })
      .catch(() => alive && setSaved({ url: '', label: '' }));
    return () => {
      alive = false;
    };
  }, []);

  const changed = saved !== null && (url.trim() !== saved.url || label.trim() !== saved.label);

  const onSave = async () => {
    setBusy(true);
    try {
      const link = await savePurchaseLink(url.trim(), label.trim());
      const next = { url: link.url ?? '', label: link.url ? link.label ?? '' : '' };
      setSaved(next);
      setUrl(next.url);
      setLabel(next.label);
      notify(link.url ? 'Botón de compras guardado.' : 'Se quitó el botón de compras.', 'success');
    } catch (e) {
      notify(apiErrorText(e, 'No se pudo guardar el enlace.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
        <ExternalLink size={16} className="text-sky-600 dark:text-sky-400" />
        Botón del sistema de compras
      </p>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        En Órdenes de Compra aparece un botón que abre el sistema de compras de tu empresa (ERP, portal de
        proveedores). Déjalo vacío para no mostrarlo.
      </p>
      <div className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
        <input
          aria-label="Enlace del sistema de compras"
          className="ui-input"
          type="url"
          inputMode="url"
          value={url}
          maxLength={300}
          placeholder="https://compras.miempresa.com"
          disabled={saved === null}
          onChange={(e) => setUrl(e.target.value)}
        />
        <input
          aria-label="Texto del botón"
          className="ui-input"
          value={label}
          maxLength={40}
          placeholder="Sistema de compras"
          disabled={saved === null || !url.trim()}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button
          type="button"
          className="ui-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2 text-sm"
          disabled={!changed || busy}
          onClick={onSave}
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
          Guardar
        </button>
      </div>
    </div>
  );
}
