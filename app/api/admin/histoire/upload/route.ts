import { del, put } from "@vercel/blob";
import { validStoryImageUrl } from "@/lib/story/types";
import { getAdmin } from "@/server/admin";
import { writeAdminLog } from "@/server/admin/log";
import { prisma } from "@/server/db";
import { readImageUpload } from "@/server/media/image-upload";
import { loadSharp } from "@/server/media/sharp";
import { rateLimit } from "@/server/ratelimit";
import { isSameOrigin } from "@/server/same-origin";

// Images du mode histoire (fond d'un monde, portrait du casting, plan de cinématique ou de dialogue), admin
// seulement. Stockées en WebP sous story/ (nom aléatoire) ; la réponse donne aussi la taille finale, qui sert
// de repère aux points posés sur un fond de monde. `kind=background` : jusqu'à 3 840 px de large, sinon 1 600.

const LIMIT = 16 * 1024 * 1024;
const WIDTH = { background: 3_840, image: 1_600 } as const;

export async function POST(request: Request) {
  const admin = await getAdmin();
  if (!admin) return Response.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!(await rateLimit(`admin-upload:${admin.id}`, { limit: 15, windowSeconds: 60 })).success) return Response.json({ error: "RATE_LIMITED" }, { status: 429 });
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  const host = process.env.BLOB_PUBLIC_HOST;
  if (!token || !host) return Response.json({ error: "STORAGE_UNAVAILABLE" }, { status: 503 });
  const kind = new URL(request.url).searchParams.get("kind") === "background" ? "background" : "image";

  const upload = await readImageUpload(request, LIMIT);
  if (!upload.ok) return Response.json({ error: upload.error }, { status: upload.status });

  let image: { data: Buffer; width: number; height: number };
  try {
    const sharp = await loadSharp();
    if (!sharp) throw new Error("sharp indisponible");
    const { data, info } = await sharp(upload.bytes, { limitInputPixels: 80_000_000 })
      .rotate()
      .resize({ width: WIDTH[kind], withoutEnlargement: true })
      .webp({ quality: kind === "background" ? 84 : 82 })
      .toBuffer({ resolveWithObject: true });
    image = { data, width: info.width, height: info.height };
  } catch (error) {
    // Sans sharp, pas de taille fiable : on refuse plutôt que de poser les points sur une taille fausse
    console.error("[story-upload] conversion impossible", error);
    return Response.json({ error: "UPLOAD_FAILED" }, { status: 500 });
  }

  try {
    // Jeton passé explicitement : sinon le SDK préfère VERCEL_OIDC_TOKEN, refusé hors de Vercel
    const blob = await put(`story/${crypto.randomUUID()}.webp`, image.data, { access: "public", contentType: "image/webp", addRandomSuffix: true, token });
    if (!validStoryImageUrl(blob.url, host)) {
      await del(blob.url, { token }).catch(() => {});
      return Response.json({ error: "STORAGE_UNAVAILABLE" }, { status: 503 });
    }
    try {
      await writeAdminLog(prisma, {
        adminId: admin.id,
        action: "STORY_IMAGE_UPLOAD",
        targetType: "StoryImage",
        targetId: blob.pathname,
        after: { url: blob.url, kind, width: image.width, height: image.height, size: image.data.length, originalSize: upload.size },
      });
    } catch (error) {
      // Pas de trace = pas d'image : on retire le fichier pour ne pas laisser d'orphelin
      await del(blob.url, { token }).catch(() => {});
      throw error;
    }
    return Response.json({ url: blob.url, width: image.width, height: image.height });
  } catch (error) {
    console.error("[story-upload] envoi impossible", error);
    return Response.json({ error: "UPLOAD_FAILED" }, { status: 500 });
  }
}
