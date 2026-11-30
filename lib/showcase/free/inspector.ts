// Vitrine libre, compositeur : champs chiffrés de l'inspecteur (ordinateur). Position et largeur en % de la toile
// (centre : x en % de sa largeur, y en % de sa hauteur ; largeur en % de sa largeur), rotation en degrés. Lecture
// tolérante de ce que le joueur tape (virgule ou point, signe %, °), puis nouvelle géométrie du nœud, bornée comme
// tout changement (settle).
import { BASIS, type FreeFormat } from "./formats";
import type { NodeGeometry } from "./editor";
import { nodeKey, settle, widthBounds, type FreeNode } from "./model";

export type InspectorField = "x" | "y" | "w" | "rot";
export const INSPECTOR_FIELDS: readonly InspectorField[] = ["x", "y", "w", "rot"];

const PERCENT = BASIS / 100;

/** Valeur affichée d'un champ : % (2 décimales au plus) ou degrés entiers. */
export function fieldValue(node: Pick<FreeNode, "x" | "y" | "w" | "rot">, field: InspectorField): number {
  return field === "rot" ? node.rot : Math.round(node[field]) / PERCENT;
}

/** Bornes affichées d'un champ, dans son unité. */
export function fieldBounds(node: FreeNode, field: InspectorField, format: FreeFormat): { min: number; max: number } {
  if (field === "rot") return { min: -180, max: 180 };
  if (field === "w") {
    const { minW, maxW } = widthBounds(node, format);
    return { min: minW / PERCENT, max: maxW / PERCENT };
  }
  return { min: 0, max: 100 };
}

/** Nombre tapé dans un champ (« 12,5 », « 12.5 % », « −15° »), ou null s'il n'en est pas un. */
export function parseField(text: string): number | null {
  const cleaned = text
    .trim()
    // \s couvre aussi les espaces insécables (U+00A0, U+202F) des nombres formatés en français
    .replace(/[\s%°]/g, "")
    .replace(/[−–]/g, "-")
    .replace(",", ".");
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/**
 * Géométrie du nœud après la saisie d'un champ (valeur dans l'unité du champ), bornée : centre dans la toile, largeur
 * dans les bornes du nœud, rotation entière dans ]-180, 180].
 */
export function withField(node: FreeNode, index: number, field: InspectorField, value: number, format: FreeFormat): NodeGeometry {
  const next = field === "rot" ? { ...node, rot: value } : { ...node, [field]: value * PERCENT };
  const settled = settle(next, format);
  return { key: nodeKey(node, index), x: settled.x, y: settled.y, w: settled.w, rot: settled.rot };
}
