import { createHash } from "node:crypto";

export type StickerCategory =
  | "reaction"
  | "emoji"
  | "social"
  | "arrow"
  | "shape"
  | "frame"
  | "callout"
  | "celebration"
  | "nature"
  | "object"
  | "misc";

export type StickerMotionType =
  | "pulse"
  | "wobble"
  | "pop-in"
  | "orbit"
  | "bounce"
  | "shake"
  | "sparkle-twinkle"
  | "draw-on"
  | "float"
  | "spin";

export interface StickerMotionSpec {
  type: StickerMotionType;
  amplitude?: number;
  phaseOffset?: number;
  cycles?: number;
}

export interface StickerPathData {
  vertices: Array<[number, number]>;
  inTangents?: Array<[number, number]>;
  outTangents?: Array<[number, number]>;
  closed?: boolean;
}

export type StickerShapeSpec =
  | {
      kind: "ellipse";
      cx?: number;
      cy?: number;
      width: number;
      height: number;
    }
  | {
      kind: "rect";
      cx?: number;
      cy?: number;
      width: number;
      height: number;
      roundness?: number;
    }
  | {
      kind: "star";
      cx?: number;
      cy?: number;
      points: number;
      outerRadius: number;
      innerRadius: number;
      rotation?: number;
    }
  | {
      kind: "polygon";
      cx?: number;
      cy?: number;
      sides: number;
      radius: number;
      rotation?: number;
    }
  | {
      kind: "path";
      data: StickerPathData;
    };

export interface StickerPartSpec {
  name: string;
  shape: StickerShapeSpec;
  fill?: string;
  fillOpacity?: number;
  stroke?: {
    color: string;
    width: number;
    opacity?: number;
    lineCap?: "butt" | "round" | "square";
    lineJoin?: "miter" | "round" | "bevel";
  };
  position?: [number, number];
  anchor?: [number, number];
  scale?: [number, number];
  rotation?: number;
  opacity?: number;
  motion?: StickerMotionSpec;
}

export interface StickerSpecInput {
  id: string;
  name: string;
  category: StickerCategory;
  tags: string[];
  canvas?: {
    width?: number;
    height?: number;
    fps?: number;
    durationMs?: number;
    loop?: boolean;
  };
  parts?: StickerPartSpec[];
  rawLottie?: Record<string, unknown>;
  thumbnailSvg: string;
  license?: {
    spdx?:
      | "CC0-1.0"
      | "CC-BY-4.0"
      | "CC-BY-SA-4.0"
      | "Apache-2.0"
      | "MIT"
      | "LicenseRef-Clypra-Original"
      | "LicenseRef-Contributor-Grant";
    author?: string;
    sourceUrl?: string;
    attributionRequired?: boolean;
    attributionText?: string;
    modified?: boolean;
    verifiedBy?: string;
    verifiedAt?: string;
  };
  provenance?: {
    origin?: "upstream" | "original" | "contributor";
    uploadedVia?: "studio" | "pr" | "manual" | "import-script";
    submissionId?: string;
    upstreamId?: string;
  };
  status?: "draft" | "review" | "published" | "deprecated";
  version?: number;
  minAppVersion?: string;
  timestamp?: string;
}

export interface StickerManifestFileRef {
  r2Key: string;
  sha256: string;
  bytes: number;
  mime: "application/json" | "image/webp" | "image/png" | "image/svg+xml";
}

