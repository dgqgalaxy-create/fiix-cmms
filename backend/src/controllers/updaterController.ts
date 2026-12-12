import { Response } from 'express';
import bcrypt from 'bcrypt';
import prisma from '../config/prisma';
import type { AuthRequest } from '../middlewares/authMiddleware';
import { writeAuditLog } from '../utils/auditLog';
import { emitRefresh } from '../utils/socket';
import {
  cancelPendingRequest,
  isValidVersion,
  readUpdaterState,
  takeUnauditedResult,
  writeUpdateRequest,
} from '../utils/systemUpdater';
import {
  compareSemver,
  fetchGithubFile,
  getVersionPayload,
  listGithubDir,
  readDeployedVersion,
} from './versionController';

/** Intentos de contraseña fallidos por usuario (en memoria; se reinicia con el servidor). */
const failedAttempts = new Map<string, { count: number; first: number }>();
const MAX_FAILED = 5;
const FAILED_WINDOW_MS = 15 * 60 * 1000;

function tooManyFailures(userId: string, now = Date.now()): boolean {
  const f = failedAttempts.get(userId);
  if (!f) return false;
  if (now - f.first > FAILED_WINDOW_MS) {
    failedAttempts.delete(userId);
    return false;
  }
  return f.count >= MAX_FAILED;
}

function recordFailure(userId: string, now = Date.now()) {
  const f = failedAttempts.get(userId);
  if (!f || now - f.first > FAILED_WINDOW_MS) failedAttempts.set(userId, { count: 1, first: now });
  else f.count += 1;
}

/** Pasa a la bitácora el resultado del último intento, una sola vez. */
export async function syncUpdateAudit(): Promise<void> {
  try {
    const done = takeUnauditedResult();
    if (!done) return;
    const { status, request } = done;
    const ok = status.state === 'success';
    await writeAuditLog({
      userId: request?.requested_by_id || null,
      userName: request?.requested_by || null,
      action: ok ? 'SYSTEM_UPDATE_DONE' : 'SYSTEM_UPDATE_FAILED',
      entity: 'System',
      entityId: null,
      summary: ok
        ? `Sistema actualizado de v${status.version_from || '?'} a v${status.version_to || '?'}`
        : `No se pudo actualizar a v${status.version_to || request?.version || '?'}: ${status.message || 'sin detalle'}`,
      meta: {
        request_id: status.id,
        started_at: status.started_at || null,
        finished_at: status.finished_at || null,
      },
    });
  } catch (err) {
    console.error('syncUpdateAudit:', err);
  }
}

export const getUpdaterStatus = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    await syncUpdateAudit();
    const state = readUpdaterState();
    res.json({ ...state, deployed: readDeployedVersion() });
  } catch (error) {
    console.error('getUpdaterStatus:', error);
    res.status(500).json({ error: 'No se pudo leer el estado de la actualización' });
  }
};

export const requestSystemUpdate = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'No autenticado' });
      return;
    }
    if (tooManyFailures(userId)) {
      res.status(429).json({ error: 'Demasiados intentos con contraseña incorrecta. Espera 15 minutos.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, password_hash: true },
    });
    if (!user || !password || !(await bcrypt.compare(password, user.password_hash))) {
      recordFailure(userId);
      res.status(403).json({ error: 'Contraseña incorrecta' });
      return;
    }
    failedAttempts.delete(userId);

    const state = readUpdaterState();
    if (!state.agentInstalled) {
      res.status(409).json({
        error: 'El actualizador del servidor no está instalado. Se instala una sola vez en el servidor (ver manual).',
      });
      return;
    }
    if (state.inProgress) {
      res.status(409).json({ error: 'Ya hay una actualización en curso.' });
      return;
    }

    const version = await getVersionPayload(true);
    if (!version.github || !isValidVersion(version.github)) {
      res.status(502).json({ error: version.error || 'No se pudo consultar la versión en GitHub' });
      return;
    }
    if (!version.updateAvailable) {
      res.status(409).json({ error: `Ya tienes la versión más reciente (v${version.deployed}).` });
      return;
    }
    const wanted = typeof req.body?.version === 'string' ? req.body.version : '';
    if (wanted && wanted !== version.github) {
      res.status(409).json({
        error: `En GitHub ahora está la v${version.github}. Revisa las novedades y vuelve a confirmar.`,
        github: version.github,
      });
      return;
    }

    const request = writeUpdateRequest({
      version: version.github,
      from: version.deployed,
      userId: user.id,
      userName: user.name || '',
    });
    await writeAuditLog({
      userId: user.id,
      userName: user.name,
      action: 'SYSTEM_UPDATE_REQUESTED',
      entity: 'System',
      summary: `Autorizó actualizar el sistema de v${version.deployed} a v${version.github}`,
      meta: { request_id: request.id },
    });
    emitRefresh('system_update', { state: 'requested', version: version.github });
    res.status(202).json({ ok: true, id: request.id, version: version.github });
  } catch (error) {
    console.error('requestSystemUpdate:', error);
    res.status(500).json({ error: 'No se pudo solicitar la actualización' });
  }
};

export const cancelSystemUpdate = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const state = readUpdaterState();
    if (!state.pending || state.pending.picked) {
      res.status(409).json({ error: 'No hay una solicitud que se pueda cancelar (ya empezó o no existe).' });
      return;
    }
    cancelPendingRequest();
    await writeAuditLog({
      userId: req.user?.userId,
      action: 'SYSTEM_UPDATE_CANCELLED',
      entity: 'System',
      summary: `Canceló la solicitud de actualizar a v${state.pending.version}`,
      meta: { request_id: state.pending.id },
    });
    emitRefresh('system_update', { state: 'cancelled' });
    res.json({ ok: true });
  } catch (error) {
    console.error('cancelSystemUpdate:', error);
    res.status(500).json({ error: 'No se pudo cancelar' });
  }
};

const notesCache = new Map<string, { at: number; notes: { version: string; text: string }[] }>();
const NOTES_CACHE_MS = 15 * 60 * 1000;
const MAX_NOTES = 8;

/** Notas de las versiones nuevas (docs/releases/vX.md en GitHub), de la más nueva a la más antigua. */
export const getUpdateNotes = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const version = await getVersionPayload();
    const deployed = version.deployed;
    const target = version.github;
    if (!target || !version.updateAvailable) {
      res.json({ deployed, target, notes: [] });
      return;
    }
    const key = `${deployed}>${target}`;
    const hit = notesCache.get(key);
    if (hit && Date.now() - hit.at < NOTES_CACHE_MS) {
      res.json({ deployed, target, notes: hit.notes });
      return;
    }

    const names = await listGithubDir('docs/releases');
    let versions = (names || [])
      .map((n) => /^v(\d+\.\d+\.\d+)\.md$/.exec(n)?.[1])
      .filter((v): v is string => Boolean(v))
      .filter((v) => compareSemver(v, deployed) > 0 && compareSemver(v, target) <= 0)
      .sort((a, b) => compareSemver(b, a));
    if (!versions.includes(target)) versions.unshift(target);
    versions = versions.slice(0, MAX_NOTES);

    const notes: { version: string; text: string }[] = [];
    for (const v of versions) {
      const { text } = await fetchGithubFile(`docs/releases/v${v}.md`);
      if (text) notes.push({ version: v, text: text.slice(0, 20000) });
    }
    notesCache.set(key, { at: Date.now(), notes });
    res.json({ deployed, target, notes });
  } catch (error) {
    console.error('getUpdateNotes:', error);
    res.status(500).json({ error: 'No se pudieron leer las novedades' });
  }
};
