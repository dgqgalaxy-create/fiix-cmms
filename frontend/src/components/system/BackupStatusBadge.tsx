import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, HardDrive, RefreshCw, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { getBackupHealth, type BackupHealth, type BackupHealthLevel } from '../../api/system';
import { Modal } from '../ui/Modal';
import { formatDateTime } from '../../utils/dateUtils';
import { formatBytes } from '../../utils/fileSize';

const LEVEL_STYLE: Record<BackupHealthLevel, { dot: string; text: string; label: string }> = {
  ok: { dot: 'bg-emerald-400', text: 'text-emerald-300', label: 'Respaldos al día' },
  warn: { dot: 'bg-amber-400', text: 'text-amber-300', label: 'Respaldos: revisar' },
  error: { dot: 'bg-red-500 animate-pulse', text: 'text-red-300', label: 'Respaldos en riesgo' },
  unknown: { dot: 'bg-slate-500', text: 'text-slate-300', label: 'Respaldos sin datos' },
};

const LevelIcon = ({ level, size = 18 }: { level: BackupHealthLevel; size?: number }) => {
  if (level === 'ok') return <ShieldCheck size={size} className="text-emerald-500" />;
  if (level === 'error') return <ShieldAlert size={size} className="text-red-500" />;
  if (level === 'warn') return <ShieldAlert size={size} className="text-amber-500" />;
  return <ShieldQuestion size={size} className="text-slate-400" />;
};

const REFRESH_MS = 30 * 60 * 1000;

/**
 * Indicador de respaldos en la barra lateral (solo Administrador): punto de color y
 * «Respaldo: hace 5 h». Al hacer clic abre el detalle con lo que falta revisar.
 */
export function BackupStatusBadge() {
  const [health, setHealth] = useState<BackupHealth | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setHealth(await getBackupHealth());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 1500);
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [load]);

  if (!health && !failed) return null;
  const level: BackupHealthLevel = health?.level ?? 'unknown';
  const style = LEVEL_STYLE[level];
  const shortAge =
    health?.hours_since_backup === null || health?.hours_since_backup === undefined
      ? 'sin registro'
      : health.headline.replace('Último respaldo hace ', 'hace ');

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void load();
        }}
        className="mb-2 flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800"
        title={`${style.label}. Clic para ver el detalle.`}
        aria-label={`${style.label}: ${shortAge}`}
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <HardDrive size={13} className="shrink-0" />
          <span className="truncate">Respaldo</span>
        </span>
        <span className={`inline-flex items-center gap-1.5 ${style.text}`}>
          {failed ? 'no disponible' : shortAge}
          <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden />
        </span>
      </button>
      {open &&
        createPortal(
          <BackupStatusModal health={health} onClose={() => setOpen(false)} onRefresh={load} />,
          document.body
        )}
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-slate-100 py-2.5 last:border-0 sm:flex-row sm:gap-4 dark:border-slate-800">
      <dt className="w-44 shrink-0 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="min-w-0 text-sm text-slate-800 dark:text-slate-100">{children}</dd>
    </div>
  );
}

const TRIGGER_LABEL: Record<string, string> = { cron: 'automático', manual: 'manual', update: 'antes de actualizar' };

function BackupStatusModal({
  health,
  onClose,
  onRefresh,
}: {
  health: BackupHealth | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const [refreshing, setRefreshing] = useState(false);
  const s = health?.status ?? {};
  const level = health?.level ?? 'unknown';

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Estado de los respaldos"
      description={health ? health.headline : 'No se pudo consultar el estado.'}
      icon={<LevelIcon level={level} size={22} />}
      footer={
        <>
          <button
            type="button"
            onClick={async () => {
              setRefreshing(true);
              await onRefresh();
              setRefreshing(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> Actualizar
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              navigate('/settings?tab=developer');
            }}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
          >
            Ir a Respaldos
          </button>
        </>
      }
    >
      {health && health.issues.length > 0 ? (
        <ul className="mb-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100">
          {health.issues.map((issue) => (
            <li key={issue} className="flex gap-2">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>{issue}</span>
            </li>
          ))}
        </ul>
      ) : health ? (
        <p className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 size={16} /> Todo en orden: respaldo reciente, copia de seguridad en otro disco y restauración probada.
        </p>
      ) : null}

      <dl>
        <Row label="Último respaldo bueno">
          {s.last_success_backup ? (
            <>
              {formatDateTime(s.last_success_backup.at)} · {formatBytes(s.last_success_backup.total_bytes)}
              <span className="text-slate-500 dark:text-slate-400"> ({TRIGGER_LABEL[s.last_success_backup.trigger] ?? s.last_success_backup.trigger})</span>
            </>
          ) : (
            'Ninguno registrado'
          )}
        </Row>
        {s.last_backup && !s.last_backup.success && (
          <Row label="Último intento">
            <span className="text-red-600 dark:text-red-400">Falló el {formatDateTime(s.last_backup.at)}: {s.last_backup.message}</span>
          </Row>
        )}
        <Row label="Copia de seguridad">
          {!health?.mirror_configured ? (
            <span className="text-amber-700 dark:text-amber-300">Desactivada (actívala en Opciones de Desarrollador → Respaldo del servidor → «Configurar respaldos»).</span>
          ) : s.last_mirror ? (
            <span className={s.last_mirror.success ? '' : 'text-red-600 dark:text-red-400'}>
              {s.last_mirror.success ? 'Correcta' : 'Falló'} el {formatDateTime(s.last_mirror.at)} · {s.last_mirror.message}
            </span>
          ) : (
            'Configurada; se hará con el próximo respaldo.'
          )}
        </Row>
        <Row label="Prueba de restauración">
          {health?.verify_running ? (
            'En curso…'
          ) : s.last_verify ? (
            <span className={s.last_verify.success ? '' : 'text-red-600 dark:text-red-400'}>
              {s.last_verify.success ? 'Correcta' : 'Falló'} el {formatDateTime(s.last_verify.at)} · {s.last_verify.message}
            </span>
          ) : (
            'Aún no se ha probado (corre los domingos 3:30 a. m. o con «Probar restauración»).'
          )}
        </Row>
      </dl>
      <p className="mt-4 text-xs leading-5 text-slate-500 dark:text-slate-400">
        El respaldo corre {health?.schedule_label ?? 'según lo configurado'}. La prueba de restauración carga el respaldo más reciente en una base
        temporal, comprueba que tiene datos y la borra: nunca toca la base en uso. Si algo falla, los administradores
        reciben un aviso.
      </p>
    </Modal>
  );
}
