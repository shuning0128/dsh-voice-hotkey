# Voice input & read-aloud hotkey

English | [中文](README.md)

## Summary

This is one package, one plugin, one settings page: it gives voice input (dictation) and read-aloud each a trigger key, and both live in Settings → 「语音输入与朗读」 (the interface is Chinese) as two cards, 「语音输入设置」 and 「语音朗读设置」, each edited on its own.

- Dictation supports two modes, Press once and Long press to talk; the trigger can be a keyboard combination or a mouse side button.
- Read-aloud uses its own key to control playback: from idle it reads the **latest finished assistant reply in the current session**, a short press while playing pauses and another resumes, and holding the key (about 0.6 s) stops. A small draggable ball at the bottom-right of the composer opens a list of readable replies, which you can play one by one or continuously.
- Each side has its own switch: turning one off does not unload the plugin or affect the other, and the disabled side stops claiming keys and stops showing hints.

Enabling the package is not the same as having it work — both keys are configured by you. If the dictation key is still empty after enabling, the plugin detail page shows a one-time note with a "Settings" link.

> **⚠ Cost and disclaimer**: this plugin only provides shortcuts and UI. It does not provide speech recognition or synthesis, and it never bills or collects any fee.
>
> - **Read aloud** relies on the official "Read aloud" component, which currently **supports cloud synthesis only — there is no local model**. Enabling read aloud or continuous playback produces cloud synthesis charges, settled by DSH and the service provider, **not by this plugin**.
> - **Dictation** recognition mode (local model or cloud) is decided by the official "Voice input" component. Make sure it is set to a **local model** before enabling it; if you use cloud recognition, the charges are, again, **unrelated to this plugin**.

## Table of Contents

