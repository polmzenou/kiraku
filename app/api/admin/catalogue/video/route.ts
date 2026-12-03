import { del, put } from "@vercel/blob";
import { getStaff } from "@/server/admin";
import { rateLimit } from "@/server/ratelimit";
import { writeAdminLog } from "@/server/admin/log";
import { prisma } from "@/server/db";
import { readVideoUpload } from "@/server/media/video-upload";
import { isSameOrigin } from "@/server/same-origin";

// Boucle vidéo d'une carte Kinema, déjà convertie en MP4 léger dans le navigateur de l'admin : stockée telle quelle,
// à côté des images des cartes (même stockage, même règle d'hôte à l'enregistrement de la carte).
export async function POST(request: Request) {
  const admin = (await getStaff())?.user;
  if (!admin) return Response.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!(await rateLimit(`admin-upload:${admin.id}`, { limit: 15, windowSeconds: 60 })).success) return Response.json({ error: "RATE_LIMITED" }, { status: 429 });
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token || !process.env.BLOB_PUBLIC_HOST) return Response.json({ error: "STORAGE_UNAVAILABLE" }, { status: 503 });
  const upload = await readVideoUpload(request);
  if (!upload.ok) return Response.json({ error: upload.error }, { status: upload.status });
  try {
    // Jeton passé explicitement : sinon le SDK préfère VERCEL_OIDC_TOKEN, refusé hors de Vercel
    const blob = await put(`cards/${crypto.randomUUID()}.mp4`, Buffer.from(upload.bytes), { access: "public", contentType: "video/mp4", addRandomSuffix: true, token });
    if (new URL(blob.url).hostname !== process.env.BLOB_PUBLIC_HOST) return Response.json({ error: "STORAGE_UNAVAILABLE" }, { status: 503 });
    try {
      await writeAdminLog(prisma, { adminId: admin.id, action: "CARD_VIDEO_UPLOAD", targetType: "CardVideo", targetId: blob.pathname, after: { url: blob.url, size: upload.size } });
    } catch (error) {
      // Pas de trace = pas de vidéo : on retire le fichier pour ne pas laisser d'orphelin dans le stockage
      await del(blob.url, { token }).catch(() => {});
      throw error;
    }
    return Response.json({ url: blob.url });
  } catch (error) { console.error("[catalog-video] upload failed", error); return Response.json({ error: "UPLOAD_FAILED" }, { status: 500 }); }
}