export interface StickerManifestV1 {
  schemaVersion: 1;
  id: string;
  name: string;
  category: StickerCategory;
  tags: string[];
  kind: "lottie";
  animated: true;
  files: {
    primary: StickerManifestFileRef;
    thumbnail: StickerManifestFileRef;
  };
  dimensions: {
    width: number;
    height: number;
  };
  animation: {
    durationMs: number;
    fps: number;
    loop: boolean;
    lottie: {
      layerCount: number;
      hasExpressions: false;
    };
  };
  license: {
    spdx: string;
    author: string;
    sourceUrl?: string;
    attributionRequired: boolean;
    attributionText?: string;
    modified: boolean;
    verifiedBy?: string;
    verifiedAt?: string;
  };
  provenance: {
    origin: "upstream" | "original" | "contributor";
    uploadedVia: "studio" | "pr" | "manual" | "import-script";
    submissionId?: string;
    upstreamId?: string;
  };
  status: "draft" | "review" | "published" | "deprecated";
  version: number;
  minAppVersion?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BuiltStickerBundle {
  manifest: StickerManifestV1;
  lottie: Record<string, unknown>;
  lottieBytes: Buffer;
  thumbnailBytes: Buffer;
}

function hexToRgba01(hex: string): [number, number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    return [
      Number(r.toFixed(4)),
      Number(g.toFixed(4)),
      Number(b.toFixed(4)),
      1,
    ];
  }
  if (clean.length === 8) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    const a = Number.parseInt(clean.slice(6, 8), 16) / 255;
    return [
      Number(r.toFixed(4)),
      Number(g.toFixed(4)),
      Number(b.toFixed(4)),
      Number(a.toFixed(4)),
    ];
  }
  return [1, 1, 1, 1];
}

function keyframeScalar(t: number, val: number, hold = false) {
  return {
    t,
    s: [val],
    ...(hold
      ? { h: 1 }
      : {
          i: { x: [0.42], y: [1] },
          o: { x: [0.58], y: [0] },
        }),
  };
}

function keyframeVec2(t: number, x: number, y: number) {
  return {
    t,
    s: [x, y, 0],
    i: { x: 0.42, y: 1 },
    o: { x: 0.58, y: 0 },
  };
}

function keyframeScale(t: number, sx: number, sy: number) {
  return {
    t,
    s: [sx, sy, 100],
    i: { x: [0.42, 0.42, 0.42], y: [1, 1, 1] },
    o: { x: [0.58, 0.58, 0.58], y: [0, 0, 0] },
  };
}

function buildShapeItem(shape: StickerShapeSpec): Record<string, unknown> {
  if (shape.kind === "ellipse") {
    return {
      ty: "el",
      d: 1,
      p: { a: 0, k: [shape.cx ?? 0, shape.cy ?? 0] },
      s: { a: 0, k: [shape.width, shape.height] },
      nm: "Ellipse",
    };
  }
  if (shape.kind === "rect") {
    return {
      ty: "rc",
      d: 1,
      p: { a: 0, k: [shape.cx ?? 0, shape.cy ?? 0] },
      s: { a: 0, k: [shape.width, shape.height] },
      r: { a: 0, k: shape.roundness ?? 0 },
      nm: "Rectangle",
    };
  }
  if (shape.kind === "star") {
    return {
      ty: "sr",
      sy: 1,
      d: 1,
      pt: { a: 0, k: shape.points },
      p: { a: 0, k: [shape.cx ?? 0, shape.cy ?? 0] },
      r: { a: 0, k: shape.rotation ?? 0 },
      ir: { a: 0, k: shape.innerRadius },
      is: { a: 0, k: 0 },
      or: { a: 0, k: shape.outerRadius },
      os: { a: 0, k: 0 },
      nm: "Star",
    };
  }
  if (shape.kind === "polygon") {
    return {
      ty: "sr",
      sy: 2,
      d: 1,
      pt: { a: 0, k: shape.sides },
      p: { a: 0, k: [shape.cx ?? 0, shape.cy ?? 0] },
      r: { a: 0, k: shape.rotation ?? 0 },
      or: { a: 0, k: shape.radius },
      os: { a: 0, k: 0 },
      nm: "Polygon",
    };
  }
  const n = shape.data.vertices.length;
  const zeroTangents = () => Array.from({ length: n }, () => [0, 0]);
  return {
    ty: "sh",
    d: 1,
    ks: {
      a: 0,
      k: {
        i: shape.data.inTangents ?? zeroTangents(),
        o: shape.data.outTangents ?? zeroTangents(),
        v: shape.data.vertices,
        c: shape.data.closed ?? true,
      },
    },
    nm: "Path",
  };
}

