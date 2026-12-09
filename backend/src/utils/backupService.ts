import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import zlib from 'zlib';
import {
  judgeRestoredCounts,
  readBackupStatus,
  writeBackupStatus,
  evaluateBackupHealth,
  type BackupHealth,
  type BackupRunStatus,
  type MirrorStatus,
  type VerifyStatus,
} from './backupStatus';
import {
  readBackupSettings,
  writeBackupSettings,
  expectedGapHours,
  describeSchedule,
  type BackupSettings,
} from './backupSettings';
import { checkDestination } from './backupDrives';

// Carpeta BASE de respaldos: BACKUP_DIR del .env, o ~/manvik-backups del usuario del proceso
// (en Docker configurado como /backups mediante volumen persistente). Aquí viven siempre el estado
// (.backup-status.json) y la configuración (.backup-settings.json); los respaldos van a la carpeta
// elegida en «Configurar respaldos» (por omisión, esta misma).
export const BACKUP_DIR = path.resolve(
  process.env.BACKUP_DIR || path.join(os.homedir(), 'manvik-backups')
);

let settingsCache: BackupSettings | null = null;

/** Configuración vigente (frecuencia, carpetas y días a conservar). */
export function getBackupSettings(): BackupSettings {
  if (!settingsCache) settingsCache = readBackupSettings(BACKUP_DIR);
  return settingsCache;
}

/** Guarda la configuración y la aplica de inmediato (el cron se reprograma desde cronJobs). */
export function saveBackupSettings(next: BackupSettings): BackupSettings {
  writeBackupSettings(BACKUP_DIR, next);
  settingsCache = next;
  return next;
}

/** Carpeta donde se escriben los respaldos automáticos y manuales. */
export function getPrimaryDir(): string {
  return getBackupSettings().primary.dir || BACKUP_DIR;
}

/** Carpeta de la copia de seguridad (otro disco), o '' si está desactivada. */
export function getMirrorDir(): string {
  const m = getBackupSettings().mirror;
  return m.enabled && m.dir ? m.dir : '';
}

/** Carpetas donde buscar respaldos: la actual y, si se cambió, la base (respaldos anteriores). */
export function backupSearchDirs(): string[] {
  return [...new Set([getPrimaryDir(), BACKUP_DIR])];
}

