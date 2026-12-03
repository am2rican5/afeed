// Visual identity v1: FNV-1a over JavaScript UTF-16 code units, with no normalization.
// Project paths are exact; session keys include the provider (see sessionKey).
export function identityHash(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

export const sessionKey = ({ provider, session }: { provider: string; session: string }) => `${provider}:${session}`;

// Keep these indices stable across locales and releases.
const adjectives = "amber brisk calm clear cool dawn deep dry fair fast fine fresh gold gray keen kind late mild mint mist neat pale pink plum pure red rose sage soft still wild warm".split(" ");
const nouns = "ash bay bee birch brook clay cove crow dawn dune elm fern fir flax fog gale glen hill iris jade lake lark leaf lime moss oak pine reed sage silk snow wren".split(" ");
export function sessionName(key: string, title?: string | null) {
  if (title) return title;
  const hash = identityHash(key);
  return `${adjectives[hash % adjectives.length]}-${nouns[(hash >>> 16) % nouns.length]}`;
}
export const patterns = ["dots", "ruled", "waves", "grid", "contours", "rings", "stitches", "weave", "scales", "sprigs"] as const;
export const animals = ["penguin", "lion", "cat", "fox", "bear", "panda", "owl", "rabbit", "dog", "koala", "frog", "tiger"] as const;
export type Animal = typeof animals[number];

// Paper, printing ink and the darker night paper are tuned together, not inverted.
const colors = [
  [6, "#f3cfc1", "#452820", "#412b28", "#f7ddd3"],
  [30, "#f3d5ac", "#49321e", "#443425", "#f7dfc1"],
  [51, "#e9dfa8", "#39351e", "#3d3925", "#f3ebc5"],
  [84, "#d4dfb1", "#30391e", "#323b29", "#e4ebd1"],
  [142, "#c4dfc9", "#1e3c29", "#243c30", "#d6eede"],
  [173, "#b7dfd6", "#193c36", "#203c39", "#d2ede6"],
  [201, "#c1dfeb", "#223d49", "#233946", "#daf0f5"],
  [225, "#cbd7f2", "#29374c", "#2b344b", "#e0e9fa"],
  [261, "#dcd1ed", "#382d48", "#383047", "#ebe0f6"],
  [300, "#e5cde4", "#462b44", "#402e41", "#f3ddf0"],
  [337, "#efcbd5", "#492b39", "#432d37", "#f8dee5"],
] as const;

type Palette = { background: string; title: string };
export interface Identity {
  hue: number;
  light: Palette;
  dark: Palette;
  pattern: typeof patterns[number];
  animal: Animal;
  avatarSeed: number;
}

export function identity(project: string, session: string): Identity {
  const projectSeed = identityHash(project), avatarSeed = identityHash(session);
  const [hue, paper, ink, night, chalk] = colors[projectSeed % colors.length];
  return { hue, light: { background: paper, title: ink }, dark: { background: night, title: chalk },
    pattern: patterns[avatarSeed % patterns.length], animal: animals[projectSeed % animals.length], avatarSeed };
}