function buildMotionTransformAndModifiers(
  part: StickerPartSpec,
  totalFrames: number,
  defaultCenter: [number, number],
): {
  ks: Record<string, unknown>;
  extraItems: Array<Record<string, unknown>>;
} {
  const [px, py] = part.position ?? defaultCenter;
  const [ax, ay] = part.anchor ?? [0, 0];
  const [sx, sy] = part.scale ?? [100, 100];
  const rot = part.rotation ?? 0;
  const op = part.opacity ?? 100;

  let pProp: Record<string, unknown> = { a: 0, k: [px, py, 0] };
  let sProp: Record<string, unknown> = { a: 0, k: [sx, sy, 100] };
  let rProp: Record<string, unknown> = { a: 0, k: rot };
  let oProp: Record<string, unknown> = { a: 0, k: op };
  const extraItems: Array<Record<string, unknown>> = [];

  const motion = part.motion;
  if (motion) {
    const amp = motion.amplitude ?? 1;
    const phase = Math.max(0, Math.min(0.9, motion.phaseOffset ?? 0));
    const offsetFrames = Math.round(phase * totalFrames);
    const t0 = 0;
    const tQuarter = Math.max(1, Math.round(totalFrames * 0.25));
    const tMid = Math.max(2, Math.round(totalFrames * 0.5));
    const tThreeQ = Math.max(3, Math.round(totalFrames * 0.75));
    const tEnd = totalFrames;

    switch (motion.type) {
      case "pulse": {
        const peak = 1 + 0.14 * amp;
        const p0 = (t0 + offsetFrames) % totalFrames;
        const pMid = (tMid + offsetFrames) % totalFrames;
        const keyframes = [
          keyframeScale(t0, sx, sy),
          keyframeScale(
            p0 === 0 ? tMid : p0,
            p0 === 0 ? sx * peak : sx,
            p0 === 0 ? sy * peak : sy,
          ),
          ...(p0 !== 0
            ? [keyframeScale(pMid, sx * peak, sy * peak)]
            : []),
          keyframeScale(tEnd, sx, sy),
        ].sort((a, b) => a.t - b.t);
        sProp = { a: 1, k: keyframes };
        break;
      }
      case "pop-in": {
        const over = 1 + 0.18 * amp;
        sProp = {
          a: 1,
          k: [
            keyframeScale(t0, sx * 0.72, sy * 0.72),
            keyframeScale(Math.round(totalFrames * 0.22), sx * over, sy * over),
            keyframeScale(Math.round(totalFrames * 0.4), sx, sy),
            keyframeScale(Math.round(totalFrames * 0.85), sx, sy),
            keyframeScale(tEnd, sx * 0.72, sy * 0.72),
          ],
        };
        break;
      }
      case "wobble": {
        const deg = 10 * amp;
        rProp = {
          a: 1,
          k: [
            keyframeScalar(t0, rot),
            keyframeScalar(tQuarter, rot + deg),
            keyframeScalar(tMid, rot),
            keyframeScalar(tThreeQ, rot - deg),
            keyframeScalar(tEnd, rot),
          ],
        };
        break;
      }
      case "shake": {
        const deg = 8 * amp;
        const f1 = Math.round(totalFrames * 0.12);
        const f2 = Math.round(totalFrames * 0.24);
        const f3 = Math.round(totalFrames * 0.36);
        const f4 = Math.round(totalFrames * 0.48);
        rProp = {
          a: 1,
          k: [
            keyframeScalar(t0, rot),
            keyframeScalar(f1, rot - deg),
            keyframeScalar(f2, rot + deg),
            keyframeScalar(f3, rot - deg * 0.6),
            keyframeScalar(f4, rot),
            keyframeScalar(tEnd, rot),
          ],
        };
        break;
      }
      case "bounce": {
        const dy = 22 * amp;
        pProp = {
          a: 1,
          k: [
            keyframeVec2(t0, px, py),
            keyframeVec2(tMid, px, py - dy),
            keyframeVec2(tEnd, px, py),
          ],
        };
        break;
      }
      case "float": {
        const dy = 14 * amp;
        const dx = 6 * amp;
        pProp = {
          a: 1,
          k: [
            keyframeVec2(t0, px, py),
            keyframeVec2(tQuarter, px + dx, py - dy),
            keyframeVec2(tMid, px, py - dy * 1.2),
            keyframeVec2(tThreeQ, px - dx, py - dy * 0.4),
            keyframeVec2(tEnd, px, py),
          ],
        };
        break;
      }
      case "orbit": {
        const rad = 18 * amp;
        pProp = {
          a: 1,
          k: [
            keyframeVec2(t0, px + rad, py),
            keyframeVec2(tQuarter, px, py + rad),
            keyframeVec2(tMid, px - rad, py),
            keyframeVec2(tThreeQ, px, py - rad),
            keyframeVec2(tEnd, px + rad, py),
          ],
        };
        break;
      }
      case "spin": {
        const cycles = motion.cycles ?? 1;
        rProp = {
          a: 1,
          k: [
            keyframeScalar(t0, rot),
            keyframeScalar(tEnd, rot + 360 * cycles),
          ],
        };
        break;
      }
      case "sparkle-twinkle": {
        const peak = 1 + 0.25 * amp;
        const lowOp = Math.max(25, op * 0.35);
        sProp = {
          a: 1,
          k: [
            keyframeScale(t0, sx * 0.85, sy * 0.85),
            keyframeScale(tMid, sx * peak, sy * peak),
            keyframeScale(tEnd, sx * 0.85, sy * 0.85),
          ],
        };
        oProp = {
          a: 1,
          k: [
            keyframeScalar(t0, lowOp),
            keyframeScalar(tMid, op),
            keyframeScalar(tEnd, lowOp),
          ],
        };
        break;
      }
      case "draw-on": {
        extraItems.push({
          ty: "tm",
          s: { a: 0, k: 0 },
          e: {
            a: 1,
            k: [
              keyframeScalar(t0, 15),
              keyframeScalar(Math.round(totalFrames * 0.45), 100),
              keyframeScalar(Math.round(totalFrames * 0.85), 100),
              keyframeScalar(tEnd, 15),
            ],
          },
          o: { a: 0, k: 0 },
          m: 1,
          nm: "Trim Paths",
        });
        break;
      }
    }
  }

  return {
    ks: {
      o: oProp,
      r: rProp,
      p: pProp,
      a: { a: 0, k: [ax, ay, 0] },
      s: sProp,
    },
    extraItems,
  };
}

