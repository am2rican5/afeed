import { memo, useId } from "react";
import { identity, sessionKey, type Animal, type Identity } from "../src/identity";
import type { Provider } from "../src/event";
import { useLocale } from "./locale";
import { portrait } from "./portrait";

// A species owns its geometry. The session can recolor a plate but cannot
// select, resize or rotate one of its defining features.
type Trait = readonly [name: string, path: string];
interface Plate {
  outline: Trait;
  ear?: Trait;
  bib?: Trait;
  marks?: Trait;
  nose?: Trait;
}
const plates: Record<Animal, Plate> = {
  penguin: { outline: ["oval hood", "M32 11C17 10 12 23 12 37Q10 57 32 58Z"], bib: ["white face", "M32 37C27 25 22 22 18 28C10 43 18 56 32 55Z"], nose: ["short beak", "M32 39Q29 38 26 41L32 47Z"] },
  lion: { outline: ["mane", "M32 10 26 7 21 11 14 10 12 16 6 18 8 25 3 31 8 35 6 42 13 45 15 51 21 51 26 57 32 55Z"], ear: ["round ears", "M14 25Q10 12 20 16L25 23Z"], bib: ["inner face", "M32 18Q21 17 17 27C10 42 20 50 32 51Z"] },
  cat: { outline: ["pointed ears", "M32 21Q26 20 23 21L11 9Q8 7 9 14L11 32Q5 49 24 54L32 55Z"], ear: ["inner ears", "M13 15 20 23 14 26Z"], marks: ["whiskers", "M8 39 18 41 9 42ZM10 45l9-1-7 4Z"] },
  fox: { outline: ["pointed snout", "M32 21 23 20 10 8 10 30 5 37 11 38 9 42Q20 43 32 56Z"], ear: ["triangular ears", "M12 13 20 21 13 25Z"], bib: ["white cheeks", "M7 38Q22 36 32 49V56Q19 45 9 42Z"] },
  bear: { outline: ["round head", "M32 17C27 17 25 18 22 19C10 3 1 22 12 28C5 46 14 56 32 56Z"], ear: ["round ears", "M12 23C6 15 15 12 19 20Z"], bib: ["broad muzzle", "M32 38Q21 36 21 46Q22 53 32 53Z"] },
  panda: { outline: ["round head", "M32 17Q25 17 21 20C8 15 7 30 10 38Q9 55 32 56Z"], ear: ["black ears", "M12 27C1 21 8 6 18 11Q23 12 23 18Z"], marks: ["eye patches", "M13 39C12 32 20 23 25 27C32 32 20 48 14 43Z"] },
  owl: { outline: ["ear tufts", "M32 18Q23 19 10 10L12 27C5 45 16 54 32 57Z"], bib: ["facial discs", "M32 31C26 18 12 18 12 32C11 45 25 47 32 38Z"], marks: ["breast feathers", "M19 47l4 2 3-1-3 4Zm7 5 3 1 2-1-2 3Z"], nose: ["short beak", "M32 39Q29 38 26 41L32 47Z"] },
  rabbit: { outline: ["long upright ears", "M32 27 27 26C27-4 10-6 15 15L18 30C5 39 11 55 32 56Z"], ear: ["inner ears", "M22 26Q13 2 18 5Q23 7 24 25Z"] },
  dog: { outline: ["rounded muzzle", "M32 15Q13 13 11 30C9 49 16 56 32 55Z"], ear: ["floppy ears", "M22 16Q12 10 6 24C-2 45 12 47 16 33Z"], bib: ["muzzle patch", "M32 39Q20 38 20 46Q21 53 32 53Z"] },
  koala: { outline: ["fluffy round ears", "M32 18Q24 18 21 21C12 5 1 16 3 26L2 30 6 29 5 34Q9 38 14 32C7 46 18 56 32 55Z"], ear: ["inner ears", "M15 28Q5 34 7 23Q10 15 17 23Z"], nose: ["oval nose", "M32 32Q26 32 27 43Q27 46 32 46Z"] },
  frog: { outline: ["raised eye domes", "M32 26 27 24C26 7 8 10 10 26Q11 29 12 32C1 47 17 55 32 55Z"], bib: ["pale throat", "M32 43Q20 46 11 39Q10 53 32 54Z"] },
  tiger: { outline: ["broad head", "M32 18 22 19C12 5 3 17 12 27C5 46 15 55 32 55Z"], ear: ["round ears", "M13 22Q8 14 15 15L20 20Z"], marks: ["tiger stripes", "M15 22l8 5-5-7ZM9 32l11 4-12-1ZM9 40l12 1-11 3ZM26 18l4 10-1-11Z"], bib: ["white muzzle", "M32 38C24 36 19 41 21 46Q24 52 32 52Z"] },
};
const dark = "#302c30", cream = "#fff0d7";

