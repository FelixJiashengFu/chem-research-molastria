// 世界 AI 材料实验室的点阵底图：把 Natural Earth 的陆地轮廓（公有领域）采样成 0.625° 的点阵，
// 写成 public/ai-labs/al-map.js。只有陆地和海洋，不画国界。
//   在仓库外装两个包，再把那个目录传进来（不到一秒）：
//     mkdir /tmp/map && cd /tmp/map && npm init -y && npm i world-atlas@2 topojson-client@3
//     node tools/ai-labs-map.mjs /tmp/map [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: node tools/ai-labs-map.mjs <folder with world-atlas and topojson-client> [--check]'); process.exit(1); }
const req = createRequire(path.join(path.resolve(dir), 'package.json'));
const { feature } = req('topojson-client');
const topo = JSON.parse(readFileSync(path.join(path.resolve(dir), 'node_modules/world-atlas/land-50m.json'), 'utf8'));
const land = feature(topo, topo.objects.land);
const geoms = (land.features || [land]).map((f) => f.geometry);
const rings = geoms.flatMap((g) => (g.type === 'Polygon' ? g.coordinates : g.coordinates.flat()));

const STEP = 0.625, NORTH = 76, SOUTH = -48, WEST = -168.75;
const cols = Math.round(360 / STEP), rows = Math.floor((NORTH - SOUTH) / STEP);
const bytes = new Uint8Array(Math.ceil(cols * rows / 8));
let count = 0;
// 逐行扫描：一条纬线和所有边的交点排好序，落在第奇数段里的格子是陆地（岛里的湖也对）
for (let r = 0; r < rows; r++) {
  const lat = NORTH - (r + 0.5) * STEP, xs = [];
  for (const ring of rings) for (let i = 1; i < ring.length; i++) {
    const [x1, y1] = ring[i - 1], [x2, y2] = ring[i];
    if ((y1 > lat) !== (y2 > lat)) xs.push(x1 + (lat - y1) * (x2 - x1) / (y2 - y1));
  }
  xs.sort((a, b) => a - b);
  for (let c = 0; c < cols; c++) {
    let lon = WEST + (c + 0.5) * STEP; if (lon > 180) lon -= 360;
    let n = 0; while (n < xs.length && xs[n] < lon) n++;
    if (n % 2) { const i = r * cols + c; bytes[i >> 3] |= 128 >> (i & 7); count++; }
  }
}
const out = `/* 世界 AI 材料实验室的点阵底图：生成的文件，不要手改（node tools/ai-labs-map.mjs）。
   陆地轮廓来自 Natural Earth 1:50m（公有领域），经 world-atlas 2 采样成 ${STEP}° 的点阵，不含国界。每一位是一格，1 是陆地。 */
window.MOLASTRIA_AILABS_MAP = { step: ${STEP}, north: ${NORTH}, west: ${WEST}, cols: ${cols}, rows: ${rows}, land: ${count}, bits: '${Buffer.from(bytes).toString('base64')}' };
`;
const file = new URL('../public/ai-labs/al-map.js', import.meta.url);
if (process.argv.includes('--check')) { if (readFileSync(file, 'utf8') !== out) { console.error('al-map.js is out of date'); process.exit(1); } } else writeFileSync(file, out);
console.log(`${cols} × ${rows}, ${count} land dots, ${out.length} bytes`);
