// Headless Chrome: load every challenge level (1-12) at desktop and phone-portrait sizes, and assert there are
// no console errors and no sideways scrolling (page or toolbar). Needs Chrome or Edge, as the other .mjs checks.
//   node tests/browser-levels.mjs
import { openGame } from './harness.mjs';

const SIZES = [[1366, 768, false], [390, 844, true], [360, 740, true]];
let bad = 0;
for (const [width, height, mobile] of SIZES) {
  const g = await openGame({ width, height, mobile, dpr: mobile ? 3 : 1 });
  const count = await g.eval('LEVELS.length');
  if (count !== 12) { console.log(`FAIL ${count} levels, expected 12`); bad++; }
  for (let i = 0; i < count; i++) {
    await g.eval(`gotoLevel(${i}, { intro: false })`);
    await g.frames(5);
    const r = await g.eval(`(() => {
      const ctrls = [...document.querySelectorAll('#bar button, #bar select')].filter(e => e.offsetParent);
      const off = ctrls.filter(e => { const r = e.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }).map(e => e.id);
      return { page: document.documentElement.scrollWidth - innerWidth, body: document.body.scrollWidth - innerWidth,
        bar: document.querySelector('#bar').scrollWidth - document.querySelector('#bar').clientWidth, off,
        debug: typeof window.__bf !== 'undefined' || typeof window.__bs !== 'undefined' };
    })()`);
    const ok = r.page <= 0 && r.body <= 0 && r.bar <= 0 && !r.off.length && !r.debug && g.errors.length === 0;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${width}x${height} level ${i + 1}`, ok ? '' : JSON.stringify({ ...r, errors: g.errors }));
    if (!ok) bad++;
  }
  // level select lists all levels
  const sel = await g.eval(`(() => { openLevels(); const b = [...document.querySelectorAll('#levelGrid button')];
    return { n: b.length, stars: b.filter(x => x.querySelector('.stars')).length, over: document.documentElement.scrollWidth - innerWidth }; })()`);
  const selOk = sel.n === 12 && sel.stars === 12 && sel.over <= 0 && g.errors.length === 0;
  console.log(`${selOk ? 'ok  ' : 'FAIL'} ${width}x${height} level select`, selOk ? '' : JSON.stringify(sel));
  if (!selOk) bad++;
  await g.close();
}
console.log(bad ? `${bad} browser check(s) failed` : 'all browser level checks passed');
process.exit(bad ? 1 : 0);
