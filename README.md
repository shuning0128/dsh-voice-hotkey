---
description: "A dedicated keyboard/mouse trigger for DeepSeek Harness voice input, with an optional send-after-transcription step."
kind: "package-bundle"
---

# Voice Hotkey

English | [中文](README.zh.md)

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

Once enabled, a keyboard icon appears at the right end of the composer toolbar, indicating that the package is loaded:

![Keyboard icon at the right end of the composer toolbar](docs/images/composer-keyboard-icon.png)

A red icon means either no key is configured or voice input is currently unavailable. Clicking the icon opens the configuration page.

## Usage

1. Confirm that both "Voice input" and this package are enabled (see the previous section).
2. On first activation a setup prompt appears: click the capture field, press the desired combination (mouse side buttons are accepted), then click Save. Choosing Later skips the prompt; the key can be configured on the plugin detail page afterwards.
3. Use the configured trigger to start and stop recording.

The configuration page provides key capture and saving, Set as default (used by Restore default), and the auto-send switch. Changes take effect immediately without a restart.

## Key rules

- A key consists of modifiers plus one key, joined by `+`, case-insensitive, for example `ctrl+F8`, `meta+shift+D`, `ctrl+ArrowUp`.
- **Every key must include `ctrl`, `alt`, or `⌘` (meta).** `Shift` is an additional modifier only: used alone it conflicts with ordinary typing, and unmodified function or symbol keys conflict with editor and browser behavior.
- Exception: **mouse side buttons (`mouse4` back, `mouse5` forward) may be used alone**; their default behavior is empty.
- Available keys: `F1`–`F12`, letters, digits, symbol keys, arrow keys, `Home`/`End`, `PgUp`/`PgDn`, `Ins`/`Del`, `Space`, `Tab`, `Enter`.
- The numeric keypad uses distinct names: `num1`–`num0`, `num+` `num-` `num*` `num/` `num.`. Main-row digits and keypad digits are independent.
- Mouse buttons: `mouse1`–`mouse5` (1 left, 2 middle, 3 right, 4 back, 5 forward), also written `middle`/`back`/`forward`.
- On the web, browser-reserved combinations (`Ctrl+W`, `Ctrl+T`, `Ctrl+Tab`, `F5`, `F11`, `F12`, and similar) are rejected because `preventDefault` cannot take effect there. The desktop app is not affected.

Keys do not need to be typed: click the capture field and press the combination.

## Send after transcription

Disabled by default. When *Send automatically after transcription* is enabled, the transcription is submitted without pressing Enter.

- The delay is user-defined: `0` sends immediately, with a maximum of 600 seconds.
- Press `Esc` during the delay to cancel this send.
- A send occurs only when the recording was started by the trigger and the text was actually inserted into the draft. Cancelled recordings, empty transcriptions, and insertions rejected because the draft changed are not sent.
- Recordings started with the microphone button do not trigger auto-send.

## When the voice plugin is unavailable

This package depends on the voice input plugin. While that plugin is not enabled:

- The trigger does not respond and does not claim the key.
- Pressing the trigger shows a red notice below the composer with Enable or Open plugin actions.
- The plugin detail page shows a red notice at the top, and a badge appears beside the title.
- Enabling this package from the plugin list opens a dialog explaining the reason.
- Once voice input is enabled again, everything resumes without reinstalling this package.

Not installed and not enabled are distinguished: when the plugin is missing, the dialog shows the package name, which can be clicked to copy for use in Plugins → Add plugin.

## Known limitations

- Auto-send is state-inferred: it observes the voice transcription row disappearing after recognition finishes, then submits Enter to the draft. It does not rely on an upstream event notification.
- Auto-send locates the composer as the last editable region on the page. Under the standard layout this is the session composer; if the page structure changes, the composer may not be found and nothing is sent.
- Diagnostic state is written to the window title (`·voice:<state>`); that suffix is overwritten by session navigation and is not a durable status indicator.
- A disabled plugin runs no code, so "this package is disabled" cannot be reported in the interface; it is visible only in the plugin list.

## Compatibility

- DeepSeek Harness `>=0.2.1-rc.1 <0.3.0-0`.
- Fully verified on `0.2.3-alpha.2`; interfaces statically reviewed against `0.2.1-rc.1` and `0.2.2-rc.1`.
- `0.2.1-rc.1` lacks `pluginNavigation.openList` (introduced in 0.2.2); on that version Open plugin list does not navigate, and everything else works as documented.

## License

MIT
