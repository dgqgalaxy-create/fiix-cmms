import fs from 'fs';
import path from 'path';

/**
 * Discos donde se pueden guardar los respaldos: el del servidor y los discos externos montados
 * (USB, disco duro externo, NAS). Se leen de /proc/self/mounts, así que en Docker solo aparecen los que
 * el contenedor ve (docker-compose monta /media y /mnt del servidor en /host/media y /host/mnt).
 */

export type MountEntry = { device: string; mount_point: string; fs_type: string };

export type BackupDrive = {
  mount_point: string;
  device: string;
  fs_type: string;
  label: string;
  total_bytes: number | null;
  free_bytes: number | null;
  /** true = es el mismo disco que la carpeta base de respaldos (el disco del servidor). */
  same_disk_as_server: boolean;
  /** Carpeta sugerida para guardar ahí los respaldos. */
  suggested_dir: string;
  kind: 'server' | 'external';
};

/** Raíces donde se montan los discos externos (dentro del contenedor y en una instalación sin Docker). */
export const EXTERNAL_ROOTS = ['/host/media', '/host/mnt', '/media', '/mnt', '/run/media'];

const REAL_FS = new Set([
  'ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'fuseblk',
  'nfs', 'nfs4', 'cifs', 'smb3', 'zfs', 'f2fs', 'hfsplus', 'apfs',
]);

/** /proc/mounts escapa espacios y similares como \040. */
function unescapeMount(s: string): string {
  return s.replace(/\\([0-7]{3})/g, (_m, oct) => String.fromCharCode(parseInt(oct, 8)));
}

export function parseMounts(text: string): MountEntry[] {
  const out: MountEntry[] = [];
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    out.push({ device: unescapeMount(parts[0]), mount_point: unescapeMount(parts[1]), fs_type: parts[2] });
  }
  return out;
}

export function readMounts(): MountEntry[] {
  try {
    return parseMounts(fs.readFileSync('/proc/self/mounts', 'utf8'));
  } catch {
    return [];
  }
}

