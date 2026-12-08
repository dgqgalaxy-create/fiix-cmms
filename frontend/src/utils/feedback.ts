/**
 * Avisos y confirmaciones de la app, en lugar de alert() y confirm() del navegador (que en el
 * celular se ven como ventanas del sistema, bloquean la página y no siguen el tema oscuro).
 *
 *   notify('Activo guardado.', 'success');
 *   if (!(await confirmAction({ message: '¿Eliminar el activo?', tone: 'danger' }))) return;
 *
 * Los dibuja <FeedbackHost/> (montado una vez en App).
 */
export type NotifyTone = 'info' | 'success' | 'error' | 'warning';

export interface Toast {
  id: number;
  message: string;
  tone: NotifyTone;
}

export interface ConfirmRequest {
  id: number;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  tone: 'default' | 'danger';
  resolve: (ok: boolean) => void;
}

type Listener = () => void;

let toasts: Toast[] = [];
let confirms: ConfirmRequest[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export function subscribeFeedback(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const getToasts = () => toasts;
export const getConfirms = () => confirms;

/** Duración según el largo del texto (los errores se quedan un poco más). */
export function toastDuration(message: string, tone: NotifyTone): number {
  const base = Math.min(9000, 2500 + message.length * 45);
  return tone === 'error' || tone === 'warning' ? base + 1500 : base;
}

/** Tono probable de un mensaje, para migrar alert() sin revisar cada texto. */
export function guessTone(message: string): NotifyTone {
  if (/no se pudo|error|falló|fallo|inválid|no válid|no existe|no hay|no tienes|sin permiso|no encontrad|rechaz/i.test(message)) return 'error';
  if (/debes|falta|requiere|obligatori|selecciona|escribe|indica|elige|ingresa|captura|atenci|cuidado|no puede/i.test(message)) return 'warning';
  if (/guardad|actualizad|cread|eliminad|enviad|registrad|aplicad|copiad|listo|correctamente|éxito|exitos/i.test(message)) return 'success';
  return 'info';
}

export function notify(message: string, tone: NotifyTone = guessTone(message)): void {
  const text = String(message ?? '').trim();
  if (!text) return;
  // El mismo aviso dos veces seguidas no se apila.
  if (toasts.some((t) => t.message === text && t.tone === tone)) return;
  const toast: Toast = { id: nextId++, message: text, tone };
  toasts = [...toasts, toast].slice(-4);
  emit();
  if (typeof window !== 'undefined') {
    window.setTimeout(() => dismissToast(toast.id), toastDuration(text, tone));
  }
}

export function dismissToast(id: number): void {
  const before = toasts.length;
  toasts = toasts.filter((t) => t.id !== id);
  if (toasts.length !== before) emit();
}

export function confirmAction(
  options:
    | string
    | {
        message: string;
        title?: string;
        confirmLabel?: string;
        cancelLabel?: string;
        tone?: 'default' | 'danger';
      }
): Promise<boolean> {
  const o = typeof options === 'string' ? { message: options } : options;
  const danger = o.tone ?? (/elimin|borra|anula|quitar|descart|desactiv|dar de baja|cancelar la|restablec|reinici/i.test(o.message) ? 'danger' : 'default');
  return new Promise<boolean>((resolve) => {
    const req: ConfirmRequest = {
      id: nextId++,
      title: o.title ?? (danger === 'danger' ? '¿Estás seguro?' : 'Confirmar'),
      message: o.message,
      confirmLabel: o.confirmLabel ?? (danger === 'danger' ? 'Sí, continuar' : 'Aceptar'),
      cancelLabel: o.cancelLabel ?? 'Cancelar',
      tone: danger,
      resolve: (ok) => {
        confirms = confirms.filter((c) => c.id !== req.id);
        emit();
        resolve(ok);
      },
    };
    confirms = [...confirms, req];
    emit();
  });
}

/** Solo para pruebas. */
export function _resetFeedback(): void {
  toasts = [];
  confirms = [];
}
