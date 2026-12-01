---
description: "A dedicated keyboard/mouse trigger for DeepSeek Harness voice input, with optional silence auto-stop, pre-recording composer focus, and send-after-transcription."
kind: "package-bundle"
---

# Voice Hotkey

English | [中文](README.md)

## Summary

This package provides an independent trigger for the built-in voice input (dictation), with two modes: Press once to start and again to stop, or hold the trigger and release to finish. The trigger is configurable and accepts keyboard combinations as well as mouse side buttons. Before recording starts, focus is returned to the composer with the caret at the end when needed; Press-once mode can also stop automatically after the configured period of silence once speech has started.

When the voice input plugin is not enabled, this package does not claim the key, and it reports the state in the interface instead of failing silently.

## Table of Contents

- [Install](#install)
- [Usage](#usage)
- [Key rules](#key-rules)
- [Silence auto-stop (Press-once mode only)](#silence-auto-stop-press-once-mode-only)
- [Send after transcription](#send-after-transcription)
- [When the voice plugin is unavailable](#when-the-voice-plugin-is-unavailable)
- [Known limitations](#known-limitations)
- [Compatibility](#compatibility)
- [License](#license)

-----

## Install

In Plugins → Add plugin, enter:

```
@shuning0128/dsh-voice-hotkey
```

A local directory path is also accepted. After installation, enable the package in the plugin list.

A Git checkout does not include `node_modules`. Before enabling a local source directory, run `npm install --ignore-scripts` there to install its declared dependencies; otherwise the missing `@deepseek-ai/schemastery` package can cause `ERR_MODULE_NOT_FOUND`.

Once enabled, a keyboard icon appears at the right end of the composer toolbar, indicating that the package is loaded:

![Keyboard icon at the right end of the composer toolbar](docs/images/composer-keyboard-icon.png)

A red icon means either no key is configured or voice input is currently unavailable. Clicking the icon opens the configuration page.

## Usage

1. Confirm that both "Voice input" and this package are enabled (see the previous section).
2. On first activation a setup prompt appears: click the capture field, press the desired combination (mouse side buttons are accepted), then click Save. Choosing Later skips the prompt; the key can be configured on the plugin detail page afterwards.
3. Use the configured trigger according to the selected mode. The Trigger option offers Press once (default) or Hold to talk; in hold mode the key starts recording and releasing it finishes immediately, while a press shorter than Minimum hold time (presets from 200 to 1000 ms; Manual settings accepts 100–2000 ms) is treated as an accidental touch and cancelled.

The configuration page offers key capture and a manual-input mode, plus Clear, Set as default (used by Restore default), the trigger options, silence auto-stop, and the auto-send settings. Changes take effect immediately without a restart.

## Key rules

- A key consists of modifiers plus one key, joined by `+`, case-insensitive, for example `ctrl+F8`, `meta+shift+D`, `ctrl+ArrowUp`.
- **Every key must include `ctrl`, `alt`, or `⌘` (meta).** `Shift` is an additional modifier only: used alone it conflicts with ordinary typing, and unmodified function or symbol keys conflict with editor and browser behavior.
- Exception: **mouse side buttons (`mouse4` back, `mouse5` forward) may be used alone**; their default behavior is empty. In the desktop shell **the right mouse button (`mouse3`) may also be used alone** — it fires immediately and the context menu is suppressed. The web build still requires a modifier for `mouse3` so the browser keeps its context menu.
- Available keys: `F1`–`F12`, letters, digits, symbol keys, arrow keys, `Home`/`End`, `PgUp`/`PgDn`, `Ins`/`Del`, `Space`, `Tab`, `Enter`.
- The numeric keypad uses distinct names: `num1`–`num0`, `num+` `num-` `num*` `num/` `num.`, `numenter`, `numequal`, `numcomma`. Main-row digits and keypad digits are independent; the main-row plus key can be written as `ctrl++` or `ctrl+plus`.
- Mouse buttons: `mouse1`–`mouse5` (1 left, 2 middle, 3 right, 4 back, 5 forward), also written `middle`/`back`/`forward`. Browser back/forward is a browser action that a page cannot reliably cancel; on the web, pair Mouse4/Mouse5 with a modifier or use the desktop app.
- **Saving checks the official shortcut catalog**: if the combination collides with a built-in DSH command (such as Open settings), or the catalog reports a reserved key, an unsupported browser combination, or a missing modifier, the configuration page explains why and **refuses to save**; the first-run setup prompt enforces the same rule. A complete recorded or manually entered binding is checked immediately: the field turns red and Save/Set as default are disabled. If the catalog service is unavailable, saving is allowed with an explicit "cannot check the official shortcut catalog" notice. Keypad keys and keys the catalog cannot name keep the plugin's minimal local rules.
- If a saved key later gains an official command, the plugin only warns that the combination is occupied; it does not unbind the key automatically.

Keys do not need to be typed: click the capture field and press the combination. While capturing, `Esc` cancels only the recording and leaves the configuration or setup dialog open.

## Silence auto-stop (Press-once mode only)

Disabled by default. **It only works in Press-once mode**; with Hold-to-talk selected, the setting is greyed out on the configuration page and has no effect. When enabled, a recording started by the trigger in Press-once mode is stopped and transcribed automatically after speech has been detected and the configured period of continuous silence has elapsed:

- **Speech must start first**: only silence after speech has been detected counts, so staying silent never stops the recording on its own.
- Silence period: the drop-down offers 1, 1.5, 2, 3, 4, and 5 seconds, default 2 seconds; click Manual settings on the row for any value from 1 to 30 seconds (one decimal place).
- Hold-to-talk does not use it: releasing the key already stops recording. Recordings started with the microphone button are also left alone.
- Analysis opens a separate microphone stream and is never routed to speakers; it does not change the official recording's echo cancellation. If the microphone is denied or analysis cannot start, the plugin gives up silently and recording continues.
- This is a lightweight volume-based check, not a speech model. Sustained loud background noise may be mistaken for speech; disable it in noisy environments.

Before recording starts, the plugin also returns focus to the composer and places the caret at the end when focus is elsewhere. If the composer already has focus, the caret and selection are left untouched, so the official transcription has a defined insertion point.

## Send after transcription

Disabled by default. When enabled, the draft is sent through the **current session's submit API** after the optional delay. The *busy-send* option decides what happens while the agent is busy:

- **Queue** (default): call the submit API; messages join the queue while the agent is busy.
- **Steer**: reads DSH's own busy-send behaviour. When that setting is *queue*, it presses Ctrl+Enter (⌘+Enter on macOS) to reverse it for this send; when it is *steer*, it presses Enter directly. No manual setting change is needed. If the setting cannot be read, auto-send is skipped; if the editor is unavailable, it falls back to the submit API (which may queue).

Send rules:

- Delay presets: Immediately, 1, 3, 5, 7, or 10 seconds; click Manual settings for any value from 0 to 120 seconds (`0` sends immediately).
- Press `Esc` during the delay to cancel. Starting another recording, disabling auto-send, or changing sessions also cancels it.
- Only recordings started by this package's trigger participate; recordings started with the microphone button do not.
- A send is considered only after the transcribing phase was observed and the draft revision advanced to non-empty content. Further draft or attachment edits during the delay, a disconnected editor, cancellation, or voice-input feedback prevent the send.
- On an older shell without session draft state or a submit API, the trigger still works but auto-send stays off.

## When the voice plugin is unavailable

This package depends on the voice input plugin. While that plugin is not enabled:

- The trigger does not respond and does not claim the key.
- Pressing the trigger shows a red notice below the composer with Enable or Open plugin actions.
- The plugin detail page shows a red notice at the top, and a badge appears beside the title.
- Enabling this package from the plugin list opens a dialog explaining the reason.
- Once voice input is enabled again, everything resumes without reinstalling this package.

Not installed and not enabled are distinguished: when the plugin is missing, the dialog shows the package name, which can be clicked to copy for use in Plugins → Add plugin.

## Known limitations

- Voice input does not yet expose an explicit “text inserted” event. Auto-send therefore remains a conservative inference from the transcribing phase, draft revision, and content changes; it cannot prove with absolute certainty that a particular change was the transcript. When uncertain, it prefers not to send.
- Auto-send binds only to a session composer slot that provides `useInput` / `inputActions`; it no longer searches for the last editable region on the page. Shell interface changes may make auto-send unavailable.
- Diagnostic state is written to the window title (`·voice:<state>`); that suffix is overwritten by session navigation and is not a durable status indicator.
- A disabled plugin runs no code, so "this package is disabled" cannot be reported in the interface; it is visible only in the plugin list.
- On the web, Mouse4/Mouse5 are handled by the browser as back/forward and a page script cannot reliably cancel them; use the desktop app or add a modifier when a single side-button press is required.
- Hold-to-talk depends on the voice toolbar rendering its cancel/stop buttons. If the upstream toolbar does not appear, the plugin asks the user to handle it manually and cannot stop a recording that has no button.
- Silence auto-stop uses an energy check, so sustained loud background noise may be mistaken for speech. Pre-recording focus and silence auto-stop are covered by behavior tests but have not been fully verified in the real UI or across audio devices.

## Compatibility

- DeepSeek Harness `>=0.2.1-rc.1 <0.3.0-0`.
- Version `0.2.2` was reviewed against the `0.2.3-alpha.2` runtime interfaces and upstream source, and passes the behavior regression harness. Interfaces were statically reviewed against `0.2.1-rc.1` and `0.2.2-rc.1`; real UI interaction still needs verification after installation.
- `0.2.1-rc.1` lacks `pluginNavigation.openList` (introduced in 0.2.2); on that version Open plugin list does not navigate, and everything else works as documented.

## License

MIT
