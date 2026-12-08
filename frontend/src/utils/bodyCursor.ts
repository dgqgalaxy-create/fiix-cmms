/** Cursor de redimensionar en toda la página mientras se arrastra el borde de una columna. */
export function setBodyResizeCursor(active: boolean): void {
  document.body.style.cursor = active ? 'col-resize' : '';
  document.body.style.userSelect = active ? 'none' : '';
}
