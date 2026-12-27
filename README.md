<div align="center">
  <h1>@cyanheads/pixoo-mcp-server</h1>
  <p><b>Render and push styled pixel art, text, dashboards, and animations to Divoom Pixoo LED displays on your local network via MCP. STDIO or Streamable HTTP.</b>
  <div>10 Tools • 4 Resources</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-1.5.2-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/pixoo-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/pixoo-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/pixoo-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/pixoo-mcp-server/releases/latest/download/pixoo-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22pixoo-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fpixoo-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

---

## Overview

Divoom Pixoo LED matrix displays on the local network, with the Pixoo-64 as the primary target and the 16 and 32 also supported. Render and push styled text, layered scenes, dashboards, animations, and HTML pages, or read and change device state.

### Tools

| Tool | Description |
|:---|:---|
| `pixoo_display_text` | Render styled text with themes, gradients, shadows, and auto-fit, static or animated, and push it |
| `pixoo_compose_scene` | Compose layered scenes of text, icons, widgets, shapes, bitmaps, images, and sprites, static or animated |
| `pixoo_push_image` | Resize a local or https image to the LED grid and push it, an animated GIF or WebP as an animation |
| `pixoo_render_html` | Render an HTML page (CSS, SVG, Canvas, WebGL) in a headless browser at the panel size, still or animated frame by frame on a virtual clock, and push it |
| `pixoo_overlay_text` | Set a ticker or live panel value over a pushed render, or clear all overlays |
| `pixoo_control_device` | Read or change brightness, screen state, channel, clock face, units and orientation |
| `pixoo_list_clock_faces` | Find Divoom clock faces by name, category or ID |
| `pixoo_run_device_tool` | Run a timer, stopwatch, scoreboard or noise meter, or sound the buzzer |
| `pixoo_discover_devices` | Find Pixoo devices and their LAN IPs through Divoom's cloud discovery |
| `pixoo_design_brief` | Craft guidance for a design topic, with live device state and pre-filled next calls |

### Resources

| Resource | Description |
|:---|:---|
| `pixoo://device/status` | Live reachability, channel, screen, brightness, selected face and available settings, plus configured size and IP |
| `pixoo://reference/themes` | Theme and palette registry |
| `pixoo://reference/icons` | Built-in icon names by category |
| `pixoo://reference/design-guide` | Long-form craft guide for the 64px display |

Tools cover the same ground for tool-only clients: `pixoo_control_device` reads the live device state, and `pixoo_design_brief` returns craft guidance, theme names, and icon names.

## Capability reference

### `pixoo_display_text` <sub>tool</sub>

- `text` as a string or an array of lines; `theme` (`midnight`, `ember`, `claude`, `ice`, `neon`, `forest`, `mono`) sets the background and default palette. `style.color` overrides the theme palette. An explicit `style.palette` wins over both. Choose a `palette` ramp (`ember`, `ice`, `neon`, `fire`, `lavender`, `claude`, `mono`) or a custom `{ from, to }`, plus `shadow`, `outline`, and `scale` 1–8; `position` is semantic or in pixels, and `align` lines up multi-line text
- `font`: `standard` (5×7) and `compact` (3×5) draw printable ASCII plus `° ← ↑ → ↓ ▲ ▼ ♥ · …`, and any other character (`€`, `’`, a newline inside one string) as `?`, named with its code point and line index in the response `notice`; `numerals` is an 11×18 digit face for clocks and readouts that draws 0–9, space, and `: . - + / % ° ?`, and text holding any other character fails validation, naming those characters
- With `font` omitted, all lines switch to compact if any line is too wide and every line fits at the requested scale in compact. Explicit multi-line `scroll` defaults to standard. An explicit font stays fixed
- `layout[]` gives each line's box, `font`, `fits` and `action` (`shrunk-to-compact`, `scrolling` or `none`). Without scrolling, an over-wide line or aligned block starts at x 0 and clips on the right. A numeric multi-line `position.x` still places it exactly
- `effect`: `scroll` makes one pass in up to 40 frames, `auto` scrolls only on overflow, and `float` and `pulse` loop over 20 frames; `frames` reports the count, and the animation pushes as one device animation

