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
  "Inter-Regular.ttf",
  "Inter-Bold.ttf",
  "Montserrat-Regular.ttf",
  "Montserrat-Bold.ttf",
  "Montserrat-Black.ttf",
  "Outfit-Regular.ttf",
  "Outfit-Bold.ttf",
  "Outfit-Black.ttf",
  "Poppins-Regular.ttf",
] as const;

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
  }

  for (const [alias, family] of Object.entries(aliases)) {
    if (GlobalFonts.has(family)) GlobalFonts.setAlias(family, alias);
  }

  loadedDirectory = directory;
  return registered;
}

export interface PreviewFontRequest { family: string; weight?: number }

export function previewFontDiagnostics(requests: Iterable<string | PreviewFontRequest>): GeneratorDiagnostic[] {
  registerPreviewFonts();
  const diagnostics: GeneratorDiagnostic[] = [];
  const seen = new Set<string>();
  for (const request of requests) {
    const family = typeof request === "string" ? request : request.family;
    const key = family.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (!GlobalFonts.has(family)) {
      diagnostics.push({
        severity: "error",
        code: "PREVIEW_FONT_NOT_REGISTERED",
        message: `Preview font family is not registered: ${family}. Add an approved font file or set CLYPRA_PREVIEW_FONT_DIR.`,
        path: "fontFamily",
      });
      continue;
    }
    // The editor ships variable faces, while the generator may use a static
    // preview face. Exact weight availability is enforced by the strict
    // editor catalog validator; preview loading only hard-fails on a missing
    // family so a valid variable weight can still render with the nearest
    // local preview face.
  }
  return diagnostics;
}

export function registeredPreviewFontFamilies(): string[] {
  registerPreviewFonts();
  return GlobalFonts.families.map(({ family }) => family);
}
