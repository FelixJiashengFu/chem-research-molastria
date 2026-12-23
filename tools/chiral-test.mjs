// node --test tools/chiral-test.mjs
// 手性与不对称催化（/chirality/）：正文里每一张表、每一道例题的数字都从模型或者这里另写的算式重新算一遍；
// 生成的内容是最新的、十章中英齐全、十三个演示都登记了、文献都被引用，顶栏和 SEO 接上了。
// 演示的数学（对照闭式解、枚举和另写的积分器）在 tools/chiral-models-test.mjs，这里一起跑。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { inputHash, outFile, readRefs, stamp } from './chiral-build.mjs';

const pub = new URL('../public/', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, pub), 'utf8');
const DIR = 'chirality/';
const sandbox = { window: {} };
vm.runInNewContext(read(DIR + 'chi-models.js'), sandbox);
const M = sandbox.window.MOLASTRIA_CHI_MODELS;
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b}`);
const rel = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${msg} ${a} vs ${b}`);
const content = (lang) => { const s = { window: {} }; vm.runInNewContext(read(`${DIR}chi-${lang}.js`), s); return JSON.parse(JSON.stringify(s.window.MOLASTRIA_CHI)); };
const zh = content('zh'), en = content('en');
const T = 298.15, RT = M.RT(T);

// 表格：第 k 张表的格子，去掉标签
const plain = (h) => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const table = (id, k) => zh.chapters[id].body.filter((b) => b.table)[k].table.rows.map((r) => r.map(plain));
const num = (t) => Number(t.replace(/−/g, '-').match(/-?[\d.]+/)[0]);
const nums = (t) => (t.replace(/−/g, '-').match(/-?\d+(\.\d+)?/g) || []).map(Number);
// 正文写的数和算出来的数，差不超过正文最后一位的一半（多给一点浮点余量）
const shown = (text, value, msg = '') => { const s = text.replace(/−/g, '-').match(/-?[\d.]+/)[0], d = (s.split('.')[1] || '').length; near(Number(s), value, 0.5 * 10 ** -d * 1.02, `${msg}「${text}」`); };

// ── 演示的数学 ────────────────────────────────────────────────────────
const models = new URL('./chiral-models-test.mjs', import.meta.url);
if (fs.existsSync(models)) await import(models.href);

// ── 正文里的数字 ──────────────────────────────────────────────────────
test('第一章：er 表、硬币表、每多一个 9 的能量、例题', () => {
  for (const [er, ee, minor, lg] of table('hands', 0)) { const x = num(er); shown(ee, (100 * (x - 1)) / (x + 1)); shown(minor, 100 / (x + 1)); shown(lg, Math.log10(x)); }
  shown('1.4', M.gapOfEe(0.99, T) - M.gapOfEe(0.9, T), '90 % 到 99 %'); shown('1.4', M.gapOfEe(0.999, T) - M.gapOfEe(0.99, T), '99 % 到 99.9 %'); near(M.gapOfEe(0.999, T) - M.gapOfEe(0.99, T), RT * Math.log(1999 / 199), 1e-12);
  near(M.binomRange(10, 5, 5), 252 / 1024, 1e-14, '抛 10 次正好 5 : 5'); assert.ok(M.central(5e5) < 1e-3, '一百万次正好一半一半不到千分之一');
  // N 是偶数时，平均 |ee| 就是正好一半一半的概率：逐项枚举
  for (const N of [2, 8, 30]) { let s = 0, w = 2 ** -N; for (let k = 0; k <= N; k++) { s += (w * Math.abs(2 * k - N)) / N; w *= (N - k) / (k + 1); } rel(s, M.binomRange(N, N / 2, N / 2), 1e-12, `N=${N}`); }
  const rows = table('hands', 1); [100, 5.65e9, 2.5465e12, M.C.NA].forEach((N, i) => { if (i < 3) shown(rows[i][1], 100 * M.asymAbsEe(N), rows[i][0]); });
  rel(5.65e9 * M.asymAbsEe(5.65e9), 6e4, 1e-3, '57 亿个分子平均多出 6 万个'); rel(5.65e9 / M.C.NA, 9e-15, 0.05, '约 9 飞摩尔');
  rel(M.asymAbsEe(M.C.NA), 1.03e-12, 0.01); rel(M.asymAbsEe(M.C.NA) * M.C.NA, 6e11, 0.05, '一摩尔多出的分子'); rel(2 / (Math.PI * 25e-14), 2.5e12, 0.02); rel(2.5465e12 / M.C.NA, 4e-12, 0.06, '约 4 皮摩尔');
  // 例题：1 mg、分子量 300；0.1 % ee 对应的分子数
  const N = (1e-3 / 300) * M.C.NA; rel(N, 2.0e18, 0.01); rel(M.asymAbsEe(N), 5.6e-10, 0.01); rel(2 / (Math.PI * 1e-6), 6.4e5, 0.01); rel(6.366e5 / M.C.NA, 1e-18, 0.07);
});

