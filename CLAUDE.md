# CLAUDE.md

This is a concept demo for a DataRobot collaboration: ML model insights in glasses-free 3D on
DisplayXR. A gradient-boosted tree model trains in the browser on California Housing, and the page
shows Feature Impact, Partial Dependence and Predicted vs Actual, with depth carrying meaning. It's
a static site with no build step, served by GitHub Pages from the `main` root (`.nojekyll`). It's
live at https://joehillthunder.github.io/displayxr-datarobot/ and it's an HQ room (id `datarobot`,
AI wing) in `joehillthunder/joehillthunder.github.io`.

The render/XR plumbing in `js/main.js` is copied from `displayxr-flight-lines`, which is
panel-verified. Read that repo's CLAUDE.md for the reasoning behind each DisplayXR rule.

## Branding and honesty rules

- **This is not a DataRobot product.**
  - Use "DataRobot" only in the collaboration title ("DataRobot × DisplayXR") and in factual text.
  - Use no DataRobot logo, colours, screenshots or UI copy.
  - Keep the footer and README disclaimer.
- **The model is real and trains in the browser.** Never show hard-coded "insights" or numbers that
  the model didn't produce. If you change the model, report the new R²/RMSE from the console line
  `[datarobot] model …`.
- Values are 1990 dollars, capped at $500k by the census. Say so wherever it matters.
- **AI Factory framing, no vendor names.** The opening stack (`js/scenes/factory.js`) echoes the
  enterprise AI factory approach in generic words. The user chose this on 2026-12-07: no Dell,
  NVIDIA or other vendor product names or logos on the page. Its numbers must stay live, read
  from `result.metrics` and `data`.

## DisplayXR rules (don't break these)

- Keep one inline-3D session and one canvas for the life of the page; never remount it.
- No CSS `filter`, `opacity`, `backdrop-filter` or shadow on the canvas or its ancestors.
  Overlays use plain `rgba` tints and `data-inline3d-overlay`.
- Cover the canvas until `handle.firstWoven` (and until training finishes), then remove it with a hard cut.
- Validate views before clearing, and replay the last good frame.
- Clamp the side-by-side buffer to the GPU limits.
- **Units are metres** on a 0.12 m virtual display. z = 0 is the glass and +z comes toward the viewer.
  Keep pop-out under about 2 cm and away from the edges. The depth slider scales `root.scale.z`.
- **Move content, never the eyes.**
- Picking uses `pickCam`, the midpoint between the eyes.
- Labels are sprites with `depthTest: false`, drawn last, so axis ticks stay readable.
- Log `[datarobot] firstWoven woven=… confirmed=…` as a plain string, plus `frames=` every 5 s.
  displayxr-compat parses both.

## Tablets

- **Lume Pad 2** (and Nubia Pad 3D / Lume Phone) run DisplayXR's Android stack: the DXR Browser
  with the same inline-3D API.
  - Input must work by touch: one-finger drag, two-finger pinch (zooms `zoomG`; z is capped at
    1.15× so zoom doesn't push content out of the glass), and tap as a sticky hover.
  - The full-view tab bar is a partial overlay in the top-right corner.
- **Lume Pad 1** has no DisplayXR support (the installer needs Android 12, minSdk 31). It gets
  the 2D path with `deviceorientation` tilt parallax.
- Not yet checked on a real tablet; this PC has no adb. Under `smoke.ps1 -Tablet -Cpu 4`,
  training took 7–11 s, but that run also includes SwiftShader rendering on the CPU.

## Testing

There's no Python or Node on the demo PC.
- **Serve:** `pwsh -NoProfile -File tools/serve.ps1 -Root . -Port 8811`
- **Smoke test:** `pwsh -NoProfile -File tools/smoke.ps1 -Base http://localhost:8811/ -Out <dir> -Port 9411`
  - Pick a free port: other sessions use 9333.
  - `-Worlds` takes one insight per call.
- **Panel:** `powershell -NoProfile -ExecutionPolicy Bypass -File ..\displayxr-compat\scripts\run-demo.ps1 -Demo https://joehillthunder.github.io/displayxr-datarobot/ -Seconds 45`.
  Woven screenshots come out blank, so ask the user to look at the panel.

Report only what a log or tool actually printed.

## Conventions

- ES modules, 2-space indent, a block comment at the top of each file.
- No dependencies beyond the pinned CDN imports.
- Commit to `main` (it deploys), and end commit messages with the session's Co-Authored-By line.
