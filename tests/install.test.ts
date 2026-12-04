import { test, expect } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { sandbox } from "./lab";
import { install, plugin } from "../src/install";

const legacyManifest = JSON.stringify({
  name: "afeed", version: "0.3.0",
  description: "Local interactive session feed", author: { name: "afeed" },
});

function downgradeReceipt(path: string, legacyDir = false) {
  const saved = JSON.parse(readFileSync(path, "utf8"));
  delete saved.pluginVersion;
  if (legacyDir) delete saved.pluginDir;
  writeFileSync(path, JSON.stringify(saved));
}
for (const original of [
  undefined,
  " {  }\r\n",
  '{ "hooks" : {"Stop" : [ { "hooks": [] }  ],"SessionEnd": [  ]}, "description":"안녕" }\r\n',
])
  test(`fake HOME round trip: ${original ?? "absent"}`, async () => {
    const lab = await sandbox();
    try {
      const calls: string[][] = [],
        opts = {
          home: lab.home,
          agents: "claude,codex", skill: false,
          mac: true,
          control: (...argv: string[]) => {
            calls.push(argv);
            return argv[0] !== "print";
          },
        };
      const agent = join(
        lab.home,
        "Library/LaunchAgents/dev.afeed.serve.plist",
      );
      const path = join(lab.home, ".codex/hooks.json");
      if (original !== undefined) {
        mkdirSync(join(lab.home, ".codex"));
        writeFileSync(path, original);
      }
      install(lab.dir, lab.exe, false, opts);
      const plist = readFileSync(agent, "utf8");
      expect(plist).toContain("<string>dev.afeed.serve</string>");
      expect(plist).toContain(
        `<string>${lab.exe}</string><string>serve</string>`,
      );
      expect(plist).toContain("<key>KeepAlive</key><true/>");
      expect(calls.at(-1)).toEqual([
        "bootstrap",
        `gui/${process.getuid?.()}`,
        agent,
      ]);
      expect(statSync(join(lab.dir, "token")).mode & 0o777).toBe(0o600);
      const installed = readFileSync(path, "utf8");
      expect(
        JSON.parse(installed).hooks.SessionStart[0].hooks[0].command,
      ).toContain("hook codex SessionStart");
      expect(
        JSON.parse(
          readFileSync(
            join(lab.home, ".claude/skills/afeed-hooks/hooks/hooks.json"),
            "utf8",
          ),
        ).hooks.PostToolUse[0].hooks[0].async,
      ).toBe(true);
      install(lab.dir, lab.exe, false, opts);
      expect(readFileSync(path, "utf8")).toBe(installed);
      install(lab.dir, lab.exe, true, opts);
      expect(existsSync(agent)).toBe(false);
      expect(existsSync(join(lab.home, ".claude/skills/afeed-hooks"))).toBe(false);
      expect(existsSync(path) ? readFileSync(path, "utf8") : undefined).toBe(
        original,
      );
    } finally {
      await lab.dispose();
    }
  });
test("uninstall preserves a later user edit instead of restoring a backup", async () => {
  const lab = await sandbox();
  try {
    const opts = { home: lab.home, mac: false, agents: "claude,codex", skill: false };
    install(lab.dir, lab.exe, false, opts);
    const path = join(lab.home, ".codex/hooks.json");
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace(
        '"hooks":{',
        '"description" : "later", "hooks":{',
      ),
    );
    install(lab.dir, lab.exe, true, opts);
    expect(readFileSync(path, "utf8")).toBe('{\"description\" : \"later\" }');
  } finally {
    await lab.dispose();
  }
});
for (const phase of [1,2] as const) test(`phase ${phase} upgrade preserves trusted Codex definitions`, async () => {
  const lab = await sandbox();
  try {
    const opts = { home: lab.home, mac: false, agents: "claude,codex", skill: false };
    install(lab.dir, lab.exe, false, opts);
    const path = join(lab.home, ".codex/hooks.json"),
      before = JSON.parse(readFileSync(path, "utf8"));
    if (phase === 1) delete before.hooks.PermissionRequest;
    delete before.hooks.SubagentStop;
    writeFileSync(path, JSON.stringify(before));
    downgradeReceipt(join(lab.dir, "install.json"));
    for (const [file, body] of plugin(lab.exe, lab.dir, phase))
      writeFileSync(join(lab.home, ".claude/skills/afeed-hooks", file), body);
    install(lab.dir, lab.exe, false, opts);
    const after = JSON.parse(readFileSync(path, "utf8"));
    expect(after.hooks.PermissionRequest[0].hooks[0].timeout).toBe(601);
    if (phase === 1) delete after.hooks.PermissionRequest;
    expect(after.hooks.SubagentStop[0].hooks[0].command).toEndWith("hook codex SubagentStop");
    delete after.hooks.SubagentStop;
    expect(after).toEqual(before);
  } finally {
    await lab.dispose();
  }
});

