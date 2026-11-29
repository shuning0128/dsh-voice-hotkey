---
description: "A dedicated keyboard/mouse trigger for DeepSeek Harness voice input, with an optional send-after-transcription step."
kind: "package-bundle"
---

# Voice Hotkey

English | [中文](README.md)

## Summary

This package provides an independent trigger for the built-in voice input (dictation). Press once to start recording and press again to stop and transcribe, without using the microphone button beside the composer. The trigger is configurable and accepts keyboard combinations as well as mouse side buttons.

When the voice input plugin is not enabled, this package does not claim the key, and it reports the state in the interface instead of failing silently.

## Table of Contents

- [Install](#install)
- [Usage](#usage)
- [Key rules](#key-rules)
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
3. Use the configured trigger to start and stop recording.

The configuration page offers key capture and a manual-input mode, plus Clear, Set as default (used by Restore default), and the auto-send settings. Changes take effect immediately without a restart.

## Key rules

- A key consists of modifiers plus one key, joined by `+`, case-insensitive, for example `ctrl+F8`, `meta+shift+D`, `ctrl+ArrowUp`.
- **Every key must include `ctrl`, `alt`, or `⌘` (meta).** `Shift` is an additional modifier only: used alone it conflicts with ordinary typing, and unmodified function or symbol keys conflict with editor and browser behavior.
- Exception: **mouse side buttons (`mouse4` back, `mouse5` forward) may be used alone**; their default behavior is empty. In the desktop shell **the right mouse button (`mouse3`) may also be used alone** — it fires immediately and the context menu is suppressed. The web build still requires a modifier for `mouse3` so the browser keeps its context menu.
- Available keys: `F1`–`F12`, letters, digits, symbol keys, arrow keys, `Home`/`End`, `PgUp`/`PgDn`, `Ins`/`Del`, `Space`, `Tab`, `Enter`.
- The numeric keypad uses distinct names: `num1`–`num0`, `num+` `num-` `num*` `num/` `num.`. Main-row digits and keypad digits are independent; the main-row plus key can be written as `ctrl++` or `ctrl+plus`.
- Mouse buttons: `mouse1`–`mouse5` (1 left, 2 middle, 3 right, 4 back, 5 forward), also written `middle`/`back`/`forward`.
- On the web, browser-reserved combinations (`Ctrl+W`, `Ctrl+T`, `Ctrl+Tab`, `F5`, `F11`, `F12`, and similar) are rejected because `preventDefault` cannot take effect there. The desktop app is not affected.
- **The desktop shell checks the official shortcut catalog for conflicts**: if the saved key collides with a built-in DSH command (such as Open settings), the configuration page and the toolbar icon show which command already occupies the combination. This is advisory only — nothing is blocked, and switching keys stays the user's call. Keypad keys and keys the catalog cannot name are not checked; older shells and the web build stay silent.

Keys do not need to be typed: click the capture field and press the combination. While capturing, `Esc` cancels only the recording and leaves the configuration or setup dialog open.

## Send after transcription

Disabled by default. When enabled, the draft is sent through the **current session's submit API** after the optional delay. A *send mode* option decides what happens while the agent is busy:

- **Queue** (default): call the submit API; messages join the queue while the agent is busy.
- **Steer** (simulated Enter): presses Enter on the editor, the same path a user's Enter takes. For a real steer, also set DSH's own busy-send behaviour to steer; otherwise it degrades to queueing.

Send rules:

- The delay is user-defined: `0` sends immediately, with a maximum of 600 seconds.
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

## Compatibility

- DeepSeek Harness `>=0.2.1-rc.1 <0.3.0-0`.
- Version `0.2.1` was reviewed against the `0.2.3-alpha.2` runtime interfaces and upstream source, and passes the behavior regression harness. Interfaces were statically reviewed against `0.2.1-rc.1` and `0.2.2-rc.1`; real UI interaction still needs verification after installation.
- `0.2.1-rc.1` lacks `pluginNavigation.openList` (introduced in 0.2.2); on that version Open plugin list does not navigate, and everything else works as documented.

## License

MIT
