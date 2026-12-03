import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createHash } from "node:crypto";
import { DOMParser } from "@xmldom/xmldom";
import { identity, identityHash, animals, sessionName, type Animal } from "../src/identity";
import { AnimalFace, Avatar } from "../web/Avatar";

test("identity v1 keeps exact paths and provider-qualified session keys stable", () => {
  expect(["", "hello", "물결🦊"].map(identityHash)).toEqual([2166136261, 1335831723, 1594946133]);
  expect(identity("/work/orchard", "claude:orchard")).toEqual({ hue: 300, animal: "rabbit", pattern: "waves", avatarSeed: 3596383442,
    light: { background: "#e5cde4", title: "#462b44" }, dark: { background: "#402e41", title: "#f3ddf0" } });
  expect(identity("/work/orchard", "codex:orchard").animal).toBe("rabbit");
  expect(identity("/work/orchard", "codex:orchard").avatarSeed).not.toBe(3596383442);
});

test("session names prefer the provider title and otherwise use stable readable words", () => {
  expect(sessionName("codex:empty")).toBe("kind-fir");
  expect(sessionName("claude:grove")).toBe("deep-lark");
  expect(sessionName("claude:grove", "봄 수확")).toBe("봄 수확");
});

function rgb(hex: string) { return hex.slice(1).match(/../g)!.map(v => parseInt(v, 16) / 255); }
function luminance(rgb: number[]) {
  return rgb.reduce((y, x, i) => y + [0.2126, 0.7152, 0.0722][i] * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4), 0);
}

test("every paper and its inked pattern preserve WCAG AA title contrast", () => {
  const checked = new Set<number>();
  for (let i = 0; i < 256; i++) {
    const look = identity(`project-${i}`, "");
    if (checked.has(look.hue)) continue;
    checked.add(look.hue);
    for (const { title, background } of [look.light, look.dark]) {
      const ink = rgb(title), paper = rgb(background);
      for (const alpha of [0, .1]) {
        const a = luminance(ink), b = luminance(paper.map((x, i) => (1 - alpha) * x + alpha * ink[i]));
        expect((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
  expect(checked.size).toBe(11);
});

test("all species render as SVG with the same half-plate reflected across the center", () => {
  const checked = new Set<string>();
  for (let i = 0; i < 256; i++) {
    const project = `garden-${i}`, { animal } = identity(project, "");
    if (checked.has(animal)) continue;
    checked.add(animal);
    const markup = renderToStaticMarkup(createElement(Avatar, { subject: { project, provider: "claude", session: "a<&b" } }));
    const svg = new DOMParser({ onError: (_, message) => { throw Error(message); } }).parseFromString(markup, "image/svg+xml").documentElement!;
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.getAttribute("aria-label")).toContain("a<&b");
    const [paper, half, mirror, badge] = Array.from(svg.childNodes);
    expect([paper.nodeName, half.nodeName, mirror.nodeName, badge.nodeName]).toEqual(["g", "g", "use", "g"]);
    expect(paper.firstChild?.nodeName).toBe("circle");
    const ref = svg.getElementsByTagName("use")[0];
    expect(ref.getAttribute("href")).toBe("#" + svg.getElementsByTagName("g")[1].getAttribute("id"));
    expect(ref.getAttribute("transform")).toBe("translate(64 0) scale(-1 1)");
  }
  expect(checked.size).toBe(animals.length);
});

test("each species keeps its defining painted geometry across session variations", () => {
  const required: Record<Animal, string[]> = {
    penguin: ["oval hood", "white face", "short beak"], lion: ["mane", "inner face"],
    cat: ["pointed ears", "whiskers"], fox: ["pointed snout", "triangular ears", "white cheeks"],
    bear: ["round ears", "broad muzzle"], panda: ["black ears", "eye patches"],
    owl: ["ear tufts", "facial discs", "short beak"], rabbit: ["long upright ears", "inner ears"],
    dog: ["floppy ears", "rounded muzzle"], koala: ["fluffy round ears", "oval nose"],
    frog: ["raised eye domes", "pale throat"], tiger: ["tiger stripes", "white muzzle"],
  };
  for (const animal of animals) {
    const base = identity("", "");
    let reference: string[][] | undefined;
    // Both field treatments, all 36 field/coat pairs, and high-bit variation.
    for (const bits of [0, 0x10000, 0xfffe0000, 0xffff0000]) for (let i = 0; i < 36; i++) {
      const look = { ...base, animal, avatarSeed: bits + i };
      const svg = new DOMParser().parseFromString(renderToStaticMarkup(createElement("svg", null, createElement(AnimalFace, { look }))), "image/svg+xml");
      const traits = Array.from(svg.getElementsByTagName("path")).filter(p => p.hasAttribute("data-trait"));
      const geometry = traits.map(p => [p.getAttribute("data-trait")!, p.getAttribute("d")!, p.getAttribute("transform") ?? ""]);
      expect(geometry.map(([name]) => name)).toEqual(expect.arrayContaining(required[animal]));
      for (const path of traits) expect(path.getAttribute("fill")).not.toBe("none");
      reference ??= geometry;
      expect(geometry).toEqual(reference);
    }
  }
});

for (const [project, sessions] of [
  ["Orchard", ["claude:harvest", "claude:hedge", "claude:field-notes", "codex:canopy", "claude:trellis", "claude:scion"]],
  ["Atlas", ["claude:contours", "claude:maps", "claude:legend", "claude:grid", "claude:routes", "claude:north"]],
  ["Loom", ["claude:linen", "claude:cotton", "claude:canvas", "claude:silk", "claude:wool", "claude:twill"]],
] as const) test(`every pair of ${project} siblings differs in at least two large painted regions`, () => {
  // Includes the four rabbits from the feed review. Compare the SVG paint
  // and large clipped paths, not agent badges, tiny facial details or seeds.
  const portraits = sessions.map(session => {
    const look = identity(`/work/${project}`, session);
    const face = createElement("svg", null, createElement(AnimalFace, { look }));
    const svg = new DOMParser().parseFromString(renderToStaticMarkup(face), "image/svg+xml");
    const [backdrop, half] = Array.from(svg.getElementsByTagName("g"));
    const coat = half.getElementsByTagName("path")[0];
    const marking = Array.from(half.getElementsByTagName("path")).find(p => p.hasAttribute("clip-path"))!;
    const field = Array.from(backdrop.childNodes).map(shape => shape.toString()).join("");
    return [field, coat.getAttribute("fill"), marking.getAttribute("d")];
  });
  for (const [i, a] of portraits.entries()) {
    for (const b of portraits.slice(i + 1)) expect(a.filter((v, k) => v !== b[k]).length).toBeGreaterThanOrEqual(2);
  }
});

test("200 pseudorandom siblings have distinct rendered signatures, excluding IDs, labels and agent badges", () => {
  const signatures = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const key = createHash("sha256").update(`animal-sample-v1:${i}`).digest("hex");
    const look = identity("/work/orchard", "claude:" + key);
    const svg = createElement("svg", null, createElement(AnimalFace, { look }));
    signatures.add(renderToStaticMarkup(svg).replace(/ (id|href|clip-path)="[^"]*"/g, ""));
  }
  expect(200 - signatures.size).toBe(0);
});
