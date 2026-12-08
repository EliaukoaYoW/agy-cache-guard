import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_CONFIG, evaluateGuard, loadConfig, parseTranscriptTail } from "../scripts/cache-guard.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(__dirname, "..", "scripts", "cache-guard.mjs");

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "agy-cache-guard-test-"));
}

function writeTranscript(dir, steps) {
  const path = join(dir, "transcript.jsonl");
  writeFileSync(path, steps.map(s => JSON.stringify(s)).join("\n") + "\n", "utf8");
  return path;
}

test("allows when context is below 180K threshold", () => {
  const dir = makeTempDir();
  try {
    const now = Date.parse("2026-12-08T12:00:00Z");
    const tPath = writeTranscript(dir, [
      {
        step_index: 10,
        type: "PLANNER_RESPONSE",
        created_at: new Date(now - 20 * 60 * 1000).toISOString(),
        input_tokens: 5000,
        cache_read_tokens: 174999,
      },
    ]);
    const res = evaluateGuard(
      { conversationId: "c1", transcriptPath: tPath },
      { config: DEFAULT_CONFIG, nowMs: now, statePath: join(dir, "state.json") }
    );
    assert.deepEqual(res, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("allows when idle time is below 10 minutes", () => {
  const dir = makeTempDir();
  try {
    const now = Date.parse("2026-12-08T12:00:00Z");
    const tPath = writeTranscript(dir, [
      {
        step_index: 10,
        type: "PLANNER_RESPONSE",
        created_at: new Date(now - 9 * 60 * 1000 - 59 * 1000).toISOString(),
        input_tokens: 4000,
        cache_read_tokens: 250000,
      },
    ]);
    const res = evaluateGuard(
      { conversationId: "c2", transcriptPath: tPath },
      { config: DEFAULT_CONFIG, nowMs: now, statePath: join(dir, "state.json") }
    );
    assert.deepEqual(res, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("blocks in English by default when context >= 180K and idle >= 10m, then allows one-time bypass", () => {
  const dir = makeTempDir();
  try {
    const now = Date.parse("2026-12-08T12:00:00Z");
    const statePath = join(dir, "state.json");
    const tPath = writeTranscript(dir, [
      {
        step_index: 42,
        type: "PLANNER_RESPONSE",
        created_at: new Date(now - 15 * 60 * 1000).toISOString(),
        input_tokens: 6000,
        cache_read_tokens: 214000,
      },
    ]);

    const first = evaluateGuard(
      { conversationId: "c3", transcriptPath: tPath, lastUserInput: "continue" },
      { config: DEFAULT_CONFIG, nowMs: now, statePath }
    );
    assert.equal(first.terminationBehavior, "terminate");
    assert.match(first.injectSteps[0].errorMessage.userMessage, /220\.0K tokens/);
    assert.match(first.injectSteps[0].errorMessage.userMessage, /15m/);
    assert.match(first.injectSteps[0].errorMessage.userMessage, /one-time bypass/);

    // Second attempt within 120s on same step_index -> allowed
    const second = evaluateGuard(
      { conversationId: "c3", transcriptPath: tPath, lastUserInput: "continue" },
      { config: DEFAULT_CONFIG, nowMs: now + 30 * 1000, statePath }
    );
    assert.deepEqual(second, {});

    // Third attempt after bypass was consumed -> blocks again if still idle and unchanged
    const third = evaluateGuard(
      { conversationId: "c3", transcriptPath: tPath, lastUserInput: "continue" },
      { config: DEFAULT_CONFIG, nowMs: now + 60 * 1000, statePath }
    );
    assert.equal(third.terminationBehavior, "terminate");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("skips warning when CHECKPOINT compaction happened after last PLANNER_RESPONSE", () => {
  const dir = makeTempDir();
  try {
    const now = Date.parse("2026-12-08T12:00:00Z");
    const tPath = writeTranscript(dir, [
      {
        step_index: 100,
        type: "PLANNER_RESPONSE",
        created_at: new Date(now - 30 * 60 * 1000).toISOString(),
        input_tokens: 5000,
        cache_read_tokens: 450000,
      },
      {
        step_index: 101,
        type: "CHECKPOINT",
        created_at: new Date(now - 29 * 60 * 1000).toISOString(),
      },
    ]);
    const snap = parseTranscriptTail(tPath);
    assert.equal(snap.compactedAfter, true);

    const res = evaluateGuard(
      { conversationId: "c4", transcriptPath: tPath },
      { config: DEFAULT_CONFIG, nowMs: now, statePath: join(dir, "state.json") }
    );
    assert.deepEqual(res, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("supports zh and auto language selection", () => {
  const dir = makeTempDir();
  try {
    const now = Date.parse("2026-12-08T12:00:00Z");
    const tPath = writeTranscript(dir, [
      {
        step_index: 8,
        type: "PLANNER_RESPONSE",
        created_at: new Date(now - 12 * 60 * 1000).toISOString(),
        input_tokens: 190000,
        cache_read_tokens: 0,
      },
    ]);

    const zhRes = evaluateGuard(
      { conversationId: "c5", transcriptPath: tPath, lastUserInput: "hello" },
      { config: { ...DEFAULT_CONFIG, language: "zh" }, nowMs: now, statePath: join(dir, "s1.json") }
    );
    assert.match(zhRes.injectSteps[0].errorMessage.userMessage, /检测到高额 0% 缓存冷启动风险/);

    const autoZhRes = evaluateGuard(
      { conversationId: "c6", transcriptPath: tPath, lastUserInput: "帮我继续排查" },
      { config: { ...DEFAULT_CONFIG, language: "auto" }, nowMs: now, statePath: join(dir, "s2.json"), env: { LANG: "en_US.UTF-8" } }
    );
    assert.match(autoZhRes.injectSteps[0].errorMessage.userMessage, /检测到高额 0% 缓存冷启动风险/);

    const autoEnRes = evaluateGuard(
      { conversationId: "c7", transcriptPath: tPath, lastUserInput: "keep debugging" },
      { config: { ...DEFAULT_CONFIG, language: "auto" }, nowMs: now, statePath: join(dir, "s3.json"), env: { LANG: "en_US.UTF-8" } }
    );
    assert.match(autoEnRes.injectSteps[0].errorMessage.userMessage, /High 0% prompt-cache cold-start risk/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loads user override config and env vars cleanly", () => {
  const dir = makeTempDir();
  try {
    const rootDir = join(dir, "root");
    const dataDir = join(dir, "data");
    execFileSync("mkdir", ["-p", rootDir, dataDir]);
    writeFileSync(join(rootDir, "config.json"), JSON.stringify({ minContextTokens: 180000, minIdleMinutes: 10 }));
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ minContextTokens: 200000, language: "zh" }));

    const cfg = loadConfig({
      pluginRoot: rootDir,
      pluginData: dataDir,
      env: { AGY_CACHE_GUARD_MIN_IDLE_MIN: "15" },
    });
    assert.equal(cfg.minContextTokens, 200000);
    assert.equal(cfg.minIdleMinutes, 15);
    assert.equal(cfg.language, "zh");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("subprocess stdin/stdout E2E works with relative path and fails open on bad input", () => {
  const dir = makeTempDir();
  try {
    const tPath = writeTranscript(dir, [
      {
        step_index: 55,
        type: "PLANNER_RESPONSE",
        created_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
        input_tokens: 10000,
        cache_read_tokens: 200000,
      },
    ]);

    const payload = JSON.stringify({
      conversationId: "e2e-conv",
      transcriptPath: tPath,
      lastUserInput: "run tests",
    });

    const out = execFileSync(process.execPath, ["./scripts/cache-guard.mjs"], {
      cwd: join(__dirname, ".."),
      input: payload,
      encoding: "utf8",
      env: { ...process.env, PLUGIN_DATA: dir },
    });
    const parsed = JSON.parse(out);
    assert.equal(parsed.terminationBehavior, "terminate");
    assert.match(parsed.injectSteps[0].errorMessage.userMessage, /210\.0K tokens/);

    // Fail-open on malformed JSON
    const badOut = execFileSync(process.execPath, [SCRIPT_PATH], {
      input: "{not-json",
      encoding: "utf8",
      env: { ...process.env, PLUGIN_DATA: dir },
    });
    assert.deepEqual(JSON.parse(badOut), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
