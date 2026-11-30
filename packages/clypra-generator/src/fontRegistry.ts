import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalFonts } from "@napi-rs/canvas";
import type { GeneratorDiagnostic } from "./types.js";

function moduleDirectory(): string | undefined {
  // tsup emits both ESM and CJS. CJS has __dirname but no usable import.meta.url.
  const cjsDirectory = Function("return typeof __dirname === 'string' ? __dirname : undefined")() as string | undefined;
  if (cjsDirectory && isAbsolute(cjsDirectory)) return cjsDirectory;
  try {
    return dirname(fileURLToPath(import.meta.url));
  } catch {
    return undefined;
  }
}

const bundledFontDirectory = moduleDirectory() ? resolve(moduleDirectory()!, "../fonts") : undefined;

const bundledFonts = [
  "FiraCode-Regular.ttf",
  "FiraCode-Bold.ttf",
  "Inter-Regular.ttf",
  "Inter-Bold.ttf",
  "Montserrat-Regular.ttf",
  "Montserrat-Bold.ttf",
  "Montserrat-Black.ttf",
  "Outfit-Regular.ttf",
  "Outfit-Bold.ttf",
  "Outfit-Black.ttf",
  "Poppins-Regular.ttf",
  "Poppins-Bold.ttf",
  "Poppins-Black.ttf",
] as const;

// Some bundled files use a display-name family (for example, Poppins Black)
// instead of the family name used by the artifact contract. Register those
// files a second time under the canonical family so a requested numeric weight
// does not silently fall back to the nearest face.
const canonicalFamilyByFile: Partial<Record<(typeof bundledFonts)[number], string>> = {
  "Poppins-Black.ttf": "Poppins",
};

const aliases: Record<string, string> = {
  "Inter Variable": "Inter",
  "Montserrat Variable": "Montserrat",
  "Outfit Variable": "Outfit",
};

let loadedDirectory: string | undefined;

/** Register the approved preview font set once for the current process. */
export function registerPreviewFonts(fontDirectory?: string): string[] {
  const requestedDirectory = fontDirectory || process.env.CLYPRA_PREVIEW_FONT_DIR;
  const candidates = requestedDirectory
    ? [requestedDirectory]
    : [
        ...(bundledFontDirectory ? [bundledFontDirectory] : []),
        resolve(process.cwd(), "fonts"),
        resolve(process.cwd(), "packages/clypra-generator/fonts"),
      ];
  const directory = resolve(candidates.find((candidate) => bundledFonts.some((file) => existsSync(join(candidate, file)))) ?? candidates[0]!);
  if (loadedDirectory === directory) return [];

  const registered: string[] = [];
  for (const file of bundledFonts) {
    const path = join(directory, file);
    if (!existsSync(path)) continue;
    if (GlobalFonts.registerFromPath(path)) registered.push(path);
    const canonicalFamily = canonicalFamilyByFile[file];
    if (canonicalFamily) GlobalFonts.registerFromPath(path, canonicalFamily);
  }

  for (const [alias, family] of Object.entries(aliases)) {
    if (GlobalFonts.has(family)) GlobalFonts.setAlias(family, alias);
  }

  loadedDirectory = directory;
  return registered;
}

export function previewFontDiagnostics(families: Iterable<string>): GeneratorDiagnostic[] {
  registerPreviewFonts();
  const diagnostics: GeneratorDiagnostic[] = [];
  for (const family of new Set(families)) {
    if (GlobalFonts.has(family)) continue;
    diagnostics.push({
      severity: "error",
      code: "PREVIEW_FONT_NOT_REGISTERED",
      message: `Preview font family is not registered: ${family}. Add an approved font file or set CLYPRA_PREVIEW_FONT_DIR.`,
      path: "fontFamily",
    });
  }
  return diagnostics;
}

export function registeredPreviewFontFamilies(): string[] {
  registerPreviewFonts();
  return GlobalFonts.families.map(({ family }) => family);
}
