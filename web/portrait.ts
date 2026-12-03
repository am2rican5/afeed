import type { Animal } from "../src/identity";

// Natural base colors; keep the face light enough for each species' dark markings.
const coats: Record<Animal, readonly string[]> = {
  penguin: ["#b7bec1", "#283744", "#5a5553", "#7c8991", "#978b7c", "#494e53"],
  lion:    ["#eadac0", "#b08153", "#bb7144", "#cfb39a", "#dfa847", "#ca9963"],
  cat:     ["#f0e4cf", "#3d454f", "#be6534", "#8f9aa7", "#dca95d", "#785b4e"],
  fox:     ["#f3e6d4", "#444955", "#c65728", "#9098a7", "#e6b567", "#82472d"],
  bear:    ["#ead9bd", "#373235", "#ad5b36", "#998d83", "#d7a15e", "#70503e"],
  panda:   ["#fff1d7", "#c8b8a0", "#e4c49e", "#d2d4d2", "#eadcc3", "#d6c5ad"],
  owl:     ["#eee4d7", "#4c464d", "#a35f39", "#91959c", "#d8b674", "#755347"],
  rabbit:  ["#f5e9cf", "#414552", "#ba6535", "#9aabc0", "#e0b665", "#785649"],
  dog:     ["#f3e4c9", "#373e4b", "#bd6540", "#99a2ac", "#deb467", "#775344"],
  koala:   ["#e6e0d9", "#414957", "#92705a", "#8c9daf", "#c4b196", "#686469"],
  frog:    ["#cddd9b", "#285449", "#859836", "#72b4a4", "#c9b74d", "#648052"],
  tiger:   ["#eee7da", "#aa7049", "#c56731", "#d2c2a8", "#efb854", "#b78a5e"],
};

// Each path is half of a large coat marking, clipped to the species silhouette.
const markings = [
  "M0 0H32V25Q21 30 0 26Z",                  // cap
  "M26 0H32V46Q24 39 26 29Z",                // blaze
  "M0 28Q16 25 32 34V40Q18 34 0 42Z",        // eye band
  "M0 45Q18 46 32 37V64H0Z",                 // bib
  "M0 0H22Q10 21 20 38Q16 48 0 48Z",         // outer patches
  "M9 0H20L32 27V36L17 25 8 32 0 25Z",       // chevron
  "M0 28Q13 21 22 27Q32 40 19 43Q9 43 0 36Z", // round eye patches
  "M0 0H32V16L26 29 19 24 11 34 0 34Z",       // pointed hood
  "M32 31Q24 29 23 40Q16 44 13 54H32Z",        // broad muzzle
  "M0 33Q22 37 32 48V56Q14 44 0 46Z",         // swooping cheeks
  "M32 17 22 28 32 38Z M0 31 14 37 0 46Z",    // forehead diamond
  "M0 0H32V19Q18 15 15 30Q11 43 0 39Z",       // crown and temples
];
const lightField = [92, 26, 70, 40, 83, 55];
const darkField = [80, 18, 59, 31, 72, 46];

export function portrait(animal: Animal, hue: number, seed: number) {
  const field = seed % 6, coat = Math.floor(seed / 6) % 6;
  // Two different (field, coat) pairs always differ in at least two of
  // field, coat and marking. Neighbor order and session arrival never matter.
  const split = Boolean(seed & 0x10000);
  const marking = markings[(field + (split ? 6 : 0) + coat) % markings.length];
  const tone = (i: number) => `light-dark(hsl(${hue} 50% ${lightField[i]}%), hsl(${hue} 46% ${darkField[i]}%))`;
  return { field: tone(field), split: split ? tone(field ^ 1) : undefined,
    fur: coats[animal][coat], marking, patch: coat === 0 || coat === 3 || coat === 4
      ? `hsl(23 19% ${23 + ((seed >>> 12) & 15)}%)` : `hsl(34 68% ${72 + ((seed >>> 12) & 15)}%)` };
}
