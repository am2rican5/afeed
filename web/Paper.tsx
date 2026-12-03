import { useId, type CSSProperties } from "react";
import type { Identity } from "../src/identity";

// Each path tiles across a square; print in the title ink at 10% coverage.
const plates: Record<Identity["pattern"], [number, string]> = {
  dots: [18, "M4 4h.8"],
  ruled: [24, "M-6 6 6-6M0 24 24 0M18 30 30 18"],
  waves: [36, "M-9 9q9-10 18 0t18 0 18 0M-9 27q9-10 18 0t18 0 18 0"],
  grid: [28, "M0 28V0h28"],
  contours: [64, "M-12 8C6 28 10-6 36 10S58 15 76 8M-12 18C6 38 10 4 36 20S58 25 76 18M-12 28C6 48 10 14 36 30S58 35 76 28"],
  rings: [42, "M21 5a16 16 0 1 0 .1 0zM21 12a9 9 0 1 0 .1 0z"],
  stitches: [28, "m3 8 6 5m8 9 6 5"],
  weave: [28, "M2 4h10M2 8h10M18 16v10M22 16v10"],
  scales: [36, "M-18 0a18 18 0 0 0 36 0 18 18 0 0 0 36 0M0 18a18 18 0 0 0 36 0"],
  sprigs: [34, "m9 24 10-14m-6 9-5-1m8-3 5-1"],
};

export function paperStyle({ light, dark }: Identity): CSSProperties {
  return { backgroundColor: `light-dark(${light.background}, ${dark.background})`,
    color: `light-dark(${light.title}, ${dark.title})` };
}

export function Paper({ pattern }: Pick<Identity, "pattern">) {
  const id = useId(), [size, d] = plates[pattern];
  return <svg className="paper" aria-hidden="true" focusable="false">
    <defs><pattern id={id} width={size} height={size} patternUnits="userSpaceOnUse">
      <path d={d} fill="none" stroke="currentColor" strokeWidth={pattern === "dots" ? 3.5 : 1.6} strokeLinecap="round" />
    </pattern></defs>
    <rect width="100%" height="100%" fill={`url(#${id})`} />
  </svg>;
}