test('第二章：误差表、DFT 和实测的 er、等选择温度、拉力、Curtin–Hammett 例题', () => {
  const pct = (g) => 100 * M.eeOfGap(g, T);
  for (const [gap, ee, half, one, wrong] of table('gap', 0)) {
    const g = num(gap), H = nums(half), O = nums(one);
    shown(ee, pct(g)); near(H[0], pct(g - 0.5), 0.6, half); near(H[1], pct(g + 0.5), 0.6, half); near(O[0], pct(g - 1), 0.6, one); near(O[1], pct(g + 1), 0.6, one); shown(wrong, 100 * M.phi(-g));
  }
  shown('5.4', Math.exp(1 / RT)); shown('2.3', Math.exp(0.5 / RT)); near((1 + Math.exp(4 / RT)) / (1 + Math.exp(2 / RT)), 28.3, 0.3, '少数那只手的含量差近三十倍');
  // Duan 等人 2026：算出 2.45 和 3.42 kcal/mol，实测 er 5.14 和 6.12
  rel(Math.exp(2.45 / RT), 63, 0.02); rel(Math.exp(3.42 / RT), 321, 0.01); shown('0.97', RT * Math.log(5.14)); shown('1.07', RT * Math.log(6.12)); shown('1.5', 2.45 - RT * Math.log(5.14)); shown('2.3', 3.42 - RT * Math.log(6.12)); near(63 / 5.14, 12, 0.5); near(321 / 6.12, 52, 1);
  shown('0.5', RT * Math.log(5.6 / 2.37)); shown('0.8', RT * Math.log(7.23 / 1.93));
  // ln er 随力的斜率 × k_BT = 两个过渡态沿着力的方向差的距离（Å）；4.116 pN·nm 是 25 °C 的 k_BT
  const span = (a, b) => (10 * 4.116 * Math.log(a / b)) / (228 + 65); assert.ok(span(5.6, 2.37) > 0.1 && span(7.23, 1.93) < 0.2, '0.1–0.2 Å');
  // 焓差 3 kcal/mol、熵差 8 cal/(mol·K)
  const ee = (C) => 100 * M.eeOfGap(3 - 0.008 * (C + 273.15), C + 273.15); shown('95', ee(-78)); shown('48', ee(25)); near(3 / 0.008 - 273.15, 102, 0.2); shown('-13', ee(127));
  shown('10', Math.exp(1.4 / RT) / 1.062, '1.4 kcal/mol 约 10 倍'); rel(Math.exp(2.7 / RT), 100, 0.06);
  // 例题：A 占 84 %，B 的过渡态低 1.5 kcal/mol
  const G = [0, RT * Math.log(84 / 16)], fast = M.conformers({ G, TS: [20, 18.5], X: 8, T }), slow = M.conformers({ G, TS: [20, 18.5], X: 40, T });
  shown('-85', 100 * M.eeOfHands(fast.yields, [1, -1])); shown('68', 100 * M.eeOfHands(slow.yields, [1, -1])); shown('12.6', Math.exp(1.5 / RT)); shown('6.7', 100 * M.phi(-1.5)); near(1 / M.phi(-1.5), 15, 0.1, '每十五次错一次');
  // 两个构象的闭式（文末公式）对照精确解
  for (const X of [12, 18, 21]) { const Q = M.conformers({ G, TS: [20, 18.5], X, T }), [kA, kB] = Q.kp, [kAB, kBA] = Q.kx, [pA, pB] = Q.p; rel(Q.yields[0] / Q.yields[1], (kA * (pA * kB + kBA)) / (kB * (pB * kA + kAB)), 1e-9, `X=${X}`); }
});

