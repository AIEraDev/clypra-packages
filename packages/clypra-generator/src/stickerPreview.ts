import { createRequire } from "node:module";
import type { BuiltStickerBundle } from "./sticker.js";
import type { GeneratorDiagnostic } from "./types.js";

export interface StickerContactSheetResult {
  png?: Uint8Array;
  diagnostics: GeneratorDiagnostic[];
  renderedCount: number;
}

const require = createRequire(import.meta.url);

async function tryLoadPlaywright(): Promise<any | null> {
  const candidates = [
    "playwright",
    process.env.CLYPRA_PLAYWRIGHT_PATH,
    "/Users/AIEraDev/Documents/clypra-family/clypra/node_modules/playwright/index.mjs",
  ].filter(Boolean) as string[];
  for (const id of candidates) {
    try {
      const mod = await import(id);
      if (mod?.chromium) return mod;
    } catch {
      // try next
    }
  }
  return null;
}

function tryResolveLottieScript(): string | null {
  const candidates = [
    "lottie-web/build/player/lottie.min.js",
    "/Users/AIEraDev/Documents/clypra-family/clypra/node_modules/lottie-web/build/player/lottie.min.js",
  ];
  for (const id of candidates) {
    try {
      return require.resolve(id);
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * Render frames 0, mid, and last on light (#ffffff), dark (#111827), and
 * checkerboard backgrounds using headless Chromium + lottie-web.
 */
export async function renderStickerContactSheet(
  bundles: BuiltStickerBundle[],
): Promise<StickerContactSheetResult> {
  const diagnostics: GeneratorDiagnostic[] = [];
  const pw = await tryLoadPlaywright();
  const lottiePath = tryResolveLottieScript();

  if (!pw || !lottiePath) {
    diagnostics.push({
      severity: "warning",
      code: "STICKER_PREVIEW_UNAVAILABLE",
      message:
        "Headless Chromium (playwright) or lottie-web not available; contact-sheet PNG skipped",
      path: "preview",
    });
    return { diagnostics, renderedCount: 0 };
  }

  const browser = await pw.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1800 } });
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ path: lottiePath });

    const items = bundles.map((b) => ({
      id: b.manifest.id,
      lottie: b.lottie,
    }));

    const payload = await page.evaluate(async (stickerItems: Array<{ id: string; lottie: any }>) => {
      const lottie = (window as any).lottie;
      const CELL = 72;
      const LABEL_W = 220;
      const PAD = 8;
      const HEADER_H = 32;
      const ROW_H = CELL + PAD;
      const COLS = 9;
      const width = LABEL_W + COLS * (CELL + PAD) + PAD;
      const height = HEADER_H + stickerItems.length * ROW_H + PAD;

      const out = document.createElement("canvas");
      out.width = width;
      out.height = height;
      const ctx = out.getContext("2d")!;
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, width, height);

      const colLabels = [
        "0/Light", "0/Dark", "0/Check",
        "Mid/Light", "Mid/Dark", "Mid/Check",
        "Last/Light", "Last/Dark", "Last/Check",
      ];
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "bold 11px monospace";
      ctx.fillText("Sticker", 10, 20);
      for (let c = 0; c < COLS; c++) {
        ctx.fillText(colLabels[c], LABEL_W + c * (CELL + PAD) + 4, 20);
      }

      const blankFailures: Array<{ id: string; frame: number }> = [];

      for (let r = 0; r < stickerItems.length; r++) {
        const item = stickerItems[r];
        const y = HEADER_H + r * ROW_H;
        ctx.fillStyle = "#a7f3d0";
        ctx.font = "11px monospace";
        ctx.fillText(item.id, 10, y + CELL / 2 + 4);

        const scratch = new OffscreenCanvas(CELL, CELL);
        const sctx = scratch.getContext("2d", { willReadFrequently: true })!;
        const anim = lottie.loadAnimation({
          renderer: "canvas",
          loop: false,
          autoplay: false,
          animationData: JSON.parse(JSON.stringify(item.lottie)),
          rendererSettings: {
            context: sctx,
            clearCanvas: true,
          },
        });

        const total = Math.max(1, Math.floor(Number(anim.totalFrames || 1)));
        const frames = [0, Math.floor(total / 2), Math.max(0, total - 1)];

        for (let fi = 0; fi < frames.length; fi++) {
          sctx.clearRect(0, 0, CELL, CELL);
          anim.goToAndStop(frames[fi], true);
          const img = sctx.getImageData(0, 0, CELL, CELL).data;
          let nz = 0;
          for (let i = 3; i < img.length; i += 4) if (img[i] > 0) nz++;
          if (nz === 0) blankFailures.push({ id: item.id, frame: frames[fi] });

          for (let bi = 0; bi < 3; bi++) {
            const col = fi * 3 + bi;
            const x = LABEL_W + col * (CELL + PAD);
            if (bi === 0) {
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(x, y, CELL, CELL);
            } else if (bi === 1) {
              ctx.fillStyle = "#111827";
              ctx.fillRect(x, y, CELL, CELL);
            } else {
              const sq = 8;
              for (let py = 0; py < CELL; py += sq) {
                for (let px = 0; px < CELL; px += sq) {
                  ctx.fillStyle = ((px / sq + py / sq) % 2 === 0) ? "#cbd5e1" : "#94a3b8";
                  ctx.fillRect(x + px, y + py, Math.min(sq, CELL - px), Math.min(sq, CELL - py));
                }
              }
            }
            ctx.drawImage(scratch, x, y);
          }
        }
        anim.destroy();
      }

      return {
        dataUrl: out.toDataURL("image/png"),
        blankFailures,
        renderedCount: stickerItems.length,
      };
    }, items);

    for (const bf of payload.blankFailures) {
      diagnostics.push({
        severity: "error",
        code: "STICKER_PREVIEW_BLANK",
        message: `Sticker "${bf.id}" rendered blank at frame ${bf.frame}`,
        path: `preview.${bf.id}`,
      });
    }

    const base64 = payload.dataUrl.replace(/^data:image\/png;base64,/, "");
    return {
      png: new Uint8Array(Buffer.from(base64, "base64")),
      diagnostics,
      renderedCount: payload.renderedCount,
    };
  } finally {
    await browser.close();
  }
}