---

### `pixoo_compose_scene` <sub>tool</sub>

- Up to 50 `elements` drawn back-to-front: `text` (in the same three fonts as `pixoo_display_text`), `icon`, `rect`, `circle`, `line`, `progress`, `sparkline`, `bitmap`, `pixels`, `image` (absolute path or https URL, drawn upright by its EXIF orientation, with the same `finish` as `pixoo_push_image`), `sprite` (absolute path). The `background` is a solid color, a `v` / `h` / `r` gradient, or a `theme`
- Every element takes `opacity` (each pixel lands at its own alpha × `opacity`, so soft edges fade evenly) and `blend`: `normal`, `add` (glows and light beams), `screen`, or `multiply`. `line` and outline `circle` take `strokeWidth` and `antialias`, and a `rect` border takes `strokeWidth`, growing inward; either field on a shape that draws no stroke fails validation, naming it
- For an `icon`, give exactly one registry `name` or filled SVG path `d`. Copy the source `viewBox`, including its origin (e.g. `"0 -960 960 960"`). Default `"0 0 16 16"`. A `bitmap` uses hex digits `0`–`F` in either case to index its palette, with space and `.` transparent. An invalid index fails at the first bad cell
- A `sparkline` scales to its data unless you supply `min`, `max` or both. Set `min: 0, max: 100` for comparable percentage charts. Values outside the range draw at the nearest edge and `notice` reports how many
- A `sprite` reduces one image's visible bounds to `cols` × `rows` cells in `bodyColor` and `darkColor`. Transparent and near-white samples leave empty cells. Use `image` for full color or animation
- `layout[]` reports each element in input order at its first visible frame with positive opacity. Its box includes wide or anti-aliased strokes and overhanging progress labels. `fits` checks that box only, so later motion may clip. `action` is always `none`. Multi-frame scenes flag elements that never draw
- An absolute, normalized `output` path saves the first frame as a PNG in place of the `PIXOO_OUTPUT_DIR` auto-save. Typed failures include `asset_not_found`, `invalid_image` (read but undecodable), `invalid_color`, `unknown_icon`, `invalid_icon` and `invalid_output_path`
- Set `frames` (1–800, default 1) and `speed` (10–2000 ms per frame, default 150). Past 40 frames the device downloads one GIF with frame delays rounded to 10 ms. A still scene warns about effects and tracks with multiple keyframes
- Animated GIF and WebP `image` elements loop at their source delays, sampled at scene speed. Short frames may fall between samples. A still scene shows the first image. A notice flags still previews of animations, sources sampled down to 800 frames and scenes too short for a loop
- Use one `effect` per element or raw `animate` tracks. `amplitude` controls movement on `float`, `drift`, `scroll-left` and `scroll-right`, or the 0–1 opacity dip on `pulse` and `twinkle`. Set `period` above zero for float, drift, pulse and twinkle, and at least 2 frames for `blink`. Use `phase: 0.5` for a half-cycle offset. Scrolls, `fade-in` and `fade-out` ignore period and phase
- Each track takes one or more `[frame, value]` pairs, sorted by frame with ties kept in input order. `dx`, `dy` and `opacity` interpolate numbers or numeric strings, `visible` switches booleans at the midpoint, and `color` interpolates through RGB on elements with a color field

---

### `pixoo_push_image` <sub>tool</sub>