/** Ruta completa de un respaldo por nombre, buscándolo en la carpeta actual y en la base. */
export function findBackupFile(base: string): string | null {
  for (const dir of backupSearchDirs()) {
    const full = path.join(dir, base);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

/** Información de frecuencia para evaluar si los respaldos están al día. */
export function getScheduleInfo() {
  const schedule = getBackupSettings().schedule;
  return { expected_gap_hours: expectedGapHours(schedule), label: describeSchedule(schedule) };
}

const UPLOADS_DIR = path.join(__dirname, '../../uploads');
/** Carpeta data/ del proyecto (CSVs, Excel, imágenes de referencia). */
const DATA_DIR = path.join(__dirname, '../../../data');
/** backend/.env (configuración y secretos). */
const ENV_FILE = path.join(__dirname, '../../.env');
const IS_WIN = process.platform === 'win32';

const PG_CLIENT_HINT = IS_WIN
  ? 'Instala las herramientas de cliente de PostgreSQL (pg_dump/psql) y asegúrate de que estén en el PATH, o en "C:\\Program Files\\PostgreSQL\\<versión>\\bin".'
  : 'Instala el cliente de PostgreSQL (paquete postgresql-client) para disponer de pg_dump y psql.';

const PG_DUMP_HINT = PG_CLIENT_HINT;
/** Prefijo de los respaldos de base de datos nuevos: manvik_AAAAMMDD_HHMM.sql.gz. */
export const DB_DUMP_PREFIX = 'manvik';
/**
 * Respaldo de base de datos: <prefijo>_AAAAMMDD_HHMM.sql.gz. Acepta cualquier prefijo de letras
 * para seguir listando y restaurando los respaldos hechos por versiones con otro nombre.
 */
export const DB_DUMP_FILE = /^[a-z]+_\d{8}_\d{4}\.sql\.gz$/;
/** Sello AAAAMMDD_HHMM de un archivo de respaldo. */
export const backupStamp = (name: string): string =>
  name.replace(/^[a-z]+_/, '').replace(/\.(sql\.gz|tar\.gz|env)$/, '');
/** Archivos que la app genera en la carpeta de respaldos (descarga, borrado y limpieza). */
export const SAFE_BACKUP_FILE =
  /^(?:[a-z]+_\d{8}_\d{4}\.sql\.gz|(?:uploads|data)_\d{8}_\d{4}\.tar\.gz|env_\d{8}_\d{4}\.env)$/;
/** Gzip vacío ~20 bytes; un dump real de esquema+datos supera holgadamente este mínimo. */
const MIN_SQL_GZ_BYTES = 64;
const MIN_SQL_RAW_BYTES = 200;
/** Parámetros de URI que usa Prisma / pools y que libpq (pg_dump/psql) rechaza (p. ej. PG 18). */
const NON_LIBPQ_URL_PARAMS = [
  'schema',
  'connection_limit',
  'pool_timeout',
  'pgbouncer',
  'connect_timeout',
  'socket_timeout',
  'statement_cache_size',
];

const timestamp = (): string => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
};

/**
 * Quita query params solo de Prisma/ORM para que pg_dump/psql acepten la URI.
 * Sin esto, PostgreSQL 15+ falla con: «parámetro de URI no válido: schema».
 */
export function sanitizeDatabaseUrlForPgClients(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return trimmed;
  try {
    const u = new URL(trimmed);
    for (const key of NON_LIBPQ_URL_PARAMS) {
      u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return trimmed
      .replace(/([?&])schema=[^&]*/gi, '$1')
      .replace(/[?&]$/, '')
      .replace(/\?&/, '?')
      .replace(/\?$/, '');
  }
}

/** Busca un binario de cliente PostgreSQL (pg_dump / psql) en PATH y rutas típicas. */
function findPgBinary(binName: 'pg_dump' | 'psql'): string | null {
  const exeName = IS_WIN ? `${binName}.exe` : binName;
  const whichCmd = IS_WIN ? 'where' : 'which';
  const candidates: string[] = [];

  try {
    const found = execFileSync(whichCmd, [binName], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: IS_WIN,
    })
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.toLowerCase().includes('info:') && fs.existsSync(line));
    candidates.push(...found);
  } catch {
    // no está en PATH
  }

  if (IS_WIN) {
    const roots = [
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      'C:\\Program Files',
      'C:\\Program Files (x86)',
    ].filter((r): r is string => Boolean(r));

    for (const root of roots) {
      const pgRoot = path.join(root, 'PostgreSQL');
      if (!fs.existsSync(pgRoot)) continue;
      let versions: string[] = [];
      try {
        versions = fs.readdirSync(pgRoot).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      } catch {
        continue;
      }
      for (const version of versions) {
        const candidate = path.join(pgRoot, version, 'bin', exeName);
        if (fs.existsSync(candidate)) candidates.push(candidate);
      }
    }
  } else {
    // Ubuntu/Debian: preferir /usr/lib/postgresql/<mayor>/bin/pg_dump (la más alta).
    // El pg_dump del PATH suele ser el metapaquete (p. ej. 16) aunque exista el cliente 17.
    const pgLib = '/usr/lib/postgresql';
    if (fs.existsSync(pgLib)) {
      try {
        const versions = fs
          .readdirSync(pgLib)
          .filter((v) => /^\d+(\.\d+)?$/.test(v))
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const version of versions) {
          const candidate = path.join(pgLib, version, 'bin', binName);
          if (fs.existsSync(candidate)) candidates.push(candidate);
        }
      } catch {
        // ignore
      }
    }
  }

  const unique = [...new Set(candidates)];
  if (unique.length === 0) return null;
  if (unique.length === 1) return unique[0];

  // Elegir la versión mayor reportada por --version (pg_dump debe ser >= servidor).
  let best: string | null = null;
  let bestMajor = -1;
  for (const candidate of unique) {
    try {
      const out = execFileSync(candidate, ['--version'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const m = out.match(/(\d+)\.\d+/);
      const major = m ? Number(m[1]) : -1;
      if (major > bestMajor) {
        bestMajor = major;
        best = candidate;
      }
    } catch {
      if (!best) best = candidate;
    }
  }
  return best;
}

function findPgDump(): string | null {
  return findPgBinary('pg_dump');
}

function findPsql(): string | null {
  return findPgBinary('psql');
}

/**
 * Espera el cierre del hijo sin rechazar la promesa (evita unhandledRejection en Windows
 * cuando pg_dump/psql fallan mientras aún corre el pipeline de streams).
 */
function waitForChildExit(
  child: ReturnType<typeof spawn>
): Promise<{ code: number | null; spawnError: NodeJS.ErrnoException | null }> {
  return new Promise((resolve) => {
    let spawnError: NodeJS.ErrnoException | null = null;
    child.on('error', (err: NodeJS.ErrnoException) => {
      spawnError = err;
    });
    child.on('close', (code) => {
      resolve({ code, spawnError });
    });
  });
}

function unlinkQuiet(filePath: string) {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore
  }
}

/** Mensaje claro cuando pg_dump falla, con pista si el cliente es más viejo que el servidor. */
function pgDumpFailureDetail(stderr: string, code: number | null): string {
  const detail = stderr.trim() || `pg_dump terminó con código ${code}`;
  if (/version mismatch/i.test(detail)) {
    return `${detail} — pg_dump es de una versión menor que el servidor PostgreSQL: instala un cliente pg_dump de la misma versión o más nueva (p. ej. postgresql-client-16 para PostgreSQL 16).`;
  }
  return detail;
}

/**
 * Ejecuta pg_dump completo del esquema `public` (todas las tablas Prisma, p. ej. Zone,
 * ZoneSection, Asset con has_sections / zone_section_id) y comprime con gzip vía streams
 * de Node (sin bash). No filtra por tabla: un dump nuevo siempre incluye columnas/tablas
 * añadidas por migraciones.
 */
