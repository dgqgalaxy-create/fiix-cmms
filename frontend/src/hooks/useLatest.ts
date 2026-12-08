import { useLayoutEffect, useRef, type MutableRefObject } from 'react';

/**
 * Ref con el valor más reciente (p. ej. un callback de props) para leerlo dentro de efectos y
 * manejadores sin volver a registrarlos en cada render. Se actualiza en useLayoutEffect —antes
 * que los efectos y que cualquier evento—, no durante el render (React no lo permite).
 */
export function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