export interface LayerContributionResult {
  diagnostics: GeneratorDiagnostic[];
  deadLayers: Array<{ id: string; layerIndex: number; layerName: string }>;
}

/**
 * Render each sticker with each layer removed in turn; fail if removing a layer
 * changes no pixels beyond a small channel tolerance.
 */
export async function checkStickerLayerContribution(
  bundles: BuiltStickerBundle[],
  tolerance = 2,
): Promise<LayerContributionResult> {
  const diagnostics: GeneratorDiagnostic[] = [];
  const deadLayers: Array<{ id: string; layerIndex: number; layerName: string }> = [];
  const pw = await tryLoadPlaywright();
  const lottiePath = tryResolveLottieScript();
  if (!pw || !lottiePath) {
    diagnostics.push({
      severity: "warning",
      code: "STICKER_PREVIEW_UNAVAILABLE",
      message: "Headless Chromium (playwright) or lottie-web not available; layer contribution check skipped",
      path: "preview",
    });
    return { diagnostics, deadLayers };
  }

  const browser = await pw.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ path: lottiePath });

    for (const b of bundles) {
      const dead = await page.evaluate(
        ({ animData, tol }: { animData: any; tol: number }) => {
          const lottie = (window as any).lottie;
          function render(d: any, frame = 0) {
            document.body.innerHTML = "";
            const c = document.createElement("canvas");
            c.width = 256;
            c.height = 256;
            document.body.appendChild(c);
            const ctx = c.getContext("2d")!;
            const anim = lottie.loadAnimation({
              renderer: "canvas",
              rendererSettings: { context: ctx, clearCanvas: true },
              loop: false,
              autoplay: false,
              animationData: d,
            });
            anim.goToAndStop(frame, true);
            const px = ctx.getImageData(0, 0, 256, 256).data;
            anim.destroy();
            return px;
          }
          const fullFrames = [0, 0.25, 0.5, 0.75, 1].map((t) => {
            const ip = Number(animData.ip ?? 0);
            const op = Number(animData.op ?? 60);
            const f = Math.min(Math.max(ip, Math.round(ip + t * Math.max(0, op - ip - 1))), Math.max(ip, op - 1));
            return f;
          });
          const uniqueFrames = [...new Set(fullFrames)];
          const fullByFrame = uniqueFrames.map((f) => render(structuredClone(animData), f));
          const found: Array<{ layerIndex: number; layerName: string }> = [];
          const layers = animData.layers || [];
          for (let i = 0; i < layers.length; i++) {
            const without = structuredClone(animData);
            without.layers.splice(i, 1);
            let anyDiff = false;
            for (let fi = 0; fi < uniqueFrames.length; fi++) {
              const px = render(without, uniqueFrames[fi]);
              const full = fullByFrame[fi];
              for (let j = 0; j < full.length; j += 4) {
                if (
                  Math.abs(full[j] - px[j]) > tol ||
                  Math.abs(full[j + 1] - px[j + 1]) > tol ||
                  Math.abs(full[j + 2] - px[j + 2]) > tol ||
                  Math.abs(full[j + 3] - px[j + 3]) > tol
                ) {
                  anyDiff = true;
                  break;
                }
              }
              if (anyDiff) break;
            }
            if (!anyDiff) {
              found.push({ layerIndex: i, layerName: layers[i]?.nm || "unnamed" });
            }
          }
          return found;
        },
        { animData: b.lottie, tol: tolerance },
      );

      for (const d of dead) {
        deadLayers.push({ id: b.manifest.id, ...d });
        diagnostics.push({
          severity: "error",
          code: "STICKER_DEAD_LAYER",
          message: `Sticker "${b.manifest.id}" layer[${d.layerIndex}] ("${d.layerName}") contributes 0 pixels at frame 0`,
          path: `preview.${b.manifest.id}.layers[${d.layerIndex}]`,
        });
      }
    }
    return { diagnostics, deadLayers };
  } finally {
    await browser.close();
  }
}
