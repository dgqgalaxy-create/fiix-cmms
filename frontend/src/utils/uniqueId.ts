let seq = 0;

/**
 * Identificador único dentro de la pestaña («user-lq3k9x-1»): para llaves de mensajes y nombres
 * de archivo. Sin crypto.randomUUID porque exige HTTPS y la app también se usa por http://IP.
 */
export function uniqueId(prefix = 'id'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}
