// スマホサイズのブラウザで、実際にスワイプとタップをして通しで遊ぶ確認。
//
//   npm install --no-save playwright && npx playwright install chromium   (初回だけ)
//   node tools/playtest.js                                  手元の index.html
//   node tools/playtest.js https://syappon.github.io/katchan/   公開版
//
// 問題があれば内容を表示して終了コード1で終わる。画面は tools/shots/ に残る。
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');
const { chromium } = require('playwright');
const { choose, G } = require('./balance.js');

const url = process.argv[2] || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const shots = path.join(__dirname, 'shots');
const bad = [];

async function open(browser, w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  p.on('pageerror', e => bad.push(`${w}: ${e.message}`));
  await p.goto(url);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const press = async k => { await touch('touchStart', w / 2, h / 2); await touch('touchMove', w / 2 + G.DIR[k][0] * 40, h / 2 + G.DIR[k][1] * 40); };
  return {
    p, ctx, press, release: () => touch('touchEnd'),
    swipe: async k => { await press(k); await touch('touchEnd'); },
    save: () => p.evaluate(() => JSON.parse(localStorage.getItem('kaerimichi.save'))),
    shown: id => p.evaluate(id => document.getElementById(id).classList.contains('on'), id),
    shot: n => p.screenshot({ path: path.join(shots, `${w}-${n}.png`) }),
    tapSelf: async s => {
      const b = await p.locator('#board').boundingBox(), u = b.width / 9;
      await p.touchscreen.tap(b.x + (s.x + 0.5) * u, b.y + (s.y + 0.5) * u);
    },
  };
}

// 自動プレイの手を、本物のスワイプとタップで入力する
async function playThrough(browser, w, h) {
  const t = await open(browser, w, h), { p } = t, results = [];
  await p.waitForTimeout(500); await t.shot('title');
  await p.tap('#start');
  let resumed = false, returned = false;
  for (const depth of [3, 1, 8]) {
    for (let n = 0; n < 400; n++) {
      const s = await t.save();
      if (!s) break;
      const a = choose(s, depth, 99);
      if (await t.shown('turn')) { await p.tap(a === 'up' ? '#back' : '#stay'); continue; }
      if (!resumed && s.turn > 12) {
        resumed = true;
        await p.reload(); await p.tap('#cont');
        if (JSON.stringify(await t.save()) !== JSON.stringify(s)) bad.push(`${w}: 再開すると状態が変わる`);
      }
      if (a === 'up' || a === 'w') await t.tapSelf(s);
      else if (G.DIR[a]) await t.swipe(a);
      else await p.tap('#' + a);
      let now = await t.save();
      for (let i = 0; i < 25 && JSON.stringify(now) === JSON.stringify(s) && !await p.$('.over.on'); i++) { await p.waitForTimeout(20); now = await t.save(); }
      if (JSON.stringify(now) === JSON.stringify(s) && !await p.$('.over.on')) { bad.push(`${w}: 「${a}」が効かない(${s.turn}ターン目)`); return; }
      if (now && now.phase === 'up' && !returned) { returned = true; await p.waitForTimeout(950); await t.shot('return'); }
    }
    await p.waitForSelector('#end.on', { timeout: 3000 });
    results.push(`${await p.textContent('#endh')} ${await p.textContent('#sum')}`);
    await t.shot(`end-${depth}`);
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) bad.push(`${w}: 横にはみ出している`);
    await p.tap('#again');
  }
  await p.tap('#ask'); await t.shot('help');
  await p.tap('#quit');
  if (await t.shown('end')) bad.push(`${w}: あきらめるに確認が出ない`);
  await p.tap('#quit'); await p.waitForSelector('#end.on', { timeout: 3000 });
  console.log(`通しプレイ ${w}x${h}: ${results.join(' / ')}`);
  await t.ctx.close();
}

// スワイプの直後にボタンをタップしても、タップが消えないこと
async function tapAfterSwipe(browser) {
  const t = await open(browser, 390, 844), { p } = t;
  await p.tap('#start');
  let lost = 0;
  for (let i = 0; i < 10; i++) {
    await t.swipe(i % 2 ? 'd' : 'u');
    await p.waitForTimeout(i % 3 * 100);
    await p.evaluate(() => document.getElementById('turn').classList.remove('on'));
    await p.tap('#ask'); await p.waitForTimeout(60);
    if (await t.shown('help')) await p.tap('#close'); else lost++;
    await p.waitForTimeout(350);
  }
  if (lost) bad.push(`スワイプ直後のタップが10回中${lost}回消えた`);
  console.log(`スワイプ直後のタップ: 10回中${10 - lost}回成功`);
  await t.ctx.close();
}

// 敵のいない広間で、長押しで歩き続け、離すと止まること
async function holdToWalk(browser) {
  const t = await open(browser, 390, 844), { p } = t;
  await p.tap('#start');
  await p.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('kaerimichi.save')), F = s.floors[0];
    F.wall = F.wall.map(() => 0); F.en = []; F.it = []; F.down = { x: 0, y: 0 };
    localStorage.setItem('kaerimichi.save', JSON.stringify(s));
  });
  await p.reload(); await p.tap('#cont');
  const y0 = (await t.save()).y;
  await t.press('u'); await p.waitForTimeout(1000); await t.release();
  const y1 = (await t.save()).y; await p.waitForTimeout(400);
  const y2 = (await t.save()).y;
  if (y0 - y1 < 3) bad.push('長押しで歩き続けない');
  if (y1 !== y2) bad.push('指を離しても歩き続ける');
  console.log(`長押し: 1秒で${y0 - y1}歩`);
  await t.ctx.close();
}

(async () => {
  fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch();
  const done = await Promise.allSettled([playThrough(browser, 360, 640), playThrough(browser, 390, 844), tapAfterSwipe(browser), holdToWalk(browser)]);
  for (const d of done) if (d.status === 'rejected') bad.push(d.reason.message);
  await browser.close();
  console.log(bad.length ? `問題あり:\n- ${bad.join('\n- ')}` : '問題なし');
  process.exit(bad.length ? 1 : 0);
})();
