import api, { BACKEND_URL, bareAxios } from './axios';

/** Marca de la empresa que usa la instalación (Manvik es la marca del producto). */
export type Branding = {
  company_name: string | null;
  /** Ruta relativa del logo en el servidor (o null si no hay). */
  logo_url: string | null;
};

/** URL absoluta del logo (en desarrollo la API está en otro puerto). */
export const brandingLogoSrc = (b: Branding | null): string | null =>
  b?.logo_url ? `${BACKEND_URL}${b.logo_url}` : null;

/** Público: se usa también en el inicio de sesión. Sin cola offline ni redirecciones. */
export async function fetchBranding(): Promise<Branding> {
  const res = await bareAxios.get<Branding>(`${BACKEND_URL}/api/branding`);
  return res.data;
}

export async function saveCompanyName(company_name: string): Promise<Branding> {
  return (await api.put<Branding>('/branding', { company_name })).data;
}

export async function uploadCompanyLogo(file: File): Promise<Branding> {
  const fd = new FormData();
  fd.append('logo', file);
  return (await api.post<Branding>('/branding/logo', fd)).data;
}

export async function removeCompanyLogo(): Promise<Branding> {
  return (await api.delete<Branding>('/branding/logo')).data;
}
