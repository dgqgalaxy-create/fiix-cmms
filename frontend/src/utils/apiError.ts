/**
 * Forma de un error de la API tal como lo entrega axios: en un `catch` se recibe `unknown`;
 * `asApiError` lo describe para leer `response.data.error` con tipos en lugar de con `any`.
 */
export type ApiError = {
  message?: string;
  code?: string;
  name?: string;
  /** Lo marca el interceptor de axios cuando el cambio quedó guardado para enviar sin conexión. */
  isOfflineHandled?: boolean;
  response?: {
    status?: number;
    data?: {
      error?: string;
      message?: string;
      details?: unknown;
      [key: string]: unknown;
    };
  };
};

export const asApiError = (caught: unknown): ApiError => (caught ?? {}) as ApiError;

/** Mensaje del servidor si lo hay; si no, el texto de respaldo. */
export const apiErrorText = (caught: unknown, fallback: string): string => {
  const e = asApiError(caught);
  return e.response?.data?.error || e.response?.data?.message || fallback;
};
