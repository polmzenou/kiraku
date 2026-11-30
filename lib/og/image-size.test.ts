import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { imageWidth } from "./image-size";

const image = (format: "png" | "jpeg" | "gif", width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 120, g: 60, b: 30 } } })[format]().toBuffer();

describe("largeur d'une image lue dans son en-tête", () => {
  it.each(["png", "jpeg", "gif"] as const)("%s", async (format) => {
    expect(imageWidth(await image(format, 460, 650), `image/${format}`)).toBe(460);
    expect(imageWidth(await image(format, 3, 2), `image/${format}`)).toBe(3);
  });

  it("lit la largeur d'un JPEG progressif, après ses segments d'en-tête", async () => {
    const body = await sharp({ create: { width: 731, height: 40, channels: 3, background: "#000" } }).withMetadata().jpeg({ progressive: true }).toBuffer();
    expect(imageWidth(body, "image/jpeg")).toBe(731);
  });

  it("rend null pour un en-tête illisible ou un format inconnu", async () => {
    expect(imageWidth(Buffer.from("pas une image"), "image/png")).toBeNull();
    expect(imageWidth(Buffer.from([0xff, 0xd8, 0x00]), "image/jpeg")).toBeNull();
    expect(imageWidth(await image("png", 10, 10), "image/webp")).toBeNull();
  });
});