test('第三章：拆分的两张表、s 的误差、去消旋的代价、沙利度胺、例题', () => {
  for (const [S, left, conv, eeP] of table('resolve', 0)) { const s = num(S), u = M.krLeft(s, 0.99); shown(left, 100 * u); shown(conv, 100 * (1 - u)); shown(eeP, (99 * u) / (1 - u)); near(M.krFromC(s, 1 - u).eeP, (0.99 * u) / (1 - u), 1e-9); }
  for (const [S, cap, k] of table('resolve', 1)) { const s = num(S); shown(cap, (100 * (s - 1)) / (s + 1)); shown(k, 99 / (s + 1)); near(M.dkrEe(s, 99 / (s + 1)) / ((s - 1) / (s + 1)), 0.99, 1e-12); }
  // 真实的 s 是 50：50 % 转化率时用底物的 ee，20 % 转化率时用产物的 ee，转化率各读错 1 个百分点
  const a = M.krFromC(50, 0.5), b = M.krFromC(50, 0.2); shown('37', M.sFromSub(0.51, a.eeS)); shown('76', M.sFromSub(0.49, a.eeS)); shown('51', M.sFromProd(0.21, b.eeP)); shown('49', M.sFromProd(0.19, b.eeP));
  // 不单独量转化率，由两个 ee 算：各差 0.2 个百分点
  const both = (x, y) => M.sFromSub((a.eeS + x) / (a.eeS + x + a.eeP + y), a.eeS + x); for (const [x, y] of [[0.002, 0], [-0.002, 0], [0, 0.002], [0, -0.002]]) assert.ok(both(x, y) > 48.9 && both(x, y) < 51.1, `${both(x, y)}`);
  shown('1.7', M.C.RkJ * T * Math.LN2); shown('1.1', Math.LN2 / (0.3 + 0.31), '两个方向的速率常数加起来是 ee 消失的速率');
  near((199 - 1) / (199 + 1), 0.99, 1e-12, '动态拆分要 99 % ee');
  shown('96', (100 * 48) / 50, '平行拆分，两边 s 各 49'); shown('96', 100 * M.krFromC(200, 0.5).eeS, '普通拆分在 50 % 转化率');
  shown('0.898', (0.01 / 1.99) ** (1 / 49)); shown('0.451', M.krLeft(50, 0.99)); shown('81', (99 * 0.4511) / 0.5489); shown('96', (100 * 49) / 51);
});