async function dumpDatabase(pgDumpPath: string, databaseUrl: string, outFile: string): Promise<void> {
  const pgUrl = sanitizeDatabaseUrlForPgClients(databaseUrl);
  const child = spawn(
    pgDumpPath,
    ['--no-owner', '--no-acl', pgUrl],
    {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }
  );

  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const exitPromise = waitForChildExit(child);

  try {
    if (!child.stdout) throw new Error('pg_dump no produjo salida');
    try {
      await pipeline(child.stdout, zlib.createGzip(), fs.createWriteStream(outFile));
    } catch (pipeErr: any) {
      // Si el proceso ya murió, el cierre de stdout puede provocar EPIPE; el código de salida manda.
      const { code, spawnError } = await exitPromise;
      if (spawnError?.code === 'ENOENT') {
        throw new Error(`No se pudo ejecutar pg_dump. ${PG_DUMP_HINT}`);
      }
      if (spawnError) throw spawnError;
      if (code !== 0) {
        throw new Error(pgDumpFailureDetail(stderr, code));
      }
      throw pipeErr;
    }

    const { code, spawnError } = await exitPromise;
    if (spawnError?.code === 'ENOENT') {
      throw new Error(`No se pudo ejecutar pg_dump. ${PG_DUMP_HINT}`);
    }
    if (spawnError) throw spawnError;
    if (code !== 0) {
      throw new Error(pgDumpFailureDetail(stderr, code));
    }

    const gzSize = fs.existsSync(outFile) ? fs.statSync(outFile).size : 0;
    if (gzSize < MIN_SQL_GZ_BYTES) {
      throw new Error(
        `El respaldo quedó vacío (${gzSize} bytes). Revisa DATABASE_URL y que pg_dump pueda conectar (PostgreSQL 15+ no acepta ?schema= de Prisma en la URI).`
      );
    }

    let rawLen = 0;
    try {
      rawLen = zlib.gunzipSync(fs.readFileSync(outFile)).length;
    } catch {
      throw new Error('El archivo .sql.gz generado está corrupto o vacío.');
    }
    if (rawLen < MIN_SQL_RAW_BYTES) {
      throw new Error(
        `El dump SQL es demasiado pequeño (${rawLen} bytes). No se guardó un respaldo vacío.`
      );
    }
  } catch (error) {
    unlinkQuiet(outFile);
    throw error;
  }
}

/** Empaqueta un directorio con tar (nativo en Linux/macOS y en Windows 10+). */
function archivePath(dir: string, outFile: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const parent = path.dirname(dir);
    const base = path.basename(dir);
    const child = spawn('tar', ['-czf', outFile, '-C', parent, base], {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        reject(new Error('No se encontró "tar". En Windows 10+ suele venir incluido; en Linux instala tar/gzip.'));
      } else {
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        try {
          if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
        } catch {
          // ignore
        }
        reject(new Error(stderr.trim() || `tar terminó con código ${code}`));
      }
    });
  });
}

function archiveUploads(outFile: string): Promise<void> {
  return archivePath(UPLOADS_DIR, outFile);
}

export interface BackupResult {
  success: boolean;
  message: string;
  files: string[];
}

export interface BackupListEntry {
  file: string;
  stamp: string;
  size: number;
  mtime: string;
  hasUploads: boolean;
  uploadsFile?: string;
  /** false si el .sql.gz está vacío/corrupto (p. ej. dumps fallidos por ?schema=). */
  usable: boolean;
  /** Carpeta donde está (la actual o la base, si se cambió el destino). */
  dir: string;
}

export interface RestoreResult {
  success: boolean;
  message: string;
  restoredDb: boolean;
  restoredUploads: boolean;
}

/**
 * Lista respaldos de BD recientes (manvik_*.sql.gz y anteriores) en la carpeta actual y en la base, más nuevos primero.
 */
export const listBackups = (): BackupListEntry[] => {
  const byName = new Map<string, BackupListEntry>();
  for (const dir of backupSearchDirs()) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir);
      for (const name of entries) {
        if (!DB_DUMP_FILE.test(name) || byName.has(name)) continue;
        const stats = fs.statSync(path.join(dir, name));
        const stamp = backupStamp(name);
        const uploadsName = `uploads_${stamp}.tar.gz`;
        const hasUploads = entries.includes(uploadsName);
        byName.set(name, {
          file: name,
          stamp,
          size: stats.size,
          mtime: stats.mtime.toISOString(),
          hasUploads,
          uploadsFile: hasUploads ? uploadsName : undefined,
          usable: stats.size >= MIN_SQL_GZ_BYTES,
          dir,
        });
      }
    } catch (error) {
      console.error(`[Backup] Error al listar respaldos en ${dir}:`, error);
    }
  }
  return [...byName.values()].sort((a, b) => b.stamp.localeCompare(a.stamp));
};

/** Conteos de verificación tras una restauración (prueba de que la BD responde). */
export type RestoreVerification = { users: number; workOrders: number; items: number };

/**
 * Restaura un dump gzip (plain SQL) vía psql stdin DENTRO de una sola transacción:
 * `BEGIN; DROP SCHEMA public CASCADE; CREATE SCHEMA public; <dump>; COMMIT;`.
 *
 * Si el dump falla a mitad, psql se detiene (ON_ERROR_STOP) sin llegar al COMMIT y la
 * conexión se cierra → PostgreSQL revierte TODO (incluido el DROP del esquema). Así una
 * restauración fallida NUNCA deja la base a medias (antes, el DROP quedaba aplicado y la
 * base incompleta si el dump fallaba después de recrear el esquema).
 */
/** Extrae solo el error real del stderr de psql (ignora NOTICEs de DROP CASCADE, etc.). */
function summarizePsqlError(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return 'sin detalles';
  const errors = lines.filter((l) => /^ERROR:/.test(l));
  if (errors.length > 0) return errors.join(' | ');
  return lines.slice(-8).join(' | ');
}

