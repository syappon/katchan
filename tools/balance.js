// 難易度を確かめる自動プレイ。index.html のルール部分を直接読むので、ゲームを直せばそのまま反映される。
//
//   node tools/balance.js                          深さと荷物の組み合わせを一通り試す
//   node tools/balance.js --depth 4 --cap 99       4階で引き返す。荷物の重さは99まで
//   node tools/balance.js --depth 2,4 --games 500  回数を増やす
//
// 自動プレイは人より下手なので、生還率そのものより「変える前と後の差」を見るのに使う。
const fs = require('fs'), path = require('path'), vm = require('vm'), os = require('os');
const { execFile } = require('child_process');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const rules = html.match(/<script id="rules">([\s\S]*?)<\/script>/)[1];
const G = vm.runInThisContext(`(() => {${rules}
  return { DIR, W, H, HP, newGame, step, here, weight, worth, at, inside, onUp };
})()`);
const { DIR, W, H, newGame, step, here, weight, worth, at, inside, onUp } = G;

const dirTo = (dx, dy) => Object.keys(DIR).find(k => DIR[k][0] === dx && DIR[k][1] === dy);

// 敵のそばを高くつくマスとみなして、(tx,ty) への安全寄りの道を探す。最初の1歩と費用を返す。
function route(s, tx, ty) {
  const F = here(s), cells = W * H, cost = Array(cells).fill(Infinity), prev = Array(cells), done = new Set();
  const me = at(s.x, s.y), goal = at(tx, ty);
  const risk = i => {
    const x = i % W, y = (i - x) / W;
    return F.en.reduce((sum, e) => {
      const d = Math.abs(e.x - x) + Math.abs(e.y - y), alert = e.awake ? 1 : 0.7;
      return sum + (d === 0 ? e.hp * e.atk * 3 : d === 1 ? e.atk * 4 * alert : d === 2 ? e.atk * 1.5 * alert : 0);
    }, 0);
  };
  cost[me] = 0;
  for (;;) {
    let b = -1;
    for (let i = 0; i < cells; i++) if (!done.has(i) && cost[i] < Infinity && (b < 0 || cost[i] < cost[b])) b = i;
    if (b < 0) break;
    done.add(b);
    const x = b % W, y = (b - x) / W;
    for (const [dx, dy] of Object.values(DIR)) {
      const nx = x + dx, ny = y + dy, n = at(nx, ny);
      if (!inside(nx, ny) || F.wall[n]) continue;
      // 目的地でない下り階段は踏まない
      if (s.phase === 'down' && F.down && n === at(F.down.x, F.down.y) && n !== goal) continue;
      const c = cost[b] + 1 + risk(n);
      if (c < cost[n]) { cost[n] = c; prev[n] = b; }
    }
  }
  if (cost[goal] === Infinity) return null;
  if (goal === me) return { a: 'w', cost: 0 };
  let c = goal;
  while (prev[c] !== me) c = prev[c];
  return { a: dirTo(c % W - s.x, (c - c % W) / W - s.y), cost: cost[goal] };
}

// 次の1手を選ぶ。depth 階で引き返し、荷物の重さは cap まで。
function choose(s, depth, cap) {
  const F = here(s);
  const near = F.en.filter(e => e.awake && Math.abs(e.x - s.x) + Math.abs(e.y - s.y) === 1);
  const danger = near.reduce((a, e) => a + e.atk, 0);
  if (s.potion && s.hp <= 3) return 'potion';
  if (danger && s.hp <= danger && s.smoke) return 'smoke';
  if (danger && s.hp <= danger + 1 && s.bag.some(b => !b.u) && !near.some(e => e.lure) && !s.haze) return 'drop';
  if (near.length && !s.haze) {
    const e = near.sort((a, b) => a.hp * a.atk - b.hp * b.atk)[0];
    if (e.hp === 1 || (e.hp * e.atk <= 3 && s.hp > 3)) return dirTo(e.x - s.x, e.y - s.y);
  }
  const reach = s.phase === 'up' ? 6 : s.hp > 2 ? 22 : 8;
  const goals = F.it.filter(i => !i.u && (i.t !== 'gold' || weight(s) + i.w <= cap))
    .map(i => route(s, i.x, i.y)).filter(r => r && r.cost < reach).sort((a, b) => a.cost - b.cost);
  if (goals.length) return goals[0].a;
  if (s.phase === 'down' && s.f < depth) return route(s, F.down.x, F.down.y).a;
  return onUp(s) ? 'up' : route(s, F.up.x, F.up.y).a;
}
module.exports = { choose, G };

function measure(depth, cap, games) {
  let home = 0, gold = 0, turns = 0, deadDown = 0, stuck = 0;
  for (let i = 0; i < games; i++) {
    const s = newGame(i * 7919 + 1);
    for (let n = 0; !s.over && n < 3000; n++) if (!step(s, choose(s, depth, cap))) step(s, 'w');
    turns += s.turn;
    if (!s.over) stuck++;
    else if (s.over === 'home') { home++; gold += worth(s); }
    else if (s.phase === 'down') deadDown++;
  }
  const pct = n => `${Math.round(n / games * 100)}%`;
  return `| ${depth}階 | ${cap >= 99 ? '全部' : `${cap}まで`} | ${pct(home)} | ${home ? Math.round(gold / home) : '-'} | ${Math.round(gold / games)} | ${pct(deadDown)} | ${Math.round(turns / games)} |` + (stuck ? ` 終わらないゲームが${stuck}回` : '');
}

if (require.main === module) {
  const opt = (name, def) => { const i = process.argv.indexOf('--' + name); return i < 0 ? def : process.argv[i + 1]; };
  const list = v => String(v).split(',').map(Number);
  const depths = list(opt('depth', '1,2,4,6,8')), caps = list(opt('cap', '6,12,99')), games = +opt('games', 150);
  const jobs = depths.flatMap(d => caps.map(c => [d, c]));
  if (jobs.length === 1) console.log(measure(...jobs[0], games));
  else {
    // 組み合わせごとに別プロセスで並列に回す
    const out = [];
    let next = 0;
    const run = () => new Promise((ok, ng) => {
      const n = next++;
      if (n >= jobs.length) return ok();
      execFile(process.execPath, [__filename, '--depth', jobs[n][0], '--cap', jobs[n][1], '--games', games],
        (e, text) => e ? ng(e) : (out[n] = text.trim(), ok(run())));
    });
    Promise.all(Array.from({ length: Math.max(1, Math.min(4, os.cpus().length)) }, run)).then(() => {
      console.log(`| 引き返す階 | 荷物の重さ | 生還率 | 生還時の得点 | 平均得点 | 行きで死亡 | ターン数 |\n|---|---|---|---|---|---|---|\n${out.join('\n')}`);
    }).catch(e => { console.error(e); process.exit(1); });
  }
}
