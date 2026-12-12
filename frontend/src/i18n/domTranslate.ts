/**
 * Traducción de los textos que todavía están escritos en español dentro del JSX.
 *
 * Cuando el idioma es inglés se recorre el DOM y se sustituyen los textos que
 * existen en el diccionario `en-app`, guardando el original para poder volver a
 * español sin recargar. Es una capa temporal: lo nuevo debe usar `t('clave')`.
 *
 * Reglas importantes (evitan un bucle infinito):
 *  - Nunca se escribe el mismo valor que ya está puesto (una escritura idéntica
 *    genera otra mutación del DOM y volvería a disparar el observador).
 *  - Las traducciones idénticas al original (`Offline` → `Offline`) se ignoran.
 *  - El observador se desconecta mientras aplicamos cambios y se reconecta al
 *    terminar, así no procesamos nuestras propias mutaciones.
 *  - Las mutaciones se agrupan y aplican una sola vez por turno.
 */
import { enApp } from './en-app';
import { translatePattern } from './en-patterns';

type Language = 'es' | 'en';

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;

const originals = new WeakMap<Node, string>();
const originalAttrs = new WeakMap<Element, Map<string, string>>();
/**
 * Último valor que escribimos en cada nodo: si sigue igual no se toca. Si React lo cambia
 * después (un contador, «Guardar» → «Guardando…»), se vuelve a traducir.
 */
const written = new WeakMap<Node, string>();

let observer: MutationObserver | null = null;
let active = false;
let scheduled = false;

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Devuelve la traducción o null si no aplica (sin entrada o idéntica). */
function translate(value: string): string | null {
  const key = normalize(value);
  if (!key) return null;
  const translation = enApp[key] ?? translatePattern(key);
  if (!translation || translation === key) return null;
  return translation;
}

/** Texto de varios párrafos (avisos con «\n\n»): cada línea por separado. */
function translateLines(value: string): string | null {
  const whole = translate(value);
  if (whole !== null) return whole;
  let changed = false;
  const result = value
    .split('\n')
    .map((line) => {
      const hit = line.trim() ? translate(line) : null;
      if (hit === null) return line;
      changed = true;
      return line.replace(line.trim(), hit);
    })
    .join('\n');
  return changed ? result : null;
}

/** Traduce un texto suelto (diálogos `confirm`/`alert`, PDF, Excel) si hay traducción. */
export function translateText(value: string): string {
  if (!value) return value;
  return (value.includes('\n') ? translateLines(value) : translate(value)) ?? value;
}

function translateTextNode(node: Node) {
  const current = node.nodeValue ?? '';
  if (written.get(node) === current) return;
  const translation = current.includes('\n') && current.trim().includes('\n')
    ? translateLines(current)
    : translate(current);
  if (translation === null) return;

  const leading = current.match(/^\s*/)?.[0] ?? '';
  const trailing = current.match(/\s*$/)?.[0] ?? '';
  const next = `${leading}${translation}${trailing}`;
  if (next === current) return;

  originals.set(node, current);
  written.set(node, next);
  node.nodeValue = next;
}

function translateAttributes(element: Element) {
  for (const attr of ATTRS) {
    const value = element.getAttribute(attr);
    if (!value) continue;
    const translation = translate(value);
    if (translation === null || translation === value) continue;

    let stored = originalAttrs.get(element);
    if (!stored) {
      stored = new Map();
      originalAttrs.set(element, stored);
    }
    // El original es el último texto en español que puso la app (puede cambiar, p. ej. un reloj).
    stored.set(attr, value);
    element.setAttribute(attr, translation);
  }
}

