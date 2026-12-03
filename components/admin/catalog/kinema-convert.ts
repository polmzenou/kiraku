"use client";

import { KINEMA_VIDEO, mp4NeedsReencode, planGifFrames, targetSize } from "@/lib/media/kinema-video";

// Conversion de la vidéo d'une carte Kinema dans le navigateur de l'admin : un GIF (ou un MP4 trop lourd) devient un
// MP4 H.264 léger, muet, de 6 s au plus. Seul ce MP4 part au serveur. mediabunny n'est chargé qu'ici, à la demande.

export type KinemaConversion = { file: File; width: number; height: number; seconds: number; reencoded: boolean };
export type KinemaConvertError = "UNSUPPORTED" | "UNREADABLE" | "ENCODE_FAILED";
export class KinemaConvertFailure extends Error {
  constructor(readonly code: KinemaConvertError) { super(code); }
}

// ImageDecoder (WebCodecs) n'est pas encore dans les types DOM de TypeScript : le strict nécessaire
type DecodedImage = { image: VideoFrame };
type GifDecoder = {
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
  completed: Promise<void>;
  decode(options: { frameIndex: number }): Promise<DecodedImage>;
  close(): void;
};
type GifDecoderClass = new (init: { data: ArrayBuffer; type: string }) => GifDecoder;
const imageDecoder = () => (globalThis as { ImageDecoder?: GifDecoderClass }).ImageDecoder;

/** Le navigateur sait lire un GIF image par image et encoder du H.264 (Chrome, Edge, Firefox récent ; pas Safari). */
export function canConvertGif(): boolean {
  return typeof imageDecoder() === "function" && typeof globalThis.VideoEncoder === "function";
}
export function canReencodeVideo(): boolean {
  return typeof globalThis.VideoEncoder === "function" && typeof globalThis.VideoDecoder === "function";
}

const mp4Name = (name: string) => `${name.replace(/\.[^.]+$/, "") || "kinema"}.mp4`;

/** GIF → MP4 : chaque image composée par le navigateur est redessinée à la bonne taille, puis encodée. */
async function convertGif(source: File, onProgress: (ratio: number) => void): Promise<KinemaConversion> {
  const Decoder = imageDecoder();
  if (!Decoder || !globalThis.VideoEncoder) throw new KinemaConvertFailure("UNSUPPORTED");
  const decoder = new Decoder({ data: await source.arrayBuffer(), type: "image/gif" });
  try {
    await decoder.tracks.ready;
    await decoder.completed;
    const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
    if (count < 1) throw new KinemaConvertFailure("UNREADABLE");
    // Durées de toutes les images d'abord (décodage sans dessin), pour décider lesquelles garder
    const durations: (number | null)[] = [];
    let size = { width: 0, height: 0 };
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      if (i === 0) size = targetSize(image.displayWidth, image.displayHeight);
      durations.push(image.duration == null ? null : image.duration / 1000);
      image.close();
    }
    const plan = planGifFrames(durations);
    const { Output, Mp4OutputFormat, BufferTarget, VideoSampleSource, VideoSample, canEncodeVideo } = await import("mediabunny");
    if (!(await canEncodeVideo("avc", { width: size.width, height: size.height, bitrate: KINEMA_VIDEO.bitrate }))) throw new KinemaConvertFailure("UNSUPPORTED");
    const canvas = new OffscreenCanvas(size.width, size.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new KinemaConvertFailure("UNSUPPORTED");
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
    const video = new VideoSampleSource({ codec: "avc", bitrate: KINEMA_VIDEO.bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: KINEMA_VIDEO.maxFps });
    await output.start();
    for (const [n, frame] of plan.entries()) {
      const { image } = await decoder.decode({ frameIndex: frame.index });
      // Fond noir : un GIF transparent ne laisse pas de damier ni de transparence que le H.264 ne sait pas porter
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.drawImage(image, 0, 0, size.width, size.height);
      image.close();
      const sample = new VideoSample(canvas, { timestamp: frame.timestamp, duration: frame.duration });
      await video.add(sample);
      sample.close();
      onProgress((n + 1) / plan.length);
    }
    await output.finalize();
    const buffer = output.target.buffer;
    if (!buffer) throw new KinemaConvertFailure("ENCODE_FAILED");
    const last = plan.at(-1)!;
    return { file: new File([buffer], mp4Name(source.name), { type: "video/mp4" }), ...size, seconds: last.timestamp + last.duration, reencoded: true };
  } finally {
    decoder.close();
  }
}

