import type {
  TemplateControl,
  TemplateControlTarget,
  TemplateNode,
  TextTemplateArtifact,
} from "./contract.js";

export interface TextTemplateDiagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  nodeId?: string;
}

export interface TextTemplateValidationOptions {
  /** Enable publish-time checks for legacy primary control paths and types. */
  strictControlTargets?: boolean;
}

const MAX_NODES = 500;
const MAX_CONTROLS = 100;
const MAX_ADDITIONAL_TARGETS = 16;

const UNSAFE_PATH_PARTS = new Set(["__proto__", "constructor", "prototype"]);

function readPath(target: unknown, path: string): { exists: boolean; value?: unknown } {
  if (!path || path.split(".").some((part) => UNSAFE_PATH_PARTS.has(part))) return { exists: false };
  let cursor: any = target;
  for (const part of path.split(".")) {
    if (!cursor || typeof cursor !== "object" || !Object.prototype.hasOwnProperty.call(cursor, part)) return { exists: false };
    cursor = cursor[part];
  }
  return { exists: true, value: cursor };
}

function valueType(value: unknown): "string" | "number" | "boolean" | "null" | "other" {
  if (value === null) return "null";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "other";
}

function controlTypeMatches(control: TemplateControl, value: unknown): boolean {
  switch (control.type) {
    case "text":
    case "color":
    case "enum":
    case "font":
    case "media":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    default:
      return false;
  }
}

function transformedDefaultValue(control: TemplateControl, target: TemplateControlTarget): unknown {
  const transform = target.transform;
  if (!transform) return control.defaultValue;
  if (transform.kind === "linear" && typeof control.defaultValue === "number") {
    return control.defaultValue * transform.scale + transform.offset;
  }
  if (transform.kind === "enumMap" && typeof control.defaultValue === "string" && Object.prototype.hasOwnProperty.call(transform.values, control.defaultValue)) {
    return transform.values[control.defaultValue];
  }
  return undefined;
}

function validateTargetTransform(
  control: TemplateControl,
  target: TemplateControlTarget,
  currentValue: unknown,
  diagnostics: TextTemplateDiagnostic[],
  path: string,
): void {
  const transform = target.transform;
  if (!transform) {
    if (!controlTypeMatches(control, currentValue)) {
      diagnostics.push({ severity: "error", code: "CONTROL_TARGET_TYPE", message: `Control ${control.id} value type does not match ${target.propertyPath}`, nodeId: target.nodeId });
    }
    return;
  }

  if (transform.kind === "linear") {
    if (control.type !== "number" || typeof currentValue !== "number" || !Number.isFinite(transform.scale) || !Number.isFinite(transform.offset)) {
      diagnostics.push({ severity: "error", code: "CONTROL_TRANSFORM", message: `Control ${control.id} linear transforms require a numeric control, numeric target, scale, and offset`, nodeId: target.nodeId });
      return;
    }
    return;
  }

  if (transform.kind === "enumMap") {
    const values = transform.values;
    if (control.type !== "enum" || !values || typeof values !== "object" || Array.isArray(values)) {
      diagnostics.push({ severity: "error", code: "CONTROL_TRANSFORM", message: `Control ${control.id} enumMap transforms require an enum control and values object`, nodeId: target.nodeId });
      return;
    }
    const targetType = valueType(currentValue);
    for (const mappedValue of Object.values(values)) {
      if (valueType(mappedValue) !== targetType) {
        diagnostics.push({ severity: "error", code: "CONTROL_TRANSFORM", message: `Control ${control.id} enumMap values must match the target property type`, nodeId: target.nodeId });
        break;
      }
    }
    if (control.constraints?.options?.some((option) => !Object.prototype.hasOwnProperty.call(values, option.value))) {
      diagnostics.push({ severity: "error", code: "CONTROL_TRANSFORM", message: `Control ${control.id} enumMap must cover every enum option`, nodeId: target.nodeId });
    }
    if (transformedDefaultValue(control, target) === undefined) {
      diagnostics.push({ severity: "error", code: "CONTROL_TRANSFORM", message: `Control ${control.id} enumMap must map its default value`, nodeId: target.nodeId });
    }
    return;
  }

  diagnostics.push({ severity: "error", code: "CONTROL_TRANSFORM", message: `Control ${control.id} has an unknown transform kind`, nodeId: target.nodeId });
}