async function restoreDatabase(
  psqlPath: string,
  databaseUrl: string,
  sqlGzFile: string
): Promise<RestoreVerification> {
  const gzSize = fs.statSync(sqlGzFile).size;
  if (gzSize < MIN_SQL_GZ_BYTES) {
    throw new Error(
      `El archivo de respaldo está vacío o es inválido (${gzSize} bytes). Genera un respaldo nuevo con «Crear respaldo» (versiones anteriores podían dejar .sql.gz vacíos si pg_dump rechazaba ?schema=).`
    );
  }

  let sqlRaw: Buffer;
  try {
    sqlRaw = zlib.gunzipSync(fs.readFileSync(sqlGzFile));
  } catch {
    throw new Error('No se pudo descomprimir el .sql.gz (archivo corrupto).');
  }
  if (sqlRaw.length < MIN_SQL_RAW_BYTES) {
    throw new Error(
      `El dump SQL está vacío (${sqlRaw.length} bytes). Este respaldo no contiene datos; no se restauró nada.`
    );
  }

  // Compatibilidad entre mayores: pg_dump 17 emite `SET transaction_timeout = 0;`
  // (GUC nuevo en PG 17). Al restaurar en PostgreSQL 16 o menor, esa línea haría
  // fallar el restore con «unrecognized configuration parameter». La filtramos.
  const sqlText = sqlRaw
    .toString('utf8')
    .split('\n')
    .filter((line) => !/^SET transaction_timeout = /i.test(line))
    .join('\n');

  const pgUrl = sanitizeDatabaseUrlForPgClients(databaseUrl);
  // Recrear public evita «relation already exists» al restaurar un dump completo sobre tablas ya creadas.
  // Todo dentro de BEGIN…COMMIT: cualquier fallo revierte el DROP y deja la BD como estaba.
  const preamble = Buffer.from(
    [
      'BEGIN;',
      'DROP SCHEMA IF EXISTS public CASCADE;',
      'CREATE SCHEMA public;',
      'GRANT ALL ON SCHEMA public TO public;',
      'GRANT ALL ON SCHEMA public TO CURRENT_USER;',
      '',
    ].join('\n'),
    'utf8'
  );
  const commitTail = Buffer.from('\nCOMMIT;\n', 'utf8');
  const sqlPayload = Buffer.concat([preamble, Buffer.from(sqlText, 'utf8'), commitTail]);

  const child = spawn(psqlPath, ['-q', pgUrl, '-v', 'ON_ERROR_STOP=1'], {
    shell: false,
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
  });

  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const exitPromise = waitForChildExit(child);

  if (!child.stdin) throw new Error('psql no aceptó entrada');

  try {
    await pipeline(Readable.from(sqlPayload), child.stdin);
  } catch (pipeErr: any) {
    const { code, spawnError } = await exitPromise;
    if (spawnError?.code === 'ENOENT') {
      throw new Error(`No se pudo ejecutar psql. ${PG_CLIENT_HINT}`);
    }
    if (spawnError) throw spawnError;
    if (code !== 0) {
      throw new Error(summarizePsqlError(stderr) || `psql terminó con código ${code}`);
    }
    throw pipeErr;
  }

  const { code, spawnError } = await exitPromise;
  if (spawnError?.code === 'ENOENT') {
    throw new Error(`No se pudo ejecutar psql. ${PG_CLIENT_HINT}`);
  }
  if (spawnError) throw spawnError;
  if (code !== 0) {
    // La transacción abierta (BEGIN) se aborta al cerrar la conexión → rollback total.
    throw new Error(summarizePsqlError(stderr) || `psql terminó con código ${code}`);
  }

  // Recuperación COMPROBADA: verificar que la base restaurada responde con sus tablas.
  return verifyRestoredDatabase(psqlPath, pgUrl);
}

/** Consulta de verificación tras restaurar: la BD debe responder con sus tablas core. */
async function verifyRestoredDatabase(
  psqlPath: string,
  pgUrl: string
): Promise<RestoreVerification> {
  const query =
    "SELECT (SELECT count(*) FROM \"User\")::text || '|' || " +
    "(SELECT count(*) FROM \"WorkOrder\")::text || '|' || " +
    '(SELECT count(*) FROM "Item")::text;';
  return new Promise((resolve, reject) => {
    const child = spawn(psqlPath, [pgUrl, '-tAc', query], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c: Buffer) => {
      stdout += c.toString();
    });
    child.stderr?.on('data', (c: Buffer) => {
      stderr += c.toString();
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        reject(new Error(`No se pudo ejecutar psql. ${PG_CLIENT_HINT}`));
      } else {
        reject(err);
      }
    });
    child.on('close', (exitCode) => {
      if (exitCode !== 0) {
        reject(
          new Error(
            `La base restaurada no pasó la verificación (código ${exitCode}): ${stderr.trim() || 'consulta de verificación fallida'}`
          )
        );
        return;
      }
      const parts = stdout.trim().split('|').map((v) => parseInt(v, 10));
      const [users, workOrders, items] = parts;
      if (!Number.isFinite(users) || !Number.isFinite(workOrders) || !Number.isFinite(items)) {
        reject(new Error(`La base restaurada no pasó la verificación: respuesta inesperada "${stdout.trim()}"`));
        return;
      }
      resolve({ users, workOrders, items });
    });
  });
}

/** Extrae uploads_*.tar.gz sobre backend/ (reemplaza/mezcla la carpeta uploads). */
function extractUploads(uploadsTarGz: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const parent = path.dirname(UPLOADS_DIR);
    fs.mkdirSync(parent, { recursive: true });
    const child = spawn('tar', ['-xzf', uploadsTarGz, '-C', parent], {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        reject(new Error('No se encontró "tar". En Windows 10+ suele venir incluido; en Linux instala tar/gzip.'));
      } else {
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `tar terminó con código ${code}`));
    });
  });
}

