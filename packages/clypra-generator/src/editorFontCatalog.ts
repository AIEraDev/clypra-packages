/**
 * Generated from clypra/src/core/fonts/bundledFontAssets.ts and the matching
 * bundled records in clypra/src/core/fonts/fontRegistry.ts.
 *
 * Keep this file in sync with the editor's asset map. The generator uses it
 * for release validation so a preview cannot name a family or weight that the
 * shipped editor cannot load.
 */

import type { FontCatalogEntry } from "./types.js";

const VARIABLE_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

export const EDITOR_FONT_CATALOG = [
  { family: "Inter", weights: VARIABLE_WEIGHTS },
  { family: "Inter Variable", weights: VARIABLE_WEIGHTS },
  { family: "Montserrat", weights: VARIABLE_WEIGHTS },
  { family: "Montserrat Variable", weights: VARIABLE_WEIGHTS },
  { family: "Geist", weights: VARIABLE_WEIGHTS },
  { family: "Geist Variable", weights: VARIABLE_WEIGHTS },
  { family: "Space Grotesk", weights: [300, 400, 500, 600, 700] },
  { family: "Space Grotesk Variable", weights: [300, 400, 500, 600, 700] },
  { family: "Roboto", weights: VARIABLE_WEIGHTS },
  { family: "Roboto Variable", weights: VARIABLE_WEIGHTS },
  { family: "Outfit", weights: VARIABLE_WEIGHTS },
  { family: "Outfit Variable", weights: VARIABLE_WEIGHTS },
  { family: "Roboto Condensed", weights: VARIABLE_WEIGHTS },
  { family: "Roboto Condensed Variable", weights: VARIABLE_WEIGHTS },
  { family: "Open Sans", weights: VARIABLE_WEIGHTS },
  { family: "Open Sans Variable", weights: VARIABLE_WEIGHTS },
  { family: "Raleway", weights: VARIABLE_WEIGHTS },
  { family: "Raleway Variable", weights: VARIABLE_WEIGHTS },
  { family: "Oswald", weights: VARIABLE_WEIGHTS },
  { family: "Oswald Variable", weights: VARIABLE_WEIGHTS },
  { family: "Playfair Display", weights: VARIABLE_WEIGHTS },
  { family: "Playfair Display Variable", weights: VARIABLE_WEIGHTS },
  { family: "Nunito", weights: VARIABLE_WEIGHTS },
  { family: "Nunito Variable", weights: VARIABLE_WEIGHTS },
  { family: "Dancing Script", weights: [400, 500, 600, 700] },
  { family: "Dancing Script Variable", weights: [400, 500, 600, 700] },
  { family: "Lato", weights: [400] },
  { family: "Anton", weights: [400] },
  { family: "Bebas Neue", weights: [400] },
  { family: "Poppins", weights: [400] },
  { family: "Permanent Marker", weights: [400] },
  { family: "Bangers", weights: [400] },
  { family: "Press Start 2P", weights: [400] },
  { family: "Pacifico", weights: [400] },
] as const satisfies readonly FontCatalogEntry[];

export const EDITOR_FONT_FAMILIES = EDITOR_FONT_CATALOG.map(({ family }) => family);