- [Install](#install)
- [Usage](#usage)
- [Status and colours](#status-and-colours)
- [Key rules](#key-rules)
- [Read aloud](#read-aloud)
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

A Git checkout does not include `node_modules`, so before enabling a local source directory, run `npm install --ignore-scripts` there to install its declared dependencies; otherwise the missing `@deepseek-ai/schemastery` package can cause `ERR_MODULE_NOT_FOUND`. When you link a local directory with `link:`, npm does not install the linked package's dependencies either.

Once enabled, a keyboard icon appears at the right end of the composer toolbar, indicating that the package is loaded:

![Keyboard icon at the right end of the composer toolbar](docs/images/composer-keyboard-icon.png)

The icon's colour says whether the components are usable, and when something needs attention a short phrase appears next to it (for example "Dictation key" or "Shortcut conflict"). Clicking the icon opens the settings page.

## Usage

1. Confirm that both "Voice input" and this package are enabled (see the previous section).
2. Open Settings → 「语音输入与朗读」 (or press `Ctrl+,` and pick this section), click the key field on the 「语音输入设置」 card, press the desired combination (mouse side buttons are accepted), then click Save.
3. Use the configured trigger according to the selected mode. The Trigger option offers Press once (default) or Long press to talk; in long-press mode the key starts recording and releasing it finishes immediately, while a press shorter than Minimum long-press time (presets from 200 to 1000 ms; Manual settings accepts 100–2000 ms) is treated as an accidental touch and cancelled.

The key row has the title with "Manual settings / field / Save / ?" on top, and a single centred footnote below: "Default key / Set as default / Restore default / Clear default / Active key / Clear" all kept on one line. Keys can be captured or typed by hand via Manual settings. Changes take effect immediately without a restart.

Each card title carries its own switch:

- Turning off the Voice input card: the dictation key stops claiming keys, and any recording, silence analysis or pending auto-send is stopped.
- Turning off the Read aloud card: the read-aloud key and the draggable ball are disabled, and playback stops.

A disabled card fades, the status list says "Off", and turning it back on restores it immediately — no need to unload or restart.

The card also carries a fixed note: whether recognition runs locally or in the cloud, and whether it is billed by duration, is decided by the "Voice input" plugin's own settings; this page does not change it. **Make sure it is set to a local model before enabling it**; cloud recognition costs money, paid through your DeepSeek account or API key, and is unrelated to this plugin.

## Status and colours

The settings page starts with a status list (two columns, three rows) — the quickest place to look:

| Item | Meaning |
| --- | --- |
| Voice input component | Whether the upstream "Voice input" is ready; when missing you can copy its package name, when disabled an Enable button sits next to it |
| Read-aloud component | Whether the official "Read aloud" component is installed and enabled |
| Dictation key | Bound / not bound / invalid |
| Read-aloud key | The same; leaving it empty does not affect dictation |
| Shortcut check | Whether the official shortcut catalog reports a conflict |
| Load self-check | Whether the plugin's interface part mounted cleanly |

The composer icon uses the same source, and colour only answers "are the components usable":

| Colour | Meaning |
| --- | --- |
| Cyan | Both sides work |
| Blue | Only dictation works (read-aloud missing or switched off is not a fault) |
| Purple | Only read-aloud works (dictation switched off) |
| Orange | One side is broken: dictation fails, or read-aloud is installed and enabled but unusable |
| Red | Neither side works |
| Grey | Both features are switched off |

A missing key, an invalid key or a shortcut conflict **does not change the colour** — it only adds a phrase next to the icon.

## Key rules

- A key is one key plus optional modifiers, joined with `+`, case-insensitive, for example `ctrl+F8`, `meta+shift+D`, `F9`.
- **Modifiers are optional**: a single unmodified key such as `F9`, `d` or `/` can be saved. Keep in mind that a bare letter, arrow or common symbol competes with typing and caret movement. **A modifier pressed on its own (Shift, Ctrl, Alt, ⌘) is never a binding**. **`Shift` does not count on its own either**: `Shift` + any key (letter, symbol, function key, mouse) is rejected; add a Ctrl, Alt or ⌘ as well and it is allowed. On the web version the official shortcut catalog rejects a key without modifiers.
- Mouse keys keep minimal rules: **left and middle buttons need a modifier** (they stay reserved for UI clicks); **side buttons (`mouse4` back, `mouse5` forward) may be used alone**; on desktop **the right mouse button (`mouse3`) may also be used alone**, firing without opening a context menu (on the web version a modifier is still required, because browsers keep the context menu).
- Available keys: `F1`–`F24`, letters, digits, symbol keys, arrow keys, `Home`/`End`, `PgUp`/`PgDn`, `Ins`/`Del`, `Space`, `Tab`, `Enter`.
- The numeric keypad uses its own names: `num1`–`num0`, `num+` `num-` `num*` `num/` `num.`, `numenter`, `numequal`, `numcomma`. Main-row digits and the keypad do not interfere; a main-row plus can be written `ctrl++` or `ctrl+plus` (shown as `Ctrl+Shift+=`).
- Mouse buttons: `mouse1`–`mouse5` (1 left, 2 middle, 3 right, 4 back, 5 forward), also writable as `middle`/`back`/`forward`. Browser back/forward belong to the browser and cannot be intercepted on the web; use a modifier with side buttons there, or the desktop app.
- **Before saving, the official shortcut catalog is checked**: when the combination collides with a built-in command (such as "Open settings"), or the catalog marks it reserved, unsupported on web, or requiring a modifier, the settings page explains why and **refuses to save**. The check runs as soon as a complete key is captured or typed; a restricted key turns the field red and disables Save and Set as default. When the catalog is unavailable, saving is allowed but the page says "the official shortcut catalog cannot be checked right now". Keypad keys and keys absent from the catalog keep the plugin's own minimal rules.
- If the official catalog later gains a command with the same key, the plugin only reports "already taken" and never unbinds it; changing the key stays your decision.
- Mouse keys are always shown in words (left / middle (wheel) / right / back / forward), while keyboard keys keep the names printed on the caps (`PgUp`, `Ins`, `Space`) — the keyboard already says it. The field shows exactly what gets stored, and typing the spelled-out mouse name is accepted too.

You never have to type a key: click the field and press the combination; pressing `Esc` during capture only cancels the capture. A permanent note sits under the key row and switches to "Press the combination you want; press Esc to cancel" while capturing.

## Read aloud

The read-aloud key is set on its own card (row title "Read-aloud key") and does not interfere with the dictation key; the interaction is identical (capture, manual input, clear, set as default, restore default), and saving checks the official catalog the same way. The two keys cannot be the same: whichever is saved second is refused, and while they are equal the page keeps saying so until one changes. Nothing is bound by default.

Once bound, the key controls playback: from idle it reads the **latest finished assistant reply in the current session**; a short press while playing (released within 0.6 s) is a real pause — the audio freezes in place, press again to resume; holding the key (about 0.6 s) stops in any state. The action runs on release, since the long press needs the full gesture; focus and scrolling are never touched. Playback comes from the official "Read aloud" component (bundled with DeepSeek Harness, verified on **0.2.3-alpha.3**; earlier versions are unverified — without that component the key is not claimed and only a short hint appears).

Read aloud itself is performed by the official "Read aloud" component. That component currently **offers cloud synthesis only and has no local model**: enabling read aloud or using continuous playback produces synthesis charges (continuous playback is billed per reply), settled by DSH and the service provider, **not by this plugin** — enable it only if you accept that.

Recording and reading are mutually exclusive: pressing the read-aloud key while recording only shows a hint; pressing the dictation key while playing stops playback first. When the session has no readable reply, when a reply has no readable text, or when synthesis fails, a matching hint appears.

A draggable ball sits at the bottom-right of the composer; drag it anywhere in the window and the position is remembered on this machine. What is stored is the distance to the nearest edges, so the ball follows the edges when the window is maximized or restored instead of staying at one pixel position and covering content. Clicking it opens the list of readable replies, which is anchored to the ball's bottom-left; if the window is too small the ball is moved back first:

- click a row to start from that reply, click the playing row to stop;
- with Continuous playback on, clicking a row reads from there to the end — each reply is synthesized separately, so the note next to it says you are billed per reply;
- "Load earlier" pulls older history in;
- above the action bar sits a transport row — Previous / Play·Pause / Stop / Next — which moves one reply from the one now playing (following the Continuous switch) and greys out at the edges; pause is a real pause: the audio freezes in place and resumes where it stopped;
- the magnifier in the title bar opens a search field that filters by reply text, order number or message id, shows "N of M matched", starts the first match on Enter and clears on Esc;
- the header stays pinned at the top of the panel and the action bar (transport + Load earlier / Continuous playback) at the bottom — only the list in the middle scrolls;
- the panel's backdrop opacity is adjustable with a slider (0–100) under Settings → Voice read-aloud settings → Panel opacity, effective immediately once saved; only the backdrop fades — text and borders stay put, so the panel never fully disappears;
- the Voice read-aloud settings card also carries four floating-window entries: **Dock open mode** (dropdown: Always visible / Hotkey / Hidden) plus three hotkeys (**Dock open hotkey**, **Previous entry hotkey**, **Next entry hotkey**). Always visible keeps the ball on screen; Hotkey hides the ball and lets the dock-open hotkey toggle the panel; Hidden hides the ball and disables the previous/next hotkeys (the read-aloud key itself is untouched). Switching takes effect immediately.
- the dock-open hotkey row only appears under Hotkey; the previous/next rows are always shown and grey out under Hidden. All three accept keyboard combinations and mouse side buttons and fire on press — no long-press semantics;
- choosing Hotkey before the dock-open hotkey is bound keeps the ball visible (same as Always visible) and the card says so; once the hotkey is bound the ball hides and the hotkey toggles the panel;
- the previous/next hotkeys mirror the panel transport keys: they move one reply from the one now playing and follow the Continuous switch, and do nothing when idle, while another session plays, or at a list edge. With the panel open they follow the filtered list; if the panel was never opened they read the current session window fresh. While recording they only show a hint; toggling the panel is not restricted by recording;
- opening the list only reads replies that already exist in the session, so it costs nothing by itself;
- clicks, scrolling and the context menu inside the panel are left alone, and a side-button hotkey does not start recording there;
- with the panel open, pressing the mouse (including the right button) outside the panel and the ball closes it automatically; presses that start on the ball don't count — the ball itself still toggles on click.

When the official "Read aloud" component is missing or disabled, the read-aloud key is not claimed and only a short hint appears; dictation is unaffected. Disabling this plugin stops both.

## Silence auto-stop (Press-once mode only)

Off by default. **Available only in Press-once mode**; in Long press to talk it is greyed out and does nothing. When enabled, a recording started by the trigger in Press-once mode stops and transcribes itself after speech has started and then stayed quiet for the configured duration:

- **Speech must come first**: only silence after confirmed speech counts, so a recording never stops just because nothing was said yet.
- Duration: presets 1, 1.5, 2, 3, 4 and 5 seconds, default 2; click Manual settings at the start of the row to type 1–30 seconds (one decimal place).
- Long press to talk does not use it: releasing already ends the recording; recordings started from the microphone button are not taken over either.
- Analysis opens a second microphone path that never connects to the speakers and does not change the official recording's echo cancellation; if the microphone is refused or analysis fails, the plugin says so once and gives up while the recording continues.
- This is a lightweight energy check, not a speech model. Sustained loud background noise can be mistaken for speech; turn it off in noisy places.

Before recording starts, the plugin gives focus back to the composer and folds the caret to the end. If focus is already inside the composer, the caret and selection are left alone — that way the official transcription has a definite insertion point.

## Send after transcription

Off by default. When enabled, the draft is sent through the **current session's submit interface** after transcription finishes and an optional delay. "Send when busy" decides what happens while the agent is busy:

- **Queue** (default): calls the session submit interface, so the message joins the queue while busy.
- **Interrupt**: reads the DSH setting "sending while busy". When that setting is Queue, the plugin simulates Ctrl+Enter (⌘+Enter on macOS) to interrupt once; when it is Steer, it simulates a plain Enter. No manual setting change is needed. If the setting cannot be read, nothing is sent; when the editor is unavailable it falls back to the submit interface (which may queue).

Sending rules:

- The delay uses presets: `Immediately`, 1, 3, 5, 7 and 10 seconds; click Manual settings for 0–120 seconds (`0` sends immediately).
- Press `Esc` during the countdown to cancel; starting a new recording, switching the dictation card off, or changing sessions cancels it too.
- Only recordings started by this plugin's shortcut are handled; ones started from the microphone button are ignored.
- Sending only happens after the transcribing phase was observed and the draft revision advanced with non-empty content. Editing the draft or attachments during the delay, a disconnected editor, a cancelled dictation or an error state all prevent sending.
- On older interfaces without draft state or a submit interface, the shortcut still works but auto-send stays off.

## When the voice plugin is unavailable

This plugin depends on "Voice input". When that plugin is missing or disabled:

- The shortcut does not respond and does not claim the key (the combination goes to the interface as usual).
- The first row of the status list says Missing or Disabled: when missing you can copy the package name, when disabled an Enable button sits next to it.
- Pressing the shortcut shows a one-time note under the composer with an Enable or Open plugin entry.
- Re-enabling "Voice input" restores everything without reinstalling this plugin.

Read-aloud depends on the official "Read aloud" component. When that component is missing or disabled:

- The read-aloud key is not claimed; pressing it only shows "Read-aloud plugin is not enabled, so the read-aloud shortcut is unavailable" under the composer, and the combination goes to the interface as usual.
- The second row of the status list, "Read-aloud component", says Missing or Disabled; the floating ball is hidden while read-aloud is off.
- Dictation is completely unaffected — its key, silence auto-stop and auto-send keep working.
- Enabling "Read aloud" in the plugin list restores read-aloud automatically, without restarting this plugin (the state is also re-checked when the window regains focus).

If the configuration form cannot be read, the Load self-check row says the client needs a restart instead of leaving the page blank. When the interface part did not mount at all, that row says so as well.

## Known limitations

- "Voice input" does not expose a definite "text inserted" event yet, so auto-send remains a conservative inference from the transcribing phase, draft revision and content change; when it cannot be sure, it does not send.
- Auto-send is bound only to session input slots that provide `useInput` / `inputActions`; interface changes may disable it.
- Diagnostic state is written into the window title (`·voice:<state>`); session navigation overwrites that suffix, so do not rely on it as a long-term indicator.
- Code of a disabled plugin does not run, so "this plugin is disabled" cannot be shown in the interface — only in the plugin list.
- Mouse4/Mouse5 are treated as back/forward by browsers and pages cannot reliably cancel them; use the desktop app or add a modifier on the web.
- Long press to talk depends on the voice toolbar rendering its cancel/stop button; if the toolbar never appears, the plugin can only ask you to stop manually.
- Silence auto-stop uses an energy check, so sustained loud noise can be mistaken for speech.
- The floating ball is an element drawn inside the window; it cannot float above other applications like a desktop widget, and it hides together with the window.
- The "Settings" link in the dialog or badge opens Settings and selects this section directly; if the host settings shell is unavailable it falls back to clicking the UI entry, which may occasionally land on the settings home.
- Continuous playback synthesizes reply by reply, so a long session keeps costing money; switch it off when you do not need it.
- The official "Read aloud" component offers cloud synthesis only and has no local model; dictation's local/cloud mode is decided by the official voice plugin. Both kinds of charges are settled by DSH and the service provider, unrelated to this plugin.

## Compatibility

- DeepSeek Harness `>=0.2.1-rc.1 <0.3.0-0`.
- The read-aloud path requires the official "Read aloud" component in the installation (verified on `0.2.3-alpha.3` and later); on older versions it degrades as expected while dictation keeps working.
- `0.2.1-rc.1` lacks `pluginNavigation.openList` (added in 0.2.2), so "open plugin list" does not navigate there; everything else works.

## License

MIT