/**
 * Restaura un respaldo manvik_*.sql.gz (y opcionalmente uploads_*.tar.gz del mismo stamp).
 * Solo acepta nombres de archivo seguros dentro de la carpeta de respaldos (actual o base).
 */
export const runRestore = async (
  file: string,
  restoreUploads: boolean = true
): Promise<RestoreResult> => {
  const base = path.basename(file);
  if (!SAFE_BACKUP_FILE.test(base) || !DB_DUMP_FILE.test(base)) {
    return {
      success: false,
      message: 'Nombre de archivo inválido. Usa un respaldo manvik_AAAAMMDD_HHMM.sql.gz del directorio de respaldos.',
      restoredDb: false,
      restoredUploads: false,
    };
  }

  const sqlPath = findBackupFile(base);
  if (!sqlPath) {
    return {
      success: false,
      message: `No se encontró el archivo ${base} en ${backupSearchDirs().join(' ni en ')}.`,
      restoredDb: false,
      restoredUploads: false,
    };
  }

  const databaseUrl = process.env.DATABASE_URL || '';
  if (!databaseUrl) {
    return {
      success: false,
      message: 'DATABASE_URL no está definido; no se puede restaurar la base de datos.',
      restoredDb: false,
      restoredUploads: false,
    };
  }

  const psqlPath = findPsql();
  if (!psqlPath) {
    return {
      success: false,
      message: `No se encontró psql. ${PG_CLIENT_HINT}`,
      restoredDb: false,
      restoredUploads: false,
    };
  }

  let restoredDb = false;
  let restoredUploads = false;
  let verification: RestoreVerification | null = null;
  const errors: string[] = [];

  try {
    verification = await restoreDatabase(psqlPath, databaseUrl, sqlPath);
    restoredDb = true;
  } catch (error: any) {
    return {
      success: false,
      message: `Error al restaurar la base de datos: ${error.message || error}`,
      restoredDb: false,
      restoredUploads: false,
    };
  }

  if (restoreUploads) {
    const stamp = backupStamp(base);
    const uploadsName = `uploads_${stamp}.tar.gz`;
    const uploadsPath = path.join(path.dirname(sqlPath), uploadsName);
    if (fs.existsSync(uploadsPath)) {
      try {
        await extractUploads(uploadsPath);
        restoredUploads = true;
      } catch (error: any) {
        errors.push(`Uploads: ${error.message || error}`);
      }
    } else {
      errors.push(`No hay archivo ${uploadsName} junto al dump; se omitió uploads.`);
    }
  }

  const parts = [`BD restaurada desde ${base}`];
  if (verification) {
    parts.push(
      `verificación OK: ${verification.users} usuarios, ${verification.workOrders} órdenes, ${verification.items} repuestos`
    );
  }
  if (restoredUploads) parts.push('uploads restaurados');
  const message = `${parts.join('; ')}.${errors.length ? ` Avisos: ${errors.join(' | ')}` : ''} Recarga la aplicación para ver los datos.`;

  return { success: restoredDb, message, restoredDb, restoredUploads };
};

export interface BackupProgress {
  phase: 'idle' | 'prepare' | 'database' | 'uploads' | 'cleanup' | 'done' | 'error';
  step: number;
  totalSteps: number;
  percent: number;
  message: string;
  running: boolean;
  updatedAt: string;
}

const TOTAL_BACKUP_STEPS = 4;

let backupProgress: BackupProgress = {
  phase: 'idle',
  step: 0,
  totalSteps: TOTAL_BACKUP_STEPS,
  percent: 0,
  message: '',
  running: false,
  updatedAt: new Date().toISOString(),
};

function setBackupProgress(
  phase: BackupProgress['phase'],
  step: number,
  percent: number,
  message: string,
  running = true
) {
  backupProgress = {
    phase,
    step,
    totalSteps: TOTAL_BACKUP_STEPS,
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    message,
    running,
    updatedAt: new Date().toISOString(),
  };
  console.log(`[Backup] ${percent}% · ${message}`);
}

export const getBackupProgress = (): BackupProgress => ({ ...backupProgress });

/**
 * Respalda la base de datos (pg_dump + gzip en Node) y la carpeta backend/uploads a la carpeta
 * configurada (por omisión BACKUP_DIR) y, si salió bien, elimina respaldos con más días de los
 * configurados. Funciona en Windows y Linux sin depender de /bin/bash.
 * Se usa desde el cron (frecuencia configurable) y desde el botón manual en
 * Opciones de Desarrollador (POST /api/dev/backup).
 */
let backupRunning = false;
export const isBackupRunning = () => backupRunning;

export const runBackup = async (trigger: 'cron' | 'manual' | 'update' = 'manual'): Promise<BackupResult> => {
  if (backupRunning) {
    return { success: false, message: 'Ya hay un respaldo en curso; espera a que termine.', files: [] };
  }
  backupRunning = true;
  try {
    return await runBackupInner(trigger);
  } finally {
    backupRunning = false;
  }
};

function recordFailedRun(trigger: BackupRunStatus['trigger'], message: string) {
  writeBackupStatus(BACKUP_DIR, {
    last_backup: {
      at: new Date().toISOString(),
      success: false,
      message,
      db_file: null,
      db_bytes: null,
      total_bytes: null,
      duration_sec: 0,
      trigger,
    },
  });
}

