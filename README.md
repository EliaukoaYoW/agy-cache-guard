<div align="center">
  <img src="./assets/logo.png" width="76" height="76" alt="Agy Cache Guard Logo" />
  <h1>Agy Cache Guard</h1>
  <p><strong>Ultra-lightweight <code>PreInvocation</code> guard hook for Google Antigravity</strong></p>
  <p>Stop silently burning your 5-hour and weekly quota on 0% prompt-cache cold starts in large idle sessions.</p>
  <p>
    <strong>English</strong> | <a href="README_ZH.md">简体中文</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Zero%20Dependencies-Node.js%2018%2B-10B981?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Antigravity-Native%20Plugin%20%26%20Hook-6366F1?style=flat-square" alt="Antigravity Native Plugin" />
    <img src="https://img.shields.io/badge/License-MIT-38BDF8?style=flat-square" alt="MIT License" />
  </p>
</div>

---

## Why This Exists

In long Google Antigravity sessions, a single innocent follow-up after stepping away can silently wipe out a huge slice of your quota.

In real multi-day telemetry across 1,300+ requests on Gemini 4 Neon (High):

| Idle Gap Between Requests | 0% Prompt Cache Rate | What Happens in a 300K to 500K Session |
| --- | ---: | --- |
| `0s to 60s` (active tool loop) | **0.4%** | Cache stays hot (~95% to 99% hit rate) |
| `1m to 10m` | **4% to 11%** | Occasional eviction |
| `10m to 30m` | **15.2%** | Noticeable cold-start risk |
| `> 30m` (stepped away / next day) | **65.5%** | Full 300K to 500K tokens billed as uncached input |

Over **64% of all uncached token burn** came from resuming large idle conversations (200K to 500K tokens) after being away for more than 10 minutes, or from delayed background wake-ups hitting stale giant contexts.

**Agy Cache Guard** steps in **before** the model call is sent.

---

## What It Does

When you trigger a model call in a session where:

- **Context size >= `180K` tokens** (configurable), **AND**
- **Idle time >= `10` minutes** since the last completed model response (configurable)

the `PreInvocation` hook pauses execution **before billing a single token** and shows:

<p align="center">
  <img src="assets/preview-en.png" alt="Agy Cache Guard Pause Preview" width="100%" />
</p>

```text
[Agy Cache Guard] High 0% prompt-cache cold-start risk detected (paused before model call)
- Current context: ~265.7K tokens (threshold: 180K)
- Idle time: 18m 42s (threshold: 10m)
- Why paused: Resuming a large idle session frequently misses prompt cache (0%) and bills the entire context as uncached input.

Recommended actions:
1. Run /compact to shrink the context first.
2. Start a new conversation with key file paths or a short handoff summary.
3. Send your message again within 120s to proceed anyway (one-time bypass).
```

### Design Principles

- **Zero prompt-cache pollution**: Uses Antigravity's native `errorMessage` UI feedback on block and returns `{}` on pass. Never injects `systemMessage` into your trajectory, so it never mutates your prompt prefix.
- **One-time confirm-to-bypass**: Want to continue anyway? Simply send your message again within `120s` and the hook automatically lets that turn through.
- **Compaction-aware**: Detects `CHECKPOINT` steps after the last response so compacted conversations never trigger false warnings.
- **Ultra-fast & zero dependencies**: Pure Node.js standard library, tail-reads only the end of `transcript.jsonl` (typically `< 10ms`).
- **Fail-open**: Any unexpected file or parse error outputs `{}` so it never blocks your workflow.

---

## Quick Install

### Option 1: Shell Installer (macOS / Linux)

```sh
git clone https://github.com/EliaukoaYoW/agy-cache-guard.git
cd agy-cache-guard
sh ./install.sh
```

Want Chinese warning messages locally?

```sh
sh ./install.sh --lang zh
```

### Option 2: PowerShell Installer (Windows)

```powershell
git clone https://github.com/EliaukoaYoW/agy-cache-guard.git
cd agy-cache-guard
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

### Option 3: Ask Antigravity to Install It

Paste this prompt into Antigravity:

> Please install `agy-cache-guard` from https://github.com/EliaukoaYoW/agy-cache-guard using its bundled install script, run `node --test` to verify, and confirm the plugin is discovered.

### Uninstall

```sh
sh ./uninstall.sh
# Or keep your custom config.json:
sh ./uninstall.sh --keep-config
```

---

## Configuration

Default settings live in `config.json`:

```json
{
  "enabled": true,
  "minContextTokens": 180000,
  "minIdleMinutes": 10,
  "mode": "confirm",
  "bypassWindowSeconds": 120,
  "language": "en",
  "desktopNotification": false
}
```

To customize settings **without losing them on updates**, create or edit:

- macOS / Linux: `~/.gemini/antigravity/plugin_data/agy-cache-guard/config.json`
- Windows: `%USERPROFILE%\.gemini\antigravity\plugin_data\agy-cache-guard\config.json`

| Field | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Master on/off switch |
| `minContextTokens` | `180000` | Minimum context size (`input_tokens + cache_read_tokens`) to trigger guard |
| `minIdleMinutes` | `10` | Minimum idle duration (in minutes) since the last model response |
| `mode` | `"confirm"` | `"confirm"` (pause once, resend within bypass window to proceed), `"strict"` (always pause), or `"warn_only"` (never block; optionally fire desktop notification) |
| `bypassWindowSeconds` | `120` | Grace window (seconds) for one-time confirm-to-bypass in `"confirm"` mode |
| `language` | `"en"` | `"en"`, `"zh"`, or `"auto"` (detects CJK prompt or system locale) |
| `desktopNotification` | `false` | Optional OS notification on macOS (`osascript`) / Linux (`notify-send`) |

You can also override any setting via environment variables:
`AGY_CACHE_GUARD_ENABLED`, `AGY_CACHE_GUARD_MIN_TOKENS`, `AGY_CACHE_GUARD_MIN_IDLE_MIN`, `AGY_CACHE_GUARD_MODE`, `AGY_CACHE_GUARD_BYPASS_SEC`, `AGY_CACHE_GUARD_LANG`.

---

## How It Works

```text
User sends message (or background task wakes session)
        |
        v
PreInvocation hook runs scripts/cache-guard.mjs (< 10ms)
        |
        +--> Tail-reads transcript.jsonl for latest PLANNER_RESPONSE
        |
        +--> Context < 180K OR Idle < 10m OR compacted? ---> Output {} (proceed, zero overhead)
        |
        +--> Already warned within 120s for same step? ----> Output {} (one-time bypass)
        |
        +--> Otherwise ------------------------------------> Output terminate + UI errorMessage
```

---

## Development & Tests

Zero dependencies, standard Node.js test runner:

```sh
node --test
```

---

## License

[MIT](LICENSE)