const isUnder = (p: string, root: string) => p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`);

/** Punto de montaje más largo que contiene la ruta (la ruta no tiene que existir todavía). */
export function mountPointFor(dir: string, mounts: MountEntry[]): MountEntry | null {
  const target = path.resolve(dir);
  let best: MountEntry | null = null;
  for (const m of mounts) {
    if (isUnder(target, m.mount_point) && (!best || m.mount_point.length > best.mount_point.length)) best = m;
  }
  return best;
}

/** Montajes que parecen discos externos: dentro de /media, /mnt, … con un sistema de archivos real. */
export function externalCandidates(mounts: MountEntry[]): MountEntry[] {
  const seen = new Set<string>();
  return mounts.filter((m) => {
    if (!REAL_FS.has(m.fs_type)) return false;
    if (!EXTERNAL_ROOTS.some((r) => isUnder(m.mount_point, r))) return false;
    if (seen.has(m.mount_point)) return false;
    seen.add(m.mount_point);
    return true;
  });
}

function driveLabel(m: MountEntry): string {
  const base = path.basename(m.mount_point);
  const dev = m.device.startsWith('/dev/') ? m.device.slice(5) : m.device;
  return `${base} (${dev}, ${m.fs_type})`;
}

function statfsSafe(p: string): { total: number; free: number } | null {
  try {
    const s = fs.statfsSync(p);
    return { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) };
  } catch {
    return null;
  }
}

function devOf(p: string): number | null {
  try {
    return fs.statSync(p).dev;
  } catch {
    return null;
  }
}

/** Disco del servidor + discos externos montados, con espacio libre. */
export function listBackupDrives(homeDir: string, mounts: MountEntry[] = readMounts()): BackupDrive[] {
  const homeDev = devOf(homeDir) ?? devOf(path.dirname(homeDir));
  const homeSpace = statfsSafe(fs.existsSync(homeDir) ? homeDir : path.dirname(homeDir));
  const drives: BackupDrive[] = [
    {
      mount_point: mountPointFor(homeDir, mounts)?.mount_point ?? '/',
      device: mountPointFor(homeDir, mounts)?.device ?? '',
      fs_type: mountPointFor(homeDir, mounts)?.fs_type ?? '',
      label: 'Disco del servidor (carpeta base de respaldos)',
      total_bytes: homeSpace?.total ?? null,
      free_bytes: homeSpace?.free ?? null,
      same_disk_as_server: true,
      suggested_dir: homeDir,
      kind: 'server',
    },
  ];
  for (const m of externalCandidates(mounts)) {
    const dev = devOf(m.mount_point);
    const sameDisk = dev !== null && homeDev !== null && dev === homeDev;
    // La carpeta raíz /host/media vacía (montaje del disco del servidor) no es un disco externo.
    if (sameDisk && EXTERNAL_ROOTS.includes(m.mount_point)) continue;
    const space = statfsSafe(m.mount_point);
    drives.push({
      mount_point: m.mount_point,
      device: m.device,
      fs_type: m.fs_type,
      label: driveLabel(m),
      total_bytes: space?.total ?? null,
      free_bytes: space?.free ?? null,
      same_disk_as_server: sameDisk,
      suggested_dir: path.join(m.mount_point, 'gtz-respaldos'),
      kind: 'external',
    });
  }
  return drives;
}

/**
 * Si la carpeta queda en un disco distinto al de la carpeta base, devuelve ese punto de montaje para
 * exigir que siga montado antes de cada respaldo (evita llenar el disco del servidor cuando el externo
 * se desconecta y la carpeta /media/... queda vacía).
 */
export function requiredMountFor(dir: string, homeDir: string, mounts: MountEntry[] = readMounts()): string | null {
  const m = mountPointFor(dir, mounts);
  if (!m || m.mount_point === '/') return null;
  const home = mountPointFor(homeDir, mounts);
  if (home && home.mount_point === m.mount_point) return null;
  return m.mount_point;
}

export type DestinationCheck = {
  ok: boolean;
  dir: string;
  message: string;
  free_bytes: number | null;
  total_bytes: number | null;
  same_disk_as_server: boolean | null;
};

/**
 * Revisa que se pueda escribir en la carpeta: disco montado (si se exige), carpeta creada y prueba de
 * escritura. No deja archivos.
 */
export function checkDestination(
  dir: string,
  opts: {
    homeDir: string;
    mountPoint?: string | null;
    label?: string | null;
    mounts?: MountEntry[];
    /** La carpeta ya debe existir (no se crea): para carpetas sin disco registrado, p. ej. un NAS montado a mano. */
    mustExist?: boolean;
  },
): DestinationCheck {
  const mounts = opts.mounts ?? readMounts();
  const result: DestinationCheck = { ok: false, dir, message: '', free_bytes: null, total_bytes: null, same_disk_as_server: null };
  const name = opts.label || opts.mountPoint || dir;
  if (opts.mountPoint) {
    const mounted = mounts.some((m) => m.mount_point === opts.mountPoint);
    if (!mounted) {
      result.message = `El disco «${name}» no está conectado o no está montado (${opts.mountPoint}). Conéctalo y vuelve a intentar.`;
      return result;
    }
    if (!isUnder(path.resolve(dir), opts.mountPoint)) {
      result.message = `La carpeta ${dir} no está dentro del disco ${opts.mountPoint}.`;
      return result;
    }
  }
  if (opts.mustExist && !fs.existsSync(dir)) {
    result.message = `La carpeta ${dir} no existe (¿el NAS o disco no está montado?).`;
    return result;
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.gtz-write-test');
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
  } catch (e: any) {
    result.message = `No se puede escribir en ${dir}: ${e?.code === 'EACCES' || e?.code === 'EROFS' ? 'sin permiso de escritura o disco de solo lectura' : e?.message || e}.`;
    return result;
  }
  const space = statfsSafe(dir);
  result.free_bytes = space?.free ?? null;
  result.total_bytes = space?.total ?? null;
  const dev = devOf(dir);
  const homeDev = devOf(opts.homeDir);
  result.same_disk_as_server = dev !== null && homeDev !== null ? dev === homeDev : null;
  result.ok = true;
  result.message = 'Se puede escribir en la carpeta.';
  return result;
}