const runBackupInner = async (trigger: 'cron' | 'manual' | 'update'): Promise<BackupResult> => {
  const settings = getBackupSettings();
  const BACKUP_TARGET = getPrimaryDir();
  const files: string[] = [];
  const errors: string[] = [];
  let dbFailed = false;
  let dbErrorDetail = '';
  const started = Date.now();
  setBackupProgress('prepare', 1, 5, 'Preparando carpeta de respaldos…');
  console.log(`[Backup] Inicio → carpeta ${BACKUP_TARGET} (home proceso: ${os.homedir()})`);

  // Disco montado (si es externo), carpeta creada y escribible. Si el disco externo se desconectó,
  // se falla aquí en lugar de llenar el disco del servidor.
  const dest = checkDestination(BACKUP_TARGET, {
    homeDir: BACKUP_DIR,
    mountPoint: settings.primary.mount_point,
    label: settings.primary.label,
    mustExist: BACKUP_TARGET !== BACKUP_DIR && !settings.primary.mount_point,
  });
  if (!dest.ok) {
    const message = `No se pudo respaldar: ${dest.message}`;
    setBackupProgress('error', 1, 0, message, false);
    recordFailedRun(trigger, message);
    return { success: false, message, files: [] };
  }

  const stamp = timestamp();

  // --- Base de datos ---
  setBackupProgress('database', 2, 25, 'Respaldando base de datos (pg_dump)…');
  const databaseUrl = process.env.DATABASE_URL || '';
  if (!databaseUrl) {
    errors.push('DATABASE_URL no está definido; se omitió el respaldo de la base de datos.');
  } else {
    const pgDumpPath = findPgDump();
    if (!pgDumpPath) {
      errors.push(`Base de datos: no se encontró pg_dump. ${PG_DUMP_HINT}`);
    } else {
      const dbFile = path.join(BACKUP_TARGET, `${DB_DUMP_PREFIX}_${stamp}.sql.gz`);
      try {
        console.log(`[Backup] pg_dump → ${path.basename(dbFile)} (${pgDumpPath})`);
        await dumpDatabase(pgDumpPath, databaseUrl, dbFile);
        files.push(dbFile);
        console.log(`[Backup] BD OK (${fs.statSync(dbFile).size} bytes)`);
        setBackupProgress('database', 2, 45, 'Base de datos respaldada…');
      } catch (error: any) {
        dbFailed = true;
        dbErrorDetail = error?.message || String(error);
        errors.push(`Base de datos: ${dbErrorDetail}`);
      }
    }
  }

  // --- Uploads (fotos, firmas, evidencias) — puede tardar varios minutos si hay muchas fotos ---
  if (fs.existsSync(UPLOADS_DIR)) {
    const uploadsFile = path.join(BACKUP_TARGET, `uploads_${stamp}.tar.gz`);
    try {
      setBackupProgress('uploads', 3, 55, 'Empaquetando fotos (uploads/)… esto puede tardar varios minutos');
      console.log(`[Backup] tar uploads/ → ${path.basename(uploadsFile)} (puede tardar si hay muchas fotos)`);
      await archiveUploads(uploadsFile);
      files.push(uploadsFile);
      console.log(`[Backup] Uploads OK (${fs.statSync(uploadsFile).size} bytes)`);
      setBackupProgress('uploads', 3, 85, 'Fotos empaquetadas…');
    } catch (error: any) {
      errors.push(`Uploads: ${error.message || error}`);
    }
  } else {
    setBackupProgress('uploads', 3, 85, 'Sin carpeta uploads; se omite empaquetado de fotos…');
  }

  // --- data/ (CSVs, Excel, imágenes de referencia) ---
  if (fs.existsSync(DATA_DIR)) {
    const dataFile = path.join(BACKUP_TARGET, `data_${stamp}.tar.gz`);
    try {
      console.log(`[Backup] tar data/ → ${path.basename(dataFile)}`);
      await archivePath(DATA_DIR, dataFile);
      files.push(dataFile);
      console.log(`[Backup] data/ OK (${fs.statSync(dataFile).size} bytes)`);
    } catch (error: any) {
      errors.push(`data/: ${error.message || error}`);
    }
  }

  // --- .env (configuración y secretos) ---
  if (fs.existsSync(ENV_FILE)) {
    const envBackup = path.join(BACKUP_TARGET, `env_${stamp}.env`);
    try {
      fs.copyFileSync(ENV_FILE, envBackup);
      files.push(envBackup);
      console.log(`[Backup] .env OK → ${path.basename(envBackup)}`);
    } catch (error: any) {
      errors.push(`.env: ${error.message || error}`);
    }
  }

  // Un respaldo sin dump de BD no sirve para restaurar/migrar: reportar fallo claro.
  const hasDbDump = files.some((f) => DB_DUMP_FILE.test(path.basename(f)));
  const success = hasDbDump;

  // Solo se borran respaldos viejos si el nuevo salió bien (nunca quedarse sin ninguno).
  // Si el destino se cambió, la carpeta base también se va vaciando con la misma retención.
  if (success) {
    setBackupProgress('cleanup', 4, 92, 'Limpiando respaldos antiguos…');
    for (const dir of backupSearchDirs()) cleanupOldBackups(dir, settings.primary.keep_days);
  }
  const fileNames = files.map((f) => path.basename(f)).join(', ');
  const elapsedSec = Math.round((Date.now() - started) / 1000);
  let message: string;
  if (success) {
    message = `Respaldo creado en ${BACKUP_TARGET}: ${fileNames} (${elapsedSec}s)${errors.length ? ` (avisos: ${errors.join(' | ')})` : ''}`;
  } else if (dbFailed) {
    message = `El respaldo de la base de datos falló: ${dbErrorDetail}. Sin dump de BD no hay un respaldo utilizable para restaurar o migrar.${files.length ? ` (solo se generaron: ${fileNames})` : ''}`;
  } else {
    message = `No se pudo crear ningún respaldo en ${BACKUP_TARGET}. ${errors.join(' | ') || 'Revisa permisos y herramientas instaladas (pg_dump, tar).'}`;
  }

  console.log(`[Backup] Fin (${elapsedSec}s): ${message}`);

  const dbFile = files.find((f) => DB_DUMP_FILE.test(path.basename(f))) ?? null;
  const sizeOf = (f: string) => {
    try {
      return fs.statSync(f).size;
    } catch {
      return 0;
    }
  };
  const run = {
    at: new Date().toISOString(),
    success,
    message,
    db_file: dbFile ? path.basename(dbFile) : null,
    db_bytes: dbFile ? sizeOf(dbFile) : null,
    total_bytes: files.reduce((sum, f) => sum + sizeOf(f), 0),
    duration_sec: elapsedSec,
    trigger,
  };
  writeBackupStatus(BACKUP_DIR, success ? { last_backup: run, last_success_backup: run } : { last_backup: run });

  let finalMessage = message;
  if (success && getMirrorDir()) {
    setBackupProgress('cleanup', 4, 96, 'Copiando al disco de la copia de seguridad…');
    const mirror = mirrorBackupFiles(files);
    finalMessage += mirror.success
      ? ` · Copia de seguridad en ${mirror.dir}${mirror.same_disk ? ' (¡mismo disco que los respaldos!)' : ''}.`
      : ` · La copia de seguridad falló: ${mirror.message}`;
  }

  setBackupProgress(success ? 'done' : 'error', 4, 100, finalMessage, false);
  return { success, message: finalMessage, files };
};

