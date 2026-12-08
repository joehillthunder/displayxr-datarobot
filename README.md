# DataRobot × DisplayXR: Model Insights in 3D (concept)

A concept demo for a DataRobot collaboration. It shows machine-learning model insights in
glasses-free 3D on Leia displays, using the DisplayXR inline-3D web SDK. A small gradient-boosted
tree model **trains live in your browser** (about 1–2 s) on the public California Housing dataset.
It opens on an **AI Factory** view: the pipeline as a stack in depth. Your data sits at the bottom,
furthest behind the glass. Above it come your compute, the model and governance, and on top,
nearest to you, the layer where a person sees the decision. Every number on it is live from this
page's own run. The framing echoes the enterprise "AI factory" approach (your data, your
infrastructure, governed and explainable) in generic words, without naming any vendor's product.

The other three tabs are the insights, each using depth to carry meaning:

| Insight | What depth shows |
|---|---|
| **Feature Impact** (permutation importance on the holdout) | Rank. The most important feature's bar is nearest to you, and each lower rank steps back behind the glass. |
| **Partial Dependence** (2-D, any two features) | The model's predicted value, as a terrain that rises out of the glass. |
| **Predicted vs Actual** (3,000 holdout rows) | The error. Over-predictions come toward you and under-predictions sink behind the glass. Click a point to see a per-row "what drove this prediction" breakdown. |

**Live:** https://joehillthunder.github.io/displayxr-datarobot/ . Open it in the DisplayXR Browser
on a 3D display for depth; anywhere else it shows a 2D preview with mouse parallax.

> Concept demo by Leia / DisplayXR. Not a DataRobot product, and not affiliated with or endorsed
> by DataRobot. It uses no DataRobot code, data, logo or API.

## Devices

- **Windows, with a Leia SR panel:** open the page in the DisplayXR Browser.
- **Lume Pad 2, Nubia Pad 3D or Lume Phone:** install DisplayXR with the
  [DisplayXR installer APK](https://github.com/DisplayXR/displayxr-installer), including the
  DXR Browser and the display-services update, and reboot. Then open the page in the DXR Browser.
  - Touch controls: drag to turn, pinch to zoom, tap a bar or point to read it.
  - `?fill` opens straight into full view, with a small tab bar in the corner.
- **Lume Pad 1:** the DisplayXR stack needs Android 12+ and doesn't support this tablet, so the
  page runs as a 2D preview. Tilting the tablet moves the view a little (gyro parallax), so the
  depth still reads.
- **Any other browser:** 2D preview, with mouse parallax on desktop or tilt parallax on phones and tablets.

## Controls

- <kbd>1</kbd>–<kbd>4</kbd> switch view (AI Factory, Impact, Dependence, Predictions); tap a factory layer to open its view
- Drag to turn the terrain or the scatter; wheel or pinch to zoom
- Hover to read values
- Click a point for its explanation
- <kbd>S</kbd> toggles the slow sway
- <kbd>F</kbd> toggles full view
- <kbd>Esc</kbd> exits full view or clears the selection
- The Depth slider scales all z

URL parameters:
- `?insight=factory|impact|surface|predictions`
- `?x=MedInc&y=Latitude` for the partial-dependence pair, using feature keys from `js/data.js`
- `?nosway`
- `?fill` opens in full view
- `?mono` forces 2D

## Model

- **Algorithm:** histogram GBM with squared loss, written in plain JS in `js/model.js`: 220 trees, depth 5, learning rate 0.1, 48 quantile bins, 80% row subsampling.
- **Data split:** seeded, so every load trains the same model. 10,000 training rows and 3,000 holdout rows.
- **Result:** holdout R² 0.823, RMSE about $49k, measured in headless Chrome.
- **Partial dependence:** the mean prediction over a 120-row background sample, on a 24×24 grid between the 5th and 95th percentiles. Ocean proximity is treated as categorical.
- **Row explanations:** the change in the prediction when one feature takes the background sample's values. This is a simple, honest stand-in for SHAP-style prediction explanations.

## Data

California Housing comes from the 1990 US census: 20,640 block groups, with the median house value
capped at $500,001. The copy in `data/california_housing.csv` is from
[ageron/handson-ml2](https://github.com/ageron/handson-ml2/tree/master/datasets/housing). It is the
StatLib dataset plus `ocean_proximity`. Per-household features are derived as in scikit-learn's
version.

## Files

- `index.html`: the page, CSS and import map. three 0.161.0 and `@displayxr/inline3d` 1.45.1 are pinned on jsDelivr.
- `js/main.js`: renderer, inline-3D session, render loop, input, info panel and `window.datarobot`.
- `js/data.js`: CSV loading and the feature definitions.
- `js/model.js`: the GBM and the insight computations.
- `js/scenes/factory.js`: the AI Factory opening stack.
- `js/scenes/impact.js`, `surface.js`, `predictions.js`: the three insight scenes.
- `js/scenes/common.js`: label sprites, the colour ramp and disposal.
- `tools/serve.ps1`: local static server.
- `tools/smoke.ps1`: headless 2D check over CDP. `-Tablet` emulates a Lume Pad 2 viewport (1280×800, DPR 2, touch); `-Cpu 4` throttles the CPU to roughly tablet speed.
