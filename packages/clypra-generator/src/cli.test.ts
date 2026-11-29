import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const previewState = vi.hoisted(() => ({ failed: false }));
vi.mock("./preview.js", () => ({
  renderPreviewFrames: () => previewState.failed
    ? { frames: [], diagnostics: [{ severity: "error", code: "PREVIEW_BLANK", message: "blank preview" }] }
    : { frames: [{ index: 0, time: 0, png: Uint8Array.from([137, 80, 78, 71]) }, { index: 1, time: 1, png: Uint8Array.from([137, 80, 78, 71]) }, { index: 2, time: 2, png: Uint8Array.from([137, 80, 78, 71]) }], diagnostics: [] },
}));

import { runCli } from "./cli.js";

function capture() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { output: { stdout: (message: string) => stdout.push(message), stderr: (message: string) => stderr.push(message) }, stdout, stderr };
}

async function fixture(root: string, value: unknown, name: string): Promise<string> {
  const path = join(root, name);
  await writeFile(path, JSON.stringify(value));
  return path;
}

function template(fontFamily = "Inter") {
  return {
    id: "cli-template",
    label: "CLI template",
    category: "title-card",
    duration: 2,
    nodes: [{ id: "title", type: "text", x: 0, y: 0, width: 500, height: 100, text: "Hello", style: { fontFamily, fontSize: 48, fontWeight: 400, textColor: "#fff" } }],
  };
}

describe("clypra-generator CLI", () => {
  beforeEach(() => { previewState.failed = false; });

  it("reports a nearest font and fails only when a catalog is supplied", async () => {
    const root = await mkdtemp(join(tmpdir(), "clypra-cli-"));
    try {
      const input = await fixture(root, template("Interx"), "template.json");
      const catalog = await fixture(root, ["Inter", "Poppins"], "fonts.json");
      const withCatalog = capture();
      expect(await runCli(["validate", input, "--kind", "template", "--font-catalog", catalog, "--json"], withCatalog.output)).toBe(1);
      expect(JSON.parse(withCatalog.stdout[0])).toMatchObject({ ok: false, diagnostics: [{ code: "FONT_NOT_IN_CATALOG", message: expect.stringContaining("nearest match: Inter") }] });

      const withoutCatalog = capture();
      expect(await runCli(["validate", input, "--kind", "template", "--json"], withoutCatalog.output)).toBe(0);
      expect(JSON.parse(withoutCatalog.stdout[0]).diagnostics).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("writes nothing when validation fails and refuses a non-empty output directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "clypra-cli-"));
    try {
      const bad = await fixture(root, { ...template(), controls: [{ id: "bad", label: "Bad", type: "text", defaultValue: "x", target: { nodeId: "title", propertyPath: "style.missing" } }] }, "bad.json");
      const missingOutput = join(root, "missing-output");
      expect(await runCli(["bundle", bad, "--kind", "template", "--out", missingOutput, "--json"], capture().output)).toBe(1);
      expect(existsSync(missingOutput)).toBe(false);

      const good = await fixture(root, template(), "good.json");
      const occupied = join(root, "occupied");
      await mkdir(occupied);
      await writeFile(join(occupied, "keep.txt"), "keep");
      const result = capture();
      expect(await runCli(["bundle", good, "--kind", "template", "--out", occupied, "--json"], result.output)).toBe(2);
      expect(await readFile(join(occupied, "keep.txt"), "utf8")).toBe("keep");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("returns 0 for a valid bundle, writes the exact envelope and records catalog status", async () => {
    const root = await mkdtemp(join(tmpdir(), "clypra-cli-"));
    try {
      const input = await fixture(root, template(), "template.json");
      const out = join(root, "bundle");
      const result = capture();
      expect(await runCli(["bundle", input, "--kind", "template", "--out", out, "--json"], result.output)).toBe(0);
      expect(JSON.parse(result.stdout[0])).toMatchObject({ ok: true, bundlePath: join(out, "report.md") });
      expect(await readdir(out)).toEqual(expect.arrayContaining(["template.json", "thumbnail.png", "preview-start.png", "preview-middle.png", "preview-end.png", "report.md"]));
      expect(JSON.parse(await readFile(join(out, "template.json"), "utf8"))).toHaveProperty("template.schemaVersion", 4);
      expect(await readFile(join(out, "report.md"), "utf8")).toContain("Font catalog: not checked");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("returns 3 when preview rendering fails and never imports an HTTP client", async () => {
    const root = await mkdtemp(join(tmpdir(), "clypra-cli-"));
    try {
      const input = await fixture(root, template(), "template.json");
      previewState.failed = true;
      expect(await runCli(["bundle", input, "--kind", "template", "--out", join(root, "bundle"), "--json"], capture().output)).toBe(3);
      const source = await readFile(new URL("./cli.ts", import.meta.url), "utf8");
      expect(source).not.toMatch(/node:(?:http|https)|from ["'](?:axios|undici)["']|fetch\(/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
