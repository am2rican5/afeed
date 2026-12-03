import type { Card, Post } from "../src/event";
import { Snapshot, type SnapshotMedia } from "./Preview";

// Two original printing plates per subject. The session selects the cut and angle;
// post order, translated copy and theme never change the drawing.
const plates = {
  question: ["M18 17h66v44H47L28 77V61H18z M36 33h30m-30 12h19", "M19 21h59v40H42L25 76V61h-6z M81 31h13v42H76l-5 9 M35 36h25m-25 12h16"],
  error: ["M50 11 92 78H8z M50 35v19m0 10v1", "M30 14h42l16 16v33L72 79H30L14 63V30z M51 31v23m0 10v1"],
  done: ["M51 8 63 14 77 14 83 27 92 37 88 51 87 64 74 71 64 80 50 77 36 80 26 71 13 64 12 51 8 37 17 27 23 14 37 14z M29 45l15 15 28-32", "M22 12h58v63H22z M15 22v61h56 M34 43l12 13 22-25"],
  progress: ["M8 71h23V52h23V33h25V15h16 M14 54l19-16 16 1 23-22m-13 0h13v12", "M10 72h25V55h24V38h24V16m0 0h14l-7 7 7 6H83 M11 58l14-13m13-4 12-11m12-4 12-11"],
  permission: ["M21 24 50 11l29 13v22c0 17-15 27-29 34-14-7-29-17-29-34z M49 35v17m0 10v1", "M22 32h56v43H22z M35 32v-6a15 15 0 0 1 30 0v6 M50 48v12"],
  candidates: ["M17 24h46v49H17z M29 15h46v49m-34-58h46v49 M27 59l9-11 8 7 9-15", "M12 30h47v43H12z M26 18h47v43m-34-55h48v44 M23 58l9-10 13 13"],
} satisfies Record<Card["kind"], string[]>;

export function coverMedia(post: Pick<Post, "title" | "deck" | "attachment">, local: boolean) {
  if (!local) return;
  for (const candidate of post.deck?.candidates ?? []) {
    if ("file" in candidate.preview) return { file: candidate.preview.file, title: candidate.title };
  }
  if (post.attachment && "file" in post.attachment) return { file: post.attachment.file, title: post.title };
}
export function CardArt({ kind, seed, media }: { kind: Card["kind"]; seed: number; media?: SnapshotMedia }) {
  if (media) return <Snapshot {...media} />;
  const d = plates[kind][seed % 2], angle = ((seed >>> 8) % 11) - 5;
  return <svg className="plate" viewBox="0 0 110 90" aria-hidden="true" focusable="false">
    <g fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round" transform={`rotate(${angle} 52 45)`}>
      <path d={d} strokeWidth="6" opacity=".14" transform="translate(4 4)" />
      <path d={d} strokeWidth="3.6" />
    </g>
  </svg>;
}
