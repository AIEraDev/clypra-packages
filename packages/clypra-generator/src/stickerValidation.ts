import { createHash } from "node:crypto";
import type { BuiltStickerBundle, StickerCategory, StickerSpecInput } from "./sticker.js";
import type { GeneratorDiagnostic } from "./types.js";

const VALID_CATEGORIES = new Set<StickerCategory>([
  "reaction",
  "emoji",
  "social",
  "arrow",
  "shape",
  "frame",
  "callout",
  "celebration",
  "nature",
  "object",
  "misc",
]);

const ALLOWED_SPDX = new Set([
  "CC0-1.0",
  "CC-BY-4.0",
  "Apache-2.0",
  "MIT",
  "LicenseRef-Clypra-Original",
  "LicenseRef-Contributor-Grant",
]);

/** Probe 0a verified Lottie allowlist for stickerRasterizer.worker.ts */
export const ALLOWED_LOTTIE_LAYER_TYPES = new Set([0, 4]);
export const ALLOWED_LOTTIE_SHAPE_TYPES = new Set([
  "sh",
  "rc",
  "el",
  "sr",
  "fl",
  "st",
  "tm",
  "gf",
  "gs",
  "gr",
  "tr",
]);

const MAX_LOTTIE_BYTES = 307_200;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
const TAG_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const THIRD_PARTY_AUTHOR_PATTERN = /(noto|kenney|google llc|google noto|giphy|lottiefiles)/i;

function scanLottie(
  node: unknown,
  found = { expressions: 0, remoteUrls: 0 },
): { expressions: number; remoteUrls: number } {
  if (Array.isArray(node)) {
    for (const item of node) scanLottie(item, found);
  } else if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    if (typeof obj.x === "string" && obj.x.trim() !== "" && "k" in obj) {
      found.expressions += 1;
    }
    for (const value of Object.values(obj)) {
      scanLottie(value, found);
    }
  } else if (typeof node === "string" && /^https?:\/\//i.test(node)) {
    found.remoteUrls += 1;
  }
  return found;
}

function scanShapesAllowlist(
  shapes: unknown,
  pathPrefix: string,
  diagnostics: GeneratorDiagnostic[],
): void {
  if (!Array.isArray(shapes)) return;
  for (let i = 0; i < shapes.length; i++) {
    const sh = shapes[i];
    if (!sh || typeof sh !== "object") continue;
    const obj = sh as Record<string, unknown>;
    const ty = obj.ty;
    if (typeof ty !== "string" || !ALLOWED_LOTTIE_SHAPE_TYPES.has(ty)) {
      diagnostics.push({
        severity: "error",
        code: "STICKER_UNSUPPORTED_SHAPE",
        message: `Shape type "${String(ty)}" is outside the Probe 0a worker allowlist`,
        path: `${pathPrefix}[${i}].ty`,
      });
    }
    if (Array.isArray(obj.it)) {
      scanShapesAllowlist(obj.it, `${pathPrefix}[${i}].it`, diagnostics);
    }
  }
}

function checkLoopSeam(
  ks: unknown,
  layerName: string,
  diagnostics: GeneratorDiagnostic[],
): void {
  if (!ks || typeof ks !== "object") return;
  for (const [propName, prop] of Object.entries(ks as Record<string, unknown>)) {
    if (!prop || typeof prop !== "object") continue;
    const p = prop as { a?: number; k?: unknown };
    if (p.a !== 1 || !Array.isArray(p.k) || p.k.length < 2) continue;
    const first = (p.k[0] as { s?: unknown })?.s;
    const last = (p.k[p.k.length - 1] as { s?: unknown })?.s;
    if (Array.isArray(first) && Array.isArray(last) && first.length === last.length) {
      const maxDiff = first.reduce(
        (acc, val, idx) => Math.max(acc, Math.abs(Number(val) - Number(last[idx]))),
        0,
      );
      if (maxDiff > 1.5) {
        diagnostics.push({
          severity: "warning",
          code: "STICKER_LOOP_SEAM",
          message: `Layer "${layerName}" property "${propName}" start/end keyframes differ by ${maxDiff.toFixed(2)} on a looping sticker`,
          path: `lottie.layers.${layerName}.ks.${propName}`,
        });
      }
    }
  }
}

