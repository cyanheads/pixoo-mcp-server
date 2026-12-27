---
name: pixoo-guide
description: Use the pixoo_* tools to preview and push designs, find or restore a Divoom Pixoo clock face, set live overlays, run the timer, scoreboard or buzzer, or diagnose an unreachable or blank panel. Covers hardware selection, display takeover, partial clock catalogs and commands that affect more than one overlay.
license: Apache-2.0
metadata:
  author: cyanheads
  version: "1.2"
---

## Scope

The server renders on its host and controls one Pixoo on the local network. Discovery and the public clock catalog use Divoom's cloud. Both work before a panel is configured.

Rendered pixels stay as drawn. For a live clock or local weather, use a panel face or a native overlay. For a custom dashboard, get data from the relevant source and schedule updates outside the server.

Design craft (legibility floors, palettes, layout zones, motion budget, HTML page authoring) lives in pixoo_design_brief, per topic, and the `pixoo://reference/design-guide` resource. This skill does not repeat it.

## Identifiers

| Value | Where it comes from |
|:------|:--------------------|
| Icon names | `iconCategories` from pixoo_design_brief, or `pixoo://reference/icons`. The registry is small (weather has `sun`, `cloud`, `rain`, `snow`, `wind`, `lightning`); a guessed name such as `cloudy` fails `unknown_icon` in pixoo_compose_scene, while inside an HTML page `pixoo.icon` throws into `pageErrors` and the frame renders without it. A shape outside it is an icon element's `d` path or a `bitmap` element |
| Named colors | Listed nowhere except an `invalid_color` error message. Use `#RRGGBB` hex |
| Image `source`, sprite `path` | Image `source`: an absolute path on the machine the server runs on, or an https URL. Sprite `path`: an absolute local path only; a URL fails `asset_not_found`. A sprite reduces one image to two colors. Its grid sizes the output. Use an image element for animated GIF or WebP. A file that exists only on your side is invisible to a server running elsewhere |
| Panel size | `displaySize` in the brief's `deviceContext` or `pixoo://device/status`. Coordinates are panel pixels and never scale: a layout written for 64 px runs off a 32 px panel |
| Panel address and hardware | Match the intended device in pixoo_discover_devices. Use its `ip` for `PIXOO_IP` and its reported `hardware` for `PIXOO_HARDWARE`. If hardware is missing, its version is unknown |
| Clock face ID | pixoo_list_clock_faces returns `clockFaceId`. The panel's `clockId` names its selected face when reported, even on other channels |
| Overlay slot (0–19) | No tool lists occupied slots. Record each overlay request you may need to reapply |
| Overlay font | Plain text takes animation fonts 0–7 (default 0). Live items use separate display-list fonts (default 2). Check glyphs on the panel |

## Gates

1. **Check reachability before writing.** Read `deviceContext` in the brief or call pixoo_control_device without arguments. If `reachable: false`, follow `failure.reason` and `failure.message`. For `no_device_configured`, run pixoo_discover_devices and have the operator set the address and restart. Hardware 96 also needs `PIXOO_HARDWARE=96` for port 9000. Other versions use port 80. `configuredIpFound` means only that discovery matched the address. Until the panel answers, render with `push: false`.
2. **Preview with `push: false` until the result is right, then push.** The render tools default to `push: true`. Before pushing, check the image and the response: a `layout` entry with `fits: false` runs off the panel (pixoo_compose_scene never refits an element), an animation layer missing from layout or moving offscreen after its first visible frame, a notice naming a character drawn as `?`, a notice that a one-frame scene's `effect` or `animate` elements do not move (set `frames`, 20 for a start), and `pageErrors` from pixoo_render_html, where a blocked network asset is reported and the page still renders without it. Then repeat the same call with `push: true`. A remote asset can change, and an HTML page can read a new start time or call `Math.random` again. When the pushed page must match the preview, use a seeded generator.
3. **A failed push returns no image.** The error carries the saved preview's path in `data.outputFiles`, and the image block is dropped. When the device is not confirmed reachable, preview with `push: false` first so you still see the render.
4. **Judge dark and muted colors with the panel in mind.** The preview shows the sRGB values pushed. On a Pixoo-64 at brightness 100, channel levels 0–4 stay unlit and muted warm tones read redder (`#D97757` reads red), so a near-black accent that shows in the preview can vanish on the panel.
5. **Save the current display settings before a temporary change.** Read pixoo_control_device first. Pushes try to switch to `custom`. Keep the first push's `deviceState.previousChannel` when known, especially if pushing again. For a clock, restore `channel: "faces"` and the saved ID as `clockFaceId` together. The channel goes first. A post-push `clockId` is a fresh read. Switching back to `custom` cannot recover overwritten pixels.
6. **Push on change, not in a tight loop.** Pushes run one at a time, spaced by `PIXOO_PUSH_MIN_INTERVAL_MS` (default 1000 ms), and a few hundred rapid pushes can freeze the device until it restarts.
7. **Separate acknowledgement from visibility.** Check `applied`, `notice` and the status read. A failure after a successful write does not undo the write. Missing settings are unknown. Check the panel before repeating a start or a buzzer command.

