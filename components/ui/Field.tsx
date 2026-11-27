// Champs Urushi : fond plein, sans bordure au repos, anneau ai au focus, anneau shu en erreur.
const control =
  "w-full min-w-0 rounded-control bg-surface-2 text-base text-text shadow-sheen outline-none placeholder:text-text-muted/80 " +
  "ring-inset transition-[box-shadow,background-color] duration-150 hover:bg-surface-2/80 " +
  "focus-visible:ring-2 focus-visible:ring-ai aria-invalid:ring-2 aria-invalid:ring-shu " +
  "disabled:opacity-50 motion-reduce:transition-none";

export const inputClass = `${control} min-h-11 px-3.5`;
export const textareaClass = `${control} min-h-24 px-3.5 py-2.5`;
// Le chevron vient de .field-select (globals.css) : une URL de données ne tient pas dans une classe arbitraire.
export const selectClass = `${control} field-select min-h-11 appearance-none pr-10 pl-3.5`;
