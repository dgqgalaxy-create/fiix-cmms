import { useEffect, useRef } from 'react';

/**
 * Botón «Atrás» del teléfono (o del navegador) cierra la ventana abierta en vez de salir de la
 * pantalla.
 *
 * Al abrirse, la ventana agrega una entrada al historial con la misma dirección. «Atrás» quita esa
 * entrada y aquí se cierra la ventana. Si se cierra con la X, se quita la entrada para que el
 * siguiente «Atrás» funcione normal. Con ventanas una sobre otra, «Atrás» cierra solo la de arriba.
 *
 * Usar con el estado «abierta» estable de la ventana (no con estados intermedios como la animación
 * de cierre), para no agregar y quitar entradas de más.
 */
type Layer = { id: number; close: () => void };

const STATE_KEY = '__gtzLayer';
const layers: Layer[] = [];
let ignorePops = 0;
let nextId = 1;
let listening = false;

function depthOf(state: unknown): number {
  if (state && typeof state === 'object' && STATE_KEY in state) {
    const depth = Number((state as Record<string, unknown>)[STATE_KEY]);
    return Number.isFinite(depth) ? depth : 0;
  }
  return 0;
}

function onPopState(event: PopStateEvent): void {
  if (ignorePops > 0) {
    ignorePops -= 1;
    return;
  }
  const depth = depthOf(event.state);
  // Cerrar todas las ventanas que estaban por encima de la entrada a la que se volvió.
  while (layers.length > depth) {
    const top = layers.pop();
    try {
      top?.close();
    } catch {
      /* una ventana que falla al cerrar no debe impedir cerrar las demás */
    }
  }
}

function ensureListener(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('popstate', onPopState);
}

interface Instance {
  layer: Layer;
  depth: number;
  /** Cierre pendiente (se aplaza un instante por si la ventana se vuelve a montar). */
  removal: ReturnType<typeof setTimeout> | null;
}

export function useBackToClose(onClose: () => void, isOpen: boolean): void {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  const instanceRef = useRef<Instance | null>(null);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    ensureListener();
    const current = instanceRef.current;
    if (current?.removal) {
      // React (modo desarrollo) desmonta y vuelve a montar al instante: se reutiliza la entrada.
      clearTimeout(current.removal);
      current.removal = null;
    } else {
      const layer: Layer = { id: nextId++, close: () => closeRef.current() };
      layers.push(layer);
      const depth = layers.length;
      try {
        window.history.pushState({ ...(window.history.state ?? {}), [STATE_KEY]: depth }, '');
      } catch {
        /* historial no disponible */
      }
      instanceRef.current = { layer, depth, removal: null };
    }

    return () => {
      const inst = instanceRef.current;
      if (!inst) return;
      inst.removal = setTimeout(() => {
        instanceRef.current = null;
        const index = layers.findIndex((l) => l.id === inst.layer.id);
        if (index === -1) return; // ya la cerró «Atrás»: su entrada ya no existe
        layers.splice(index, 1);
        // Cerrada con la X: quitar su entrada, solo si sigue siendo la actual (si la ventana se
        // cerró porque se navegó a otra pantalla, no hay que deshacer esa navegación).
        if (depthOf(window.history.state) === inst.depth) {
          ignorePops += 1;
          window.history.back();
        }
      }, 0);
    };
  }, [isOpen]);
}

/** Solo para pruebas. */
export function _backLayerCount(): number {
  return layers.length;
}