## Workflows

### A clock or live data

Find the face with pixoo_list_clock_faces. Names can repeat, so compare categories and IDs. Follow `nextOffset` and check `notice` before reporting a miss. If categories are missing, `total` covers only available categories. Retry from offset 0. Pass the chosen `clockFaceId` with `channel: "faces"` to pixoo_control_device, then check `applied` and `notice`. A public catalog entry cannot establish panel compatibility. To identify a face already selected, look up its `clockId` with `ids`.

Use pixoo_control_device to adjust hour format or temperature units on the panel's own faces. Drawn text keeps its original format. Divoom says these settings, rotation and mirroring reset on power loss. Verify the display after changing orientation.

### Weather with an animated icon

Get the conditions from a weather source, map them to a registry icon, then compose: a dark background, the icon with an `effect` (`pulse`, `float`, or `twinkle`), and text elements for the reading. Set `frames` (say 20): the default is 1, and a single frame renders the effect static, with a response notice naming each element that asks for motion. pixoo_design_brief topic `dashboard` covers the numerals font and unit labels. Preview, then push. When the registry can't express the scene, pixoo_render_html draws it if the brief's `htmlRenderer` is `available`.

For an animated image with a caption, use an `image` layer and a separate text layer. Set scene `frames` and `speed`. One frame shows the first image only. If the notice says the scene cuts a loop short, increase the frame count or the time per frame. A longer interval can skip short source frames. Check the preview before pushing.

### A scrolling message

| Want | Use |
|:-----|:----|
| Styled, previewable text | pixoo_display_text with `effect: "scroll"`, or `"auto"` to scroll only when the text is too wide. Lines go in an array; a newline inside one string draws as `?` |
| Text in a scene with other elements | pixoo_compose_scene, the text element carrying `effect: { name: "scroll-left" }`. It moves 2 × `amplitude` px per frame from where the element is placed and never wraps, so start it at the right edge (`x` = panel size) and give it enough `frames` to cross: about (text width + panel size) ÷ (2 × `amplitude`). Read the text width from a static preview's `layout`. The scrolling element's own entry reports `fits: false`, which is expected. Long text runs past 40 frames, which the device must download (`gif_serve_failed` below): raise `amplitude`, or use pixoo_display_text `scroll`, which stays within 40 frames |
| A device-rendered ticker over what is already showing | pixoo_overlay_text (below) |

Push the background first, then set pixoo_overlay_text. It neither switches channels nor provides a preview. Plain text must be under 512 UTF-8 bytes, with width from 16 through the panel size. Higher speed values mean a longer interval per step. For a live time, date or weather item, omit text and fit the entire box inside the panel. The panel supplies the clock, location and units.

Check the set response's `deviceState` and `notice`. After a channel change, check the panel before assuming an overlay is still visible. Do not assume a live item replaces plain text with the same ID.

**Clear affects every slot.** Confirm that removing all overlays is intended. The required ID is echoed but cannot select a single slot. Reapply the ones to keep.

### Timer, stopwatch, scoreboard, noise meter or buzzer

Use pixoo_run_device_tool for one operation at a time. A display tool may replace the current view. Check the screen and brightness if it is hidden. The status read cannot tell whether a tool is running. Stopping a tool may leave the display changed, so check before restoring the saved channel. A repeated start may restart the operation.

### The panel shows nothing, or a call fails

| Symptom | Next step |
|:--------|:----------|
| `no_device_configured` | Gate 1 |
| `device_unreachable` or `device_http_error` | Check power, network access and the hardware route against pixoo_discover_devices. Restart the server after changing either setting |
| `device_invalid_response` | Verify both address and hardware. A reply from the wrong endpoint can lack a Pixoo acknowledgement |
| `device_rejected` | Check readiness and whether this panel supports the requested command before trying again |
| `catalog_unavailable` | Check connectivity to Divoom. A known face ID can still be used directly |
| `discovery_failed` | Discovery asks Divoom's cloud, so the server's machine needs internet. Otherwise the user finds the panel's IP in the router's client list |
| `pushed: true`, nothing visible | If present, the visibility notice names the screen, brightness, or channel problem and the pixoo_control_device call that fixes it. Otherwise run pixoo_design_brief with topic `troubleshooting` |
| "Loading..." on the panel for a few seconds | Expected when a new animation starts |
| `gif_serve_failed` | Past 40 frames the device downloads the animation from the server's machine. Cut to 40 frames or fewer, which needs no download, or ask the user to set `PIXOO_SERVE_HOST` and `PIXOO_SERVE_PORT` (server in Docker or behind NAT) |
| `browser_unavailable` from pixoo_render_html | No headless browser on the server's machine. Compose the scene with pixoo_compose_scene instead |
