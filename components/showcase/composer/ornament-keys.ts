// Clés de traduction des styles d'ornements (showcase.composer.ornaments) : les identifiants du registre sont des
// chaînes ; leurs noms sont dans fr.json et en.json (un test vérifie que chaque style et chaque famille en a un).
import type messages from "@/messages/fr.json";

type OrnamentMessages = (typeof messages)["showcase"]["composer"]["ornaments"];

/** Clé du nom d'un style d'ornement. */
export const styleNameKey = (id: string) => `styles.${id}` as `styles.${keyof OrnamentMessages["styles"] & string}`;

/** Clé du nom d'une famille d'étiquettes (police et support). */
export const familyNameKey = (key: string) => `families.${key}` as `families.${keyof OrnamentMessages["families"] & string}`;
