// Predicted vs Actual on the holdout, with the error as depth: x is the actual value, y the
// prediction, and each point stands off the glass by its residual. Over-predictions come toward
// you, under-predictions sink behind the glass, and a perfect prediction lies on the diagonal at
// z = 0. Colour is one feature of the row (median income by default).

import { label, ramp, rule, disposeTree } from './common.js';
import { fmtValue } from '../data.js';

const HALF = 0.040;      // half the plot's side, metres
const VMIN = 0.0, VMAX = 5.2; // $100k
const DEPTH = 0.011;     // metres of depth per $100k of error
const ZMAX = 0.026;
const R = 0.00085;

const mapV = (v) => ((v - VMIN) / (VMAX - VMIN) - 0.5) * 2 * HALF;

export class PredictionsScene {
  constructor(THREE, result, data, FEATURES, colorF = 0) {
    this.T = THREE;
    this.result = result; this.data = data; this.FEATURES = FEATURES;
    this.group = new THREE.Group();
    this.group.position.set(0.008, -0.004, -0.006);
    this.inner = new THREE.Group();
    this.group.add(this.inner);
    this.pickables = [];
    this.userYaw = 0; this.t = 0; this.grow = 0;
    const g = this.inner, preds = result.preds;

    const geo = new THREE.IcosahedronGeometry(R, 1);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.0, emissive: 0x111111 });
    const pts = new THREE.InstancedMesh(geo, mat, preds.length);
    pts.userData.kind = 'points';
    this.targets = preds.map((p) => new THREE.Vector3(mapV(p.actual), mapV(p.pred), Math.max(-ZMAX, Math.min(ZMAX, (p.pred - p.actual) * DEPTH))));
    this.pts = pts;
    this._m = new THREE.Matrix4();
    g.add(pts);
    this.pickables.push(pts);
    this.setColorFeature(colorF);

    // The perfect-prediction diagonal, and a faint pane at the glass.
    const diagLen = Math.SQRT2 * 2 * HALF;
    const diag = rule(THREE, diagLen, 0.0005, 0.0005, 0x8ef0d0, 0.9);
    diag.rotation.z = Math.PI / 4;
    g.add(diag);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF, 2 * HALF), new THREE.MeshBasicMaterial({ color: 0x5fb4ff, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide }));
    g.add(pane);
    // Axes with $100k ticks along the bottom and left, at the glass.
    const ax = rule(THREE, 2 * HALF, 0.0005, 0.0005, 0x33496e); ax.position.set(0, -HALF, 0); g.add(ax);
    const ay = rule(THREE, 0.0005, 2 * HALF, 0.0005, 0x33496e); ay.position.set(-HALF, 0, 0); g.add(ay);
    for (let v = 1; v <= 5; v++) {
      const tx = label(THREE, fmtValue(v), { height: 0.0031, color: '#8d9bb5' });
      tx.position.set(mapV(v), -HALF - 0.004, 0); g.add(tx);
      const ty = label(THREE, fmtValue(v), { height: 0.0031, color: '#8d9bb5', align: 'right' });
      ty.position.set(-HALF - 0.002, mapV(v), 0); g.add(ty);
      const gx = rule(THREE, 0.0003, 2 * HALF, 0.0003, 0x1f2c44, 0.7); gx.position.set(mapV(v), 0, -0.0005); g.add(gx);
      const gy = rule(THREE, 2 * HALF, 0.0003, 0.0003, 0x1f2c44, 0.7); gy.position.set(0, mapV(v), -0.0005); g.add(gy);
    }
    const xl = label(THREE, 'Actual value →', { height: 0.0038, color: '#c9d4e8' });
    xl.position.set(0, -HALF - 0.0095, 0); g.add(xl);
    const yl = label(THREE, 'Predicted ↑', { height: 0.0038, color: '#c9d4e8', align: 'right' });
    yl.position.set(-HALF - 0.002, HALF + 0.004, 0); g.add(yl);
    const title = label(THREE, 'Predicted vs Actual', { height: 0.0062, weight: 750, sub: `${preds.length.toLocaleString('en-US')} holdout block groups · error shown as depth`, align: 'left' });
    title.position.set(-0.085, HALF + 0.0115, 0.004);
    this.group.add(title);
    const key = label(THREE, 'Over-predicted: toward you', { height: 0.0042, color: '#ffb27a', sub: 'Under-predicted: behind the glass', subColor: '#7fb2ff', align: 'left' });
    key.position.set(HALF + 0.006, -HALF + 0.008, 0);
    g.add(key);

    // Selection marker.
    this.sel = new THREE.Mesh(new THREE.TorusGeometry(R * 2.6, R * 0.45, 8, 24), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.sel.visible = false;
    g.add(this.sel);
    this.selected = -1;
  }

  setColorFeature(f) {
    this.colorF = f;
    const col = this.data.X[f], range = this.result.range[f], c = new this.T.Color();
    this.result.preds.forEach((p, i) => {
      ramp(this.T, (col[p.row] - range[0]) / (range[1] - range[0] || 1), c);
      this.pts.setColorAt(i, c);
    });
    this.pts.instanceColor.needsUpdate = true;
  }

  select(i) {
    this.selected = i;
    this.sel.visible = i >= 0;
  }

  update(dt, swayDt = dt) {
    this.t += dt;
    if (this.grow < 1) {
      // Points fly out from the glass to their depth.
      this.grow = Math.min(1, this.grow + dt * 1.2);
      const e = 1 - Math.pow(1 - this.grow, 3);
      this.targets.forEach((v, i) => { this._m.makeTranslation(v.x, v.y, v.z * e); this.pts.setMatrixAt(i, this._m); });
      this.pts.instanceMatrix.needsUpdate = true;
      this.pts.computeBoundingSphere();
    }
    if (this.selected >= 0) {
      this.sel.position.copy(this.targets[this.selected]);
      this.sel.rotation.y = this.t * 1.5;
    }
    this.sw = (this.sw || 0) + swayDt;
    this.inner.rotation.y = 0.28 * Math.sin(this.sw * 0.25) + this.userYaw;
  }

  setHovered() {}

  dispose() { disposeTree(this.group); }
}
