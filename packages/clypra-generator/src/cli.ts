#!/usr/bin/env node
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createCanvas as nodeCreateCanvas } from "@napi-rs/canvas";
import { buildAnimation, buildEffect, buildSticker, buildTemplate, renderStickerContactSheet, validateGeneratedAnimation, validateGeneratedSticker, validateStickerBatch, type AnimationGenerationInput, type BuiltStickerBundle, type EffectGenerationInput, type FontCatalogEntry, type GeneratorDiagnostic, type GeneratorValidationOptions, type StickerSpecInput } from "./index.js";
import { writeAnimationBundle, writeEffectBundle, writeStickerBatchBundle, writeStickerBundle, writeTemplateBundle } from "./delivery.js";
import { renderMotionFilmstrip, renderPreviewFrames } from "./preview.js";
import { formatDiagnostics, validateGeneratedEffect, validateGeneratedTemplate } from "./validation.js";

(globalThis as typeof globalThis & { __clypraCreateCanvas?: typeof nodeCreateCanvas }).__clypraCreateCanvas = nodeCreateCanvas;

type Command = "validate" | "bundle";
type Kind = "effect" | "template" | "text-animation" | "media-animation" | "sticker";

interface ParsedArgs {
  command: Command;
  inputPath: string;
  kind: Kind;
  fontCatalogPath?: string;
  outDir?: string;
  frames?: string[];
  force: boolean;
  json: boolean;
  allowAdminCategory: boolean;
  filmstrip: boolean;
}

export interface CliOutput {
  stdout(message: string): void;
  stderr(message: string): void;
}

const defaultOutput: CliOutput = {
  stdout: (message) => process.stdout.write(`${message}\n`),
  stderr: (message) => process.stderr.write(`${message}\n`),
};

function usage(): string {
  return [
    "Usage:",
    "  clypra-generator validate <input.json> --kind effect|template|text-animation|media-animation [--font-catalog <file>] [--allow-admin-category] [--json]",
    "  clypra-generator bundle <input.json> --kind effect|template|text-animation|media-animation --out <dir> [--font-catalog <file>] [--allow-admin-category] [--frames start,mid,end] [--filmstrip] [--force] [--json]",
  ].join("\n");
}

function usageError(message: string): Error {
  return new Error(`${message}\n\n${usage()}`);
}

function parseArgs(argv: string[]): ParsedArgs {
  const [command, inputPath, ...rest] = argv;
  if (command !== "validate" && command !== "bundle") throw usageError("Command must be validate or bundle");
  if (!inputPath || inputPath.startsWith("-")) throw usageError("An input JSON path is required");

  let kind: Kind | undefined;
  let fontCatalogPath: string | undefined;
  let outDir: string | undefined;
  let frames: string[] | undefined;
  let force = false;
  let json = false;
  let allowAdminCategory = false;
  let filmstrip = false;
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === "--kind") {
      const value = rest[++index];
      if (value !== "effect" && value !== "template" && value !== "text-animation" && value !== "media-animation" && value !== "sticker") throw usageError("--kind must be effect, template, text-animation, media-animation or sticker");
      kind = value;
    } else if (flag === "--font-catalog") {
      fontCatalogPath = rest[++index];
      if (!fontCatalogPath) throw usageError("--font-catalog requires a file path");
    } else if (flag === "--out") {
      outDir = rest[++index];
      if (!outDir) throw usageError("--out requires a directory path");
    } else if (flag === "--frames") {
      frames = (rest[++index] ?? "").split(",").map((frame) => frame.trim()).filter(Boolean);
      if (frames.join(",") !== "start,mid,end") throw usageError("--frames currently supports start,mid,end");
    } else if (flag === "--force") {
      force = true;
    } else if (flag === "--json") {
      json = true;
    } else if (flag === "--allow-admin-category") {
      allowAdminCategory = true;
    } else if (flag === "--filmstrip") {
      filmstrip = true;
    } else {
      throw usageError(`Unknown option: ${flag}`);
    }
  }
  if (!kind) throw usageError("--kind is required");
  if (command === "bundle" && !outDir) throw usageError("bundle requires --out <dir>");
  if (command === "validate" && (outDir || force || frames || filmstrip)) throw usageError("--out, --force, --frames, and --filmstrip are only valid for bundle");
  if (filmstrip && kind !== "template") throw usageError("--filmstrip is only valid for template bundles");
  return { command, inputPath, kind, fontCatalogPath, outDir, frames, force, json, allowAdminCategory, filmstrip };
}

