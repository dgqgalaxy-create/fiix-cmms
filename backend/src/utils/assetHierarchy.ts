/**
 * Jerarquía de activos (equipo → subequipo → componente).
 *
 * Funciones puras sobre un mapa id → parent_id; el controlador las usa para
 * validar cambios de padre y sumar indicadores de una familia completa.
 */

/** Niveles máximos de activos (equipo principal = nivel 1). Zona y sección quedan por encima. */
export const MAX_ASSET_DEPTH = 5;

export type ParentMap = Map<string, string | null>;

export interface HierarchyNode {
  id: string;
  parent_id: string | null;
}

export const buildParentMap = (nodes: HierarchyNode[]): ParentMap =>
  new Map(nodes.map((node) => [node.id, node.parent_id ?? null]));

export const buildChildrenMap = (nodes: HierarchyNode[]): Map<string, string[]> => {
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parent_id) continue;
    const list = children.get(node.parent_id) ?? [];
    list.push(node.id);
    children.set(node.parent_id, list);
  }
  return children;
};

/** Ancestros desde el padre inmediato hasta la raíz (corta si hay datos cíclicos). */
export const ancestorsOf = (id: string, parents: ParentMap): string[] => {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  let current = parents.get(id) ?? null;
  while (current && !seen.has(current)) {
    out.push(current);
    seen.add(current);
    current = parents.get(current) ?? null;
  }
  return out;
};

/** Todos los descendientes (hijos, nietos…), sin incluir el propio id. */
export const descendantsOf = (id: string, children: Map<string, string[]>): string[] => {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  const stack = [...(children.get(id) ?? [])];
  while (stack.length) {
    const next = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    out.push(next);
    stack.push(...(children.get(next) ?? []));
  }
  return out;
};

/** Altura del subárbol: 1 si no tiene hijos. */
export const subtreeHeight = (id: string, children: Map<string, string[]>, seen = new Set<string>()): number => {
  if (seen.has(id)) return 0;
  seen.add(id);
  const kids = children.get(id) ?? [];
  if (!kids.length) return 1;
  return 1 + Math.max(...kids.map((kid) => subtreeHeight(kid, children, seen)));
};

export type ParentChangeCheck = { ok: true } | { ok: false; error: string };

/**
 * Valida poner `newParentId` como padre de `assetId`.
 * - no puede ser él mismo ni uno de sus descendientes (ciclo);
 * - la familia resultante no puede pasar de MAX_ASSET_DEPTH niveles.
 */
export const validateParentChange = (
  assetId: string | null,
  newParentId: string | null,
  nodes: HierarchyNode[]
): ParentChangeCheck => {
  if (!newParentId) return { ok: true };
  const parents = buildParentMap(nodes);
  if (!parents.has(newParentId)) return { ok: false, error: 'El equipo padre indicado no existe.' };
  if (assetId && newParentId === assetId) return { ok: false, error: 'Un equipo no puede pertenecer a sí mismo.' };

  const children = buildChildrenMap(nodes);
  if (assetId && descendantsOf(assetId, children).includes(newParentId)) {
    return {
      ok: false,
      error: 'No se puede: el equipo elegido es un componente de este mismo equipo (se formaría un ciclo).',
    };
  }

  const parentLevel = ancestorsOf(newParentId, parents).length + 1;
  const ownHeight = assetId ? subtreeHeight(assetId, children) : 1;
  if (parentLevel + ownHeight > MAX_ASSET_DEPTH) {
    return {
      ok: false,
      error: `La jerarquía admite hasta ${MAX_ASSET_DEPTH} niveles de equipos (equipo → subequipo → componente…).`,
    };
  }
  return { ok: true };
};

/** Normaliza el valor recibido en formularios: '', 'null' y undefined. */
export const parseParentInput = (raw: unknown): string | null | undefined => {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const value = String(raw).trim();
  if (!value || value === 'null' || value === 'undefined') return null;
  return value;
};