function applyTo(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    const parent = root.parentElement?.tagName;
    if (parent !== 'SCRIPT' && parent !== 'STYLE' && parent !== 'TEXTAREA') translateTextNode(root);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;

  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  );

  let node: Node | null = walker.currentNode;
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement?.tagName;
      if (parent !== 'SCRIPT' && parent !== 'STYLE' && parent !== 'TEXTAREA') {
        translateTextNode(node);
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      const tag = element.tagName;
      // el contenido de un TEXTAREA es del usuario, pero su placeholder/título sí se traduce
      if (tag !== 'SCRIPT' && tag !== 'STYLE') {
        translateAttributes(element);
      }
    }
    node = walker.nextNode();
  }
}

/** Aplica los cambios con el observador desconectado. */
function applySafely(root: Node) {
  if (!active) return;
  observer?.disconnect();
  try {
    applyTo(root);
  } finally {
    if (active && observer) {
      observer.observe(document.body, OBSERVE);
    }
  }
}

const OBSERVE: MutationObserverInit = {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: [...ATTRS],
};

const pendingRoots = new Set<Node>();
/**
 * Freno de seguridad: si algo entrara en ciclo, la traducción se apaga sola.
 * Se mide por ventana de tiempo (no en total): el reloj de la barra lateral cambia cada
 * segundo y, con un tope total, la app volvía sola al español tras ~10 min de uso.
 */
const LOOP_WINDOW_MS = 2000;
const MAX_PASSES_PER_WINDOW = 400;
let passes = 0;
let windowStart = 0;

function scheduleApply(root: Node) {
  if (!active) return;
  pendingRoots.add(root);
  if (scheduled) return;
  scheduled = true;
  window.setTimeout(() => {
    scheduled = false;
    const now = Date.now();
    if (now - windowStart > LOOP_WINDOW_MS) {
      windowStart = now;
      passes = 0;
    }
    if (passes >= MAX_PASSES_PER_WINDOW) {
      console.warn('[i18n] se desactiva la traducción del DOM tras demasiadas pasadas');
      active = false;
      observer?.disconnect();
      observer = null;
      return;
    }
    passes += 1;
    const roots = [...pendingRoots];
    pendingRoots.clear();
    for (const target of roots) {
      try {
        applySafely(target);
      } catch (error) {
        console.warn('[i18n] error al traducir un nodo', error);
      }
    }
  }, 0);
}

function restore() {
  observer?.disconnect();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Node[] = [];
  let node: Node | null = walker.nextNode();
  while (node) {
    nodes.push(node);
    node = walker.nextNode();
  }
  for (const textNode of nodes) {
    const original = originals.get(textNode);
    if (original === undefined) continue;
    if (textNode.nodeValue !== original) textNode.nodeValue = original;
    originals.delete(textNode);
    written.delete(textNode);
  }
  document.body.querySelectorAll('*').forEach((element) => {
    const stored = originalAttrs.get(element);
    if (!stored) return;
    stored.forEach((value, attr) => {
      if (element.getAttribute(attr) !== value) element.setAttribute(attr, value);
    });
    originalAttrs.delete(element);
  });
}

/** Aplica o retira la traducción del DOM según el idioma activo. */
export function syncDomTranslation(language: Language) {
  if (typeof document === 'undefined' || !document.body) return;

  if (language !== 'en') {
    if (!active) return;
    active = false;
    restore();
    observer = null;
    return;
  }

  if (active) return;
  active = true;
  passes = 0;
  windowStart = Date.now();
  applySafely(document.body);

  observer = new MutationObserver((mutations) => {
    if (!active) return;
    for (const mutation of mutations) {
      if (mutation.type === 'characterData') {
        // texto nuevo (React volvió a pintar): se reintenta; `written` evita reescribir lo nuestro
        scheduleApply(mutation.target);
      } else if (mutation.type === 'childList') {
        for (const added of Array.from(mutation.addedNodes)) scheduleApply(added);
      } else if (mutation.type === 'attributes') {
        // un title/placeholder que React volvió a poner en español
        scheduleApply(mutation.target);
      }
    }
  });

  observer.observe(document.body, OBSERVE);
}
