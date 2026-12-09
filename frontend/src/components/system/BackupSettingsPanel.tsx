import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, HardDrive, Info, Server, Settings2, Usb, XCircle } from 'lucide-react';
import { Modal } from '../ui/Modal';
import {
  backupsKept,
  describeSchedule,
  getBackupSettings,
  saveBackupSettings,
  testBackupDestination,
  type BackupDrive,
  type BackupSchedule,
  type BackupScheduleMode,
  type BackupSettingsPayload,
  type DestinationCheck,
} from '../../api/backupSettings';
import { formatBytes } from '../../utils/fileSize';
import { formatDateTime } from '../../utils/dateUtils';
import { apiErrorText } from '../../utils/apiError';
import { notify } from '../../utils/feedback';

/** Lunes primero, como en el calendario de planta. */
const WEEKDAY_CHIPS: { value: number; short: string; name: string }[] = [
  { value: 1, short: 'L', name: 'lunes' },
  { value: 2, short: 'M', name: 'martes' },
  { value: 3, short: 'M', name: 'miércoles' },
  { value: 4, short: 'J', name: 'jueves' },
  { value: 5, short: 'V', name: 'viernes' },
  { value: 6, short: 'S', name: 'sábado' },
  { value: 0, short: 'D', name: 'domingo' },
];

const MODES: { value: BackupScheduleMode; label: string }[] = [
  { value: 'daily', label: 'Diario' },
  { value: 'hours', label: 'Cada N horas' },
  { value: 'weekly', label: 'Días de la semana' },
];

type DestDraft = { dir: string; keep_days: number };