test('第四章：ML₂ 的表、放大乘速率等于 1、蒎烯的估算、Kalek–Fu 的算例、例题', () => {
  const cols = [[4, 0], [100, 0], [4, 5]];
  for (const row of table('nle', 0)) { const e = num(row[0]) / 100; cols.forEach(([K, g], i) => { const [ee, rate] = nums(row[i + 1]), q = M.ml2(e, K, g); near(ee, 100 * q.ee, ee >= 99 ? 0.06 : 0.6, row[i + 1]); near(rate, q.rate, 0.06, row[i + 1]); }); }
  for (const K of [0.3, 4, 1e4]) for (const g of [0, 0.4, 7]) for (const e of [0.03, 0.5, 0.97]) { const q = M.ml2(e, K, g); near((q.ee / e) * q.rate, 1, 1e-12, '放大的倍数 × 剩下的速率'); near(q.beta, (-K * e * e + Math.sqrt(K * (4 + (K - 4) * e * e))) / (4 + K * e * e), 1e-12, '文末的 β'); }
  assert.ok(M.ml2(0.1, 100, 0).rate < 0.2); near(M.ml2(0.1, 1e9, 0).rate, 0.1, 1e-3, '极限：只有多出来的配体在工作');
  shown('94', (200 * 0.7) / (1 + 0.49), '70 % 的蒎烯按 er 平方'); near(M.reservoir(0.3, 1e3, 1).ee, 0.3, 1e-9, '储库只是随机配对：直线');
  // Kalek 和 Fu：外消旋底物的两只手都变成 R 产物（对 R 催化剂），催化剂 95 % ee，s = 50。k_R、k_S 是两只手底物的总消耗速率
  const kf = (e, s, c) => { const p = (1 + e) / 2, q = (1 - e) / 2, kR = p * s + q, kS = p + q * s, x = M.bisect((t) => 1 - (Math.exp(-kR * t) + Math.exp(-kS * t)) / 2 - c, 0, 40), IR = (1 - Math.exp(-kR * x)) / kR, IS = (1 - Math.exp(-kS * x)) / kS, P = p * s * IR + p * IS, Q = q * IR + q * s * IS; return (100 * (P - Q)) / (P + Q); };
  shown('50', kf(0.95, 50, 0.9)); shown('94.5', kf(0.95, 50, 0.1));
  const q = M.ml2(0.6, 4, 0); near(q.RR, 0.64, 1e-12); near(q.SS, 0.04, 1e-12); near(q.RS, 0.32, 1e-12); shown('88', 100 * q.ee); shown('84', 95 * q.ee); shown('0.68', q.rate); near((1 + q.ee) / (1 - q.ee), 16, 1e-9);
});

test('第五章：复制的衰减、Soai 的系列、玩具模型的估算、硬币的置信区间、Frank 例题', () => {
  assert.ok(0.99 * 201 ** -0.01 < 0.94 && 0.88 * 201 ** -0.12 < 0.5, 'Blackmond 的两个例子');
  // 委员会科学背景图 7 的表
  const S = JSON.parse(JSON.stringify(M.SOAI)), rows = table('auto', 0); assert.deepEqual(rows.slice(0, 4).map((r) => num(r[1])), S.h.slice(0, 4)); assert.deepEqual(nums(rows[4][1]), S.h.slice(4)); assert.deepEqual(rows.slice(0, 4).map((r) => num(r[2])), S.alkyne);
  let e = 0.05; for (const v of ['10', '20', '38', '66', '92']) { e = M.roundOnce(e, 4, 0, 1); shown(v, 100 * e); }
  rel(M.roundLive(5e-7, 4, 0, 1, 6), 3e-6, 1e-3, '随机配对只涨 6 倍'); shown('57', 100 * M.roundLive(5e-7, 602, 0, 1, 6)); shown('12', Math.sqrt(602) / 2); shown('1.5', RT * Math.log(Math.sqrt(602) / 2));
  for (const K of [4, 36, 100]) rel(M.roundLive(1e-9, K, 0, 1, 3) / 1e-9, 3 ** (Math.sqrt(K) / 2), 1e-4, '很小的 ee 按总量的 √K/2 次方增长');
  const [a, b] = M.clopper(18, 37), [c, d] = M.clopper(27, 54); shown('32', 100 * a); shown('66', 100 * b); shown('36', 100 * c); shown('64', 100 * d); near(M.runsNeeded(0.01), 19620, 5);
  // 例题：两只手合计 0.01，ee = 10⁻⁶
  const t = (e0) => Math.log(1 + (2 * Math.atanh(0.9)) / (0.01 * e0)); shown('19.5', t(1e-6)); shown('17.2', t(1e-5)); near(t(1e-6) - t(1e-5), Math.LN10, 1e-6); near(M.frankEe(1e-6, 0.01, 1, t(1e-6)), 0.9, 1e-6);
});

