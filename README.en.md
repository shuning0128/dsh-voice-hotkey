# Voice input & read-aloud hotkey

English | [中文](README.md)

## Summary

This is one package, one plugin, one settings page: it gives voice input (dictation) and read-aloud each a trigger key, and both live in Settings → 「语音输入与朗读」 (the interface is Chinese) as two cards, 「语音输入设置」 and 「语音朗读设置」, each edited on its own. Enabling the package is not the same as having it work — you configure the keys yourself. If the dictation key is still empty after enabling, the plugin detail page shows a one-time note with a "Settings" link.

- **Dictation** supports two modes, Press once and Long press to talk; the trigger can be a keyboard combination or a mouse side button. Before recording starts the plugin returns focus to the composer and moves the caret to the end; in Press-once mode it can also stop after the configured stretch of silence once you have started speaking, and optionally send the draft after transcription.
- **Read aloud** uses its own key to control playback: from idle it reads the latest finished assistant reply in the current session, a short press while playing pauses and another resumes, and holding the key (about 0.6 s) stops. A small draggable ball at the bottom-right of the composer opens a list of readable replies, which you can play one by one or continuously.
- Each side has its own switch: turning one off does not unload the plugin or affect the other, and the disabled side stops claiming keys and stops showing hints.

> **⚠ Cost and disclaimer**: this plugin only provides shortcuts and UI. It does not provide speech recognition or synthesis, and it never bills or collects any fee.
>
> - **Read aloud** relies on the official "Read aloud" component, which currently **supports cloud synthesis only — there is no local model**. Enabling read aloud or continuous playback produces cloud synthesis charges, settled by DSH and the service provider, **not by this plugin**.
> - **Dictation** recognition mode (local model or cloud) is decided by the official "Voice input" component. Make sure it is set to a **local model** before enabling it; if you use cloud recognition, the charges are, again, **unrelated to this plugin**.

## Table of Contents

