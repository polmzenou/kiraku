import { describe, expect, it } from "vitest";
import { validAppearanceMedia, validCardVideoUrl, videoSignature } from "./media";

const HOST = "test.public.blob.vercel-storage.com";
const head = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));

describe("vidéos des cartes Kinema", () => {
  it("reconnaît un MP4 à sa boîte ftyp, rien d'autre", () => {
    expect(videoSignature(head("\0\0\0 ftypisom\0\0\u0002\0"))).toBe("video/mp4");
    expect(videoSignature(head("\0\0\0\u001cftypmp42\0\0\0\0"))).toBe("video/mp4");
    // QuickTime, GIF, WebM et fichiers trop courts sont refusés
    expect(videoSignature(head("\0\0\0\u0014ftypqt  \0\0\0\0"))).toBeNull();
    expect(videoSignature(head("GIF89a\u0001\0\u0001\0\0\0"))).toBeNull();
    expect(videoSignature(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(videoSignature(head("\0\0\0 ftyp"))).toBeNull();
  });

  it("n'accepte que les MP4 de notre stockage de cartes", () => {
    expect(validCardVideoUrl(`https://${HOST}/cards/a-1.mp4`, HOST)).toBe(true);
    expect(validCardVideoUrl(`https://${HOST}/cards/a-1.mp4`)).toBe(false);
    expect(validCardVideoUrl(`https://${HOST}/cards/a-1.gif`, HOST)).toBe(false);
    expect(validCardVideoUrl(`https://${HOST}/autre/a-1.mp4`, HOST)).toBe(false);
    expect(validCardVideoUrl(`https://${HOST}/cards/a-1.mp4?x=1`, HOST)).toBe(false);
    expect(validCardVideoUrl(`http://${HOST}/cards/a-1.mp4`, HOST)).toBe(false);
    expect(validCardVideoUrl("https://s4.anilist.co/cards/a.mp4", HOST)).toBe(false);
    expect(validCardVideoUrl("javascript:alert(1)", HOST)).toBe(false);
  });

  it("contrôle l'image détourée et la vidéo d'une apparence", () => {
    expect(validAppearanceMedia({}, HOST)).toBe(true);
    expect(validAppearanceMedia({ videoUrl: `https://${HOST}/cards/v.mp4`, cutoutUrl: `https://${HOST}/cards/c.webp` }, HOST)).toBe(true);
    expect(validAppearanceMedia({ videoUrl: "https://evil.com/cards/v.mp4" }, HOST)).toBe(false);
    expect(validAppearanceMedia({ cutoutUrl: "https://evil.com/cards/c.webp" }, HOST)).toBe(false);
  });
});
