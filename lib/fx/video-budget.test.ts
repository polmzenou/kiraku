import { describe, expect, it } from "vitest";
import { acquireVideo, videosPlaying } from "./video-budget";

describe("budget des vidéos de fuda", () => {
  it("refuse au-delà du budget et rend chaque place une seule fois", () => {
    const a = acquireVideo(2), b = acquireVideo(2);
    expect(a && b).toBeTruthy();
    expect(acquireVideo(2)).toBeNull();
    a!(); a!();
    expect(videosPlaying()).toBe(1);
    const c = acquireVideo(2);
    expect(c).toBeTruthy();
    b!(); c!();
    expect(videosPlaying()).toBe(0);
  });
});