function checkSafeMargin(
  ks: unknown,
  width: number,
  height: number,
  layerName: string,
  diagnostics: GeneratorDiagnostic[],
): void {
  if (!ks || typeof ks !== "object") return;
  const p = (ks as { p?: { a?: number; k?: unknown } }).p;
  if (!p) return;
  const marginX = width * 0.04;
  const marginY = height * 0.04;
  const points: Array<[number, number]> = [];
  if (p.a === 0 && Array.isArray(p.k) && p.k.length >= 2) {
    points.push([Number(p.k[0]), Number(p.k[1])]);
  } else if (p.a === 1 && Array.isArray(p.k)) {
    for (const kf of p.k) {
      const s = (kf as { s?: unknown })?.s;
      if (Array.isArray(s) && s.length >= 2) {
        points.push([Number(s[0]), Number(s[1])]);
      }
    }
  }
  for (const [x, y] of points) {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < marginX ||
      x > width - marginX ||
      y < marginY ||
      y > height - marginY
    ) {
      diagnostics.push({
        severity: "warning",
        code: "STICKER_SAFE_MARGIN",
        message: `Layer "${layerName}" position (${x}, ${y}) falls outside 4% safe margin on ${width}x${height} canvas`,
        path: `lottie.layers.${layerName}.ks.p`,
      });
      break;
    }
  }
}

/**
 * Validate a built sticker bundle against clypra-api schema v1, content
 * security rules (300 KiB cap, no expressions, no remote URLs), Probe 0a
 * worker allowlist, design checks, and license integrity rules.
 */