- [Install](#install)
- [Usage](#usage)
- [Dictation](#dictation)
- [Silence auto-stop (Press-once mode only)](#silence-auto-stop-press-once-mode-only)
- [Send after transcription](#send-after-transcription)
- [Read aloud](#read-aloud)
- [Status and colours](#status-and-colours)
- [Key rules](#key-rules)
- [When dependencies are unavailable](#when-dependencies-are-unavailable)
- [Known limitations](#known-limitations)
- [Feedback and discussion](#feedback-and-discussion)
- [Compatibility](#compatibility)
- [License](#license)

---

## Install

In Plugins → Add plugin, enter:

```
@shuning0128/dsh-voice-hotkey
```

A local directory path is also accepted. After installation, enable the package in the plugin list.

A Git checkout does not include `node_modules`, so before enabling a local source directory, run `npm install --ignore-scripts` there to install its declared dependencies; otherwise the missing `@deepseek-ai/schemastery` package can cause `ERR_MODULE_NOT_FOUND`. When you link a local directory with `link:`, npm does not install the linked package's dependencies either.

Once enabled, a keyboard icon appears at the right end of the composer toolbar, indicating that the package is loaded:

![Keyboard icon at the right end of the composer toolbar](docs/images/composer-keyboard-icon.png)

The icon's colour says whether the components are usable, and when something needs attention a short phrase appears next to it (for example "Dictation key" or "Shortcut conflict"). Clicking the icon opens the settings page.

## Usage

1. Confirm that both "Voice input" and this package are enabled (see the previous section).
2. The first time the plugin is enabled a shortcut guide appears: click the key field, press the desired combination (mouse side buttons are accepted), then click Save. Choose Later to skip and set it from the plugin detail page afterwards.
3. Open Settings → 「语音输入与朗读」, click the key field on the 「语音输入设置」 card, press the combination, then click Save; Manual settings lets you type it instead. Changes take effect immediately without a restart, and Set as default / Restore default / Clear default bring back or clear the preset.
4. Use the key with the selected trigger mode (see the next section).

The key row has the title with "Manual settings / field / Save / ?" on top, and a single centred footnote below: "Default key / Set as default / Restore default / Clear default / Active key / Clear" all kept on one line. Keys can be captured or typed by hand via Manual settings.

Each card has a switch next to its title:

- Turning off the 「语音输入设置」 switch stops the dictation key from claiming input and cancels recording, silence analysis and any pending auto-send countdown.
- Turning off the 「语音朗读设置」 switch disables the read-aloud key and the ball and stops anything currently playing.

A disabled card fades and its status line says "Off"; turning it back on restores everything without unloading or restarting. The disabled half claims no keys, shows no hints, and does not affect the other half.

The card also carries a fixed note: whether speech recognition runs locally or in the cloud, and whether it is billed by duration, is decided by the "Voice input" plugin's own settings; this plugin does not change it. **Make sure it is set to a local model before enabling it**; cloud recognition is billed through your DeepSeek account or API key and is unrelated to this plugin.

## Dictation

The "Voice input" component owns recording and transcription; this plugin handles the key, focus, silence detection and auto-send around it.

### Two trigger modes

Chosen in the 「语音输入设置」 card under Trigger; takes effect immediately:

- **Press once** (default): press to start recording, press again to stop and transcribe. Suited to dictating long passages without holding the key.
- **Long press to talk**: hold the key to record and release to stop and transcribe immediately; a press shorter than Minimum long-press time (presets from 200 to 1000 ms; Manual settings accepts 100–2000 ms) counts as an accidental touch and produces no request. Silence auto-stop is unavailable in this mode because releasing the key already ends the recording.

In either mode, recordings started from the microphone button in the composer are not ours: the key does not stop them and auto-send never touches them.

### Before and during recording

- If focus is not in the composer when the key is pressed, the plugin returns focus to it and moves the caret to the end, so the official transcription has a definite insertion point even if you just clicked a button. If focus is already in the composer, the caret and selection are left alone.
- The official "Voice input" toolbar takes over recording; press again (or release) to finish, and whether a cancel button appears is up to that toolbar.
- Pressing the read-aloud key while recording only shows a hint that recording is in progress; it does not interrupt dictation. The plugin does not steal focus or scrolling while you edit or click around.

### Mutual exclusion with read aloud

- While recording, the read-aloud key only shows a hint and does not read.
- While read aloud is playing, the dictation key stops playback first, then starts recording.

### Turning dictation off

With the 「语音输入设置」 switch off: the dictation key stops claiming input (the combination goes back to the interface), any recording, silence analysis and auto-send countdown stop, the card fades and the status line says "Off". Read aloud is unaffected. Turning it back on restores everything immediately.

## Silence auto-stop (Press-once mode only)

Off by default. **Only available in Press-once mode**; in Long press to talk mode the option is greyed out and does nothing. When on, a recording started by the key in Press-once mode keeps listening after you start speaking, then stops and transcribes once the configured stretch of continuous silence has passed:

- **You must speak first**: only silence after confirmed speech counts, so pressing the key and staying quiet never auto-stops and a recording is not cut off right after it starts.
- Duration: presets of 1, 1.5, 2, 3, 4 and 5 seconds, 2 by default. Use Manual settings at the start of the row to type 1–30 seconds (one decimal place).
- Not used in Long press to talk (releasing already ends it), and not used for recordings started from the microphone button.
- Analysis opens a separate microphone stream, never feeds the speakers, and does not change the official recording's echo cancellation. If the microphone is denied or analysis cannot start, the plugin shows one hint and gives up; the recording continues.
- This is a lightweight energy-based judgement, not a speech model. Sustained loud background noise may count as speech; turn it off in noisy environments.

## Send after transcription

Off by default. When on, the plugin sends the draft through **the current session's submit action** after transcription and an optional delay. Busy behaviour decides what happens while the agent is working:

- **Queue** (default): calls the submit action; the message queues while the agent is busy.
- **Steer**: reads the DSH setting "Send behaviour while busy". When that setting is Queue, it synthesises Ctrl+Enter (⌘+Enter on macOS) to steer past the queue; when it is Steer, it presses Enter. No manual setting change is needed. If the setting cannot be read, the plugin does not send; if the editor is unavailable, it falls back to the submit action (which may queue).

Sending rules:

- Delay presets: Immediately, 1, 3, 5, 7 and 10 seconds; Manual settings accepts 0–120 seconds (`0` means immediately).
- During the delay, press `Esc` to cancel; starting a new recording, turning the dictation switch off, or switching sessions cancels it too.
- Only recordings started by this plugin's key are handled; recordings started from the microphone button never trigger it.
- It only sends after observing the transcription phase and after the draft revision advanced with non-empty content. If the draft or attachments change during the delay, the editor disconnects, voice input is cancelled, or the component reports an error, nothing is sent.
- On older interfaces without draft state or a submit action, the key still works but auto-send stays off.

## Read aloud

The read-aloud key is configured on the 「语音朗读设置」 card, independently of the dictation key, with the same interactions (capture, manual settings, clear, set as default, restore default) and the same official-catalogue check before saving. The two keys cannot be the same: a duplicate is refused, and while they are equal the settings page keeps showing a conflict hint until one of them changes. Unbound by default.

Once bound, the key controls playback: from idle it reads the **latest finished assistant reply in the current session**; while playing, a short press (released within 0.6 s) is a true pause — the voice freezes in place and the next press resumes; holding it (about 0.6 s) stops in any state. Actions run on release, so a long hold needs the full gesture; focus and scrolling are never touched. The content comes from the official "Read aloud" component (bundled with DeepSeek Harness, verified on **0.2.3-alpha.3**; older versions are untested — without the component the key claims nothing and only shows a one-line reason).

Read aloud itself is performed by the official "Read aloud" component. It currently **offers cloud synthesis only — there is no local model**: enabling read aloud or using continuous playback produces synthesis charges (continuous playback is billed per reply), settled by DSH and the service provider, **not by this plugin**; enable it only if you accept that.

Recording and read aloud exclude each other: pressing the read-aloud key while recording only shows a hint, and pressing the dictation key while playing stops playback before recording starts. When the session has no readable reply yet, a reply has no readable text, or synthesis fails, a matching hint appears.

A round ball sits at the bottom-right of the composer. Drag it anywhere in the window; the position is remembered on this machine and is restored next time. The position is stored as distances from the window edges, so the ball follows the edges when the window is maximised or restored instead of staying at its old pixel position and covering content. Clicking it opens the "Readable replies" list, which is placed below-left of the ball and moves the ball back in first if the window is too small:

- Click a row to read from there; click the row already playing to stop.
- With Continuous playback on, clicking a row reads from it to the end — each reply is submitted for synthesis separately, hence the per-reply billing note.
- Load earlier brings older history in.
- Above the footer there is a playback row: Previous / Play·Pause / Stop / Next, moving one reply relative to the one playing (following the Continuous playback switch), greyed out at the ends. Pause is a true pause — the voice freezes and resumes without restarting.
- The magnifier in the title bar opens search: filter by reply text, ordinal or message id, with "N matches / M total" on the right; Enter plays the first match, Esc clears.
- The title bar stays pinned to the top and the footer (playback row + Load earlier / Continuous playback) to the bottom, while a long list scrolls in between.
- Panel opacity is adjustable in the settings page under 「语音朗读设置 → 播放列表透明度」 (0–100) and applies immediately; it only affects the background, not text or borders, and the panel stays legible even at 0.
- The same card has four floating-window entries: **Open mode** (Always visible / Show by key / Hidden) and three keys (**Open panel key**, **Previous key**, **Next key**). Always visible: the ball stays. Show by key: the ball is hidden and the Open panel key toggles the panel. Hidden: the ball is hidden and Previous/Next do nothing (the read-aloud key still reads the latest reply). Switching modes takes effect immediately.
- The Open panel key row appears only in Show-by-key mode; Previous and Next always appear and are greyed out when Hidden is selected. All three accept keyboard combinations and mouse side buttons and act on press (no long-press semantics).
- If Show by key is selected while the Open panel key is unbound, the ball temporarily behaves as Always visible and the card explains this; once the key is bound, the ball hides and the key toggles the panel.
- Previous and Next behave like the transport buttons: they move one reply relative to the one playing, following Continuous playback, and do nothing when idle, when another session is playing, or at the ends. While the panel is open they follow its filtered list; if it was never opened they read the current session window. They refuse with a hint while recording; opening the panel is not restricted by recording.
- Opening the list only reads replies that already exist in the session and costs nothing by itself.
- Clicks, scrolling and right-clicks inside the panel are never captured by the plugin, and side-button hotkeys do not start recording there.
- Clicking outside the panel and the ball (including right-click) closes the panel; dragging from the ball does not, and clicking the ball still toggles the panel.

If the official "Read aloud" component is missing or disabled, the read-aloud key claims nothing and only shows a one-line reason; dictation is unaffected. Disabling this plugin stops both.

## Status and colours

The top of the settings page is a status checklist; start there:

- **Voice input component**: whether the upstream "Voice input" is ready; when missing you can copy the package name, when disabled an Enable button sits next to it.
- **Read-aloud component**: whether the official component is installed and enabled.
- **Dictation key**: bound / unbound / invalid syntax.
- **Read-aloud key**: same; unbound does not affect dictation.
- **Shortcut check**: conflicts in the official shortcut catalogue, plus duplicate or invalid keys.
- **Load self-check**: whether the plugin's UI mounted correctly.

The composer icon colour comes from the same source and answers "can the components be used":

- **Teal**: both sides work.
- **Blue**: only dictation works (read aloud missing or switched off is not a fault).
- **Purple**: only read aloud works (dictation switched off).
- **Amber**: needs attention — one component is broken, or a key is invalid, duplicated or taken by the official catalogue.
- **Red**: both sides are broken.
- **Grey**: both features are switched off.

Unbound keys, invalid keys and shortcut conflicts add a note next to the icon; invalid, duplicate or taken keys also turn it amber. The settings navigation entry shows ⚠ at the end when anything needs attention, and clicking the composer icon still lands on this section.

## Key rules

- A key is one main key plus optional modifiers joined with `+`, case-insensitive, for example `ctrl+F8`, `meta+shift+D`, `F9`.
- **Modifiers are optional**; a bare key saves fine (for example `F9`, `d`, `/`). Note that a bare letter, arrow or common symbol competes with typing and caret movement. **A modifier alone (Shift, Ctrl, Alt, ⌘) is not a key**, and **Shift alone is not accepted as a modifier either**: `Shift+any key` (letter, symbol, function key, mouse button) is refused, while a three-key combination that also has Ctrl, Alt or ⌘ saves. On the web, missing modifiers are rejected by the official shortcut catalogue.
- Mouse buttons keep a minimal rule: **left and middle buttons need a modifier** (they must remain usable for clicking); **side buttons (`mouse4` back, `mouse5` forward) work bare**; on desktop **right button (`mouse3`) also works bare**, firing without the context menu (the web version still needs a modifier so the browser keeps its context menu).
- Available keys: `F1`–`F24`, letters, digits, symbol keys, arrows, `Home`/`End`, `PgUp`/`PgDn`, `Ins`/`Del`, `Space`, `Tab`, `Enter`.
- The numeric keypad has its own names: `num1`–`num0`, `num+` `num-` `num*` `num/` `num.`, `numenter`, `numequal`, `numcomma`. The main number row and the keypad do not affect each other; the main plus key can be written `ctrl++` or `ctrl+plus` (shown as `Ctrl+Shift+=`).
- Mouse buttons: `mouse1`–`mouse5` (1 left, 2 middle, 3 right, 4 back, 5 forward), also `middle`/`back`/`forward`. Browser back/forward are the browser's own actions and cannot be intercepted on the web; prefer a modifier with side buttons there, or use the desktop app.
- **Saving reads the official shortcut catalogue**: a conflict with a DSH built-in command (such as "Open settings"), or a key the official catalogue marks reserved, unsupported on web, or requiring a modifier, is refused with a reason. The check runs as soon as a complete key is captured or typed, and when restricted the field turns red and Save / Set as default are disabled. Saving is allowed when the catalogue service is unavailable, with an explicit note "Cannot check the official shortcut catalogue right now" (bare keyboard keys still require a modifier in that case, so typing is not swallowed). Keypad keys and keys the official catalogue cannot map keep the plugin's own minimal rules.
- The five shortcuts (dictation, read aloud, open panel, previous, next) share one exclusion table: saving compares against the other four saved values, refuses duplicates and names the function that already owns the combination. Keys currently hidden from the UI still occupy their combination. Clearing and restoring defaults are unaffected.
- If the official catalogue later gains a command for a saved combination, the plugin only reports "already taken" and never unbinds the key automatically; whether to change it is up to you.
- Mouse buttons are always shown in Chinese (左键 / 中键（滚轮）/ 右键 / 下侧键 / 上侧键) while keyboard keys keep their keycap names (`PgUp`, `Ins`, `Space`). The field shows exactly what is written to the config, and hand-written Chinese mouse names are accepted.

You do not type keys by hand: click the field and press the combination to capture it; `Esc` during capture only cancels the capture.

## When dependencies are unavailable

This plugin depends on the "Voice input" plugin. When it is missing or disabled:

- The key does nothing and claims nothing (the combination goes to the interface).
- The first status row says "Not installed / Disabled": copy the package name when missing, or click the Enable button when disabled.
- Pressing the key shows a one-time note under the composer with an Enable or Open plugins link.
- Once "Voice input" is enabled again everything resumes; no reinstall is needed.

Read aloud depends on the official "Read aloud" component. When it is missing or disabled:

- The read-aloud key claims nothing and only shows "Read-aloud plugin is not enabled; the shortcut is unavailable"; the combination goes to the interface.
- The second status row says Not installed / Disabled; the ball is hidden while read aloud is off.
- Dictation is completely unaffected: key, silence auto-stop and auto-send keep working.
- Enabling "Read aloud" in the plugin list restores it without restarting this plugin (the state is also re-checked when the window regains focus).

When the config form cannot be read, the Load self-check row says a client restart is needed instead of leaving a blank area. If the plugin's UI did not mount, the same row says so.

## Known limitations

- "Voice input" does not expose an explicit "text inserted" event, so auto-send remains a conservative inference from the transcription phase, draft revision and content changes; if it cannot be sure, it does not send.
- Auto-send only binds to composer slots that provide `useInput` / `inputActions`; interface changes may disable it.
- Diagnostic state is written to the window title (`·voice:<state>`); session navigation overwrites that suffix, so do not rely on it.
- A disabled plugin runs no code, so "this plugin is disabled" cannot be shown in the UI; it is only visible in the plugin list.
- On the web, Mouse4/Mouse5 are the browser's back/forward and page scripts cannot reliably cancel them; use the desktop app or add a modifier for bare side buttons.
- Long press to talk depends on the voice toolbar rendering its cancel/stop button; if it never appears, the plugin shows a hint to stop manually rather than guessing.
- Silence auto-stop uses energy detection, so sustained loud background noise may count as speech.
- The ball is a UI element drawn inside the window; it cannot float above other applications, and it hides when the window is minimised.
- The Settings action in the setup dialog or on the icon opens the settings page and selects this section; if the host settings shell is unavailable it falls back to clicking the interface entry, which may occasionally land on the settings home.
- Continuous playback synthesises each reply separately, so long sessions keep incurring charges; turn it off when not needed.
- The official "Read aloud" offers cloud synthesis only, with no local model; dictation's local/cloud mode is decided by the official voice plugin. Both kinds of charges are settled by DSH and the service provider and are unrelated to this plugin.

## Feedback and discussion

- **Community thread** (DSH Plugin Community, Show and tell): https://github.com/moyuqing-man/dsh-plugin-community/discussions/6
- **Issues and bugs**: https://github.com/shuning0128/dsh-voice-hotkey/issues

## Compatibility

- DeepSeek Harness `>=0.2.1-rc.1`.
- Read aloud requires the official component in the installation (verified on `0.2.3-alpha.3` and later); on older versions it degrades as described and dictation is unaffected.
- `0.2.1-rc.1` lacks `pluginNavigation.openList` (added in 0.2.2), so "Open plugin list" does nothing there; everything else works.

## License

MIT