/**
 * Copia los archivos del respaldo a la carpeta de la copia de seguridad (disco externo, USB o NAS)
 * y aplica allí su propia retención (días configurados, 30 por omisión).
 * Copia a un .tmp y renombra: un corte a la mitad no deja un archivo truncado con nombre válido.
 */
export function mirrorBackupFiles(files: string[]): MirrorStatus {
  const mirrorCfg = getBackupSettings().mirror;
  const MIRROR_DIR = getMirrorDir();
  const status: MirrorStatus = {
    at: new Date().toISOString(),
    success: false,
    dir: MIRROR_DIR,
    copied: [],
    message: '',
    same_disk: false,
  };
  try {
    if (!MIRROR_DIR) throw new Error('La copia de seguridad no está activada.');
    // Disco montado y carpeta escribible antes de copiar respaldos grandes.
    // Sin disco registrado (p. ej. BACKUP_MIRROR_DIR del .env) la carpeta debe existir: si falta, el NAS
    // o disco no está montado y no se crea una carpeta vacía en el disco del servidor.
    const dest = checkDestination(MIRROR_DIR, {
      homeDir: BACKUP_DIR,
      mountPoint: mirrorCfg.mount_point,
      label: mirrorCfg.label,
      mustExist: !mirrorCfg.mount_point,
    });
    if (!dest.ok) throw new Error(dest.message);
    try {
      status.same_disk = fs.statSync(MIRROR_DIR).dev === fs.statSync(getPrimaryDir()).dev;
    } catch {
      status.same_disk = false;
    }
    for (const file of files) {
      const name = path.basename(file);
      const target = path.join(MIRROR_DIR, name);
      const tmp = `${target}.tmp`;
      fs.copyFileSync(file, tmp);
      if (fs.statSync(tmp).size !== fs.statSync(file).size) {
        unlinkQuiet(tmp);
        throw new Error(`La copia de ${name} quedó incompleta.`);
      }
      fs.renameSync(tmp, target);
      status.copied.push(name);
    }
    cleanupOldBackups(MIRROR_DIR, mirrorCfg.keep_days);
    status.success = true;
    status.message = `${status.copied.length} archivo(s) copiados.`;
  } catch (error: any) {
    status.message = error?.message || String(error);
    console.error('[Backup] Copia espejo falló:', status.message);
  }
  writeBackupStatus(BACKUP_DIR, { last_mirror: status });
  return status;
}

export const getBackupHealth = (): BackupHealth =>
  evaluateBackupHealth(readBackupStatus(BACKUP_DIR), !!getMirrorDir(), Date.now(), getScheduleInfo());

// ---------------------------------------------------------------------------
// Prueba de restauración: restaura el respaldo más reciente en una base TEMPORAL
// del mismo servidor, comprueba que tiene datos y la elimina. Nunca toca la base en uso.
// ---------------------------------------------------------------------------

let verifyRunning = false;
export const isVerifyRunning = () => verifyRunning;

function runPsqlQuery(psqlPath: string, url: string, sql: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(psqlPath, [url, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout?.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr?.on('data', (c: Buffer) => (err += c.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out.trim());
      else reject(new Error(summarizePsqlError(err) || `psql terminó con código ${code}`));
    });
  });
}

const COUNTS_SQL =
  "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')::text || '|' || " +
  "COALESCE((SELECT count(*) FROM \"User\"), 0)::text || '|' || " +
  "COALESCE((SELECT count(*) FROM \"WorkOrder\"), 0)::text || '|' || " +
  "COALESCE((SELECT count(*) FROM \"Item\"), 0)::text;";

function parseCounts(raw: string) {
  const [tables, users, workOrders, items] = raw.split('|').map((v) => parseInt(v, 10));
  if (![tables, users, workOrders, items].every(Number.isFinite)) {
    throw new Error(`Respuesta inesperada al contar: "${raw}"`);
  }
  return { tables, users, workOrders, items };
}