function buildLottieFromSpec(spec: StickerSpecInput): Record<string, unknown> {
  if (spec.rawLottie) {
    return spec.rawLottie;
  }

  const width = spec.canvas?.width ?? 512;
  const height = spec.canvas?.height ?? 512;
  const fps = spec.canvas?.fps ?? 30;
  const durationMs = spec.canvas?.durationMs ?? 2000;
  const totalFrames = Math.max(1, Math.round((durationMs / 1000) * fps));
  const defaultCenter: [number, number] = [width / 2, height / 2];

  const layers = (spec.parts ?? []).map((part, idx) => {
    const items: Array<Record<string, unknown>> = [buildShapeItem(part.shape)];
    const { ks, extraItems } = buildMotionTransformAndModifiers(
      part,
      totalFrames,
      defaultCenter,
    );
    items.push(...extraItems);

    if (part.stroke) {
      items.push({
        ty: "st",
        c: { a: 0, k: hexToRgba01(part.stroke.color) },
        o: { a: 0, k: part.stroke.opacity ?? 100 },
        w: { a: 0, k: part.stroke.width },
        lc:
          part.stroke.lineCap === "butt"
            ? 1
            : part.stroke.lineCap === "square"
              ? 3
              : 2,
        lj:
          part.stroke.lineJoin === "miter"
            ? 1
            : part.stroke.lineJoin === "bevel"
              ? 3
              : 2,
        nm: "Stroke",
      });
    }

    if (part.fill) {
      items.push({
        ty: "fl",
        c: { a: 0, k: hexToRgba01(part.fill) },
        o: { a: 0, k: part.fillOpacity ?? 100 },
        r: 1,
        nm: "Fill",
      });
    }

    items.push({
      ty: "tr",
      p: { a: 0, k: [0, 0] },
      a: { a: 0, k: [0, 0] },
      s: { a: 0, k: [100, 100] },
      r: { a: 0, k: 0 },
      o: { a: 0, k: 100 },
      sk: { a: 0, k: 0 },
      sa: { a: 0, k: 0 },
      nm: "Transform",
    });

    return {
      ddd: 0,
      ind: idx + 1,
      ty: 4,
      nm: part.name,
      sr: 1,
      ks,
      ao: 0,
      shapes: [
        {
          ty: "gr",
          it: items,
          nm: `${part.name} Group`,
          bm: 0,
        },
      ],
      ip: 0,
      op: totalFrames,
      st: 0,
      bm: 0,
    };
  });

  return {
    v: "5.7.4",
    fr: fps,
    ip: 0,
    op: totalFrames,
    w: width,
    h: height,
    nm: spec.name,
    ddd: 0,
    assets: [],
    layers,
  };
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Compile a `StickerSpecInput` into a content-addressed Lottie JSON, SVG
 * thumbnail, and schema-v1 sticker manifest.
 */
export function buildSticker(spec: StickerSpecInput): BuiltStickerBundle {
  const lottie = buildLottieFromSpec(spec);
  const lottieBytes = Buffer.from(JSON.stringify(lottie, null, 2) + "\n", "utf8");
  const thumbnailBytes = Buffer.from(spec.thumbnailSvg.trim() + "\n", "utf8");

  const primarySha = sha256Hex(lottieBytes);
  const thumbSha = sha256Hex(thumbnailBytes);

  const width =
    typeof lottie.w === "number" ? lottie.w : (spec.canvas?.width ?? 512);
  const height =
    typeof lottie.h === "number" ? lottie.h : (spec.canvas?.height ?? 512);
  const fps =
    typeof lottie.fr === "number" ? lottie.fr : (spec.canvas?.fps ?? 30);
  const ip = typeof lottie.ip === "number" ? lottie.ip : 0;
  const op = typeof lottie.op === "number" ? lottie.op : 60;
  const durationMs = Math.max(1, Math.round(((op - ip) / fps) * 1000));
  const layerCount = Array.isArray(lottie.layers) ? lottie.layers.length : 0;
  const now = spec.timestamp ?? new Date().toISOString();
  const status = spec.status ?? "draft";

  const spdx = spec.license?.spdx ?? "LicenseRef-Clypra-Original";
  const author = spec.license?.author ?? "Clypra Studio Team";
  const attributionRequired = spec.license?.attributionRequired ?? false;

  const manifest: StickerManifestV1 = {
    schemaVersion: 1,
    id: spec.id,
    name: spec.name,
    category: spec.category,
    tags: [...spec.tags],
    kind: "lottie",
    animated: true,
    files: {
      primary: {
        r2Key: `stickers/${spec.id}/${primarySha}.json`,
        sha256: primarySha,
        bytes: lottieBytes.length,
        mime: "application/json",
      },
      thumbnail: {
        r2Key: `stickers/${spec.id}/${thumbSha}.svg`,
        sha256: thumbSha,
        bytes: thumbnailBytes.length,
        mime: "image/svg+xml",
      },
    },
    dimensions: { width, height },
    animation: {
      durationMs,
      fps,
      loop: spec.canvas?.loop ?? true,
      lottie: {
        layerCount,
        hasExpressions: false,
      },
    },
    license: {
      spdx,
      author,
      ...(spec.license?.sourceUrl ? { sourceUrl: spec.license.sourceUrl } : {}),
      attributionRequired,
      ...(spec.license?.attributionText
        ? { attributionText: spec.license.attributionText }
        : {}),
      modified: spec.license?.modified ?? false,
      ...(spec.license?.verifiedBy
        ? { verifiedBy: spec.license.verifiedBy }
        : {}),
      ...(spec.license?.verifiedAt
        ? { verifiedAt: spec.license.verifiedAt }
        : {}),
    },
    provenance: {
      origin: spec.provenance?.origin ?? "original",
      uploadedVia: spec.provenance?.uploadedVia ?? "pr",
      ...(spec.provenance?.submissionId
        ? { submissionId: spec.provenance.submissionId }
        : {}),
      ...(spec.provenance?.upstreamId
        ? { upstreamId: spec.provenance.upstreamId }
        : {}),
    },
    status,
    version: spec.version ?? 1,
    ...(spec.minAppVersion ? { minAppVersion: spec.minAppVersion } : {}),
    createdAt: now,
    updatedAt: now,
  };

  return {
    manifest,
    lottie,
    lottieBytes,
    thumbnailBytes,
  };
}