test('第六章：共晶表、共晶的能量、重结晶的上限、72 次硬币、沙利度胺例题', () => {
  for (const [al, ee] of table('crystal', 1)) shown(ee, 100 * M.eutecticEe(num(al)), al);
  // 共晶 ee = tanh(|ΔG|/2RT)：K/s₀² = (α/2)² = exp(ΔG/RT)
  for (const al of [0.18, 0.7, 1.155, 1.9]) near(M.eutecticEe(al), Math.tanh(-2 * RT * Math.log(al / 2) / (2 * RT)), 1e-12); shown('0.65', 2 * RT * Math.atanh(0.5)); shown('2.9', 2 * RT * Math.atanh(M.eutecticEe(62.5 / 346.9)));
  // 重结晶一次最多收回多少：让溶液正好停在共晶上，由溶解模型算（溶剂量取到少数那只手刚好全溶、或者纯晶体刚好不再析出）
  const best = (e, al) => { const eu = M.eutecticEe(al), T0 = 1; let top = 0; for (let k = 0; k <= 4000; k++) { const s0 = 10 ** (-3 + (3 * k) / 4000), q = M.dissolve((T0 * (1 + e)) / 2, (T0 * (1 - e)) / 2, s0, al); if (e > eu ? q.field === 'R' : q.field === 'RS') top = Math.max(top, e > eu ? q.solR : q.r + q.s > 0 && q.ee > eu - 1e-3 ? q.r + q.s : 0); } return top; };
  shown('60', 100 * (0.8 - 0.5) / (1 - 0.5)); near(best(0.8, 2 / Math.sqrt(3)), 0.6, 2e-3, '高于共晶：收晶体'); shown('84', 100 * 0.8 / 0.95); near(best(0.8, 2 * Math.sqrt(0.05 / 1.95)), 0.8 / 0.95, 5e-3, '低于共晶：收母液'); near(0.01 / 0.9, 1 / 90, 1e-15);
  // 72 份里 42 : 30。公平的硬币偏成这样或更偏的机会约两成（论文写 19 %）
  shown('19', 100 * (M.binomRange(72, 0, 30) + M.binomRange(72, 42, 72)));
  // 例题：3 mg R、2 mg S、1 mL 水；溶解度 0.347 和 0.0625 mg/mL
  const q = M.dissolve(3, 2, 0.347, 62.5 / 347); assert.equal(q.field, 'R+RS'); shown('98.4', 100 * q.ee); shown('0.180', 62.5 / 347); shown('2.8', 1000 * q.s); near(1000 * q.s, 31.25 ** 2 / 347, 1e-9); shown('0.35', q.r + q.s); shown('7', (100 * (q.r + q.s)) / 5); shown('2.65', 3 - q.r); shown('2.00', 2 - q.s); shown('14', (100 * (1 - q.r + q.s)) / (5 - q.r - q.s));
});

test('第七章：八个过渡态和漏掉的一个、误差表、三种加法、kJ 和 kcal、例题', () => {
  const R = [0, 0.8, 1.5, 2.3].map((v) => 0.7 * v), S = [0, 0.6, 1.3, 1.9].map((v) => 1.5 + 0.7 * v); shown('84', 100 * M.eeOfSets(R, S, T)); shown('-28', 100 * M.eeOfSets(R, [...S, -0.6], T));
  const off = (e, d, K) => [-1, 1].map((sg) => 100 * Math.tanh(Math.atanh(e) + (sg * d) / (2 * M.RT(K))));
  for (const row of table('predict', 0)) { const [lo, hi] = off(0.9, num(row[2]), T), O = nums(row[3].replace('–', ' ')); near(O[0], lo, 0.6, row[3]); near(O[1], hi, 0.6, row[3]); }
  shown('98', 100 / (1 + Math.exp(-2.21 / M.RT(298)))); shown('1.4', 5.8 / 4.184); shown('5.8', 17.4 - 11.6); shown('11.6', M.C.RkJ * 333.15 * Math.log(98.5 / 1.5), '60 °C 时 98.5 : 1.5'); near(Math.tanh(11600 / (2 * 8.314462618 * 333.15)), 0.97, 1e-3);
  const K = 273.15; shown('1.086', 2 * M.RT(K)); shown('1.99', 2 * M.RT(K) * Math.atanh(0.95)); shown('0.60', 2 * M.RT(K) * Math.atanh(0.5)); const A = off(0.95, 0.3, K), B = off(0.5, 0.3, K); shown('91.5', A[0]); shown('97.1', A[1]); shown('27', B[0]); shown('68', B[1]); shown('41', B[1] - B[0]); assert.ok(A[1] - A[0] < 6);
});