export function validateTextTemplateArtifact(artifact: TextTemplateArtifact, options: TextTemplateValidationOptions = {}): TextTemplateDiagnostic[] {
  const diagnostics: TextTemplateDiagnostic[] = [];
  if (!artifact || artifact.kind !== "text-template") {
    return [{ severity: "error", code: "TEMPLATE_KIND", message: "Artifact kind must be text-template" }];
  }
  const { document, timing, controls } = artifact;
  if (!document || !document.id) {
    diagnostics.push({ severity: "error", code: "TEMPLATE_ID", message: "Template ID is required" });
  }
  if (!Number.isFinite(document.canvas.width) || document.canvas.width <= 0 || !Number.isFinite(document.canvas.height) || document.canvas.height <= 0) {
    diagnostics.push({ severity: "error", code: "CANVAS_SIZE", message: "Canvas dimensions must be positive finite numbers" });
  }
  if (!Number.isFinite(timing.duration) || timing.duration <= 0) {
    diagnostics.push({ severity: "error", code: "DURATION", message: "Duration must be positive" });
  }
  if (!Number.isFinite(timing.fps) || timing.fps <= 0 || timing.fps > 240) {
    diagnostics.push({ severity: "error", code: "FPS", message: "FPS must be between 0 and 240" });
  }

  const ids = new Set<string>();
  let nodeCount = 0;

  const visit = (node: TemplateNode) => {
    nodeCount += 1;
    if (!node.id) {
      diagnostics.push({ severity: "error", code: "NODE_ID", message: "Every node needs a stable ID" });
    } else if (ids.has(node.id)) {
      diagnostics.push({ severity: "error", code: "DUPLICATE_NODE_ID", message: `Duplicate node ID: ${node.id}`, nodeId: node.id });
    } else {
      ids.add(node.id);
    }

    // x and y must always be finite numbers
    for (const value of [node.x, node.y]) {
      if (!Number.isFinite(value)) {
        diagnostics.push({ severity: "error", code: "NODE_GEOMETRY", message: `Node ${node.id} has non-finite position`, nodeId: node.id });
      }
    }

    // width and height: "auto" is valid on text and container nodes
    for (const [axis, value] of [["width", node.width], ["height", node.height]] as const) {
      if (value === "auto") {
        if (node.type !== "text" && node.type !== "container") {
          diagnostics.push({
            severity: "error",
            code: "NODE_GEOMETRY_AUTO_NOT_SUPPORTED",
            message: `Node ${node.id} (${node.type}) does not support auto ${axis} — only text and container nodes can use content-driven sizing`,
            nodeId: node.id,
          });
        }
      } else if (!Number.isFinite(value)) {
        diagnostics.push({ severity: "error", code: "NODE_GEOMETRY", message: `Node ${node.id} has non-finite geometry`, nodeId: node.id });
      }
    }

    if (node.type === "text" && !node.text) {
      diagnostics.push({ severity: "warning", code: "EMPTY_TEXT", message: `Text node ${node.id} is empty`, nodeId: node.id });
    }
  };

  (document.nodes || []).forEach(visit);

  if (nodeCount > MAX_NODES) {
    diagnostics.push({ severity: "error", code: "NODE_LIMIT", message: `Template exceeds the ${MAX_NODES}-node limit` });
  }
  if ((controls || []).length > MAX_CONTROLS) {
    diagnostics.push({ severity: "error", code: "CONTROL_LIMIT", message: `Template exceeds the ${MAX_CONTROLS}-control limit` });
  }

  const controlIds = new Set<string>();
  const targetOwners = new Map<string, string>();
  for (const control of controls || []) {
    if (controlIds.has(control.id)) {
      diagnostics.push({ severity: "error", code: "DUPLICATE_CONTROL_ID", message: `Duplicate control ID: ${control.id}` });
    }
    controlIds.add(control.id);

    if ((control.target as any).transform !== undefined) {
      diagnostics.push({ severity: "error", code: "CONTROL_TRANSFORM", message: `Control ${control.id} primary target cannot have a transform` });
    }

    if (control.additionalTargets !== undefined && !Array.isArray(control.additionalTargets)) {
      diagnostics.push({ severity: "error", code: "CONTROL_TARGETS", message: `Control ${control.id} additionalTargets must be an array` });
      continue;
    }
    const targets: Array<{ target: TemplateControlTarget; primary: boolean }> = [
      { target: control.target, primary: true },
      ...((control.additionalTargets || []).map((target) => ({ target, primary: false }))),
    ];
    if ((control.additionalTargets || []).length > MAX_ADDITIONAL_TARGETS) {
      diagnostics.push({ severity: "error", code: "CONTROL_TARGET_LIMIT", message: `Control ${control.id} exceeds the ${MAX_ADDITIONAL_TARGETS}-additional-target limit` });
    }

    for (const { target, primary } of targets) {
      const targetPath = `${control.id}.${primary ? "target" : "additionalTargets"}`;
      if (!ids.has(target.nodeId)) {
        diagnostics.push({ severity: "error", code: primary ? "CONTROL_TARGET" : "CONTROL_ADDITIONAL_TARGET", message: `Control ${control.id} targets missing node ${target.nodeId}` });
        continue;
      }
      if (!target.propertyPath || target.propertyPath.split(".").some((part) => UNSAFE_PATH_PARTS.has(part))) {
        diagnostics.push({ severity: "error", code: "UNSAFE_TARGET", message: `Control ${control.id} has an unsafe target path` });
        continue;
      }
      const key = `${target.nodeId}\u0000${target.propertyPath}`;
      const owner = targetOwners.get(key);
      if (owner) {
        diagnostics.push({ severity: "error", code: "CONTROL_TARGET_CONFLICT", message: `Controls ${owner} and ${control.id} write the same target ${target.nodeId}.${target.propertyPath}` });
      } else {
        targetOwners.set(key, control.id);
      }
      const node = (document.nodes || []).find((candidate) => candidate.id === target.nodeId);
      const resolved = node ? readPath(node, target.propertyPath) : { exists: false };
      if (primary && !options.strictControlTargets) continue;
      if (!resolved.exists) {
        diagnostics.push({ severity: "error", code: "CONTROL_PROPERTY_PATH", message: `Control ${control.id} targets a missing property ${target.propertyPath}`, nodeId: target.nodeId });
        continue;
      }
      validateTargetTransform(control, target, resolved.value, diagnostics, targetPath);
    }
  }

  const regions = [timing.intro, timing.outro, timing.loop].filter(Boolean) as Array<{ start: number; end: number }>;
  regions.forEach((region) => {
    if (!Number.isFinite(region.start) || !Number.isFinite(region.end) || region.start < 0 || region.end <= region.start || region.end > timing.duration) {
      diagnostics.push({ severity: "error", code: "TIMING_REGION", message: "Timing regions must fit within the template duration" });
    }
  });

  return diagnostics;
}

export function assertValidTextTemplateArtifact(artifact: TextTemplateArtifact, options: TextTemplateValidationOptions = {}): void {
  const errors = validateTextTemplateArtifact(artifact, options).filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length) {
    throw new Error(errors.map((diagnostic) => diagnostic.message).join("; "));
  }
}
