import { describe, expect, test } from "bun:test";
import { mediaManifest } from "../manifest";

describe("manifest web Media: i pannelli degli agenti e le card HITL (ticket 200)", () => {
  test("musica e video dichiarano ciascuno il proprio pannello", () => {
    const byId = new Map(mediaManifest.agents.map((agent) => [agent.id, agent]));
    const musica = byId.get("musica")!;
    const video = byId.get("video")!;
    expect(musica.panel?.label).toBe("Musica");
    expect(video.panel?.label).toBe("Video");
    expect(musica.panel?.component).toBeDefined();
    expect(video.panel?.component).toBeDefined();
    expect(musica.panel?.component).not.toBe(video.panel?.component);
  });

  test("le card HITL di Media sono dichiarate nel manifest (anche per il launcher)", () => {
    expect(Object.keys(mediaManifest.hitlRenderers ?? {}).sort()).toEqual([
      "media.account_library",
      "media.account_playlist",
      "media.collection",
      "media.like",
      "media.music_proposal",
    ]);
  });
});
