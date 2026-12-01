import { describe, expect, it } from "vitest";
import { GlobalFonts } from "@napi-rs/canvas";
import { previewFontDiagnostics, registeredPreviewFontFamilies } from "./fontRegistry.js";

describe("preview font registry", () => {
  it("registers the editor families and variable aliases", () => {
    registeredPreviewFontFamilies();
    expect(GlobalFonts.has("Poppins")).toBe(true);
    expect(GlobalFonts.has("Inter Variable")).toBe(true);
    expect(GlobalFonts.has("Montserrat Variable")).toBe(true);
    expect(GlobalFonts.has("Outfit Variable")).toBe(true);
    expect(GlobalFonts.has("Anton")).toBe(true);
    expect(GlobalFonts.has("Bangers")).toBe(true);
    expect(GlobalFonts.has("Permanent Marker")).toBe(true);
    expect(GlobalFonts.has("Playfair Display Variable")).toBe(true);
    expect(GlobalFonts.has("Press Start 2P")).toBe(true);
    expect(GlobalFonts.has("Fira Code")).toBe(false);

    const poppins = GlobalFonts.families.find(({ family }) => family === "Poppins");
    expect(poppins?.styles.some(({ weight }) => weight === 400)).toBe(true);
    expect(poppins?.styles.some(({ weight }) => weight === 900)).toBe(false);
  });

  it("fails explicitly for a requested family that is not registered", () => {
    expect(previewFontDiagnostics(["Clypra Missing Font"])).toEqual([
      expect.objectContaining({
        code: "PREVIEW_FONT_NOT_REGISTERED",
        severity: "error",
      }),
    ]);
  });

});