export function validateGeneratedSticker(
  bundle: BuiltStickerBundle,
): GeneratorDiagnostic[] {
  const diagnostics: GeneratorDiagnostic[] = [];
  const { manifest, lottie, lottieBytes, thumbnailBytes } = bundle;

  const pushError = (code: string, message: string, path: string) => {
    diagnostics.push({ severity: "error", code, message, path });
  };
  const pushWarn = (code: string, message: string, path: string) => {
    diagnostics.push({ severity: "warning", code, message, path });
  };

  if (!ID_PATTERN.test(manifest.id)) {
    pushError(
      "STICKER_INVALID_ID",
      `Sticker id "${manifest.id}" must match ${ID_PATTERN.source}`,
      "id",
    );
  }
  if (!VALID_CATEGORIES.has(manifest.category)) {
    pushError(
      "STICKER_INVALID_CATEGORY",
      `Unsupported sticker category "${manifest.category}"`,
      "category",
    );
  }
  if (
    manifest.tags.length < 1 ||
    manifest.tags.length > 12 ||
    new Set(manifest.tags).size !== manifest.tags.length ||
    manifest.tags.some((t) => !TAG_PATTERN.test(t))
  ) {
    pushError(
      "STICKER_INVALID_TAGS",
      "Tags must contain 1–12 unique lowercase slug strings",
      "tags",
    );
  }

  if (lottieBytes.length > MAX_LOTTIE_BYTES) {
    pushError(
      "STICKER_SIZE_EXCEEDED",
      `Lottie payload (${lottieBytes.length} bytes) exceeds 300 KiB cap`,
      "files.primary.bytes",
    );
  }
  if (thumbnailBytes.length === 0) {
    pushError("STICKER_EMPTY_THUMBNAIL", "Thumbnail SVG is empty", "files.thumbnail");
  }

  // SHA-256 content integrity
  const actualPrimarySha = createHash("sha256").update(lottieBytes).digest("hex");
  if (manifest.files.primary.sha256 !== actualPrimarySha) {
    pushError(
      "STICKER_HASH_MISMATCH",
      `Primary sha256 mismatch: manifest=${manifest.files.primary.sha256}, actual=${actualPrimarySha}`,
      "files.primary.sha256",
    );
  }
  const actualThumbSha = createHash("sha256").update(thumbnailBytes).digest("hex");
  if (manifest.files.thumbnail.sha256 !== actualThumbSha) {
    pushError(
      "STICKER_THUMB_HASH_MISMATCH",
      `Thumbnail sha256 mismatch: manifest=${manifest.files.thumbnail.sha256}, actual=${actualThumbSha}`,
      "files.thumbnail.sha256",
    );
  }

  const { width, height } = manifest.dimensions;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 16 ||
    width > 2048 ||
    height < 16 ||
    height > 2048
  ) {
    pushError(
      "STICKER_INVALID_DIMENSIONS",
      `Dimensions ${width}x${height} must be integers between 16 and 2048`,
      "dimensions",
    );
  }

  for (const requiredKey of ["v", "fr", "ip", "op", "w", "h", "layers"]) {
    if (!(requiredKey in lottie)) {
      pushError(
        "STICKER_LOTTIE_HEADER_MISSING",
        `Lottie JSON is missing required field "${requiredKey}"`,
        `lottie.${requiredKey}`,
      );
    }
  }

  const scan = scanLottie(lottie);
  if (scan.expressions > 0) {
    pushError(
      "STICKER_EXPRESSIONS_FORBIDDEN",
      `Lottie contains ${scan.expressions} expression(s); expressions are forbidden`,
      "lottie",
    );
  }
  if (scan.remoteUrls > 0) {
    pushError(
      "STICKER_REMOTE_URLS_FORBIDDEN",
      `Lottie contains ${scan.remoteUrls} remote URL(s); assets must be embedded`,
      "lottie",
    );
  }

  // Probe 0a allowlist + layer timing + loop seam checks
  const layers = Array.isArray(lottie.layers) ? lottie.layers : [];
  if (layers.length === 0) {
    pushError("STICKER_NO_LAYERS", "Lottie must contain at least 1 layer", "lottie.layers");
  }
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i] as Record<string, unknown>;
    const ty = layer.ty;
    if (typeof ty !== "number" || !ALLOWED_LOTTIE_LAYER_TYPES.has(ty)) {
      pushError(
        "STICKER_UNSUPPORTED_LAYER",
        `Layer type "${String(ty)}" is outside the Probe 0a worker allowlist`,
        `lottie.layers[${i}].ty`,
      );
    }
    if (typeof layer.ip !== "number" || typeof layer.op !== "number" || typeof layer.st !== "number") {
      pushError(
        "STICKER_MISSING_LAYER_TIMING",
        `Layer ${i} must define numeric ip, op, and st bounds for lottie-web`,
        `lottie.layers[${i}]`,
      );
    }
    scanShapesAllowlist(layer.shapes, `lottie.layers[${i}].shapes`, diagnostics);
    checkSafeMargin(layer.ks, width, height, String(layer.nm ?? i), diagnostics);
    if (manifest.animation.loop) {
      checkLoopSeam(layer.ks, String(layer.nm ?? i), diagnostics);
    }
  }

  // Thumbnail 64px legibility & transparent background check
  const thumbText = new TextDecoder("utf8").decode(thumbnailBytes);
  if (!/<(path|circle|ellipse|rect|polygon|polyline|line)\b/i.test(thumbText)) {
    pushError(
      "STICKER_THUMBNAIL_BLANK",
      "Thumbnail SVG has no drawable geometry primitives",
      "files.thumbnail",
    );
  }
  if (/<rect[^>]*width=["']100%["'][^>]*height=["']100%["']/i.test(thumbText)) {
    pushWarn(
      "STICKER_OPAQUE_BACKDROP",
      "Thumbnail SVG appears to contain a full-canvas backdrop rect; stickers should have a transparent background",
      "files.thumbnail",
    );
  }

  const expectedPrimaryKey = `stickers/${manifest.id}/${manifest.files.primary.sha256}.json`;
  if (manifest.files.primary.r2Key !== expectedPrimaryKey) {
    pushError(
      "STICKER_R2_KEY_MISMATCH",
      `Primary r2Key must be "${expectedPrimaryKey}"`,
      "files.primary.r2Key",
    );
  }

  if (!ALLOWED_SPDX.has(manifest.license.spdx)) {
    pushError(
      "STICKER_LICENSE_BLOCKED",
      `License "${manifest.license.spdx}" is not allowed`,
      "license.spdx",
    );
  }

  if (
    manifest.license.spdx !== "LicenseRef-Clypra-Original" &&
    manifest.license.spdx !== "LicenseRef-Contributor-Grant" &&
    !manifest.license.sourceUrl
  ) {
    pushError(
      "STICKER_MISSING_SOURCE_URL",
      `License "${manifest.license.spdx}" requires license.sourceUrl`,
      "license.sourceUrl",
    );
  }

  if (
    manifest.license.spdx === "CC-BY-4.0" &&
    (!manifest.license.attributionRequired || !manifest.license.attributionText)
  ) {
    pushError(
      "STICKER_MISSING_ATTRIBUTION",
      "CC-BY-4.0 requires attributionRequired=true and attributionText",
      "license.attributionText",
    );
  }

  if (
    manifest.provenance.origin === "original" &&
    THIRD_PARTY_AUTHOR_PATTERN.test(manifest.license.author)
  ) {
    pushError(
      "STICKER_MISATTRIBUTED_ORIGINAL",
      `Original sticker must not claim third-party author "${manifest.license.author}"`,
      "license.author",
    );
  }

  if (
    manifest.status === "published" &&
    (!manifest.license.verifiedBy || !manifest.license.verifiedAt)
  ) {
    pushError(
      "STICKER_UNVERIFIED_PUBLISH",
      "Published stickers require license.verifiedBy and license.verifiedAt",
      "license",
    );
  }

  return diagnostics;
}