/** MP4 : gardé tel quel s'il est déjà léger, sinon réduit, coupé à 6 s, sans son et réencodé. */
async function convertMp4(source: File, onProgress: (ratio: number) => void): Promise<KinemaConversion> {
  const { Input, BlobSource, ALL_FORMATS, Output, Mp4OutputFormat, BufferTarget, Conversion } = await import("mediabunny");
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(source) });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new KinemaConvertFailure("UNREADABLE");
  const facts = { width: track.displayWidth, height: track.displayHeight, bytes: source.size, seconds: await input.computeDuration() };
  if (!mp4NeedsReencode(facts) && !(await input.getPrimaryAudioTrack())) {
    onProgress(1);
    return { file: source, width: facts.width, height: facts.height, seconds: facts.seconds, reencoded: false };
  }
  if (!canReencodeVideo()) throw new KinemaConvertFailure("UNSUPPORTED");
  const size = targetSize(facts.width, facts.height);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const conversion = await Conversion.init({
    input, output,
    video: { width: size.width, height: size.height, fit: "fill", codec: "avc", bitrate: KINEMA_VIDEO.bitrate, frameRate: KINEMA_VIDEO.maxFps, keyFrameInterval: 2, forceTranscode: true },
    audio: { discard: true },
    trim: { start: 0, end: Math.min(facts.seconds, KINEMA_VIDEO.maxSeconds) },
  });
  if (!conversion.isValid) throw new KinemaConvertFailure("UNSUPPORTED");
  conversion.onProgress = (ratio) => onProgress(ratio);
  await conversion.execute();
  const buffer = output.target.buffer;
  if (!buffer) throw new KinemaConvertFailure("ENCODE_FAILED");
  return { file: new File([buffer], mp4Name(source.name), { type: "video/mp4" }), ...size, seconds: Math.min(facts.seconds, KINEMA_VIDEO.maxSeconds), reencoded: true };
}

/** Convertit un GIF ou un MP4 choisi par l'admin ; erreurs typées pour des messages traduits. */
export async function convertKinemaVideo(source: File, onProgress: (ratio: number) => void = () => {}): Promise<KinemaConversion> {
  try {
    if (source.type === "image/gif") return await convertGif(source, onProgress);
    if (source.type === "video/mp4") return await convertMp4(source, onProgress);
    throw new KinemaConvertFailure("UNREADABLE");
  } catch (error) {
    if (error instanceof KinemaConvertFailure) throw error;
    console.error("[kinema] conversion impossible", error);
    throw new KinemaConvertFailure("ENCODE_FAILED");
  }
}

/** Première image de la vidéo convertie, en fichier image, pour servir d'illustration (image fixe) de la carte. */
export async function firstFrameImage(video: File): Promise<File> {
  const url = URL.createObjectURL(video);
  try {
    const element = document.createElement("video");
    element.muted = true;
    element.preload = "auto";
    element.src = url;
    await new Promise<void>((resolve, reject) => {
      element.onloadeddata = () => resolve();
      element.onerror = () => reject(new KinemaConvertFailure("UNREADABLE"));
    });
    const canvas = document.createElement("canvas");
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    canvas.getContext("2d")?.drawImage(element, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.9));
    if (!blob) throw new KinemaConvertFailure("UNREADABLE");
    return new File([blob], video.name.replace(/\.mp4$/, ".webp"), { type: "image/webp" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
