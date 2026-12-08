// Dataset: California Housing (1990 US census, one row per block group, 20,640 rows).
//
// The CSV in data/ is the public copy from Aurélien Géron's handson-ml2 repo (the StatLib dataset
// plus ocean_proximity). We derive the per-household features the way scikit-learn's version does
// (AveRooms, AveBedrms, AveOccup) and code ocean_proximity as an ordinal, so tree splits read well.
// Target: median house value in $100k. The census capped it at $500,001; we keep the cap.

export const FEATURES = [
  { key: 'MedInc',    name: 'Median income',      unit: '$10k',   fmt: (v) => '$' + Math.round(v * 10) + 'k', desc: 'Median household income in the block group.' },
  { key: 'Ocean',     name: 'Ocean proximity',    unit: '',       fmt: (v) => OCEAN_NAMES[Math.round(v)] ?? v.toFixed(1), desc: 'Inland, <1 h to the ocean, near the ocean, near the bay, or on an island.' },
  { key: 'Latitude',  name: 'Latitude',           unit: '°',      fmt: (v) => v.toFixed(2) + '°', desc: 'Block group latitude (north–south).' },
  { key: 'Longitude', name: 'Longitude',          unit: '°',      fmt: (v) => v.toFixed(2) + '°', desc: 'Block group longitude (east–west).' },
  { key: 'AveOccup',  name: 'People / household', unit: '',       fmt: (v) => v.toFixed(2), desc: 'Average household size.' },
  { key: 'HouseAge',  name: 'House age',          unit: 'yr',     fmt: (v) => Math.round(v) + ' yr', desc: 'Median age of the houses.' },
  { key: 'AveRooms',  name: 'Rooms / household',  unit: '',       fmt: (v) => v.toFixed(1), desc: 'Average number of rooms per household.' },
  { key: 'AveBedrms', name: 'Bedrooms / household', unit: '',     fmt: (v) => v.toFixed(2), desc: 'Average number of bedrooms per household.' },
  { key: 'Population',name: 'Population',         unit: '',       fmt: (v) => Math.round(v).toLocaleString('en-US'), desc: 'People living in the block group.' },
];
export const OCEAN_NAMES = ['Inland', '<1 h ocean', 'Near ocean', 'Near bay', 'Island'];
const OCEAN_CODE = { 'INLAND': 0, '<1H OCEAN': 1, 'NEAR OCEAN': 2, 'NEAR BAY': 3, 'ISLAND': 4 };
export const fmtValue = (y) => '$' + Math.round(y * 100) + 'k';

/** Fetch and parse the CSV into { X: Float32Array[] (one per feature), y: Float32Array, n }. */
export async function loadHousing(url = './data/california_housing.csv') {
  const text = await fetch(url).then((r) => { if (!r.ok) throw new Error('dataset HTTP ' + r.status); return r.text(); });
  const lines = text.split(/\r?\n/).filter(Boolean);
  const head = lines[0].split(',');
  const col = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  const n = lines.length - 1;
  const raw = { lon: [], lat: [], age: [], rooms: [], beds: [], pop: [], hh: [], inc: [], val: [], ocean: [] };
  for (let i = 1; i <= n; i++) {
    const c = lines[i].split(',');
    raw.lon.push(+c[col.longitude]); raw.lat.push(+c[col.latitude]); raw.age.push(+c[col.housing_median_age]);
    raw.rooms.push(+c[col.total_rooms]); raw.beds.push(c[col.total_bedrooms] === '' ? NaN : +c[col.total_bedrooms]);
    raw.pop.push(+c[col.population]); raw.hh.push(+c[col.households]); raw.inc.push(+c[col.median_income]);
    raw.val.push(+c[col.median_house_value]); raw.ocean.push(OCEAN_CODE[c[col.ocean_proximity].trim()] ?? 1);
  }
  // 207 rows have no bedroom count: impute the median bedrooms-per-room ratio.
  const ratios = raw.beds.map((b, i) => b / raw.rooms[i]).filter((r) => Number.isFinite(r)).sort((a, b) => a - b);
  const medRatio = ratios[ratios.length >> 1];
  const X = FEATURES.map(() => new Float32Array(n));
  const y = new Float32Array(n);
  const idx = Object.fromEntries(FEATURES.map((f, i) => [f.key, i]));
  for (let i = 0; i < n; i++) {
    const beds = Number.isFinite(raw.beds[i]) ? raw.beds[i] : raw.rooms[i] * medRatio;
    X[idx.MedInc][i] = raw.inc[i];
    X[idx.Ocean][i] = raw.ocean[i];
    X[idx.Latitude][i] = raw.lat[i];
    X[idx.Longitude][i] = raw.lon[i];
    X[idx.AveOccup][i] = raw.pop[i] / raw.hh[i];
    X[idx.HouseAge][i] = raw.age[i];
    X[idx.AveRooms][i] = raw.rooms[i] / raw.hh[i];
    X[idx.AveBedrms][i] = beds / raw.hh[i];
    X[idx.Population][i] = raw.pop[i];
    y[i] = raw.val[i] / 100000;
  }
  return { X, y, n };
}