export interface StickerBatchReport {
  ok: boolean;
  count: number;
  uniqueIds: number;
  uniqueHashes: number;
  nearDuplicates: Array<{ a: string; b: string; fingerprint: string }>;
  diagnostics: GeneratorDiagnostic[];
}

function structuralFingerprint(spec: StickerSpecInput): string {
  const shapes = (spec.parts ?? [])
    .map((p) => `${p.shape.kind}:${p.motion?.type ?? "static"}`)
    .sort()
    .join(",");
  return `${spec.category}|${shapes}`;
}

/**
 * Validate a batch of sticker bundles for unique IDs, unique primary hashes,
 * near-duplicate geometry+motion specs, and per-item validation rules.
 */
export function validateStickerBatch(
  items: Array<{ spec: StickerSpecInput; bundle: BuiltStickerBundle }>,
): StickerBatchReport {
  const diagnostics: GeneratorDiagnostic[] = [];
  const seenIds = new Set<string>();
  const seenHashes = new Set<string>();
  const fingerprints = new Map<string, string>();
  const nearDuplicates: Array<{ a: string; b: string; fingerprint: string }> = [];

  for (const { spec, bundle } of items) {
    diagnostics.push(...validateGeneratedSticker(bundle));
    const { id } = bundle.manifest;
    const hash = bundle.manifest.files.primary.sha256;

    if (seenIds.has(id)) {
      diagnostics.push({
        severity: "error",
        code: "STICKER_DUPLICATE_ID",
        message: `Duplicate sticker id "${id}" in batch`,
        path: `batch.${id}.id`,
      });
    }
    seenIds.add(id);

    if (seenHashes.has(hash)) {
      diagnostics.push({
        severity: "error",
        code: "STICKER_DUPLICATE_HASH",
        message: `Duplicate Lottie content hash ${hash} for "${id}"`,
        path: `batch.${id}.sha256`,
      });
    }
    seenHashes.add(hash);

    const fp = structuralFingerprint(spec);
    const existing = fingerprints.get(fp);
    if (existing) {
      nearDuplicates.push({ a: existing, b: id, fingerprint: fp });
      diagnostics.push({
        severity: "warning",
        code: "STICKER_NEAR_DUPLICATE",
        message: `"${id}" shares structural fingerprint (${fp}) with "${existing}"`,
        path: `batch.${id}`,
      });
    } else {
      fingerprints.set(fp, id);
    }
  }

  return {
    ok: !diagnostics.some((d) => d.severity === "error"),
    count: items.length,
    uniqueIds: seenIds.size,
    uniqueHashes: seenHashes.size,
    nearDuplicates,
    diagnostics,
  };
}
