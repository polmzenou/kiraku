import "server-only";
import { CARD_VIDEO_LIMIT, CARD_VIDEO_TYPES, videoSignature } from "@/lib/catalog/media";
import { readUpload, type MediaUpload } from "./image-upload";

// Vidéo d'une carte Kinema : un MP4 que le navigateur de l'admin a déjà converti (GIF ou MP4 trop lourd). Le serveur
// ne réencode rien : il borne la taille et vérifie que les octets sont bien ceux d'un MP4.

export type VideoUpload = MediaUpload<"VIDEO_INVALID" | "VIDEO_TOO_LARGE">;

export function readVideoUpload(request: Request): Promise<VideoUpload> {
  return readUpload(request, { limit: CARD_VIDEO_LIMIT, types: CARD_VIDEO_TYPES, signature: videoSignature }, "VIDEO_INVALID", "VIDEO_TOO_LARGE");
}