const isUnder = (p: string, root: string) => p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`);

/** Disco que contiene la carpeta (el punto de montaje más largo); null si no coincide con ninguno. */
function driveFor(dir: string, drives: BackupDrive[]): BackupDrive | null {
  let best: BackupDrive | null = null;
  for (const d of drives) {
    if (d.kind === 'server') continue;
    if (isUnder(dir, d.mount_point) && (!best || d.mount_point.length > best.mount_point.length)) best = d;
  }
  return best;
}

function SpaceBar({ drive }: { drive: BackupDrive }) {
  if (!drive.total_bytes || drive.free_bytes === null) return null;
  const usedPct = Math.min(100, Math.max(0, 100 - (drive.free_bytes / drive.total_bytes) * 100));
  return (
    <div className="mt-1.5">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
        <div
          className={`h-full rounded-full ${usedPct > 90 ? 'bg-red-500' : usedPct > 75 ? 'bg-amber-500' : 'bg-emerald-500'}`}
          style={{ width: `${usedPct}%` }}
        />
      </div>
      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
        {formatBytes(drive.free_bytes)} libres de {formatBytes(drive.total_bytes)}
      </p>
    </div>
  );
}

function DestinationPicker({
  title,
  drives,
  value,
  onChange,
  serverDir,
  serverDisabledReason,
  kept,
  lastBytes,
  password,
  testId,
}: {
  title: string;
  drives: BackupDrive[];
  value: DestDraft;
  onChange: (next: DestDraft) => void;
  /** Carpeta que se usa al elegir «Disco del servidor». */
  serverDir: string;
  serverDisabledReason?: string;
  kept: number;
  lastBytes: number | null;
  password: string;
  testId: string;
}) {
  const [check, setCheck] = useState<DestinationCheck | null>(null);
  const [testing, setTesting] = useState(false);
  const selected = value.dir === serverDir ? drives.find((d) => d.kind === 'server') ?? null : driveFor(value.dir, drives);
  const selectedKey = selected ? selected.mount_point + selected.kind : 'custom';

  const pick = (drive: BackupDrive) => {
    setCheck(null);
    onChange({ ...value, dir: drive.kind === 'server' ? serverDir : drive.suggested_dir });
  };

  const runTest = async () => {
    if (!value.dir.trim()) return;
    setTesting(true);
    try {
      setCheck(await testBackupDestination(value.dir.trim(), password));
    } catch (caught) {
      setCheck({
        ok: false,
        dir: value.dir,
        message: apiErrorText(caught, 'No se pudo probar la carpeta.'),
        free_bytes: null,
        total_bytes: null,
        same_disk_as_server: null,
        required_mount: null,
      });
    } finally {
      setTesting(false);
    }
  };

  const estimate = lastBytes ? lastBytes * kept : null;
  const free = check?.ok ? check.free_bytes : selected?.free_bytes ?? null;

  return (
    <div className="space-y-3" data-testid={testId}>
      <p className="text-xs font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">{title}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {drives.map((drive) => {
          const key = drive.mount_point + drive.kind;
          const disabled = drive.kind === 'server' && Boolean(serverDisabledReason);
          const active = key === selectedKey;
          return (
            <button
              key={key}
              type="button"
              disabled={disabled}
              onClick={() => pick(drive)}
              title={disabled ? serverDisabledReason : drive.mount_point}
              className={`rounded-2xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${
                active
                  ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500/30 dark:border-amber-500 dark:bg-amber-950/40'
                  : 'border-slate-200 bg-white hover:border-amber-300 dark:border-slate-700 dark:bg-slate-900'
              }`}
            >
              <div className="flex items-start gap-2">
                {drive.kind === 'server' ? (
                  <Server size={18} className="mt-0.5 shrink-0 text-slate-500" />
                ) : (
                  <Usb size={18} className="mt-0.5 shrink-0 text-sky-600" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-bold text-slate-800 dark:text-slate-100">
                    {drive.kind === 'server' ? 'Disco del servidor' : drive.label}
                  </p>
                  <p className="break-all text-[11px] text-slate-500 dark:text-slate-400">
                    {drive.kind === 'server' ? serverDir : drive.mount_point}
                  </p>
                  {drive.kind === 'external' && drive.same_disk_as_server && (
                    <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">Mismo disco que el servidor</p>
                  )}
                  {disabled && <p className="text-[11px] font-semibold text-slate-500">{serverDisabledReason}</p>}
                  <SpaceBar drive={drive} />
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
        <label className="block text-sm">
          <span className="font-semibold text-slate-700 dark:text-slate-200">Carpeta</span>
          <input
            value={value.dir}
            onChange={(e) => {
              setCheck(null);
              onChange({ ...value, dir: e.target.value });
            }}
            placeholder="/host/media/MiDisco/gtz-respaldos"
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
          />
        </label>
        <label className="block text-sm">
          <span className="font-semibold text-slate-700 dark:text-slate-200">Días a conservar</span>
          <input
            type="number"
            min={1}
            max={365}
            value={value.keep_days}
            onChange={(e) => onChange({ ...value, keep_days: Number(e.target.value) })}
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
        <button
          type="button"
          onClick={() => void runTest()}
          disabled={testing || !value.dir.trim()}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
        >
          {testing ? 'Probando…' : 'Probar carpeta'}
        </button>
        <span>
          Se guardarán ~{kept} respaldo{kept === 1 ? '' : 's'}
          {estimate !== null && <> (≈ {formatBytes(estimate)} con el tamaño del último)</>}
          {estimate !== null && free !== null && estimate > free * 0.9 && (
            <strong className="text-red-600 dark:text-red-400"> · no caben en el espacio libre</strong>
          )}
        </span>
      </div>
      {check && (
        <p
          className={`flex items-start gap-1.5 rounded-xl px-3 py-2 text-xs ${
            check.ok
              ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
          }`}
        >
          {check.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <XCircle size={14} className="mt-0.5 shrink-0" />}
          <span>
            {check.message}
            {check.ok && check.free_bytes !== null && <> Espacio libre: {formatBytes(check.free_bytes)}.</>}
            {check.ok && check.required_mount && <> Antes de cada respaldo se revisará que el disco siga conectado.</>}
          </span>
        </p>
      )}
    </div>
  );
}

/**
 * «Configurar respaldos» (Opciones de Desarrollador → Respaldo del servidor): frecuencia,
 * disco/carpeta del respaldo automático y de la copia de seguridad, y días a conservar.
 */
export function BackupSettingsPanel({
  password,
  disabled,
  onSaved,
}: {
  password: string;
  disabled?: boolean;
  onSaved?: (payload: BackupSettingsPayload) => void;
}) {
  const [data, setData] = useState<BackupSettingsPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<BackupSchedule | null>(null);
  const [primary, setPrimary] = useState<DestDraft>({ dir: '', keep_days: 7 });
  const [mirrorEnabled, setMirrorEnabled] = useState(false);
  const [mirror, setMirror] = useState<DestDraft>({ dir: '', keep_days: 30 });

  const load = useCallback(async () => {
    try {
      const payload = await getBackupSettings(password);
      setData(payload);
      setLoadError(null);
      return payload;
    } catch (caught) {
      setLoadError(apiErrorText(caught, 'No se pudo leer la configuración de respaldos.'));
      return null;
    }
  }, [password]);

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(id);
  }, [load]);

  const openEditor = async () => {
    // Discos y espacio libre recién leídos (un disco pudo conectarse después de abrir la pantalla).
    const payload = (await load()) ?? data;
    if (!payload) return;
    const s = payload.settings;
    setSchedule({ ...s.schedule, weekdays: [...s.schedule.weekdays] });
    setPrimary({ dir: s.primary.dir || payload.home_dir, keep_days: s.primary.keep_days });
    setMirrorEnabled(s.mirror.enabled);
    setMirror({ dir: s.mirror.dir || '', keep_days: s.mirror.keep_days });
    setSaveError(null);
    setOpen(true);
  };

  const drives = useMemo(() => data?.drives ?? [], [data]);
  const externalDrives = drives.filter((d) => d.kind === 'external' && !d.same_disk_as_server);

  const save = async () => {
    if (!data || !schedule) return;
    setSaving(true);
    setSaveError(null);
    try {
      const primaryDir = primary.dir.trim();
      const payload = await saveBackupSettings(
        {
          schedule,
          primary: {
            dir: !primaryDir || primaryDir === data.home_dir ? null : primaryDir,
            keep_days: primary.keep_days,
            mount_point: null,
            label: null,
          },
          mirror: {
            enabled: mirrorEnabled,
            dir: mirror.dir.trim() || null,
            keep_days: mirror.keep_days,
            mount_point: null,
            label: null,
          },
        },
        password
      );
      setData(payload);
      setOpen(false);
      notify(`Respaldos: ${payload.schedule_label}. Configuración guardada.`, 'success');
      onSaved?.(payload);
    } catch (caught) {
      setSaveError(apiErrorText(caught, 'No se pudo guardar la configuración.'));
    } finally {
      setSaving(false);
    }
  };

  const s = data?.settings;
  const primaryMoved = Boolean(data && s?.primary.dir && s.primary.dir !== data.home_dir);
  const draftPrimaryMoved = Boolean(data && primary.dir.trim() && primary.dir.trim() !== data.home_dir);

  return (
    <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900/50 dark:bg-amber-950/20" data-testid="backup-settings-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <CalendarClock size={18} className="mt-0.5 shrink-0 text-amber-600" />
          <div className="min-w-0 text-sm">
            <p className="font-bold text-slate-800 dark:text-slate-100">Respaldo automático</p>
            {loadError ? (
              <p className="text-red-600 dark:text-red-400">{loadError}</p>
            ) : !data || !s ? (
              <p className="text-slate-500 dark:text-slate-400">Cargando…</p>
            ) : (
              <ul className="mt-0.5 space-y-0.5 text-slate-600 dark:text-slate-300">
                <li>
                  <strong>{data.schedule_label.charAt(0).toUpperCase() + data.schedule_label.slice(1)}</strong>
                  {data.next_run && <> · próximo: {formatDateTime(data.next_run)}</>}
                </li>
                <li className="break-words">
                  Guarda en {s.primary.label ? <strong className="whitespace-nowrap">{s.primary.label}</strong> : 'el disco del servidor'}:{' '}
                  <code className="break-all text-xs">{data.primary_dir}</code> · <span className="whitespace-nowrap">{s.primary.keep_days} días</span>
                </li>
                <li className="break-words">
                  Copia de seguridad:{' '}
                  {s.mirror.enabled ? (
                    <>
                      {s.mirror.label ? <strong>{s.mirror.label}</strong> : null} <code className="break-all text-xs">{s.mirror.dir}</code> ·{' '}
                      <span className="whitespace-nowrap">{s.mirror.keep_days} días</span>
                    </>
                  ) : (
                    <span className="font-semibold text-amber-700 dark:text-amber-300">desactivada</span>
                  )}
                </li>
              </ul>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void openEditor()}
          disabled={disabled || !data}
          className="flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white transition hover:bg-slate-700 disabled:opacity-50 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
        >
          <Settings2 size={16} /> Configurar respaldos
        </button>
      </div>
      {primaryMoved && data && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          Los respaldos anteriores en <code>{data.home_dir}</code> siguen disponibles para restaurar y se borran solos al pasar {s?.primary.keep_days} días.
        </p>
      )}

      <Modal
        isOpen={open}
        onClose={() => !saving && setOpen(false)}
        title="Configurar respaldos"
        description="Cada cuándo se respalda y en qué disco se guarda. Se aplica de inmediato, sin reiniciar."
        size="lg"
        icon={<HardDrive size={20} />}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            {saveError && <p className="mr-auto text-sm font-semibold text-red-600 dark:text-red-400">{saveError}</p>}
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={saving}
              className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || (schedule?.mode === 'weekly' && schedule.weekdays.length === 0) || (mirrorEnabled && !mirror.dir.trim())}
              className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        }
      >
        {data && schedule && (
          <div className="space-y-6">
            {/* 1. Frecuencia */}
            <section className="space-y-3">
              <p className="text-xs font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">1 · Frecuencia</p>
              <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-slate-800">
                {MODES.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => setSchedule({ ...schedule, mode: m.value })}
                    className={`rounded-xl px-2 py-2 text-xs font-bold sm:text-sm ${
                      schedule.mode === m.value
                        ? 'bg-white text-amber-700 shadow-sm dark:bg-slate-950 dark:text-amber-400'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <label className="block text-sm">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {schedule.mode === 'hours' ? 'Empezando a las' : 'Hora'}
                  </span>
                  <input
                    type="time"
                    value={schedule.time}
                    onChange={(e) => e.target.value && setSchedule({ ...schedule, time: e.target.value })}
                    className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
                {schedule.mode === 'hours' && (
                  <label className="block text-sm">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">Cada</span>
                    <select
                      value={schedule.every_hours}
                      onChange={(e) => setSchedule({ ...schedule, every_hours: Number(e.target.value) })}
                      className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {data.allowed_every_hours.map((h) => (
                        <option key={h} value={h}>
                          {h} horas ({24 / h} al día)
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {schedule.mode === 'weekly' && (
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_CHIPS.map((d) => {
                    const on = schedule.weekdays.includes(d.value);
                    return (
                      <button
                        key={d.value}
                        type="button"
                        title={d.name}
                        aria-label={d.name}
                        aria-pressed={on}
                        onClick={() =>
                          setSchedule({
                            ...schedule,
                            weekdays: on ? schedule.weekdays.filter((x) => x !== d.value) : [...schedule.weekdays, d.value].sort(),
                          })
                        }
                        className={`h-10 w-10 rounded-full text-sm font-black ${
                          on ? 'bg-amber-600 text-white' : 'border border-slate-300 bg-white text-slate-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Se respaldará <strong>{describeSchedule(schedule)}</strong> (hora de planta, {data.timezone}).
                {schedule.mode === 'hours' && schedule.every_hours <= 3 && (
                  <span className="text-amber-700 dark:text-amber-300"> Con muchas fotos, respaldar tan seguido puede hacer lenta la app unos minutos cada vez.</span>
                )}
              </p>
            </section>

            {/* 2. Dónde se guarda */}
            <section className="border-t border-slate-100 pt-5 dark:border-slate-800">
              <DestinationPicker
                title="2 · Dónde se guarda el respaldo automático"
                drives={drives}
                value={primary}
                onChange={setPrimary}
                serverDir={data.home_dir}
                kept={backupsKept(schedule, primary.keep_days)}
                lastBytes={data.last_backup_bytes}
                password={password}
                testId="backup-primary-picker"
              />
              {draftPrimaryMoved && (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <Info size={13} className="mt-0.5 shrink-0" />
                  Los respaldos que ya existen se quedan en {data.home_dir}: siguen apareciendo en «Restaurar» y se borran solos al pasar los días a conservar.
                </p>
              )}
            </section>

            {/* 3. Copia de seguridad */}
            <section className="space-y-3 border-t border-slate-100 pt-5 dark:border-slate-800">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={mirrorEnabled}
                  onChange={(e) => {
                    setMirrorEnabled(e.target.checked);
                    // Sugiere un disco externo distinto al del respaldo; si no hay otro, se deja para elegir.
                    const other = externalDrives.find((d) => !isUnder(primary.dir, d.mount_point));
                    if (e.target.checked && !mirror.dir && other) setMirror({ ...mirror, dir: other.suggested_dir });
                  }}
                  className="mt-1 h-4 w-4 accent-amber-600"
                  data-testid="backup-mirror-toggle"
                />
                <span className="text-sm">
                  <span className="block text-xs font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">3 · Copia de seguridad en otro disco</span>
                  <span className="text-slate-600 dark:text-slate-300">
                    Después de cada respaldo se copia a otro disco. Si el disco donde se guarda el respaldo falla, queda esta copia.
                  </span>
                </span>
              </label>
              {mirrorEnabled && (
                <>
                  <DestinationPicker
                    title="Disco de la copia de seguridad"
                    drives={drives}
                    value={mirror}
                    onChange={setMirror}
                    serverDir={data.home_dir}
                    serverDisabledReason="Elige otro disco: la copia sirve si falla el del servidor"
                    kept={backupsKept(schedule, mirror.keep_days)}
                    lastBytes={data.last_backup_bytes}
                    password={password}
                    testId="backup-mirror-picker"
                  />
                  {(() => {
                    const pd = driveFor(primary.dir, drives);
                    const md = driveFor(mirror.dir, drives);
                    const same = (pd && md && pd.mount_point === md.mount_point) || (!pd && (!md || md.same_disk_as_server));
                    return same && mirror.dir.trim() ? (
                      <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                        ⚠️ La copia quedaría en el mismo disco que el respaldo: si ese disco falla, se pierden ambos.
                      </p>
                    ) : null;
                  })()}
                </>
              )}
            </section>

            {/* Ayuda: el disco no aparece */}
            <details className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-700 dark:bg-slate-800/40">
              <summary className="cursor-pointer font-bold text-slate-700 dark:text-slate-200">¿No aparece tu disco externo?</summary>
              <div className="mt-3 space-y-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
                {data.in_docker && !data.host_mounts_visible && (
                  <p className="font-semibold text-amber-700 dark:text-amber-300">
                    Esta instalación aún no comparte los discos del servidor con la app. Actualiza con <code>./update.sh</code> (el nuevo
                    docker-compose monta <code>/media</code> y <code>/mnt</code>) y vuelve a abrir esta ventana.
                  </p>
                )}
                <p>El disco debe estar montado en el servidor dentro de <code>/media</code> o <code>/mnt</code>. En la terminal del servidor:</p>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>
                    Ver los discos y su UUID: <code>lsblk -f</code>
                  </li>
                  <li>
                    Crear la carpeta: <code>sudo mkdir -p /media/respaldo</code>
                  </li>
                  <li>
                    Montarlo siempre al arrancar: agrega a <code>/etc/fstab</code> la línea{' '}
                    <code className="break-all">UUID=el-uuid /media/respaldo ext4 defaults,nofail 0 2</code> (usa <code>exfat</code> o{' '}
                    <code>ntfs3</code> si el disco tiene ese formato) y ejecuta <code>sudo mount -a</code>.
                  </li>
                </ol>
                <p>
                  <code>nofail</code> evita que el servidor se quede sin arrancar si el disco está desconectado. Si el disco se desconecta,
                  el respaldo falla con aviso en la campana en lugar de llenar el disco del servidor.
                </p>
                {data.in_docker && <p>Dentro de la app, <code>/media/respaldo</code> se ve como <code>/host/media/respaldo</code>.</p>}
                <button
                  type="button"
                  onClick={() => void load()}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                >
                  Volver a buscar discos
                </button>
              </div>
            </details>
          </div>
        )}
      </Modal>
    </div>
  );
}