export function AnimalFace({ look }: { look: Identity }) {
  const id = useId(), { animal, avatarSeed: bits } = look;
  const p = plates[animal];
  const { field, split, fur, marking, patch } = portrait(animal, look.hue, bits);
  const eyeX = 19 + (bits & 3), eyeY = animal === "frog" ? 22 : 32 + ((bits >>> 2) & 3);
  const eyeR = 2 + ((bits >>> 4) & 3) * .32;
  const beak = animal === "owl" || animal === "penguin";
  return <>
    <g>
      <circle cx="32" cy="32" r="32" fill={field} />
      {split && <path d="M0 32A32 32 0 0 1 64 32Z" fill={split} />}
    </g>
    <g id={id}>
      <path data-trait={p.outline[0]} d={p.outline[1]} fill={animal === "lion" ? "#734622" : fur} />
      <clipPath id={id + "-coat"}><path d={animal === "lion" ? p.bib![1] : p.outline[1]} /></clipPath>
      {animal === "lion" && <path data-trait={p.bib![0]} d={p.bib![1]} fill={fur} />}
      <path d={marking} fill={patch} clipPath={`url(#${id}-coat)`} />
      {p.ear && <path data-trait={p.ear[0]} d={p.ear[1]} fill={animal === "panda" ? dark : animal === "dog" ? patch : "#ce9987"} />}
      {p.bib && animal !== "lion" && <path data-trait={p.bib[0]} d={p.bib[1]} fill={cream} />}
      {p.marks && <path data-trait={p.marks[0]} d={p.marks[1]} fill={dark} />}
      <ellipse cx={eyeX} cy={eyeY} rx={eyeR + 1.3} ry={eyeR + 1.6} fill={cream} />
      <ellipse cx={eyeX} cy={eyeY} rx={eyeR} ry={eyeR * (bits & 2048 ? .8 : 1.15)} fill={dark} />
      <circle cx={eyeX - .65} cy={eyeY - .9} r=".75" fill="white" />
      {animal !== "frog" && <path data-trait={p.nose?.[0]} d={p.nose?.[1] ?? "M32 40Q25 38 28 43L32 46Z"} fill={beak ? "#e49a3f" : dark} />}
      {!beak && <path d={animal === "frog" ? "M32 46Q22 49 15 40" : "M32 45Q30 50 26 47"} fill="none" stroke={dark} strokeWidth="1.6" strokeLinecap="round" />}
      {(bits >>> 27) === 0 && <g fill="none" stroke={dark} strokeWidth="1.8"><circle cx={eyeX} cy={eyeY} r="6" /><path d={`M${eyeX + 6} ${eyeY}Q29 ${eyeY - 2} 32 ${eyeY}`} /></g>}
    </g>
    <use href={`#${id}`} transform="translate(64 0) scale(-1 1)" />
  </>;
}

type Subject = { project: string; provider: Provider; session: string } | { project: string; provider?: undefined; session?: undefined };
export const Avatar = memo(function Avatar({ subject }: { subject: Subject }) {
  const { t } = useLocale(), { project, provider, session } = subject;
  const look = identity(project, provider ? sessionKey({ provider, session }) : "");
  const label = [t(look.animal), project, provider && (provider === "claude" ? "Claude" : "Codex"), session].filter(Boolean).join(" · ");
  return <svg className="avatar" xmlns="http://www.w3.org/2000/svg" role="img" aria-label={label} viewBox="0 0 64 64">
    <AnimalFace look={look} />
    {provider && <g className="agent-mark" aria-hidden="true">
      <circle cx="53" cy="53" r="10" fill={provider === "claude" ? "#914631" : "#214968"} stroke="var(--surface)" strokeWidth="2" />
      <path d={provider === "claude" ? "m48 57 5-10 5 10m-8-3h6" : "m48 50 4 3-4 3m6 0h4"} fill="none" stroke="white" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
    </g>}
  </svg>;
});
