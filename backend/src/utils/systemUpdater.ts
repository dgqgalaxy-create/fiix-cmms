import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

/**
 * Actualización desde la app (v1.140.0).
 *
 * La app NO ejecuta nada en el servidor: solo deja una solicitud en una carpeta compartida
 * con el host (.updater/ en la raíz del proyecto, montada en /app/updater en Docker).
 * El agente del servidor (scripts/manvik-updater.sh, activado por systemd; se instala una
 * vez con scripts/install-updater.sh) la toma, comprueba que la versión pedida es la que
 * está en GitHub (main), corre update.sh (respaldo previo + reversa automática) y escribe
 * el resultado en status.json. De la solicitud solo usa el id y el número de versión.
 *
 * Archivos de la carpeta:
 *   agent.json               lo escribe el instalador: indica que el agente está instalado
 *   request.json             solicitud nueva (la escribe la app)
 *   request.processing.json  solicitud que el agente está atendiendo
 *   last-request.json        última solicitud atendida
 *   status.json              estado que escribe el agente (running | success | failed)
 *   update.log               salida de update.sh del último intento
 *   audited                  id del último resultado que la app ya pasó a la bitácora
 */

export type UpdateRequestFile = {
  id: string;
  version: string;
  from: string;
  requested_by: string;
  requested_by_id: string;
  requested_at: string;
};

export type UpdateStatusFile = {
  id: string;
  state: 'running' | 'success' | 'failed';
  version_from?: string;
  version_to?: string;
  started_at?: string;
  finished_at?: string;
  message?: string;
};

export type UpdateStep = 'waiting' | 'prepare' | 'download' | 'backup' | 'build' | 'verify';

export type UpdaterState = {
  agentInstalled: boolean;
  /** Solicitud que aún no termina (nueva o en proceso). */
  pending: (UpdateRequestFile & { picked: boolean }) | null;
  /** La solicitud lleva tiempo sin que el agente la tome (¿agente apagado?). */
  pendingStale: boolean;
  /** Estado del último intento (puede ser de una solicitud anterior). */
  status: UpdateStatusFile | null;
  /** Solicitud a la que corresponde `status`, si se conoce. */
  statusRequest: UpdateRequestFile | null;
  step: UpdateStep | null;
  inProgress: boolean;
  logTail: string[];
};

const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Sin que el agente la tome en este tiempo, la solicitud se considera atorada. */
const PENDING_STALE_MS = 3 * 60 * 1000;
/** Un intento «running» sin movimiento en el registro por más de esto se da por muerto. */
const RUNNING_STALE_MS = 60 * 60 * 1000;

export function updaterDir(): string {
  const fromEnv = (process.env.UPDATER_DIR || '').trim();
  if (fromEnv) return fromEnv;
  if (fs.existsSync('/app/updater')) return '/app/updater';
  // Instalación nativa / desarrollo: <raíz del proyecto>/.updater
  return path.resolve(__dirname, '../../../.updater');
}

export function isValidVersion(v: unknown): v is string {
  return typeof v === 'string' && SEMVER.test(v);
}