for (const modified of [false, true]) test(`rename installed Claude plugin (modified: ${modified})`, async () => {
  const lab = await sandbox();
  try {
    const opts = { home: lab.home, mac: false, agents: "claude,codex", skill: false };
    install(lab.dir, lab.exe, false, opts);
    const manifest = join(lab.home, ".claude/skills/afeed-hooks/.claude-plugin/plugin.json");
    const codex = join(lab.home, ".codex/hooks.json");
    const before = readFileSync(codex);
    downgradeReceipt(join(lab.dir, "install.json"));
    const body = modified ? legacyManifest.replace("interactive", "custom") : legacyManifest;
    writeFileSync(manifest, body);
    if (modified) {
      expect(() => install(lab.dir, lab.exe, false, opts)).toThrow("Modified plugin");
      expect(readFileSync(manifest, "utf8")).toBe(body);
    } else {
      install(lab.dir, lab.exe, false, opts);
      expect(JSON.parse(readFileSync(manifest, "utf8"))).toMatchObject({
        name: "afeed-hooks", version: lab.run(["--version"]).stdout.trim(),
      });
    }
    expect(readFileSync(codex)).toEqual(before);
  } finally {
    await lab.dispose();
  }
});

for (const kind of ["original", "modified", "extra file", "linked skill"] as const)
  test(`legacy Claude plugin migration: ${kind}`, async () => {
    const lab = await sandbox();
    try {
      const opts = { home: lab.home, mac: false, agents: "claude,codex", skill: false };
      const hooks = join(lab.home, ".claude/skills/afeed-hooks");
      const old = join(lab.home, ".claude/skills/afeed");
      const receipt = join(lab.dir, "install.json");
      const codex = join(lab.home, ".codex/hooks.json");
      install(lab.dir, lab.exe, false, opts);
      const before = readFileSync(codex, "utf8");
      downgradeReceipt(receipt, true);
      writeFileSync(join(hooks, ".claude-plugin/plugin.json"), legacyManifest);
      const skill = join(lab.home, ".agents/skills/afeed");
      mkdirSync(skill, { recursive: true });
      writeFileSync(join(skill, "SKILL.md"), "distribution skill");
      if (kind === "linked skill") {
        renameSync(hooks, join(lab.home, "backup"));
        symlinkSync(skill, old);
      } else {
        renameSync(hooks, old);
        if (kind === "modified") writeFileSync(join(old, "hooks/register.js"), "user edit");
        if (kind === "extra file") writeFileSync(join(old, "notes.txt"), "user note");
      }
      install(lab.dir, lab.exe, false, opts);
      expect(readFileSync(codex, "utf8")).toBe(before);
      expect(existsSync(join(hooks, "hooks/hooks.json"))).toBe(true);
      expect(existsSync(old)).toBe(kind !== "original");
      if (kind === "original") symlinkSync(skill, old);
      install(lab.dir, lab.exe, true, opts);
      expect(existsSync(hooks)).toBe(false);
      if (kind === "modified") expect(readFileSync(join(old, "hooks/register.js"), "utf8")).toBe("user edit");
      if (kind === "extra file") expect(readFileSync(join(old, "notes.txt"), "utf8")).toBe("user note");
      if (kind === "original" || kind === "linked skill")
        expect(readFileSync(join(old, "SKILL.md"), "utf8")).toBe("distribution skill");
    } finally {
      await lab.dispose();
    }
  });

