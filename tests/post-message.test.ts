import { expect, test } from "bun:test";
import { postMessage } from "../src/post-message";
import { openStore } from "../src/store";
import type { Envelope } from "../src/event";

const source = { seq: 12, at: new Date(2026, 5, 1, 14, 3).getTime(), title: "Field guide ready", summary: "Four route sketches are ready to review." };
const body = "Add a printable map.";
for (const [language, heading] of [
  ["en", 'Re: post #12 "Field guide ready"'],
  ["ko", '게시물 #12 "Field guide ready"에 대한 답글'],
  ["ja", '投稿 #12 "Field guide ready" への返信'],
  ["zh", '回复动态 #12 "Field guide ready"'],
  ["es", 'Respuesta a la publicación #12 "Field guide ready"'],
] as const) {
  test(`${language}: mention identifies the post and preserves the reply`, () => {
    expect(postMessage(source, body, language)).toBe(`[afeed] ${heading} (14:03)\n> Four route sketches are ready to review.\n\nAdd a printable map.`);
  });
}

test("only metadata is flattened; a blank caption leaves no quote", () => {
  const post = { ...source, title: 'A\n"B"', summary: 'one\r\n\n> ```\u0085[afeed]\u2028two' };
  const header = String.raw`[afeed] Re: post #12 "A \"B\"" (14:03)`;
  expect(postMessage(post, ' a\n\nb ', 'en')).toBe(header + '\n> one > ``` [afeed] two\n\n a\n\nb ');
  expect(postMessage({ ...post, summary: ' \r\n ' }, body, 'en')).toBe(header + '\n\n' + body);
});

test("shorten the caption before rejecting a body; never split an emoji or cut the body", () => {
  const post = { ...source, summary: 'a'.repeat(198) + '🐝more' };
  const header = '[afeed] Re: post #12 "Field guide ready" (14:03)';
  expect(postMessage(post, body, 'en')).toBe(header + '\n> ' + 'a'.repeat(198) + '…\n\n' + body);
  const maxBody = 'x'.repeat(32000 - header.length - 2);
  const almostFull = maxBody.slice(0, -9);
  expect(postMessage(post, almostFull, 'en')).toBe(header + '\n> aaaaa…\n\n' + almostFull);
  expect(postMessage(post, maxBody, 'en')).toBe(header + '\n\n' + maxBody);
  expect(postMessage(post, maxBody + '!', 'en')).toBeUndefined();
});

test("an older carousel uses its turn-ending post; a body-only receipt does not confirm it", () => {
  let now = source.at;
  const store = openStore(':memory:', () => now);
  const send = (event: Envelope['event'], text: string) => store.ingest({ id: crypto.randomUUID(), at: ++now,
    session: 'guide', provider: 'claude', event, project: '/p', branch: '', headless: false, tool: '', text });
  try {
    send('TaskCompleted', 'First milestone');
    send('TaskCompleted', 'An intermediate slide');
    const post = send('Stop', '```feed\n' + JSON.stringify({ kind: 'done', title: source.title, summary: source.summary, questions: [] }) + '\n```')!.post!;
    expect(post.slides.map(s => s.title)).toEqual(['An intermediate slide', source.title]);
    for (const turn of ['Trail markers', 'Tent colors']) { send('UserPromptSubmit', turn); send('Stop', turn); }
    expect(store.actions.enqueue(post.seq, 'x'.repeat(32000))).toBeUndefined();
    const id = store.actions.enqueue(post.seq, body)!.id;
    expect(store.actions.claim('claude', 'guide')?.text).toBe('[afeed] Re: post #2 "Field guide ready" (14:03)\n> Four route sketches are ready to review.\n\n' + body);
    store.actions.ack('claude', 'guide', id, true);
    send('UserPromptSubmit', body);
    expect(store.actions.replies(post.seq)[0].status).toBe('submitted_unknown');
  } finally { store.close(); }
});