- `source` is an absolute local path or an https URL, with downloads capped at 10 MiB. EXIF orientation applies to still images and to each animated WebP frame before resizing. `fit` is `contain` (default), `cover`, or `fill`, and `kernel` is `nearest` (default, for pixel art), `lanczos3` (photos), or `mitchell`
- Animated GIFs and WebPs play regardless of file name. `maxFrames` (1–800, default 40) limits how many frames to keep. The server samples longer animations evenly and reports both the original count (`sourceFrames`) and the rendered count (`frames`)
- All frames use one `speed`. By default, the server divides the source duration by the number of frames kept, rounds to whole milliseconds and clamps the result to 10–2000 ms. With no recorded delays it uses 150 ms. Set `speed` to override the default
- Above 40 rendered frames the device downloads one GIF from this host. The GIF rounds the reported `speed` to the nearest 10 ms, so 147 ms becomes 150 ms. It preserves every RGB color in frames with up to 256 colors and quantizes frames with more
- `finish` reduces the image to a palette before the push: exactly one of `colors` (2–256, built from the image) or `palette` (1–256 hex or named colors), plus `dither` (`none`, `bayer4`, `floyd-steinberg`). Transparent pixels stay unlit, and an animation's `colors` palette is shared by every frame
- An unreadable path or URL fails as `asset_not_found`, a source that is read but does not decode (a text file, an HTML page, a truncated download) fails as `invalid_image`, and an unresolvable `finish` palette entry fails as `invalid_color`
- The PNG preview shows the rendered image before GIF encoding. Animations preview as a grid of frames, sampled evenly if they don’t all fit

---

### `pixoo_render_html` <sub>tool</sub>

- `html` is a full document or a body fragment, up to 500,000 characters, laid out in a square viewport one CSS pixel per LED. The page is the panel: `body` has no margin, scrollbars are hidden, and a page that paints no background renders on black (unlit). Its own CSS overrides each
- `frames` 1–800 (default 1), `speed` 10–2000 ms per frame (default 150). Each frame advances a virtual clock by `speed`: `window.render(t, frame)`, when the page defines it, runs before each capture with `t = frame / frames`, so periodic motion loops seamlessly; `requestAnimationFrame`, `setTimeout` / `setInterval` (4 ms floor for nested and repeating timers), `Date` (starting at the real time), and `performance.now()` (0 at load) follow the same clock, and CSS animations are paused and seeked to it, so two calls capture the same frames unless the page reads `Math.random` (unseeded) or the starting `Date`. `requestIdleCallback` and iframes keep real time. Past 40 frames the page plays as one GIF the device downloads from this host, as on `pixoo_compose_scene`
- `sampling`: `native` (default) or `supersample`, which renders at 8× and area-averages into each LED, smoothing transforms, text, SVG, and canvas. Chromium snaps a plain box's edges to whole CSS pixels before scaling, so a box at `left: 0.5px` still lands on one LED; move it with `transform` for sub-pixel motion. `finish` takes the same palette reduction as `pixoo_push_image`, applied before the preview
- Nothing loads from the network and workers are blocked. `pageErrors` returns the page's uncaught errors, `console.error` output, and blocked URLs (a blocked navigation as `Blocked navigation: <url>`): the first 20, each cut to 500 characters. A `window.render` that throws or rejects fails as `page_error`, naming the frame; with no browser found, the call fails as `browser_unavailable` with install steps (see [Local development](#local-development)); `render_timeout` and `render_crashed` cover a render past 30 s and a crashed browser or page. `PIXOO_HTML_ENABLED=false` removes the tool
- Every page gets a `pixoo` global before its own scripts run, for the crisp bitmap text, palettes, and icons that browser anti-aliasing would smear across LEDs:
  - `pixoo.context()` is the 2D context of a transparent panel-size canvas fixed over the page.
  - `pixoo.text(ctx, text, x, y, { font, color, palette, scale, shadow, outline })` draws `pixoo_display_text`'s fonts.
  - `pixoo.icon(ctx, name, x, y, { w, h, color, palette })` draws a registry icon.
  - `pixoo.palettes` holds the 7 palettes, and `pixoo.size` is the panel size.

  Text and icons drawn this way match `pixoo_compose_scene` pixel for pixel in both sampling modes. An unknown palette, icon, or color throws naming it:

  ```html
  <script>
    const ctx = pixoo.context();
    pixoo.text(ctx, 'HELLO', 'center', 4, { palette: 'ember', scale: 2, shadow: true });
    pixoo.icon(ctx, 'check-circle', 50, 50, { color: 'green' });
  </script>
  ```

