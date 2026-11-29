#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { buildEffect, buildTemplate } from "./generator.js";
import { renderPreviewFrames } from "./preview.js";
import { validateGeneratedEffect, validateGeneratedTemplate, formatDiagnostics } from "./validation.js";

const inputPath = process.argv[2];
if (!inputPath) {
  console.error("Usage: clypra-generator <input.json>");
  process.exitCode = 2;
} else {
  const input = JSON.parse(await readFile(inputPath, "utf8")) as any;
  if (input.kind === "effect") {
    const generated = buildEffect(input);
    const validation = validateGeneratedEffect(input, generated);
    console.log(formatDiagnostics(validation.diagnostics) || "PASS: effect validation");
    if (validation.ok) renderPreviewFrames(generated).diagnostics.forEach((item) => console.log(`${item.severity.toUpperCase()} ${item.code}: ${item.message}`));
    process.exitCode = validation.ok ? 0 : 1;
  } else {
    const generated = buildTemplate(input.template ?? input);
    const validation = validateGeneratedTemplate(generated.artifact);
    console.log(formatDiagnostics(validation.diagnostics) || "PASS: template validation");
    if (validation.ok) renderPreviewFrames(generated).diagnostics.forEach((item) => console.log(`${item.severity.toUpperCase()} ${item.code}: ${item.message}`));
    process.exitCode = validation.ok ? 0 : 1;
  }
}
