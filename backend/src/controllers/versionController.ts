import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { publicUpdatingInfo } from '../utils/systemUpdater';

type VersionPayload = {
  deployed: string;
  github: string | null;
  updateAvailable: boolean;
  checkedAt: string;
  error?: string;
};

let cache: { at: number; payload: VersionPayload } | null = null;
const CACHE_MS = 15 * 60 * 1000; // 15 min

export function readDeployedVersion(): string {
  const candidates = [
    path.join(__dirname, '../../package.json'),
    path.join(process.cwd(), 'package.json'),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (pkg?.version) return String(pkg.version);
      }
    } catch {
      /* try next */
    }
  }
  return process.env.APP_VERSION || '0.0.0';
}

/** Compara semver simple a.b.c (mayor = 1, igual = 0, menor = -1). */
export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function githubConfig() {
  return {
    repo: (process.env.GITHUB_REPO || 'dgqgalaxy-create/manvik').trim(),
    branch: (process.env.GITHUB_BRANCH || 'main').trim(),
    token: (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim(),
  };
}

/**
 * Lee un archivo de texto del repositorio en GitHub (rama configurada).
 * Repo privado: define GITHUB_TOKEN (classic con `repo` o fine-grained Contents: Read).
 */
export async function fetchGithubFile(
  repoPath: string
): Promise<{ text: string | null; status?: number; error?: string }> {
  const { repo, branch, token } = githubConfig();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'manvik-version-check',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    // API contents (funciona en privados con token; en públicos también)
    const apiUrl = `https://api.github.com/repos/${repo}/contents/${repoPath}?ref=${encodeURIComponent(branch)}`;
    const apiRes = await fetch(apiUrl, { signal: controller.signal, headers });

    if (apiRes.status === 404 && !token) {
      return {
        text: null,
        status: 404,
        error:
          'Repo privado o ruta no encontrada. Añade GITHUB_TOKEN (Contents: Read) en backend/.env',
      };
    }
    if (apiRes.status === 401 || apiRes.status === 403) {
      return {
        text: null,
        status: apiRes.status,
        error: 'GitHub rechazó el token (401/403). Revisa GITHUB_TOKEN y permisos Contents: Read',
      };
    }
    if (!apiRes.ok) {
      // Fallback raw (públicos o token con raw)
      const rawUrl = `https://raw.githubusercontent.com/${repo}/${branch}/${repoPath}`;
      const rawHeaders: Record<string, string> = { 'User-Agent': 'manvik-version-check' };
      if (token) rawHeaders.Authorization = `Bearer ${token}`;
      const rawRes = await fetch(rawUrl, { signal: controller.signal, headers: rawHeaders });
      if (!rawRes.ok) {
        return { text: null, status: apiRes.status, error: `GitHub HTTP ${apiRes.status}` };
      }
      return { text: await rawRes.text() };
    }

    const body = (await apiRes.json()) as { content?: string; encoding?: string };
    if (!body.content) {
      return { text: null, error: 'Respuesta GitHub sin content' };
    }
    return {
      text: Buffer.from(body.content, (body.encoding as BufferEncoding) || 'base64').toString('utf8'),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error de red';
    return { text: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

/** Nombres de archivo de una carpeta del repositorio en GitHub (null si no se pudo leer). */
export async function listGithubDir(repoPath: string): Promise<string[] | null> {
  const { repo, branch, token } = githubConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'manvik-version-check',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/contents/${repoPath}?ref=${encodeURIComponent(branch)}`,
      { signal: controller.signal, headers }
    );
    if (!res.ok) return null;
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) return null;
    return body
      .map((e) => (e && typeof e === 'object' ? (e as { name?: unknown }).name : null))
      .filter((n): n is string => typeof n === 'string');
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Lee frontend/package.json desde GitHub. */
async function fetchGithubFrontendVersion(): Promise<{ version: string | null; error?: string }> {
  const { text, error } = await fetchGithubFile('frontend/package.json');
  if (text == null) return { version: null, error };
  try {
    const pkg = JSON.parse(text) as { version?: string };
    return { version: pkg?.version ? String(pkg.version) : null };
  } catch {
    return { version: null, error: 'package.json de GitHub no es JSON válido' };
  }
}

/** Versión instalada vs GitHub (con caché de 15 min; `force` consulta GitHub de nuevo). */
export async function getVersionPayload(force = false): Promise<VersionPayload> {
  const now = Date.now();
  if (!force && cache && now - cache.at < CACHE_MS) return cache.payload;

  const deployed = readDeployedVersion();
  const { version: github, error: fetchError } = await fetchGithubFrontendVersion();
  const updateAvailable = github != null && compareSemver(github, deployed) > 0;

  const payload: VersionPayload = {
    deployed,
    github,
    updateAvailable,
    checkedAt: new Date().toISOString(),
    ...(github == null ? { error: fetchError || 'No se pudo consultar GitHub' } : {}),
  };
  cache = { at: now, payload };
  return payload;
}

/** «Buscar actualizaciones» consulta GitHub al momento, como mucho una vez cada 30 s (ruta pública). */
const FORCE_MIN_MS = 30 * 1000;
let lastForcedAt = 0;

export const getVersionStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const wantsRefresh = req.query.refresh === '1';
    const now = Date.now();
    const force = wantsRefresh && now - lastForcedAt >= FORCE_MIN_MS;
    if (force) lastForcedAt = now;
    const payload = await getVersionPayload(force);
    // «updating» no se guarda en caché: cambia en cuanto el administrador pide actualizar.
    res.json({ ...payload, updating: publicUpdatingInfo() });
  } catch (error) {
    console.error('version status error:', error);
    res.status(500).json({
      deployed: readDeployedVersion(),
      github: null,
      updateAvailable: false,
      checkedAt: new Date().toISOString(),
      error: 'Error interno',
    });
  }
};
