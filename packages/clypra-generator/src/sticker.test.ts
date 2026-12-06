import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildSticker,
  renderStickerContactSheet,
  validateGeneratedSticker,
  validateStickerBatch,
  writeStickerBatchBundle,
  type StickerSpecInput,
} from "./index.js";

const SAMPLE_SPEC: StickerSpecInput = {
  id: "reaction-test-star",
  name: "Test Star",
  category: "reaction",
  tags: ["star", "test", "reaction"],
  thumbnailSvg:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="35" fill="#FACC15"/></svg>',
  parts: [
    {
      name: "star",
      shape: { kind: "star", points: 5, outerRadius: 140, innerRadius: 65 },
      fill: "#FACC15",
      stroke: { color: "#D97706", width: 12 },
      motion: { type: "pulse", amplitude: 1 },
    },
  ],
};

describe("sticker generator & validator", () => {
  it("builds deterministic content-addressed Lottie bundles and passes validation", () => {
    const a = buildSticker({ ...SAMPLE_SPEC, timestamp: "2026-12-05T00:00:00.000Z" });
    const b = buildSticker({ ...SAMPLE_SPEC, timestamp: "2026-12-05T00:00:00.000Z" });

    expect(a.lottieBytes).toEqual(b.lottieBytes);
    expect(a.manifest.files.primary.sha256).toBe(b.manifest.files.primary.sha256);
    expect(a.manifest.files.primary.r2Key).toBe(
      `stickers/reaction-test-star/${a.manifest.files.primary.sha256}.json`,
    );
    expect(a.manifest.license.spdx).toBe("LicenseRef-Clypra-Original");
    expect(validateGeneratedSticker(a)).toEqual([]);
  });

  it("enforces negative rules matching clypra-api fixtures (bad-hash, bad-remote-url, bad-expression, bad-cc-by-sa, bad-unverified, allowlist)", () => {
    // bad-expression
    const withExpr = buildSticker({
      ...SAMPLE_SPEC,
      rawLottie: {
        v: "5.7.4",
        fr: 30,
        ip: 0,
        op: 60,
        w: 512,
        h: 512,
        layers: [{ ty: 4, ip: 0, op: 60, st: 0, p: { k: [0, 0], x: "time*10" }, shapes: [] }],
      },
    });
    expect(validateGeneratedSticker(withExpr).map((d) => d.code)).toContain(
      "STICKER_EXPRESSIONS_FORBIDDEN",
    );

    // bad-remote-url
    const withRemote = buildSticker({
      ...SAMPLE_SPEC,
      rawLottie: {
        v: "5.7.4",
        fr: 30,
        ip: 0,
        op: 60,
        w: 512,
        h: 512,
        assets: [{ id: "img", p: "https://evil.example.com/x.png" }],
        layers: [{ ty: 4, ip: 0, op: 60, st: 0, shapes: [] }],
      },
    });
    expect(validateGeneratedSticker(withRemote).map((d) => d.code)).toContain(
      "STICKER_REMOTE_URLS_FORBIDDEN",
    );

    // bad-hash
    const badHash = buildSticker(SAMPLE_SPEC);
    badHash.manifest.files.primary.sha256 = "0".repeat(64);
    expect(validateGeneratedSticker(badHash).map((d) => d.code)).toContain(
      "STICKER_HASH_MISMATCH",
    );

    // bad-cc-by-sa
    const badCcBySa = buildSticker({
      ...SAMPLE_SPEC,
      license: { spdx: "CC-BY-SA-4.0" as unknown as "CC-BY-4.0", author: "Third Party" },
    });
    expect(validateGeneratedSticker(badCcBySa).map((d) => d.code)).toContain(
      "STICKER_LICENSE_BLOCKED",
    );

    // bad-unverified (published without verifiedBy/verifiedAt)
    const badUnverified = buildSticker(SAMPLE_SPEC);
    badUnverified.manifest.status = "published";
    expect(validateGeneratedSticker(badUnverified).map((d) => d.code)).toContain(
      "STICKER_UNVERIFIED_PUBLISH",
    );

    // bad-misattributed-original
    const misattributed = buildSticker({
      ...SAMPLE_SPEC,
      license: { spdx: "CC-BY-4.0", author: "Google Noto Emoji Team" },
    });
    expect(validateGeneratedSticker(misattributed).map((d) => d.code)).toContain(
      "STICKER_MISATTRIBUTED_ORIGINAL",
    );

    // bad-allowlist (ty: 2 embedded image disallowed in Track A)
    const badAllowlist = buildSticker({
      ...SAMPLE_SPEC,
      rawLottie: {
        v: "5.7.4",
        fr: 30,
        ip: 0,
        op: 60,
        w: 512,
        h: 512,
        layers: [{ ty: 2, ip: 0, op: 60, st: 0, refId: "img_0" }],
      },
    });
    expect(validateGeneratedSticker(badAllowlist).map((d) => d.code)).toContain(
      "STICKER_UNSUPPORTED_LAYER",
    );
  });

  it("validates batch uniqueness, near-duplicates, and writes set-report", async () => {
    const specA = SAMPLE_SPEC;
    const specB: StickerSpecInput = {
      ...SAMPLE_SPEC,
      id: "reaction-test-star-alt",
      name: "Test Star Alt",
      parts: [
        {
          ...SAMPLE_SPEC.parts[0],
          fill: "#38BDF8",
        },
      ],
    };
    const items = [
      { spec: specA, bundle: buildSticker(specA) },
      { spec: specB, bundle: buildSticker(specB) },
    ];
    const report = validateStickerBatch(items);
    expect(report.ok).toBe(true);
    expect(report.uniqueIds).toBe(2);
    expect(report.uniqueHashes).toBe(2);
    expect(report.nearDuplicates.length).toBe(1);

    const tmp = mkdtempSync(join(tmpdir(), "clypra-sticker-batch-"));
    try {
      const written = await writeStickerBatchBundle(
        tmp,
        items.map((i) => i.bundle),
        report,
      );
      expect(existsSync(written.reportPath)).toBe(true);
      const md = readFileSync(written.reportPath, "utf8");
      expect(md).toContain("Near-duplicate warnings");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("matches clypra-api sticker-manifest.v1.json contract for all data/stickers manifests when sibling repo exists", () => {
    const apiRoot = resolve(__dirname, "../../../../clypra-api");
    const manifestsDir = join(apiRoot, "data/stickers");
    const assetsDir = join(apiRoot, "data/stickers-assets");
    if (!existsSync(manifestsDir) || !existsSync(assetsDir)) return;

    const files = readdirSync(manifestsDir).filter(
      (f) => f.endsWith(".json") && f !== "index.json",
    );
    expect(files.length).toBeGreaterThanOrEqual(15);

    for (const file of files) {
      const manifest = JSON.parse(readFileSync(join(manifestsDir, file), "utf8"));
      const lottiePath = join(assetsDir, manifest.files.primary.r2Key);
      const thumbPath = join(assetsDir, manifest.files.thumbnail.r2Key);
      const lottieBytes = new Uint8Array(readFileSync(lottiePath));
      const thumbnailBytes = new Uint8Array(readFileSync(thumbPath));
      const lottie = JSON.parse(Buffer.from(lottieBytes).toString("utf8"));
      const diags = validateGeneratedSticker({
        manifest,
        lottie,
        lottieBytes,
        thumbnailBytes,
      });
      expect(diags.filter((d) => d.severity === "error"), `${file} failed`).toEqual([]);
    }
  });

  it("emits safe-margin and loop-seam warnings and renders contact sheet via headless Chromium + lottie-web", async () => {
    const offMargin = buildSticker({
      ...SAMPLE_SPEC,
      parts: [
        {
          ...SAMPLE_SPEC.parts[0],
          position: [5, 5],
        },
      ],
    });
    expect(validateGeneratedSticker(offMargin).map((d) => d.code)).toContain("STICKER_SAFE_MARGIN");

    const seamMismatch = buildSticker({
      ...SAMPLE_SPEC,
      rawLottie: {
        v: "5.7.4",
        fr: 30,
        ip: 0,
        op: 60,
        w: 512,
        h: 512,
        layers: [
          {
            ty: 4,
            ip: 0,
            op: 60,
            st: 0,
            nm: "SeamTest",
            ks: {
              p: { a: 0, k: [256, 256, 0] },
              s: {
                a: 1,
                k: [
                  { t: 0, s: [100, 100, 100], o: { x: 0.42, y: 0 }, i: { x: 0.58, y: 1 }, e: [130, 130, 100] },
                  { t: 60, s: [130, 130, 100] },
                ],
              },
            },
            shapes: [],
          },
        ],
      },
    });
    expect(validateGeneratedSticker(seamMismatch).map((d) => d.code)).toContain("STICKER_LOOP_SEAM");

    const bundle = buildSticker(SAMPLE_SPEC);
    const contactSheet = await renderStickerContactSheet([bundle]);
    expect(contactSheet.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    if (contactSheet.renderedCount > 0) {
      expect(contactSheet.png).toBeDefined();
      expect(contactSheet.png!.length).toBeGreaterThan(1000);
    }
  });
});