function parseFontCatalog(value: unknown): FontCatalogEntry[] {
  if (Array.isArray(value)) return value.filter((family): family is string => typeof family === "string" && family.trim().length > 0).map((family) => ({ family }));
  if (value && typeof value === "object" && Array.isArray((value as { families?: unknown }).families)) {
    return (value as { families: unknown[] }).families.flatMap((entry) => {
      if (typeof entry === "string") return entry.trim() ? [{ family: entry }] : [];
      if (entry && typeof entry === "object" && typeof (entry as { family?: unknown }).family === "string") {
        const typed = entry as { family: string; weights?: unknown };
        const weights = Array.isArray(typed.weights) ? typed.weights.filter((weight): weight is number => typeof weight === "number" && Number.isFinite(weight)) : undefined;
        return [{ family: typed.family, ...(weights ? { weights } : {}) }];
      }
      return [];
    });
  }
  throw new Error("Font catalog must be a JSON array or an object with a families array");
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function ensureOutputDirectoryAvailable(path: string, force: boolean): Promise<void> {
  try {
    const entries = await readdir(path);
    if (entries.length > 0 && !force) throw new Error(`Output directory is not empty: ${path}; pass --force to overwrite it`);
  } catch (cause) {
    if (cause instanceof Error && (cause as NodeJS.ErrnoException).code === "ENOENT") return;
    throw cause;
  }
}

function frameTimes(kind: Kind, generated: any, frames: string[] | undefined): number[] | undefined {
  if (!frames) return undefined;
  const duration = kind === "template" ? generated.artifact.timing.duration : generated.scene.timeline.duration;
  const fps = kind === "template" ? generated.artifact.timing.fps : generated.scene.timeline.fps;
  const frameStep = 1 / fps;
  return frames.map((frame) => frame === "start" ? (kind === "template" ? frameStep : 0) : frame === "mid" ? duration / 2 : Math.max(0, duration - (kind === "template" ? frameStep * 2 : frameStep)));
}

function diagnostic(code: string, message: string, severity: GeneratorDiagnostic["severity"] = "error"): GeneratorDiagnostic {
  return { severity, code, message };
}

function emitResult(output: CliOutput, json: boolean, result: { ok: boolean; diagnostics: GeneratorDiagnostic[]; bundlePath?: string }): void {
  if (json) {
    output.stdout(JSON.stringify({
      ...result,
      diagnostics: result.diagnostics.map((item) => ({ ...item, path: item.path ?? "" })),
    }));
    return;
  }
  output.stdout(formatDiagnostics(result.diagnostics) || (result.ok ? "PASS" : "FAILED"));
  if (result.bundlePath) output.stdout(`Bundle: ${result.bundlePath}`);
}

export async function runCli(argv: string[], output: CliOutput = defaultOutput): Promise<number> {
  const jsonRequested = argv.includes("--json");
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    emitResult(output, jsonRequested, { ok: false, diagnostics: [diagnostic("USAGE", message)] });
    if (!jsonRequested) output.stderr(message);
    return 2;
  }

  try {
    const input = await readJson(resolve(args.inputPath));
    const catalog = args.fontCatalogPath ? parseFontCatalog(await readJson(resolve(args.fontCatalogPath))) : undefined;
    const options: GeneratorValidationOptions = {
      ...(catalog ? { fontCatalog: catalog, strictFontCatalog: true } : {}),
      allowAdminCategory: args.allowAdminCategory,
    };
    const diagnostics: GeneratorDiagnostic[] = [];
    let generated: any;
    let validation;
    try {
      if (args.kind === "effect") {
        const effectInput = input as EffectGenerationInput;
        generated = buildEffect(effectInput);
        validation = validateGeneratedEffect(effectInput, generated, options);
      } else if (args.kind === "template") {
        const templateInput = (input as { template?: unknown }).template ?? input;
        generated = buildTemplate(templateInput);
        validation = validateGeneratedTemplate(generated.artifact, options);
      } else if (args.kind === "sticker") {
        const rawStickers = Array.isArray(input)
          ? input
          : Array.isArray((input as { stickers?: unknown }).stickers)
            ? (input as { stickers: unknown[] }).stickers
            : null;
        if (rawStickers) {
          const items = rawStickers.map((item) => {
            const spec = item as StickerSpecInput;
            return { spec, bundle: buildSticker(spec) };
          });
          const batchReport = validateStickerBatch(items);
          generated = { batch: true, items, batchReport };
          validation = { ok: batchReport.ok, diagnostics: batchReport.diagnostics };
        } else {
          const stickerInput = ((input as { sticker?: unknown }).sticker ?? input) as StickerSpecInput;
          generated = buildSticker(stickerInput);
          const stickerDiags = validateGeneratedSticker(generated);
          validation = { ok: !stickerDiags.some((d) => d.severity === "error"), diagnostics: stickerDiags };
        }
      } else {
        const animationInput = ((input as { animation?: unknown }).animation ?? input) as AnimationGenerationInput;
        if (animationInput.kind !== args.kind) animationInput.kind = args.kind;
        generated = buildAnimation(animationInput);
        validation = validateGeneratedAnimation(generated.animation, options);
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      emitResult(output, args.json, { ok: false, diagnostics: [diagnostic("VALIDATION", message)] });
      return 1;
    }
    diagnostics.push(...validation.diagnostics);
    if (!validation.ok) {
      emitResult(output, args.json, { ok: false, diagnostics });
      return 1;
    }
    if (args.command === "validate") {
      emitResult(output, args.json, { ok: true, diagnostics });
      return 0;
    }

    const outDir = resolve(args.outDir!);
    await ensureOutputDirectoryAvailable(outDir, args.force);
    if (args.kind === "text-animation" || args.kind === "media-animation") {
      const result = await writeAnimationBundle(outDir, generated, { diagnostics });
      emitResult(output, args.json, { ok: true, diagnostics, bundlePath: result.reportPath });
      return 0;
    }
    if (args.kind === "sticker") {
      if ((generated as { batch?: boolean }).batch) {
        const batchData = generated as {
          items: Array<{ bundle: BuiltStickerBundle }>;
          batchReport: ReturnType<typeof validateStickerBatch>;
        };
        const bundles = batchData.items.map((i) => i.bundle);
        const contactSheet = await renderStickerContactSheet(bundles);
        diagnostics.push(...contactSheet.diagnostics);
        if (contactSheet.diagnostics.some((d) => d.severity === "error")) {
          emitResult(output, args.json, { ok: false, diagnostics });
          return 3;
        }
        const result = await writeStickerBatchBundle(
          outDir,
          bundles,
          batchData.batchReport,
          { contactSheetPng: contactSheet.png },
        );
        emitResult(output, args.json, { ok: true, diagnostics, bundlePath: result.reportPath });
        return 0;
      }
      const contactSheet = await renderStickerContactSheet([generated]);
      diagnostics.push(...contactSheet.diagnostics);
      if (contactSheet.diagnostics.some((d) => d.severity === "error")) {
        emitResult(output, args.json, { ok: false, diagnostics });
        return 3;
      }
      const result = await writeStickerBundle(outDir, generated, {
        diagnostics,
        contactSheetPng: contactSheet.png,
      });
      emitResult(output, args.json, { ok: true, diagnostics, bundlePath: result.reportPath });
      return 0;
    }
    const preview = renderPreviewFrames(generated, frameTimes(args.kind, generated, args.frames));
    diagnostics.push(...preview.diagnostics);
    if (preview.diagnostics.some((item) => item.severity === "error") || preview.frames.length === 0) {
      emitResult(output, args.json, { ok: false, diagnostics });
      return 3;
    }
    const catalogStatus = args.fontCatalogPath ? `checked (${catalog!.length} families)` : "not checked";
    const motionFilmstrip = args.filmstrip && args.kind === "template" ? renderMotionFilmstrip(generated) : undefined;
    if (motionFilmstrip) {
      diagnostics.push(...motionFilmstrip.diagnostics);
      if (motionFilmstrip.diagnostics.some((item) => item.severity === "error") || motionFilmstrip.frames.length === 0) {
        emitResult(output, args.json, { ok: false, diagnostics });
        return 3;
      }
    }
    const result = args.kind === "effect"
      ? await writeEffectBundle(outDir, generated, preview, { fontCatalogStatus: catalogStatus, diagnostics })
      : await writeTemplateBundle(outDir, generated, preview, { fontCatalogStatus: catalogStatus, diagnostics, filmstrip: motionFilmstrip });
    emitResult(output, args.json, { ok: true, diagnostics, bundlePath: result.reportPath });
    return 0;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    emitResult(output, args.json, { ok: false, diagnostics: [diagnostic("IO", message)] });
    return 2;
  }
}

if (process.argv[1]?.endsWith("cli.js")) {
  runCli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
