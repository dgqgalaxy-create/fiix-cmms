import { useRef, useState } from 'react';
import { Building2, ImagePlus, Loader2, Save, Trash2 } from 'lucide-react';
import { removeCompanyLogo, saveCompanyName, uploadCompanyLogo } from '../../api/branding';
import { useBranding } from '../../context/BrandingContext';
import { apiErrorText } from '../../utils/apiError';
import { confirmAction, notify } from '../../utils/feedback';
import { PurchaseLinkSettings } from './PurchaseLinkSettings';

const MAX_NAME = 80;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/**
 * Configuración → Empresa: nombre y logo de la empresa que usa esta instalación.
 * Manvik es la marca del producto; el logo de la empresa aparece en el inicio de sesión,
 * el menú lateral, los reportes impresos y las etiquetas QR.
 */
export function CompanyBrandingSettings() {
  const { companyName, logoSrc, setBranding } = useBranding();
  // Borrador del nombre: null = sin editar (se muestra el guardado).
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? companyName ?? '';
  const setName = (v: string) => setDraft(v);
  const [busy, setBusy] = useState<null | 'name' | 'logo' | 'remove'>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const nameChanged = name.trim() !== (companyName ?? '');

  const onSaveName = async () => {
    setBusy('name');
    try {
      setBranding(await saveCompanyName(name.trim()));
      setDraft(null);
      notify('Nombre de la empresa guardado.', 'success');
    } catch (e) {
      notify(apiErrorText(e, 'No se pudo guardar el nombre.'), 'error');
    } finally {
      setBusy(null);
    }
  };

  const onPickLogo = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      notify('El logo debe ser una imagen PNG, JPG o WebP.', 'error');
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      notify('El logo no puede pasar de 2 MB.', 'error');
      return;
    }
    setBusy('logo');
    try {
      setBranding(await uploadCompanyLogo(file));
      notify('Logo de la empresa actualizado.', 'success');
    } catch (e) {
      notify(apiErrorText(e, 'No se pudo subir el logo.'), 'error');
    } finally {
      setBusy(null);
    }
  };

  const onRemoveLogo = async () => {
    const ok = await confirmAction({
      message: 'Se quitará el logo de la empresa del inicio de sesión, el menú, los reportes y las etiquetas QR.',
      title: '¿Quitar el logo?',
      confirmLabel: 'Quitar logo',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy('remove');
    try {
      setBranding(await removeCompanyLogo());
      notify('Logo quitado.', 'success');
    } catch (e) {
      notify(apiErrorText(e, 'No se pudo quitar el logo.'), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="ui-card overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="p-6 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-200">
          <Building2 size={20} className="text-emerald-600 dark:text-emerald-400" />
          Empresa
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          El nombre y el logo de tu empresa aparecen en el inicio de sesión, el menú, los reportes impresos y las
          etiquetas QR. Manvik sigue como nombre de la aplicación.
        </p>
      </div>

      <div className="p-6 space-y-8">
        <div className="space-y-2">
          <label htmlFor="company-name" className="block text-sm font-semibold text-slate-800 dark:text-slate-200">
            Nombre de la empresa
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="company-name"
              className="ui-input flex-1"
              value={name}
              maxLength={MAX_NAME}
              placeholder="Ej. Plásticos del Norte S.A. de C.V."
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="button"
              className="ui-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2 text-sm"
              disabled={!nameChanged || busy !== null}
              onClick={onSaveName}
            >
              {busy === 'name' ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              Guardar
            </button>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">Déjalo vacío para no mostrar nombre.</p>
        </div>

        <div className="space-y-3">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">Logo de la empresa</p>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex h-28 w-56 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-3 dark:border-slate-700">
              {logoSrc ? (
                <img src={logoSrc} alt="Logo de la empresa" className="max-h-full max-w-full object-contain" />
              ) : (
                <span className="text-center text-xs text-slate-400">Sin logo: se muestra el de Manvik</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <label
                className={`ui-btn-secondary inline-flex cursor-pointer items-center gap-2 px-4 py-2 text-sm ${
                  busy !== null ? 'pointer-events-none opacity-50' : ''
                }`}
              >
                {busy === 'logo' ? <Loader2 size={16} className="animate-spin" /> : <ImagePlus size={16} />}
                {logoSrc ? 'Cambiar logo' : 'Subir logo'}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => void onPickLogo(e.target.files?.[0])}
                />
              </label>
              {logoSrc && (
                <button
                  type="button"
                  className="ui-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm text-red-600 dark:text-red-400"
                  disabled={busy !== null}
                  onClick={onRemoveLogo}
                >
                  {busy === 'remove' ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                  Quitar
                </button>
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            PNG, JPG o WebP, hasta 2 MB. Se ve mejor horizontal y con fondo blanco o transparente.
          </p>
        </div>

        <PurchaseLinkSettings />
      </div>
    </div>
  );
}