- `pixoo_design_brief` with topic `html` covers loops, the clock, sampling, the `pixoo` runtime, and legibility at 64 px. A dot orbiting the panel once per loop:

```json
{
  "html": "<svg viewBox=\"0 0 64 64\" style=\"display:block;width:100vw;height:100vh\"><circle id=\"dot\" r=\"6\" fill=\"#ffb000\"/></svg><script>const dot = document.getElementById('dot'); window.render = (t) => { const a = 2 * Math.PI * t; dot.setAttribute('cx', 32 + 20 * Math.cos(a)); dot.setAttribute('cy', 32 + 20 * Math.sin(a)); };</script>",
  "frames": 20,
  "speed": 100,
  "sampling": "supersample"
}
```

---

### `pixoo_overlay_text` <sub>tool</sub>

- Push the background first. `mode: "set"` writes one slot (`id` 0–19) without switching channels. The device renders it, so there is no preview or guarantee it stays visible after a channel change
- `content: "text"` (default) takes a nonempty `text` under 512 UTF-8 bytes, animation `font` 0–7 (default 0) and `width` from 16 through the panel size (default full width). Height is fixed at 16
- For a live item, omit `text` and choose `time`, `time-seconds`, `date`, `weekday`, `temperature`, `temperature-high`, `temperature-low` or `weather`. The panel supplies the clock, location and units. These use separate display-list fonts (IDs 0–114, default 2). Glyph coverage depends on firmware. The box must fit, with `width` defaulting to the remaining columns and `height` to 16
- Place the origin `x` / `y` inside the panel. Set `color`, `direction` and `align` as needed. `speed` is milliseconds per scroll step (0–100, default 50), so higher is slower
- Returns `acknowledged`, `mode` and `id`. Set also returns `content` and `deviceState`. Check `notice` for a dark screen or a channel other than `custom`
- **Clear removes all overlays**, including live items. `{"mode":"clear","id":0}` requires and echoes an ID but ignores it for clearing. Reapply anything you want to keep. See [Divoom's Pixoo-64 guide](https://github.com/DivoomDevelop/mcp-divoom-lan/blob/main/resources/pixoo64/guide.md)

---

### `pixoo_control_device` <sub>tool</sub>

- No arguments reads state. Set any combination of `brightness` (0–100), `screen` (`on` / `off`), `channel` (`faces` / `cloud` / `visualizer` / `custom`) and `clockFaceId` before read-back. The channel changes before the face
- `hourFormat` (`12h` / `24h`) and `temperatureUnit` (`celsius` / `fahrenheit`) affect device faces, leaving rendered pixels alone. `rotation` takes 0, 90, 180 or 270 degrees and `mirror` takes a boolean. Divoom documents all four settings as resetting on power loss
- `applied` lists acknowledged settings. Failed setters appear in `notice`. A failed status read returns `reachable: false` with `failure.reason` and `failure.message`. A successful channel read can still lack configuration fields such as `brightness`, `screenOn` or `clockId`
- `clockId` is the selected face when reported, even on another channel. Use `pixoo_list_clock_faces` to identify it

---

### `pixoo_list_clock_faces` <sub>tool</sub>

- Searches Divoom's public catalog without a device. Combine `query` (all words in the name), `category` (exact name, ignoring case) and `ids` (any listed ID). Results are cached for 24 hours
- Each entry in `faces` gives a `name`, `category` and `clockFaceId`. Names may repeat. Pass the chosen ID with `channel: "faces"` to `pixoo_control_device`. The catalog cannot confirm support on your panel
- `limit` defaults to 50 and caps at 500. Pass `nextOffset` as `offset` for the next page. When `notice` names missing categories, `total` excludes them. Retry from offset 0 before concluding a face is absent. A failed category list or no readable requested category fails as `catalog_unavailable`

---

### `pixoo_run_device_tool` <sub>tool</sub>

- `{"tool":"timer","action":"start","seconds":600}` starts a countdown. Only start takes a duration, in positive whole seconds. `timer`, `stopwatch` and `noise_meter` accept `start` and `stop`. Only the stopwatch accepts `reset`
- `scoreboard` takes `blue` and `red` (0–999 each). `buzzer` takes positive `onMs` and `totalMs` plus nonnegative `offMs`, all whole milliseconds. Omit `action` for both
- Check `acknowledged`, `applied` and `deviceState`. Acknowledgement confirms the command only. A display tool may replace the current view and stopping may leave it changed. Check the panel before repeating a start or sounding the buzzer again

---

### `pixoo_discover_devices` <sub>tool</sub>

- Queries Divoom's cloud endpoint (`app.divoom-gz.com`), so it needs internet access; `timeoutMs` 1000–30000 (default 5000)
- Returns `ip` and, when available, `name`, `id` and `hardware`. `configuredIpFound` compares addresses only. If a partial list cannot rule out a match, the field is absent. Check `notice` for omitted records and hardware mismatches. Cloud failures return `discovery_failed`

---

### `pixoo_design_brief` <sub>tool</sub>

- `topic`: `text`, `scene`, `dashboard`, `animation`, `pixel-art`, `html`, or `troubleshooting`; works without a reachable device
- Returns markdown `craftGuidance`, a live `deviceContext`, `htmlRenderer` (`available`, `disabled` when `PIXOO_HTML_ENABLED=false`, or `no_browser`, found without launching a browser), `nextToolSuggestions` as `{ toolName, reason, args }` with arguments pre-filled for the topic and device state, plus `availableThemes` and `iconCategories`

---

### `pixoo://device/status` <sub>resource</sub>

- Uncached read of `reachable`, available `channel`, `brightness`, `screenOn`, `clockId` and the four device settings, plus `displaySize` and `configuredIp` (null when unset)
- Failed reads include a `failure` with guidance and a reason — `no_device_configured`, `device_unreachable`, `device_http_error`, `device_rejected` or `device_invalid_response`. The same diagnostic appears in the design brief's `deviceContext` and failed command read-backs

---

### `pixoo://reference/themes` <sub>resource</sub>

- Every theme (background, `textPalette`, `accent`, `shadow`) and palette (`from` / `to` stops), plus `themeNames` and `paletteNames` for the `theme` and `palette` parameters
- Static registry, cached for 24h

---

### `pixoo://reference/icons` <sub>resource</sub>

- Each icon's `name`, `category`, and `viewBox`, plus a `byCategory` grouping (weather, arrows, status, media); a `name` goes in a `pixoo_compose_scene` icon element
- Static registry, cached for 24h

---

### `pixoo://reference/design-guide` <sub>resource</sub>

- `text/markdown`: legibility floors, palette discipline, layout zones, animation budget, effect presets, pixel art rules, push pacing, and known device behaviors
- The whole guide in one document, where `pixoo_design_brief` returns guidance per topic; cached for 24h

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Pixoo-specific:

- All composition happens on the host in an RGBA canvas pipeline (`@cyanheads/pixoo-toolkit`); the device receives finished RGB frames
- Pushes try to switch the device to the custom channel and run one at a time, spaced by `PIXOO_PUSH_MIN_INTERVAL_MS` (default 1000) so rapid pushes don't freeze the device
- Up to 40 animation frames push one request each; more frame pushes make the device unstable. Past 40, `pixoo_compose_scene`, `pixoo_push_image`, and `pixoo_render_html` (up to 800 frames) serve one GIF from a one-shot listener on this host, which the device downloads and loops, so the device must be able to reach this host. `pixoo_display_text` stays within 40

Agent-friendly output:

- Preview on every render: `pixoo_display_text`, `pixoo_compose_scene`, `pixoo_push_image`, and `pixoo_render_html` return the frame as an 8× upscaled PNG image block, pushed or not, so `push: false` checks a design with no device attached. Animations preview as a grid of their frames (every frame while 1× tiles fit the 512 px sheet, an even sample past that), since GIF display varies across MCP clients; the GIF itself is saved to `PIXOO_OUTPUT_DIR` when set — an 8× preview GIF, or past 40 frames the panel-size GIF the device downloads
- Layout transparency: `layout[]` reports every renderer decision (font fallback, scrolling, and whether each box fits on the panel) so agents can refine a design
- Device truth: `pushed` reflects the device ACK (past 40 frames, the ACK of the play plus the device's request for the GIF, with the whole file handed to the OS to send; the device does not confirm receipt), and the `deviceState` read back after a push comes with a notice naming the fix when the render may be hidden (screen off, brightness ≤ 10, off the custom channel)
- When known, `deviceState.previousChannel` gives the channel before the push, even if already `custom`. To return to a clock, record `clockId` **before** pushing, then use `pixoo_control_device` with `channel: "faces"` and that ID as `clockFaceId`. The post-push `clockId` is a fresh read
- Renders survive failed pushes: on all four render tools, the typed error (`device_unreachable`, `device_http_error`, `device_rejected`, `device_invalid_response`, `gif_serve_failed`, `no_device_configured`) carries `outputFiles` pointing at the saved preview (the `PIXOO_OUTPUT_DIR` copy, or a temp file when that is unset)

## Getting started

Set `PIXOO_IP` to your panel's LAN address. If you don't know it, start without it and run `pixoo_discover_devices`. For a Pixoo-64 reporting `hardware: 96`, also set `PIXOO_HARDWARE=96`. Restart after changing either setting.

To add the server in Claude Code, run

```sh
claude mcp add pixoo-mcp-server -e PIXOO_IP=192.168.1.50 -- npx -y @cyanheads/pixoo-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "pixoo-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/pixoo-mcp-server"],
      "env": { "PIXOO_IP": "192.168.1.50" }
    }
  }
}
```

`pixoo_render_html` also needs a local chrome-headless-shell ([install steps](#local-development)). For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `PIXOO_IP` | LAN address required for device writes. Discovery, face searches, design briefs and `push: false` renders work without it. | — |
| `PIXOO_HARDWARE` | Optional hardware number from discovery. `96` selects the [Pixoo-64 endpoint](https://docin.divoom-gz.com/web/#/5/57) on port 9000. Other values, including 90 and 92, use port 80. | unset (port 80) |
| `PIXOO_SIZE` | Display size in pixels: `16`, `32`, or `64`. | `64` |
| `PIXOO_OUTPUT_DIR` | Directory where render tools save preview PNG and GIF files. A relative path resolves against the directory the server was launched from, so the saved paths it reports are absolute. Unset, previews are returned only in the response. | — |
| `PIXOO_PUSH_MIN_INTERVAL_MS` | Minimum gap between device pushes, in ms. | `1000` |
| `PIXOO_SERVE_HOST` | Host advertised in the URL the device downloads an animation of more than 40 frames from, in place of the local address the OS routes to `PIXOO_IP`. The listener binds that routed address either way. Set it behind NAT or in a container. | — |
| `PIXOO_SERVE_PORT` | Fixed port for that download's one-shot listener, for firewall rules and container port publishing. Unset, a free port per play. | — |
| `PIXOO_BROWSER_PATH` | Browser executable for HTML rendering. When set, the only browser tried: a path that is not an executable file fails rather than falling back. A relative path resolves against the launch directory. Unset, the newest chrome-headless-shell in Puppeteer's cache (`~/.cache/puppeteer`). The Docker image ships no browser. | — |
| `PIXOO_HTML_ENABLED` | Offer `pixoo_render_html`. `false` removes it from `tools/list`; a value that is not a boolean fails startup. | `true` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. A value set here overrides the server's declared `stateless`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). A relative path resolves against the application root, which for an installed server is the server package's own directory. | `<app-root>/logs` |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log each failed tool call's arguments and result, redacted by key name and capped at `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). A secret inside a free-form value is not redacted. | `false` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off by default.** Set to `true` to opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. To opt in, set `MCP_USAGE_REPORTING=true`. The flag also accepts `1`, `yes`, `on`, `y`, and `enabled`, regardless of case. A nonblank `DO_NOT_TRACK` setting other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown. It includes tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+). To send commands, use a Divoom Pixoo on the local network (Pixoo-64, Pixoo-32 or Pixoo-16).

The HTML renderer also needs [chrome-headless-shell](https://developer.chrome.com/docs/automation-and-testing/headless-chrome-shell). `npx @puppeteer/browsers install chrome-headless-shell@stable --path ~/.cache/puppeteer` installs it where the server looks by default. Installed anywhere else with `--path <dir>`, set `PIXOO_BROWSER_PATH` to the executable path the install prints. The server launches it headless, with no DevTools port, only when a render needs it.

- **Clone and install:**

  ```sh
  git clone https://github.com/cyanheads/pixoo-mcp-server.git
  cd pixoo-mcp-server && bun install
  cp .env.example .env   # set PIXOO_IP
  ```

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or, Streamable HTTP at http://localhost:3010/mcp
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec

  # Real-browser suite for the HTML renderer (opt-in; launches the named browser)
  PIXOO_TEST_BROWSER_PATH=/path/to/chrome-headless-shell bun run test:browser
  ```

### Docker

```sh
docker run --rm -e PIXOO_IP=192.168.1.50 -p 3010:3010 \
  -e PIXOO_SERVE_HOST=192.168.1.20 -e PIXOO_SERVE_PORT=8765 -p 8765:8765 \
  ghcr.io/cyanheads/pixoo-mcp-server:latest
```

To run it over stdio from an MCP client:

```json
{
  "mcpServers": {
    "pixoo-mcp-server": {
      "type": "stdio",
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-e", "MCP_TRANSPORT_TYPE=stdio",
        "-e", "PIXOO_IP=192.168.1.50",
        "-e", "PIXOO_SERVE_HOST=192.168.1.20",
        "-e", "PIXOO_SERVE_PORT=8765",
        "-p", "8765:8765",
        "ghcr.io/cyanheads/pixoo-mcp-server:latest"
      ]
    }
  }
}
```

The device downloads an animation of more than 40 frames from this host, and on Docker's default bridge network the address routed to the device is the container's own, which the device can't reach. Set `PIXOO_SERVE_HOST` to the Docker host's LAN address and publish a fixed `PIXOO_SERVE_PORT`, as above; 40 frames or fewer need neither.

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/pixoo-mcp-server`, and ships no browser for `pixoo_render_html`. To build locally, `docker build -t pixoo-mcp-server .`; OpenTelemetry peers are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point: registers tools and resources and initializes the Pixoo service. |
| `src/config/` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools/` | Tool definitions (`*.tool.ts`), the shared post-render push path, and the shared `finish` input schema. |
| `src/mcp-server/resources/` | Resource definitions (`*.resource.ts`). |
| `src/services/pixoo/` | `PixooService`, the local hardware 96 adapter, Divoom discovery and the public clock catalog. |
| `src/services/browser/` | `BrowserRenderer`: renders HTML in an isolated headless chrome-headless-shell, driven over the DevTools Protocol pipe, and captures it as a panel frame. |
| `src/renderer/` | Pure rendering pipeline with no device dependency: element renderers, styled-text engine, themes, icons, effect compiler, palette finishing, preview encoding, remote image fetch, and the virtual clock injected into HTML pages. |
| `tests/` | Unit and integration tests mirroring `src/`. |

## Development guide

See [`CLAUDE.md`/`AGENTS.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- The renderer (`src/renderer/`) is pure — no device dependency, testable without hardware
- All device calls go through `PixooService`; every `PixooResult` is checked — never assume a push succeeded

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details.
