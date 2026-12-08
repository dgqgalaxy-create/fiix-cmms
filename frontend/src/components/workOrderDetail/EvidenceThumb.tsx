import { ZoomIn } from 'lucide-react';

/** Miniatura de evidencia (foto antes/después) que se amplía al tocarla. */
export const EvidenceThumb = ({
  src,
  alt,
  label,
  onZoom,
}: {
  src: string;
  alt: string;
  label: string;
  onZoom: () => void;
}) => (
  <button
    type="button"
    onClick={onZoom}
    className="group relative block w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
    title="Ampliar"
  >
    <div className="aspect-[4/3] w-full">
      <img src={src} alt={alt} className="h-full w-full object-cover" />
    </div>
    <span className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/60 to-transparent px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-white text-left">
      {label}
    </span>
    <span className="absolute top-2 right-2 rounded-full bg-black/50 p-1.5 text-white opacity-80 group-hover:opacity-100">
      <ZoomIn size={14} />
    </span>
  </button>
);