/** Nombre de la base temporal: «<base en uso>_restore_check» (máx. 63 caracteres). */
export function restoreCheckDbName(liveDb: string): string {
  const name = `${liveDb}`.slice(0, 48) + '_restore_check';
  return name.replace(/[^a-zA-Z0-9_]/g, '_');
}

export const verifyLatestBackup = async (fileName?: string): Promise<VerifyStatus> => {
  const started = Date.now();
  const result: VerifyStatus = {
    at: new Date().toISOString(),
    success: false,
    file: null,
    backup_at: null,
    message: '',
    restored: null,
    live: null,
    duration_sec: 0,
  };
  const finish = (success: boolean, message: string): VerifyStatus => {
    result.success = success;
    result.message = message;
    result.duration_sec = Math.round((Date.now() - started) / 1000);
    writeBackupStatus(BACKUP_DIR, success ? { last_verify: result, last_success_verify: result } : { last_verify: result });
    console.log(`[Backup] Prueba de restauración ${success ? 'OK' : 'FALLÓ'}: ${message}`);
    return result;
  };

  if (verifyRunning) return { ...result, message: 'Ya hay una prueba de restauración en curso.' };
  if (backupProgress.running) return { ...result, message: 'Hay un respaldo en curso; intenta cuando termine.' };
  verifyRunning = true;
  let psqlPath: string | null = null;
  let adminUrl = '';
  let tempDb = '';
  try {
    const candidates = listBackups().filter((b) => b.usable);
    const target = fileName ? candidates.find((b) => b.file === path.basename(fileName)) : candidates[0];
    if (!target) return finish(false, fileName ? `No se encontró el respaldo ${fileName}.` : 'No hay respaldos utilizables para probar.');
    result.file = target.file;
    result.backup_at = target.mtime;

    const databaseUrl = process.env.DATABASE_URL || '';
    if (!databaseUrl) return finish(false, 'DATABASE_URL no está definido.');
    psqlPath = findPsql();
    if (!psqlPath) return finish(false, `No se encontró psql. ${PG_CLIENT_HINT}`);

    const live = new URL(sanitizeDatabaseUrlForPgClients(databaseUrl));
    const liveDb = decodeURIComponent(live.pathname.replace(/^\//, ''));
    tempDb = restoreCheckDbName(liveDb);
    if (!tempDb || tempDb === liveDb) return finish(false, 'No se pudo determinar un nombre seguro para la base temporal.');
    const admin = new URL(live.toString());
    admin.pathname = '/postgres';
    adminUrl = admin.toString();
    const temp = new URL(live.toString());
    temp.pathname = `/${tempDb}`;

    try {
      result.live = parseCounts(await runPsqlQuery(psqlPath, live.toString(), COUNTS_SQL));
    } catch {
      result.live = null;
    }

    await runPsqlQuery(psqlPath, adminUrl, `DROP DATABASE IF EXISTS "${tempDb}"`);
    await runPsqlQuery(psqlPath, adminUrl, `CREATE DATABASE "${tempDb}"`);
    await restoreDatabase(psqlPath, temp.toString(), path.join(target.dir, target.file));
    result.restored = parseCounts(await runPsqlQuery(psqlPath, temp.toString(), COUNTS_SQL));
    const verdict = judgeRestoredCounts(result.restored, result.live);
    return finish(verdict.ok, `${target.file}: ${verdict.message}`);
  } catch (error: any) {
    const msg = error?.message || String(error);
    const hint = /permission denied to create database|must be owner|permiso denegado/i.test(msg)
      ? ' El usuario de la base necesita permiso CREATEDB para la prueba (en Docker ya lo tiene).'
      : '';
    return finish(false, `${result.file ?? 'respaldo'}: ${msg}${hint}`);
  } finally {
    if (psqlPath && adminUrl && tempDb) {
      await runPsqlQuery(psqlPath, adminUrl, `DROP DATABASE IF EXISTS "${tempDb}" WITH (FORCE)`).catch((e) =>
        console.error('[Backup] No se pudo borrar la base temporal de prueba:', e?.message || e)
      );
    }
    verifyRunning = false;
  }
};

function cleanupOldBackups(dir: string, keepDays: number) {
  try {
    const cutoffMs = Date.now() - keepDays * 24 * 60 * 60 * 1000;
    const entries = fs.readdirSync(dir);
    for (const entry of entries) {
      if (!SAFE_BACKUP_FILE.test(entry)) continue;
      const fullPath = path.join(dir, entry);
      try {
        const stats = fs.statSync(fullPath);
        // Edad por el sello del nombre (manvik_AAAAMMDD_HHMM) con respaldo en mtime:
        // así un archivo copiado/restaurado conserva su edad real y se borra a tiempo.
        let ageMs = stats.mtimeMs;
        const stampMatch = entry.match(/(\d{4})(\d{2})(\d{2})_\d{4}/);
        if (stampMatch) {
          ageMs = Date.UTC(
            Number(stampMatch[1]),
            Number(stampMatch[2]) - 1,
            Number(stampMatch[3])
          );
        }
        if (ageMs < cutoffMs) {
          fs.unlinkSync(fullPath);
          console.log(`[Backup] Retención: eliminado ${entry} (más de ${keepDays} días, ${dir})`);
        }
      } catch {
        // ignore entradas problemáticas individuales
      }
    }
  } catch (error) {
    console.error('[Backup] Error al limpiar respaldos antiguos:', error);
  }
}
