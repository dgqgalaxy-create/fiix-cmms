import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { brandingLogoSrc, fetchBranding, type Branding } from '../api/branding';

/** Última marca conocida: se muestra al instante (y sin conexión) mientras se consulta al servidor. */
const CACHE_KEY = 'manvik-branding';

type BrandingState = {
  companyName: string | null;
  /** URL absoluta del logo de la empresa, o null. */
  logoSrc: string | null;
  setBranding: (b: Branding) => void;
  refresh: () => Promise<void>;
};

const BrandingContext = createContext<BrandingState | null>(null);

function readCache(): Branding | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as Branding) : null;
  } catch {
    return null;
  }
}

export function BrandingProvider({ children }: { children: ReactNode }) {
  const [branding, setState] = useState<Branding | null>(readCache);

  const setBranding = useCallback((b: Branding) => {
    setState(b);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(b));
    } catch {
      /* almacenamiento lleno o bloqueado: solo se pierde la copia local */
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      setBranding(await fetchBranding());
    } catch {
      /* sin conexión: se queda la última marca conocida */
    }
  }, [setBranding]);

  useEffect(() => {
    let alive = true;
    fetchBranding()
      .then((b) => {
        if (alive) setBranding(b);
      })
      .catch(() => {
        /* sin conexión: se queda la última marca conocida */
      });
    return () => {
      alive = false;
    };
  }, [setBranding]);

  const value = useMemo<BrandingState>(
    () => ({
      companyName: branding?.company_name?.trim() || null,
      logoSrc: brandingLogoSrc(branding),
      setBranding,
      refresh,
    }),
    [branding, setBranding, refresh]
  );

  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useBranding(): BrandingState {
  const ctx = useContext(BrandingContext);
  if (!ctx) return { companyName: null, logoSrc: null, setBranding: () => {}, refresh: async () => {} };
  return ctx;
}

/** Escapa texto para insertarlo en HTML de ventanas de impresión. */
// eslint-disable-next-line react-refresh/only-export-components
export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