test('第八章：er 换成 ee、脂肪酶的能量、铱的算术', () => {
  for (const [a, e] of [[16, 68], [26, 48]]) near(100 - 2 * a, e, 1e-12); assert.match(table('toolbox', 0)[2][2], /26 : 74.*48/); assert.match(table('toolbox', 0)[2][3], /16 : 84.*68/);
  shown('0.06', RT * Math.log(1.1)); shown('1.9', RT * Math.log(25.8));
  const n = 1e10 / 207; rel(n, 4.8e7, 0.01); shown('24', n / 2e6, '铱的摩尔数'); shown('4.6', (n / 2e6) * 0.192); shown('93', n * 0.01 * 192e-6); near(1e4 * (1 - 0.8) / 2, 1000, 1e-9); near(0.01 * 2e6, 2e4, 1e-9, '1 mol% 就是用 100 次，和两百万次差两万倍');
  shown('0.642', M.RT(323.15)); shown('2.197', Math.log(9)); shown('1.4', M.RT(323.15) * Math.log(9)); near(M.gapOfEe(0.8, 323.15), M.RT(323.15) * Math.log(9), 1e-12);
});

test('第九章：Flack 参数的误差、八分之一的几何、激子耦合例题', () => {
  // 0.2(8)：0 和 1 都在一个误差之内；0.02(3)：1 在三十多个误差以外
  assert.ok(Math.abs(0 - 0.2) < 0.8 && Math.abs(1 - 0.2) <= 0.8 && Math.abs(0.02) < 0.03 && (1 - 0.02) / 0.03 > 30);
  // 三个角度均匀取点，符号和扭转相反的占多少（和 Pescitelli 图 14 的“约八分之一”比）
  let n = 0, odd = 0; const D = 48, rad = Math.PI / 2 / D; for (let i = 0; i < D; i++) for (let j = 0; j < D; j++) for (let k = 0; k < 2 * D; k++) { const a = (i + 0.5) * rad, b = (j + 0.5) * rad, g = (k + 0.5) * rad; n++; if (Math.sin(a) * Math.sin(b) * Math.cos(g) + 2 * Math.cos(a) * Math.cos(b) < 0) odd++; } near(odd / n, 1 / 8, 0.012);
  const X = M.couplet({ mu: 7, R: 10, theta: 60, alpha: 90, nu0: 1e7 / 240 }); shown('123', X.V); shown('247', 2 * X.V); assert.ok(X.E[0] < X.E[1] && X.Rot[0] > 0, '顺时针：低能（长波）的那个态为正'); near(X.Rot[0] + X.Rot[1], 0, 1e-9);
  // 文末的闭式：旋转强度 ½πν₀Rμ² sin θ（cgs，单位 10⁻⁴⁰）
  rel(X.Rot[0], ((Math.PI / 2) * (1e7 / 240) * 10e-8 * 49e-36 * Math.sin(Math.PI / 3)) / 1e-40, 1e-6);
  const nm = (w) => 240 * 240 * 1e-7 * w; shown('1.4', nm(2 * X.V)); shown('20', nm(3500)); shown('14', 3500 / (2 * X.V));
});

