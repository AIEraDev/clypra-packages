import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SCHEMAS_DIR = path.resolve(__dirname, "../schemas");

describe("catalog manifest v1 JSON schemas", () => {
  it("defines valid JSON schemas for filter, transition, and video-effect", () => {
    for (const file of [
      "filter-manifest.v1.json",
      "transition-manifest.v1.json",
      "video-effect-manifest.v1.json",
    ]) {
      const raw = fs.readFileSync(path.join(SCHEMAS_DIR, file), "utf8");
      const schema = JSON.parse(raw);
      expect(schema.$id).toBe(file);
      expect(schema.required).toContain("schemaVersion");
      expect(schema.required).toContain("id");
    }
  });

  it("gates video-effect schema to the 4 native renderers", () => {
    const schema = JSON.parse(
      fs.readFileSync(path.join(SCHEMAS_DIR, "video-effect-manifest.v1.json"), "utf8"),
    );
    expect(schema.properties.renderer.enum.sort()).toEqual([
      "chromatic_aberration",
      "film_grain",
      "rgb_split",
      "vignette",
    ]);
  });
});
