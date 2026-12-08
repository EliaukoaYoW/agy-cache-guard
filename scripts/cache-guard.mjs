#!/usr/bin/env node
/**
 * agy-cache-guard — Ultra-lightweight PreInvocation guard hook for Google Antigravity.
 * Zero external dependencies. Fail-open on any I/O or parse error.
 * Never injects systemMessage steps, so it never mutates or invalidates prompt cache.
 */

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PLUGIN_ROOT = process.env.PLUGIN_ROOT || dirname(__dirname);

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  minContextTokens: 180000,
  minIdleMinutes: 10,
  mode: "confirm", // "confirm" | "strict" | "warn_only"
  bypassWindowSeconds: 120,
  language: "en", // "en" | "zh" | "auto"
  desktopNotification: false,
});

function readJsonSafe(path) {
  try {
    if (!path || !existsSync(path)) return null;
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function toFiniteNumber(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function loadConfig({ pluginRoot = PLUGIN_ROOT, pluginData = process.env.PLUGIN_DATA, env = process.env } = {}) {
  const base = readJsonSafe(join(pluginRoot, "config.json")) || {};
  const userDataDir = pluginData || join(homedir(), ".gemini", "antigravity", "plugin_data", "agy-cache-guard");
  const userOverride = readJsonSafe(join(userDataDir, "config.json")) || {};
  const merged = { ...DEFAULT_CONFIG, ...base, ...userOverride };

  if (env.AGY_CACHE_GUARD_ENABLED !== undefined) {
    merged.enabled = !/^(0|false|no|off)$/i.test(String(env.AGY_CACHE_GUARD_ENABLED).trim());
  }
  if (env.AGY_CACHE_GUARD_MIN_TOKENS !== undefined) {
    merged.minContextTokens = toFiniteNumber(env.AGY_CACHE_GUARD_MIN_TOKENS, merged.minContextTokens);
  }
  if (env.AGY_CACHE_GUARD_MIN_IDLE_MIN !== undefined) {
    merged.minIdleMinutes = toFiniteNumber(env.AGY_CACHE_GUARD_MIN_IDLE_MIN, merged.minIdleMinutes);
  }
  if (env.AGY_CACHE_GUARD_MODE) {
    const m = String(env.AGY_CACHE_GUARD_MODE).trim().toLowerCase();
    if (m === "confirm" || m === "strict" || m === "warn_only") merged.mode = m;
  }
  if (env.AGY_CACHE_GUARD_BYPASS_SEC !== undefined) {
    merged.bypassWindowSeconds = toFiniteNumber(env.AGY_CACHE_GUARD_BYPASS_SEC, merged.bypassWindowSeconds);
  }
  if (env.AGY_CACHE_GUARD_LANG) {
    const l = String(env.AGY_CACHE_GUARD_LANG).trim().toLowerCase();
    if (l === "en" || l === "zh" || l === "auto") merged.language = l;
  }

  return {
    enabled: Boolean(merged.enabled),
    minContextTokens: toFiniteNumber(merged.minContextTokens, DEFAULT_CONFIG.minContextTokens),
    minIdleMinutes: toFiniteNumber(merged.minIdleMinutes, DEFAULT_CONFIG.minIdleMinutes),
    mode: ["confirm", "strict", "warn_only"].includes(merged.mode) ? merged.mode : DEFAULT_CONFIG.mode,
    bypassWindowSeconds: toFiniteNumber(merged.bypassWindowSeconds, DEFAULT_CONFIG.bypassWindowSeconds),
    language: ["en", "zh", "auto"].includes(merged.language) ? merged.language : DEFAULT_CONFIG.language,
    desktopNotification: Boolean(merged.desktopNotification),
  };
}

function readTailText(filePath, maxBytes) {
  const size = statSync(filePath).size;
  if (size <= 0) return "";
  const bytesToRead = Math.min(size, maxBytes);
  const start = size - bytesToRead;
  const buf = Buffer.allocUnsafe(bytesToRead);
  const fd = openSync(filePath, "r");
  try {
    readSync(fd, buf, 0, bytesToRead, start);
  } finally {
    closeSync(fd);
  }
  let text = buf.toString("utf8");
  if (start > 0) {
    const firstNewline = text.indexOf("\n");
    if (firstNewline >= 0) text = text.slice(firstNewline + 1);
  }
  return text;
}

/**
 * Tail-scans transcript.jsonl for the latest completed PLANNER_RESPONSE with token usage.
 * Detects if a CHECKPOINT compaction occurred after that response so we avoid false positives.
 */
export function parseTranscriptTail(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return null;

  const sizes = [512 * 1024, 2 * 1024 * 1024, 8 * 1024 * 1024];
  const fileSize = statSync(transcriptPath).size;

  for (const limit of sizes) {
    const text = readTailText(transcriptPath, limit);
    const lines = text.split("\n");
    let sawCheckpointAfterPlanner = false;

    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      let step;
      try {
        step = JSON.parse(line);
      } catch {
        continue;
      }

      if (step.type === "CHECKPOINT") {
        sawCheckpointAfterPlanner = true;
        continue;
      }

      if (step.type === "PLANNER_RESPONSE") {
        const inputTokens = Number(step.input_tokens) || 0;
        const cacheReadTokens = Number(step.cache_read_tokens) || 0;
        const totalContextTokens = inputTokens + cacheReadTokens;
        if (totalContextTokens <= 0) continue;

        const createdAtMs = step.created_at ? Date.parse(step.created_at) : NaN;
        if (!Number.isFinite(createdAtMs)) continue;

        return {
          stepIndex: Number.isInteger(step.step_index) ? step.step_index : -1,
          createdAtMs,
          inputTokens,
          cacheReadTokens,
          totalContextTokens,
          model: typeof step.model === "string" ? step.model : "",
          compactedAfter: sawCheckpointAfterPlanner,
        };
      }
    }

    if (fileSize <= limit) break;
  }

  return null;
}

function resolveStatePath(pluginData = process.env.PLUGIN_DATA) {
  const dir = pluginData || join(tmpdir(), "agy-cache-guard");
  return join(dir, "state.json");
}

function loadState(statePath, nowMs) {
  const raw = readJsonSafe(statePath);
  if (!raw) return {};
  const cleaned = {};
  const ttlMs = 24 * 60 * 60 * 1000;
  for (const [key, entry] of Object.entries(raw)) {
    if (entry && Number.isFinite(entry.warnedAtMs) && nowMs - entry.warnedAtMs < ttlMs) {
      cleaned[key] = entry;
    }
  }
  return cleaned;
}

function saveState(statePath, state) {
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n", "utf8");
  } catch {
    // Fail-open: state persistence errors must never block the agent.
  }
}

export function resolveLanguage(langSetting, lastUserInput = "", env = process.env) {
  if (langSetting === "zh" || langSetting === "en") return langSetting;
  if (/[\u4E00-\u9FFF]/.test(String(lastUserInput || ""))) return "zh";
  const locale = String(env.LC_ALL || env.LANG || "");
  if (/^zh/i.test(locale)) return "zh";
  return "en";
}

function formatTokensK(tokens) {
  return `${(tokens / 1000).toFixed(1)}K`;
}

function formatDuration(idleMs, lang) {
  const totalSec = Math.max(0, Math.round(idleMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (lang === "zh") {
    if (hours > 0) return `${hours}小时${mins}分`;
    return secs > 0 ? `${mins}分${secs}秒` : `${mins}分钟`;
  }
  if (hours > 0) return `${hours}h ${mins}m`;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export function formatWarningMessage({ contextTokens, idleMs, config, lang }) {
  const ctxStr = formatTokensK(contextTokens);
  const minCtxStr = `${Math.round(config.minContextTokens / 1000)}K`;
  const idleStr = formatDuration(idleMs, lang);

  if (lang === "zh") {
    const bypassLine =
      config.mode === "confirm"
        ? `3. 如确认继续，请在 ${config.bypassWindowSeconds} 秒内重新发送一次即可单次放行。`
        : "3. 如需调整阈值或关闭拦截，请修改 config.json。";
    return [
      "[Agy Cache Guard] 检测到高额 0% 缓存冷启动风险（已在调用模型前暂停）",
      `- 当前上下文：约 ${ctxStr} tokens（阈值：${minCtxStr}）`,
      `- 空闲时长：${idleStr}（阈值：${config.minIdleMinutes}分钟）`,
      "- 暂停原因：大上下文会话静置较久后继续，极易触发 0% 缓存命中并按全量未命中输入计费。",
      "",
      "建议操作：",
      "1. 先执行 /compact 压缩上下文。",
      "2. 新开会话，仅带入关键文件路径或简短摘要继续。",
      bypassLine,
    ].join("\n");
  }

  const bypassLine =
    config.mode === "confirm"
      ? `3. Send your message again within ${config.bypassWindowSeconds}s to proceed anyway (one-time bypass).`
      : "3. Adjust thresholds or mode in config.json if you want to continue.";
  return [
    "[Agy Cache Guard] High 0% prompt-cache cold-start risk detected (paused before model call)",
    `- Current context: ~${ctxStr} tokens (threshold: ${minCtxStr})`,
    `- Idle time: ${idleStr} (threshold: ${config.minIdleMinutes}m)`,
    "- Why paused: Resuming a large idle session frequently misses prompt cache (0%) and bills the entire context as uncached input.",
    "",
    "Recommended actions:",
    "1. Run /compact to shrink the context first.",
    "2. Start a new conversation with key file paths or a short handoff summary.",
    bypassLine,
  ].join("\n");
}

function sendDesktopNotification(title, body) {
  try {
    if (process.platform === "darwin") {
      const esc = s => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const child = spawn("osascript", ["-e", `display notification "${esc(body)}" with title "${esc(title)}"`], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
    } else if (process.platform === "linux") {
      const child = spawn("notify-send", [title, body], { detached: true, stdio: "ignore" });
      child.unref();
    }
  } catch {
    // Best-effort notification only.
  }
}

export function evaluateGuard(payload, { config = loadConfig(), nowMs = Date.now(), statePath = resolveStatePath(), env = process.env } = {}) {
  if (!config.enabled) return {};

  const transcriptPath = payload?.transcriptPath;
  const conversationId = payload?.conversationId || transcriptPath || "";
  if (!transcriptPath || !conversationId) return {};

  const snapshot = parseTranscriptTail(transcriptPath);
  if (!snapshot || snapshot.compactedAfter) return {};

  const idleMs = nowMs - snapshot.createdAtMs;
  const minIdleMs = config.minIdleMinutes * 60 * 1000;

  if (snapshot.totalContextTokens < config.minContextTokens || idleMs < minIdleMs) {
    return {};
  }

  const lang = resolveLanguage(config.language, payload?.lastUserInput, env);

  if (config.mode === "warn_only") {
    if (config.desktopNotification) {
      const ctxStr = formatTokensK(snapshot.totalContextTokens);
      const idleStr = formatDuration(idleMs, lang);
      const body =
        lang === "zh"
          ? `上下文约 ${ctxStr}，已空闲 ${idleStr}，本轮可能触发 0% 缓存冷启动。`
          : `Context ~${ctxStr}, idle ${idleStr}. High risk of 0% prompt-cache cold start.`;
      sendDesktopNotification("Agy Cache Guard", body);
    }
    return {};
  }

  if (config.mode === "confirm") {
    const state = loadState(statePath, nowMs);
    const prev = state[conversationId];
    const withinBypassWindow =
      prev &&
      prev.stepIndex === snapshot.stepIndex &&
      nowMs - prev.warnedAtMs <= config.bypassWindowSeconds * 1000;

    if (withinBypassWindow) {
      delete state[conversationId];
      saveState(statePath, state);
      return {};
    }

    state[conversationId] = { stepIndex: snapshot.stepIndex, warnedAtMs: nowMs };
    saveState(statePath, state);
  }

  const userMessage = formatWarningMessage({
    contextTokens: snapshot.totalContextTokens,
    idleMs,
    config,
    lang,
  });

  if (config.desktopNotification) {
    const ctxStr = formatTokensK(snapshot.totalContextTokens);
    const idleStr = formatDuration(idleMs, lang);
    const body =
      lang === "zh"
        ? `已暂停：上下文约 ${ctxStr}，空闲 ${idleStr}。`
        : `Paused: context ~${ctxStr}, idle ${idleStr}.`;
    sendDesktopNotification("Agy Cache Guard", body);
  }

  return {
    terminationBehavior: "terminate",
    injectSteps: [
      {
        errorMessage: {
          userMessage,
        },
      },
    ],
  };
}

function main() {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", chunk => {
    raw += chunk;
  });
  process.stdin.on("end", () => {
    try {
      const payload = JSON.parse(raw || "{}");
      const output = evaluateGuard(payload);
      process.stdout.write(JSON.stringify(output) + "\n");
    } catch {
      process.stdout.write("{}\n");
    }
  });
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isDirectExecution()) {
  main();
}