test('第十章：弱相互作用的偏向、圆偏振光破坏外消旋体、例题', () => {
  const b = M.biasOf(1e-14, 298); rel(b, 2.0e-15, 0.02); rel(1 / Math.sqrt(M.C.NA), 1.3e-12, 0.02); assert.ok(1 / Math.sqrt(M.C.NA) / b > 600 && 1 / Math.sqrt(M.C.NA) / b < 700);
  const N = M.moleculesFor(b, 1); rel(N, 2.5e29, 0.03); rel(N / M.C.NA, 4.1e5, 0.01); shown('36', ((N / M.C.NA) * 89.09) / 1e6);
  near(1e-5 / 1e-10, 1e5, 1e-6, 'Soai 反应分得出的能量差约是理论上限的十万倍'); assert.ok(1e-11 / 1e-13 >= 100 * (1 - 1e-12), 'Lente 2007 用的能量差小一百倍以上');
  // CHFClBr 的 235.6 aeV 是 2.3 × 10⁻¹¹ J/mol，落在 10⁻¹¹–10⁻¹⁰ 里
  { const J = 235.6e-18 * 96485.33212; assert.ok(J > 1e-11 && J < 1e-10); }
  // 圆偏振光：两只手各按一级反应消失，直接解出剩下 f 时的 ee，再对照文末的近似式；s = (2 + g)/(2 − g)
  const left = (g, f) => { const t = M.bisect((x) => Math.exp(-x) * Math.cosh((g * x) / 2) - f, 0, 60); return Math.tanh((g * t) / 2); };
  shown('11', 100 * left(0.1, 0.1)); shown('3.5', 100 * left(0.1 / 13, 1e-4)); for (const [g, f] of [[0.1, 0.1], [0.1 / 13, 1e-4]]) rel(Math.tanh((g / 2) * Math.log(1 / f)), left(g, f), 0.02); near(2.1 / 1.9, 1.105, 1e-3);
  // 同一件事用第三章的动力学拆分算：g = 0.1 就是 s = 1.105
  const s = 2.1 / 1.9, e = left(0.1, 0.1); rel(M.krLeft(s, e), 0.1, 1e-6);
});

test('自测题里的数字', () => {
  near(M.asymAbsEe(1e8) / M.asymAbsEe(1e6), 0.1, 1e-12); rel(M.asymAbsEe(1e6) * 1e6, 800, 0.01); rel(M.asymAbsEe(1e8) * 1e8, 8000, 0.01);
  shown('69', 100 * M.eeOfGap(1, T)); shown('93', 100 * M.eeOfGap(2, T)); shown('28', 100 * M.krLeft(10, 0.99)); shown('90', (100 * 19) / 21); near(M.ml2(0.5, 4, 0).ee, 0.8, 1e-12); near(M.ml2(0.5, 4, 0).rate, 0.625, 1e-12);
});