test("legacy uninstall cannot move a matching old plugin onto an unowned directory", async () => {
  const lab = await sandbox();
  try {
    const opts = { home: lab.home, mac: false, agents: "claude", skill: false };
    install(lab.dir, lab.exe, false, opts);
    const legacy = join(lab.home, ".claude/skills/afeed"), current = legacy + "-hooks";
    downgradeReceipt(join(lab.dir, "install.json"), true);
    writeFileSync(join(current, ".claude-plugin/plugin.json"), legacyManifest);
    renameSync(current, legacy); mkdirSync(current);
    install(lab.dir, lab.exe, true, opts);
    expect(readFileSync(join(legacy, ".claude-plugin/plugin.json"), "utf8")).toBe(legacyManifest);
    expect(existsSync(join(current, "hooks"))).toBe(false);
  } finally { await lab.dispose(); }
});

test("manual and unrelated jobs without matching receipts survive install and uninstall", async () => {
  for (const variant of [
    "manual",
    "different label",
    "different job",
    "program override",
  ]) {
    const lab = await sandbox();
    try {
      const dir = join(lab.home, "Library", "LaunchAgents"),
        path = join(dir, "dev.afeed.serve.plist");
      mkdirSync(dir, { recursive: true });
      const manual = `<plist version="1.0"><dict><key>KeepAlive</key><true/><key>EnvironmentVariables</key><dict><key>AFEED_DATA_DIR</key><string>${lab.dir}</string></dict><key>ProgramArguments</key><array><string>${variant === "different job" ? "/usr/bin/other" : lab.exe}</string><string>serve</string></array><key>Label</key><string>${variant === "different label" ? "other" : "dev.afeed.serve"}</string>${variant === "program override" ? "<key>Program</key><string>/usr/bin/other</string>" : ""}</dict></plist>`;
      writeFileSync(path, manual);
      const calls: string[] = [];
      const opts = {
        mac: true,
        home: lab.home,
        control: (op: string) => {
          calls.push(op);
          return op !== "print";
        },
      };
      install(lab.dir, lab.exe, false, opts);
      expect(calls).toEqual([]);
      expect(readFileSync(path, "utf8")).toBe(manual);
      const before = readFileSync(path, "utf8");
      calls.length = 0;
      install(lab.dir, lab.exe, true, opts);
      expect(calls).toEqual([]);
      expect(readFileSync(path, "utf8")).toBe(before);
    } finally {
      await lab.dispose();
    }
  }
});

for (const permanent of [false, true])
  test(`reload waits for removal and ${permanent ? "reports manual recovery" : "recovers on retry"}`, async () => {
    const lab = await sandbox();
    try {
      const domain = `gui/${process.getuid?.()}`;
      const file = join(lab.home, "Library/LaunchAgents/dev.afeed.serve.plist");
      let loaded = false, remaining = 0, attempts = 0;
      const opts = {
        home: lab.home, mac: true, sleep: () => {},
        control(op: string, ...args: string[]) {
          if (op === "bootout") remaining = 2;
          if (op === "print") {
            expect(args).toEqual([`${domain}/dev.afeed.serve`]);
            loaded = remaining-- > 0;
            return loaded;
          }
          if (op === "bootstrap") {
            expect(args).toEqual([domain, file]);
            expect(loaded).toBe(false);
            attempts++;
            if (attempts === 2 || (permanent && attempts > 2))
              throw Error("Bootstrap failed: 5");
            loaded = true;
          }
          return true;
        },
      };
      install(lab.dir, lab.exe, false, opts);
      const reload = () => install(lab.dir, lab.exe, false, opts);
      if (permanent)
        expect(reload).toThrow(`launchctl bootstrap ${domain} '${file}'`);
      else reload();
      expect(attempts).toBe(3);
      expect(remaining).toBe(-1);
      expect(loaded).toBe(!permanent);
    } finally {
      await lab.dispose();
    }
  });
