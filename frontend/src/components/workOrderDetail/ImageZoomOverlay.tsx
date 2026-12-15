import { X } from 'lucide-react';

type Props = {
  zoomSrc: string | null;
  setZoomSrc: (src: string | null) => void;
};

/** Foto de evidencia a pantalla completa; clic fuera o en la X para cerrar. */
export function ImageZoomOverlay({ zoomSrc, setZoomSrc }: Props) {
  if (!zoomSrc) return null;
  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4"
      onClick={() => setZoomSrc(null)}
      role="dialog"
      aria-modal="true"
      aria-label="Vista ampliada de evidencia"
    >
      <button
        type="button"
        onClick={() => setZoomSrc(null)}
        className="absolute top-4 right-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
        aria-label="Cerrar zoom"
      >
        <X size={22} />
      </button>
      <img
        src={zoomSrc}
        alt="Evidencia ampliada"
        className="max-h-[92vh] max-w-[96vw] object-contain rounded-lg shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}