function readJson<T>(file: string): T | null {
  try {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.length > 64 * 1024) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function mtimeMs(file: string): number | null {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

function sanitizeRequest(r: unknown): UpdateRequestFile | null {
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  if (typeof o.id !== 'string' || !UUID.test(o.id) || !isValidVersion(o.version)) return null;
  return {
    id: o.id,
    version: o.version,
    from: isValidVersion(o.from) ? o.from : '',
    requested_by: typeof o.requested_by === 'string' ? o.requested_by.slice(0, 120) : '',
    requested_by_id: typeof o.requested_by_id === 'string' ? o.requested_by_id.slice(0, 64) : '',
    requested_at: typeof o.requested_at === 'string' ? o.requested_at.slice(0, 40) : '',
  };
}

function sanitizeStatus(s: unknown): UpdateStatusFile | null {
  if (!s || typeof s !== 'object') return null;
  const o = s as Record<string, unknown>;
  if (typeof o.id !== 'string' || !UUID.test(o.id)) return null;
  if (o.state !== 'running' && o.state !== 'success' && o.state !== 'failed') return null;
  const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  return {
    id: o.id,
    state: o.state,
    version_from: isValidVersion(o.version_from) ? o.version_from : undefined,
    version_to: isValidVersion(o.version_to) ? o.version_to : undefined,
    started_at: str(o.started_at, 40),
    finished_at: str(o.finished_at, 40),
    message: str(o.message),
  };
}

/** Paso actual a partir de las marcas que imprime update.sh. */
export function deriveStep(log: string): UpdateStep {
  let step: UpdateStep = 'prepare';
  for (const line of log.split('\n')) {
    if (line.startsWith('>>> [1/4]')) step = 'download';
    else if (line.startsWith('>>> Respaldando')) step = 'backup';
    else if (line.startsWith('>>> [3/4]')) step = 'build';
    else if (line.startsWith('>>> [4/4]')) step = 'verify';
  }
  return step;
}

/** Últimas líneas del registro, sin secuencias de color ni líneas vacías. */
export function tailLines(log: string, n = 20): string[] {
  return log
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '')
    .slice(-n)
    .map((l) => l.slice(0, 300));
}

export function readUpdaterState(dir = updaterDir(), now = Date.now()): UpdaterState {
  const agentInstalled = fs.existsSync(path.join(dir, 'agent.json'));
  const newReqFile = path.join(dir, 'request.json');
  const workReqFile = path.join(dir, 'request.processing.json');
  const newReq = sanitizeRequest(readJson(newReqFile));
  const workReq = sanitizeRequest(readJson(workReqFile));
  const lastReq = sanitizeRequest(readJson(path.join(dir, 'last-request.json')));
  const status = sanitizeStatus(readJson(path.join(dir, 'status.json')));

  let log = '';
  const logFile = path.join(dir, 'update.log');
  try {
    if (fs.existsSync(logFile)) {
      const buf = fs.readFileSync(logFile);
      log = buf.subarray(Math.max(0, buf.length - 64 * 1024)).toString('utf8');
    }
  } catch {
    /* sin registro */
  }

  const pending = workReq
    ? { ...workReq, picked: true }
    : newReq
      ? { ...newReq, picked: false }
      : null;

  let pendingStale = false;
  if (pending && !pending.picked) {
    const at = mtimeMs(newReqFile) ?? now;
    pendingStale = now - at > PENDING_STALE_MS;
  }

  let running = status?.state === 'running';
  if (running) {
    const last = Math.max(mtimeMs(logFile) ?? 0, mtimeMs(path.join(dir, 'status.json')) ?? 0);
    if (last && now - last > RUNNING_STALE_MS) running = false;
  }
  const inProgress = running || Boolean(pending && !pendingStale);

  let step: UpdateStep | null = null;
  if (running && status) step = deriveStep(log);
  else if (pending && !pendingStale) step = pending.picked ? 'prepare' : 'waiting';

  const statusRequest = status
    ? [workReq, lastReq].find((r) => r?.id === status.id) || null
    : null;

  return {
    agentInstalled,
    pending,
    pendingStale,
    status,
    statusRequest,
    step,
    inProgress,
    logTail: status || pending ? tailLines(log) : [],
  };
}

/** Deja la solicitud para el agente (escritura atómica). Devuelve la solicitud escrita. */
export function writeUpdateRequest(
  input: { version: string; from: string; userId: string; userName: string },
  dir = updaterDir()
): UpdateRequestFile {
  if (!isValidVersion(input.version)) throw new Error('Versión inválida');
  fs.mkdirSync(dir, { recursive: true });
  const req: UpdateRequestFile = {
    id: crypto.randomUUID(),
    version: input.version,
    from: isValidVersion(input.from) ? input.from : '',
    // Solo texto simple: el agente no usa este dato, pero así el archivo es siempre una línea limpia.
    requested_by: input.userName.replace(/[^\p{L}\p{N} .,_@-]/gu, '').slice(0, 120),
    requested_by_id: input.userId.slice(0, 64),
    requested_at: new Date().toISOString(),
  };
  const tmp = path.join(dir, `.request-${req.id}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(req) + '\n', { mode: 0o644 });
  fs.renameSync(tmp, path.join(dir, 'request.json'));
  return req;
}

/** Retira una solicitud que el agente todavía no tomó. */
export function cancelPendingRequest(dir = updaterDir()): boolean {
  const file = path.join(dir, 'request.json');
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}

/**
 * Resultado terminado que aún no está en la bitácora (o null). Marca como registrado al
 * devolverlo, para que cada resultado se registre una sola vez.
 */
export function takeUnauditedResult(dir = updaterDir()): {
  status: UpdateStatusFile;
  request: UpdateRequestFile | null;
} | null {
  const state = readUpdaterState(dir);
  const st = state.status;
  if (!st || st.state === 'running') return null;
  const marker = path.join(dir, 'audited');
  try {
    if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').trim() === st.id) return null;
    fs.writeFileSync(marker, st.id + '\n');
  } catch {
    return null;
  }
  return { status: st, request: state.statusRequest };
}

/** Lo que ven todos los usuarios: si hay una actualización en curso y a qué versión. */
export function publicUpdatingInfo(dir = updaterDir()): { version: string } | null {
  try {
    const s = readUpdaterState(dir);
    if (!s.inProgress) return null;
    const version = s.pending?.version || s.status?.version_to;
    return version ? { version } : null;
  } catch {
    return null;
  }
}