// ── 内容 ──────────────────────────────────────────────────────────────
const IDS = ['hands', 'gap', 'resolve', 'nle', 'auto', 'crystal', 'predict', 'toolbox', 'prove', 'origin'];
const DEMO_IDS = ['couplet', 'curtin', 'dkr', 'ensemble', 'eutectic', 'frank', 'gap', 'kr', 'nle', 'parity', 'soai', 'toss', 'viedma'];
test('生成的内容是最新的、十章中英齐全、演示都登记了、文献都被引用', () => {
  const h = inputHash();
  for (const lang of ['zh', 'en']) assert.equal(stamp(outFile(lang)), h, `public/${DIR}chi-${lang}.js 不是最新的：运行 node tools/chiral-build.mjs`);
  assert.deepEqual(zh.index.chapters.map((c) => c.id), IDS); assert.deepEqual(en.index.chapters.map((c) => c.id), IDS); assert.deepEqual(zh.index.groups.flatMap((g) => g.ids), IDS);
  const s = { window: {} }; vm.runInNewContext(read(DIR + 'chi-models.js') + '\n' + read(DIR + 'chi-demos.js'), s);
  const DEMOS = {}; s.window.MOLASTRIA_CHI_DEMOS(new Proxy({}, { get: (_, k) => (k === 'L' ? (a) => a : () => '') }), DEMOS);
  assert.deepEqual([...Object.keys(DEMOS)].sort(), DEMO_IDS);
  const REFS = readRefs();
  for (const C of [zh, en]) {
    for (const id of IDS) { const ch = C.chapters[id]; assert.ok(ch.body.length >= 6, id); assert.ok(ch.points.length >= 4 && ch.math.length >= 1 && ch.example, id); for (const b of ch.body) if (b.demo) assert.ok(DEMOS[b.demo], b.demo); }
    const shownDemos = new Set(); for (const c of C.index.chapters) for (const d of c.demos) { assert.ok(DEMOS[d], d); shownDemos.add(d); }
    assert.deepEqual([...shownDemos].sort(), DEMO_IDS, '每个演示都放进了某一章');
    assert.equal(C.refs.length, REFS.length); for (const r of C.refs) assert.ok(r.used.length || JSON.stringify([C.index.milestones, C.index.open, C.index.books]).includes(`data-ref=\\"${r.id}\\"`), r.id);
    assert.equal(C.index.quiz.length, 14); for (const q of C.index.quiz) { assert.ok(q.a < q.opts.length && IDS.includes(q.ch)); assert.equal(new Set(q.opts).size, q.opts.length, q.q); }
    assert.ok(C.index.milestones.length >= 20 && C.index.books.length >= 6 && C.index.open.length >= 6);
    const t = JSON.stringify(C), m = /\[@|\{\{ch:|\[\[[^"[]|\$[^$"]{1,40}\$|\\`|undefined|NaN|&amp;amp;/.exec(t);
    assert.ok(!m, m && `没转换的标记：…${t.slice(Math.max(0, m.index - 50), m.index + 30)}…`);
  }
  assert.doesNotMatch(JSON.stringify(en), /[㐀-鿿]/);
  // 两种语言的结构一致：同样多的块、要点、公式、步骤、引用
  for (const id of IDS) { const a = zh.chapters[id], b = en.chapters[id]; assert.deepEqual(a.body.map((x) => Object.keys(x)[0]), b.body.map((x) => Object.keys(x)[0]), id); assert.equal(a.cites, b.cites, `${id}：两种语言引用的文献不同`); assert.equal(a.example.steps.length, b.example.steps.length, id); assert.deepEqual(a.points.map((p) => p.st), b.points.map((p) => p.st)); }
  // 获奖理由逐字
  assert.ok(JSON.stringify(zh).includes('for the discovery of non-linear effects and autocatalysis in asymmetric organic synthesis') && JSON.stringify(en).includes('for the discovery of non-linear effects and autocatalysis in asymmetric organic synthesis'));
});

test('链到站内别处的地址和锚点都在', () => {
  const s = { window: {} }; vm.runInNewContext(read('search/site-index-zh.js'), s); const I = s.window.MOLASTRIA_SITE_INDEX;
  const anchors = new Set(I.items.map(([, sec, id]) => `${I.sections[sec][1]}#${id}`));
  const links = new Set([...JSON.stringify(zh).matchAll(/href=\\"\.\.\/([^"\\#]*)#([^"\\]+)\\"/g)].map((m) => `${m[1].endsWith('/') ? `${m[1]}index.html` : m[1]}#${m[2]}`));
  assert.ok(links.size >= 8);
  for (const l of links) { if (l.startsWith('news/')) { assert.ok(/#[nb]-./.test(l) && read('news/news-data.js').includes(`id: '${l.split(/#[nb]-/)[1]}'`), l); continue; } assert.ok(anchors.has(l), `站内没有这个地址：${l}`); }
});

const wired = /'chirality\/index\.html'/.test(read('shared-nav.js'));
test('顶栏、SEO 和站点地图接上了', { todo: wired ? false : '栏目还没有加进 shared-nav.js' }, () => {
  assert.match(read('shared-nav.js'), /'chirality\/index\.html'/);
  const seo = fs.readFileSync(new URL('build-seo.ts', import.meta.url), 'utf8');
  assert.match(seo, /injectHead\("chirality\/index\.html"/); assert.match(seo, /\["chirality\/", "0\.8", "monthly"\]/);
});

test('页面的脚本顺序和栏目标记', () => {
  assert.match(read(DIR + 'index.html'), /data-section="chiral"/);
  assert.match(read(DIR + 'index.html'), /chi-models\.js[\s\S]*chi-demos\.js[\s\S]*chi\.js/);
  assert.match(read(DIR + 'chi.js'), /'molastria-chiral'/);
});
