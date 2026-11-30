import { describe, expect, it } from "vitest";
import { imagePreview, OG_IMAGE_SIZE, ogImageUrl } from "./open-graph";

describe("adresses des images de partage", () => {
  it("porte la version du dessin, et l'empreinte du contenu quand il y en a une", () => {
    expect(ogImageUrl("fr")).toMatch(/^\/og-image\?v=\d+$/);
    expect(ogImageUrl("en", "/og-image/vitrine/abc")).toMatch(/^\/en\/og-image\/vitrine\/abc\?v=\d+$/);
    expect(ogImageUrl("fr", "/og-image/vitrine/abc", "Xy_9-Ab")).toMatch(/^\/og-image\/vitrine\/abc\?v=\d+&k=Xy_9-Ab$/);
  });

  it("aperçu d'une page avec sa propre image : Open Graph et carte large de X", () => {
    const image = { url: "/og-image/vitrine/abc?v=2&k=K", ...OG_IMAGE_SIZE, alt: "Vitrine" };
    const preview = imagePreview("fr", "Titre", "Description", image);
    expect(preview.openGraph).toMatchObject({ title: "Titre", description: "Description", images: [image], locale: "fr_FR" });
    expect(preview.twitter).toEqual({ card: "summary_large_image", title: "Titre", description: "Description", images: [image.url] });
  });
});
