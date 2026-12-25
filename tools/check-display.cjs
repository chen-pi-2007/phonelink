// 电脑端回归。需要本机 Chrome 和 playwright-core，直接打开本地文件，不连接设备。
// node tools/check-display.cjs  （可设 PL_SCREENSHOTS 指定截图目录）
const { chromium } = require('playwright-core');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const url = pathToFileURL(path.join(__dirname, '../app/src/main/assets/ui/index.html')).href + '?nointro';
const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const errors = [];
function watch(page) {
  page.setDefaultTimeout(5000);
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
}
async function capture(page, name) {
  if (process.env.PL_SCREENSHOTS) {
    await page.screenshot({ path: path.join(process.env.PL_SCREENSHOTS, name + '.png') });
  }
}

async function demo(browser) {
  const page = await browser.newPage({ viewport: portrait });
  watch(page);
  await page.goto(url);
  await page.waitForSelector('#offline:not(.show)');
  await page.waitForSelector('#cover-img.show');
  await page.waitForTimeout(750);
  await capture(page, 'live');
  await page.click('[data-cmd=toggle]');
  assert.equal(await page.evaluate(() => document.body.classList.contains('playing')), false);
  await page.waitForTimeout(1000);
  await capture(page, 'list');
  await page.click('#lyr-btn');
  await page.waitForTimeout(450);
  await capture(page, 'stage');
  await page.click('#cover');
  await page.waitForSelector('body.cover-mode');
  assert.ok(await page.isHidden('#lyrics'));
  assert.ok((await page.locator('#cover').boundingBox()).width > 260);
  assert.equal(await page.evaluate(() => localStorage.getItem('pl-lyric')), 'stage');
  await capture(page, 'cover');
  await page.setViewportSize(landscape);
  await page.waitForTimeout(260);
  await capture(page, 'cover-wide');
  await page.click('#lyr-btn');
  assert.ok(await page.isVisible('#lyrics'));
  assert.equal(await page.getAttribute('#lyr-btn', 'aria-pressed'), 'true');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.click('#cover');
  assert.equal(await page.evaluate(() => localStorage.getItem('pl-large-cover')), '1');
  await capture(page, 'cover-small');
  await page.click('#cover');
  assert.equal(await page.evaluate(() => localStorage.getItem('pl-large-cover')), '0');
  await page.setViewportSize(landscape);
  await page.waitForTimeout(300);
  await capture(page, 'wide');
  await page.setViewportSize(portrait);
  await page.click('#gear');
  await page.waitForTimeout(430);
  await capture(page, 'appearance');
  await page.click('[data-m=cover]');
  assert.equal(await page.getAttribute('[data-m=cover]', 'aria-pressed'), 'true');
  await page.click('[data-m=stage]');
  await page.click('[data-motion=strong]');
  assert.equal(await page.evaluate(() => localStorage.getItem('pl-motion')), 'strong');
  await page.click('[data-motion=normal]');
  await page.click('[data-panel=sync]');
  await page.click('#off-minus');
  assert.equal(await page.textContent('#off-val'), '-0.1s');
  await page.click('#off-val');
  await page.click('#output-plus');
  assert.equal(await page.textContent('#output-val'), '+50ms');
  assert.equal(await page.textContent('#off-val'), '0.0s');
  await page.click('#bd-plus');
  assert.equal(await page.textContent('#bd-val'), '50ms');
  assert.equal(await page.getAttribute('#lyr-btn', 'aria-pressed'), 'true');
  await page.click('#bd-val');
  await capture(page, 'settings');
  await page.click('#set-close');
  await page.click('#conn');
  assert.equal(await page.isVisible('#set-update'), true);
  await page.click('#set-update');
  assert.match(await page.textContent('#set-update'), /演示/);
  await page.click('#set-close');
  await page.click('[data-cmd=next]');
  await page.waitForFunction(() => document.querySelector('#title').textContent === '晴天以后');
  assert.equal(await page.textContent('#output-val'), '+50ms');
  await page.click('[data-cmd=prev]');
  await page.waitForFunction(() => document.querySelector('#title').textContent === '夜骑' &&
    document.querySelector('#lyrics-inner .lt')?.textContent === '风从耳边掠过');
  await page.waitForTimeout(600);
  assert.ok(await page.locator('#lyrics-inner .ly').count() > 1);
  const chip = label => page.locator('#sources .chip', { hasText: label });
  await chip('番茄畅听').click();
  await page.waitForFunction(() => document.querySelector('#title').textContent.includes('雨夜来客'));
  assert.equal(await chip('番茄畅听').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#sources .on').count(), 1);
  await chip('QQ音乐').click();
  await page.waitForFunction(() => document.querySelector('#title').textContent === '夜骑');
  assert.ok(await page.locator('#lyrics-inner .ly').count() > 1);
  await chip('自动').click();
  assert.equal(await chip('自动').getAttribute('aria-pressed'), 'true');
  console.log('演示模式：播放暂停、歌词样式、微调、律动设置、下一首和上一首通过');
  await page.close();
}

async function simulated(browser) {
  const page = await browser.newPage({ viewport: portrait });
  watch(page);
  await page.addInitScript(() => {
    window.commands = [];
    window.PLNative = { send: json => commands.push(JSON.parse(json)), elapsedMs: () => 100000,
      version: () => '0.11.2', checkUpdate: () => { window.checkedOffline = true; } };
    window.draws = { flow: 0, gl: 0 };
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      if (this.canvas.id === 'bg') draws.flow++;
      return drawImage.apply(this, args);
    };
  });
  await page.goto(url);
  const send = (...msgs) => page.evaluate(data => data.forEach(m => PL.onMessage(m)), msgs);
  const state = { t: 'state', pkg: 'qq', artist: '乐队', title: '试唱', duration: 60000,
    pos: 0, speed: 1, playing: false, hasArt: false, vol: 9, volMax: 150, clockRtt: 60, ver: '0.11.2' };
  const first = { t: 1000, d: 3000, text: 'iiii WWW 风', tr: '停顿与拖音',
    words: [{ t: 1000, d: 120, w: 'iiii ' }, { t: 1500, d: 1600, w: 'WWW ' }, { t: 3100, d: 900, w: '风' }] };
  const long = '这段很长的测试文字应该自然折行并且按正确的顺序高亮';
  const lyrics = { t: 'lyrics', key: '试唱|乐队', src: 'kugou', lines: [first,
    { t: 4000, d: long.length * 200, text: long, words: Array.from(long, (w, i) => ({ t: 4000 + i * 200, d: 200, w })) },
    { t: 16000, d: 2000, text: '间奏后的下一句' }] };
  await send({ t: 'conn', up: true }, state, lyrics);
  await page.waitForSelector('#offline:not(.show)');
  await page.click('#lyr-btn');
  assert.equal(await page.textContent('.ly.next .tr'), first.tr);
  const centerError = () => page.evaluate(() => {
    const center = el => el.getBoundingClientRect().y + el.getBoundingClientRect().height / 2;
    return Math.abs(center(document.querySelector('#lyrics')) -
      center(document.querySelector('#lyrics-inner .cur') || document.querySelector('#lyrics-inner .next')));
  });
  await page.waitForTimeout(450);
  assert.ok(await centerError() < 2);
  await send({ ...state, pos: 1300 });
  assert.deepEqual(await page.locator('.cur .lt span').evaluateAll(nodes => nodes.map(n => n.className)),
    ['sung', 'waiting', 'waiting']);
  assert.deepEqual(await page.locator('.cur .lt span').evaluateAll(nodes => nodes.map(n => n.textContent)),
    ['iiii', 'WWW', '风']);
  assert.equal(await page.textContent('.cur .lt'), 'iiii WWW 风');
  await send({ ...state, pos: 2300 });
  assert.equal(await page.locator('.singing').evaluate(n => n.style.getPropertyValue('--fill')), '50%');
  await page.click('#gear');
  await page.click('[data-panel=sync]');
  await page.click('#output-plus');
  assert.equal(await page.locator('.singing').evaluate(n => n.style.getPropertyValue('--fill')), '46.9%');
  await page.click('#off-plus');
  assert.equal(await page.locator('.singing').evaluate(n => n.style.getPropertyValue('--fill')), '40.6%');
  await page.click('#off-val');
  await page.click('#output-val');
  // 切换蓝牙耳机与手机扬声器时自动按设备分档记忆与恢复微调值
  await send({ ...state, pos: 2300, outKey: 'bt:vivo TWS', outName: '蓝牙 · vivo TWS' });
  assert.equal(await page.textContent('#output-label'), '全部歌曲 · 蓝牙 · vivo TWS');
  await page.click('#output-plus');
  await page.click('#output-plus');
  assert.equal(await page.textContent('#output-val'), '+100ms');
  assert.match(await page.textContent('#set-diag'), /蓝牙 · vivo TWS/);
  await send({ ...state, pos: 2300, outKey: 'speaker', outName: '手机扬声器' });
  assert.equal(await page.textContent('#output-label'), '全部歌曲 · 手机扬声器');
  assert.equal(await page.textContent('#output-val'), '0ms');
  await send({ ...state, pos: 2300, outKey: 'bt:vivo TWS', outName: '蓝牙 · vivo TWS' });
  assert.equal(await page.textContent('#output-val'), '+100ms');
  await page.click('#output-val');
  await send({ ...state, pos: 2300 });
  assert.equal(await page.textContent('#output-label'), '全部歌曲');
  await page.click('#set-close');
  assert.equal(await page.locator('.singing').evaluate(n => n.style.getPropertyValue('--fill')), '50%');
  await send({ ...state, pos: 7300 });
  await page.waitForTimeout(650);
  assert.equal(await page.locator('.cur .sung').count(), 16);
  assert.equal(await page.textContent('.cur .singing'), long[16]);
  assert.ok(await page.locator('.cur .lt').evaluate(n => n.getClientRects().length > 1));
  await capture(page, 'wrap');
  await page.setViewportSize(landscape);
  await page.waitForTimeout(250);
  assert.ok(await centerError() < 2);
  assert.ok((await page.locator('#lyrics').boundingBox()).height >= 250);
  await send({ ...state, pos: 12000 });
  assert.equal(await page.locator('.ly-dots i').count(), 3);
  await send({ ...state, pos: 3000, playing: true, localAt: 99800 });
  assert.equal(await page.textContent('.cur .singing'), '风');
  await page.waitForFunction(() => document.querySelector('#t-pos').textContent === '0:04');
  await page.click('[data-cmd=toggle]');
  const paused = await page.textContent('#t-pos');
  assert.equal(paused, '0:04');
  await page.waitForTimeout(350);
  assert.equal(await page.textContent('#t-pos'), paused);
  await page.click('#bar', { position: { x: (await page.locator('#bar').boundingBox()).width / 2, y: 2 } });
  assert.ok(Math.abs(await page.evaluate(() => commands.at(-1).v) - 30000) < 100);
  assert.equal(await page.textContent('.cur .lt'), '间奏后的下一句');
  console.log('模拟时标：前奏、停顿、半词、折行、横屏、间奏、消息补偿、暂停、跳转通过');

  const book = { ...state, title: '第一章', pkg: 'book', app: '番茄畅听', album: '有声书' };
  await send(book, lyrics);
  assert.equal(await page.textContent('#lyrics-inner'), '有声书');
  await send({ ...state, line: '实时第一句' }, { t: 'lyrics', key: lyrics.key, lines: [] });
  assert.equal(await page.textContent('.ly.live'), '实时第一句');
  await send(lyrics, { ...state, pos: 2300 });
  assert.equal(await page.locator('#lyrics-inner .ly').count(), 3);
  assert.match(await page.textContent('#set-diag'), /有逐字时间.*60 ms/);
  // 两个播放器的歌名、歌手、时长恰好相同，旧来源的歌词也要及时清空。
  await send({ ...state, pkg: 'other', pos: 2300, line: '新来源实时歌词' }, { ...lyrics, pkg: 'qq' });
  assert.equal(await page.textContent('#lyrics-inner'), '新来源实时歌词');
  await send(state, { ...lyrics, pkg: 'qq' });
  assert.equal(await page.locator('#lyrics-inner .ly').count(), 3);
  await send({ ...state, duration: 85000 }, { ...lyrics, duration: 60000 }, { ...lyrics, pkg: 'old' });
  assert.equal(await page.locator('#lyrics-inner .ly.empty').count(), 1);
  await page.click('#cover');
  assert.ok(await page.isHidden('#lyrics'));
  await send({ t: 'state', none: true }, lyrics);
  assert.equal(await page.textContent('#t-pos'), '0:00');
  assert.equal(await page.textContent('#set-diag'), '等待播放');
  assert.equal(await page.locator('.player').count(), 1);
  assert.ok(await page.isVisible('.player'));
  assert.ok(await page.isDisabled('#cover-wrap'));
  await send(state, { t: 'lyrics', key: lyrics.key, src: 'qq', lrc: '[00:00]只有逐行时间' });
  await page.click('#cover');
  assert.ok(await page.isVisible('#lyrics'));
  assert.equal(await page.textContent('.cur .lt'), '只有逐行时间');
  assert.equal(await page.locator('.cur .lt span').count(), 0);
  assert.match(await page.textContent('#set-diag'), /仅逐行/);
  await page.evaluate(() => PL.volKey(1));
  assert.equal(await page.locator('.vol-hud i').evaluate(n => n.style.height), '6.7%');
  await page.evaluate(() => PL.volKey(-1));
  assert.equal(await page.locator('.vol-hud i').evaluate(n => n.style.height), '0%');
  console.log('切换来源、迟到消息、实时单句、无播放器、逐行降级及音量档位通过');
  await page.setViewportSize(portrait);
  await page.evaluate(() => {
    const render = PL.gl.render;
    PL.gl.render = now => { draws.gl++; render(now); };
  });
  await page.click('#gear');
  await page.click('[data-motion=off]');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => commands.filter(c => c.c === 'spectrum').at(-1).enabled), false);
  await page.click('[data-motion=soft]');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => commands.filter(c => c.c === 'spectrum').at(-1).enabled), true);
  await page.click('[data-motion=normal]');
  for (const theme of ['mono', 'vinyl', 'halo', 'planet', 'tunnel', 'galaxy', 'dust', 'rain', 'nebula', 'flow']) {
    await page.click('[data-t="' + theme + '"]');
    await page.waitForTimeout(140);
    assert.equal(await page.evaluate(() => PL.theme), theme);
    if (theme === 'mono') {
      assert.equal(await page.evaluate(() => commands.filter(c => c.c === 'spectrum').at(-1).enabled), false);
      assert.ok(await page.isDisabled('[data-motion=strong]'));
    }
  }
  for (const [theme, key] of [['flow', 'flow'], ['nebula', 'gl']]) {
    await page.click('[data-t="' + theme + '"]');
    await send({ ...state, playing: true });
    const count = () => page.evaluate(k => draws[k], key);
    const before = await count();
    await page.waitForTimeout(450);
    assert.ok(await count() > before);
    await send(state);
    await page.waitForTimeout(1000);
    const stopped = await count();
    await page.waitForTimeout(650);
    assert.equal(await count(), stopped);
    console.log(theme + ' 播放时绘制，暂停稳定后 650ms 新增绘制 0 次');
  }
  assert.ok(await page.evaluate(() => draws.gl >= 3));
  await page.click('#set-close');
  await send({ ...state, playing: true }, { t: 'beat', b: [.7,.6,.4,.2,.08,.1,.2,.1], onset: true });
  await page.waitForFunction(() => PL.bg.state.punch > .1);
  assert.ok(await page.evaluate(() => {
    const cv = document.getElementById('spectrum');
    return cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data.some(v => v > 0);
  }));
  await send({ t: 'nav', title: '280米 左转', text: '进入 建设南路', turn: 'left', app: '高德地图', sub: '剩余 5.2 公里' });
  await page.setViewportSize({ width: 640, height: 360 });
  await page.waitForTimeout(450);
  const pillBox = await page.locator('#nav-pill').boundingBox();
  assert.ok(pillBox.height <= 52 && pillBox.y + pillBox.height <= 58 && pillBox.width <= 390,
    '横屏导航胶囊应落在顶栏高度内不遮挡主体 ' + JSON.stringify(pillBox));
  await page.setViewportSize(portrait);
  await page.waitForTimeout(120);
  await page.click('#nav-pill');
  assert.equal(await page.evaluate(() => PL.getPage()), 1);
  await page.waitForTimeout(500);
  await capture(page, 'navigation');
  await page.setViewportSize(landscape);
  await page.waitForTimeout(300);
  await capture(page, 'navigation-wide');
  await send({ t: 'nav', end: true });
  await page.setViewportSize(portrait);
  await page.waitForTimeout(120);
  // 右侧页码点可直接点按翻到导航页与返回音乐页；舞台歌词模式下在歌词区上划也可直接进导航页
  await page.evaluate(() => PL.setPage(0));
  await page.click('#dots');
  assert.equal(await page.evaluate(() => PL.getPage()), 1, '点按右侧页码点应切换到导航页');
  await page.click('#dots');
  assert.equal(await page.evaluate(() => PL.getPage()), 0, '再次点按页码点应回到音乐页');
  const lyrBox = await page.locator('#lyrics').boundingBox();
  const gx = lyrBox.x + lyrBox.width / 2, gy = lyrBox.y + lyrBox.height * 0.72;
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(gx, gy - 300, { steps: 8 });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => PL.getPage()), 1, '舞台模式下在歌词区上划应直接切换到导航页');
  await page.click('#dots');
  assert.equal(await page.evaluate(() => PL.getPage()), 0);
  await send({ ...state, ver: '0.10.25' });
  assert.equal(await page.locator('#conn.needupd').count(), 1);
  await page.click('#conn');
  await page.click('#set-hostupd');
  assert.equal(await page.evaluate(() => commands.at(-1).c), 'update');
  await page.click('#set-close');
  await send({ t: 'conn', up: false }, { t: 'conn', up: true }, { t: 'conn', up: false });
  await page.waitForTimeout(800);
  assert.equal(await page.locator('#offline.show').count(), 1);
  assert.equal(await page.locator('#conn.needupd').count(), 0);
  await send({ t: 'selfUpdate', ver: '0.11.3' });
  await page.click('#gear');
  assert.ok(await page.isHidden('#set-hostupd'));
  await page.click('#set-update');
  assert.ok(await page.evaluate(() => checkedOffline));
  await send({ t: 'updStatus', text: '已是最新版本' });
  assert.equal(await page.textContent('#set-update'), '已是最新版本');
  await page.click('#set-close');
  const count = await page.evaluate(() => commands.length);
  await page.evaluate(() => PL.volKey(1));
  assert.equal(await page.evaluate(() => commands.length), count);
  console.log('快速断开重连后再次断开：离线状态保留，未向新设备发送旧音量命令');
  await page.close();

  // 鼓点与防抽搐验证：普通无鼓点信号时 beat 归零且背景画布绝不缩放；清晰重拍时按档位丝滑响应
  const kickPage = await browser.newPage({ viewport: portrait });
  watch(kickPage);
  await kickPage.addInitScript(() => {
    window.PLNative = { send: () => {}, version: () => '0.11.5', elapsedMs: () => Math.round(performance.now()),
      pickHost: () => {}, checkUpdate: () => {}, reconnect: () => {} };
  });
  await kickPage.goto(url);
  await kickPage.evaluate(() => {
    PL.onMessage({ t: 'conn', up: true, name: '主手机' });
    PL.onMessage({ t: 'state', pkg: 'com.tencent.qqmusic', app: 'QQ音乐', title: '鼓点测试', artist: '测试',
      playing: true, pos: 5000, duration: 180000, speed: 1, localAt: Math.round(performance.now()), clockRtt: 10 });
  });
  await kickPage.waitForTimeout(120);
  // 1) 纯人声信号（无低频底鼓）不应触发假 beat 抽搐，画布缩放恒定 1.03
  await kickPage.evaluate(() => {
    PL.setTheme('galaxy');
    PL.onMessage({ t: 'beat', age: 0, e: 0.3, onset: false, b: [0.005, 0.005, 0.03, 0.45, 0.55, 0.35, 0.1, 0.05] });
  });
  await kickPage.waitForTimeout(60);
  const calm = await kickPage.evaluate(() => ({
    beat: PL.bg.state.beat || 0,
    spring: PL.bg.state.spring || 0,
    bgTf: document.getElementById('bg').style.transform || '',
    wrapTf: document.getElementById('cover-wrap').style.transform || ''
  }));
  assert.equal(calm.beat, 0, '纯人声不应触发假重鼓 ' + JSON.stringify(calm));
  assert.match(calm.bgTf, /scale\(1\.03\)/, '背景画布应保持恒定缩放，不随音频抽搐');
  assert.equal(calm.wrapTf, '', '纯人声时封面不应抖动');

  // 2) 清晰底鼓（即使主手机未报 onset）也能触发弹簧律动，且 轻柔 < 标准 < 强劲，画布仍不抽搐缩放
  const sampleBeat = async (theme, motion) => {
    await kickPage.evaluate(({ theme, motion }) => {
      PL.setTheme(theme);
      document.querySelector('[data-motion="' + motion + '"]').click();
    }, { theme, motion });
    await kickPage.waitForTimeout(260);
    await kickPage.evaluate(() => {
      PL.onMessage({ t: 'beat', age: 0, e: 0.92, onset: true, b: [0.78, 0.86, 0.22, 0.1, 0.08, 0.05, 0.05, 0.05] });
    });
    await kickPage.waitForTimeout(65);
    return kickPage.evaluate(() => {
      const parseScale = tf => {
        const m = /scale\(([\d.]+)\)/.exec(tf || '');
        return m ? parseFloat(m[1]) : 1;
      };
      return {
        spring: PL.bg.state.spring || 0,
        wrapScale: parseScale(document.getElementById('cover-wrap').style.transform),
        bgScale: parseScale(document.getElementById('bg').style.transform)
      };
    });
  };
  const softB = await sampleBeat('galaxy', 'soft');
  const normB = await sampleBeat('galaxy', 'normal');
  const strongB = await sampleBeat('flow', 'strong');
  assert.ok(normB.spring > softB.spring && strongB.spring > normB.spring,
    '弹簧鼓点响应应按档位递增 ' + JSON.stringify({ softB, normB, strongB }));
  assert.ok(normB.wrapScale > 1.02 && strongB.wrapScale <= 1.09,
    '重鼓封面弹簧轻弹应清晰有质感 ' + JSON.stringify({ normB, strongB }));
  assert.equal(normB.bgScale, 1.03, '背景画布在重鼓时也不应缩放抽搐');
  await kickPage.close();
  console.log('分频去人声与弹簧律动：纯人声零误触、重鼓弹簧弹性及恒定画布通过');
}

async function touchLayout(browser) {
  const page = await browser.newPage({ viewport: portrait, hasTouch: true, isMobile: true });
  watch(page);
  await page.goto(url);
  await page.waitForSelector('#offline:not(.show)');
  await page.tap('#lyr-btn');
  await page.tap('#cover');
  await page.waitForSelector('body.cover-mode');
  await page.reload();
  await page.waitForSelector('#offline:not(.show)');
  assert.ok(await page.isHidden('#lyrics'));
  const session = await page.context().newCDPSession(page);
  const touch = (type, x, y) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: x == null ? [] : [{ x, y }]
  });
  const cover = await page.locator('#cover').boundingBox();
  const y = cover.y + cover.height / 2;
  await touch('touchStart', 325, y);
  for (let i = 1; i <= 10; i++) await touch('touchMove', 325 - i * 27, y);
  await touch('touchEnd');
  await page.waitForFunction(() => document.querySelector('#title').textContent === '晴天以后');
  assert.ok(await page.isHidden('#lyrics'));
  await page.tap('#cover');
  assert.equal(await page.getAttribute('#lyr-btn', 'aria-pressed'), 'true');
  assert.ok(await page.isVisible('#lyrics'));
  await page.tap('#cover');
  await page.tap('[data-cmd=toggle]');
  await page.waitForTimeout(550);
  for (const [width, height] of [[320,568], [360,640], [390,844], [568,320], [640,360], [844,390]]) {
    await page.setViewportSize({width, height});
    await page.waitForTimeout(100);
    const rect = await page.evaluate(() => {
      const box = q => document.querySelector(q).getBoundingClientRect().toJSON();
      return { art: box('#cover'), text: box('#title'), progress: box('#bar'), keys: box('.controls'), sources: box('#sources') };
    });
    const {art, text, progress, keys, sources} = rect;
    const message = width + '×' + height + ' ' + JSON.stringify(rect);
    assert.ok(art.y > sources.bottom && art.x >= 0 && art.right <= width, message);
    assert.ok(art.bottom <= keys.y && text.bottom < progress.y && keys.bottom <= height + 1, message);
    assert.ok(width < height ? text.y - art.bottom > 8 : text.x > art.right, message);
    assert.ok(art.width >= 100 && Math.abs(art.width - art.height) < 1, message);
  }
  console.log('触屏模拟通过大封面重载、横划切歌、返回舞台和六种屏幕边界检查');
  await page.close();
}

async function playerLayout(browser) {
  const page = await browser.newPage({ viewport: portrait, hasTouch: true, isMobile: true });
  watch(page);
  await page.addInitScript(() => {
    window.seeks = [];
    window.PLNative = { send(data) {
      const command = JSON.parse(data);
      if (command.c === 'seekTo') seeks.push(command.v);
    }};
  });
  await page.goto(url);
  const state = { t: 'state', title: '切换时也要能看到歌名和歌手', artist: '演示乐队', pkg: 'demo',
    playing: false, duration: 90000, pos: 400, hasArt: false,
    sessions: [{ pkg: 'demo', app: 'QQ音乐' }, { pkg: 'book', app: '番茄畅听' }] };
  await page.evaluate(s => {
    const text = '转弯时看见路边有一排梧桐树';
    const words = Array.from(text, (w,i) => ({ t: i * 300, d: 300, w }));
    PL.onMessage({ t: 'conn', up: true });
    PL.onMessage(s);
    PL.onMessage({ t: 'lyrics', key: s.title + '|' + s.artist, lines: [
      { t: 0, text, words }, { t: 4500, text: '下一句' }, { t: 6500, text: '再下一句' }
    ]});
  }, state);
  await page.waitForSelector('#offline:not(.show)');
  for (const theme of ['flow', 'dust', 'mono']) {
    await page.evaluate(theme => PL.setTheme(theme), theme);
    await page.waitForTimeout(350);
    const [sung, waiting, next, rest] = await page.evaluate(() =>
      ['.cur .sung', '.cur .waiting', '.ly.next', '.ly:last-child'].map(q => {
        const rgba = getComputedStyle(document.querySelector(q)).color.match(/[\d.]+/g).map(Number);
        return rgba[0] * (rgba[3] ?? 1);
      }));
    assert.ok(sung > waiting && waiting > next && next >= rest, theme + ' 的歌词明暗层级');
    if (theme !== 'mono') assert.ok(next > rest);
    await capture(page, 'hierarchy-' + theme);
  }
  await page.evaluate(() => PL.setTheme('flow'));
  await page.tap('#lyr-btn');
  for (const [width, height] of [[390,844], [320,568], [844,390], [640,360], [568,320]]) {
    const label = width + '×' + height;
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(320);
    const layout = () => page.evaluate(() => {
      const box = q => document.querySelector(q).getBoundingClientRect();
      const cy = q => box(q).top + box(q).height / 2;
      return {
        buttonDy: cy('#lyr-btn') - cy('#track .meta'),
        dotsGap: box('#dots').left - box('#lyr-btn').right,
        lyricGap: box('#dots').left - box('.cur .lt').right,
        barDy: cy('#bar') - cy('.play'),
        spectrumGap: box('#spectrum').top - box('#lyrics').bottom,
        knobGap: cy('#bar') - 6 - box('#spectrum').bottom,
        coverGap: box('#track .meta').top - box('#cover').bottom,
        sourceGap: box('#cover').top - box('#sources').bottom,
        bar: box('#bar').toJSON()
      };
    });
    const r = await layout();
    assert.ok(r.lyricGap >= 12, label + ' 长句须避让页码点');
    assert.ok(r.spectrumGap >= 0 && r.knobGap >= 6, label + ' 频谱留白');
    if (width > height) {
      assert.ok(Math.abs(r.barDy) < 2 && Math.abs(r.buttonDy) < 1, label + ' 横屏对齐');
      await page.tap('#cover');
      assert.ok((await layout()).dotsGap >= 16);
      await page.tap('#lyr-btn');
      await page.evaluate(() => PL.setTheme('vinyl'));
      const vinyl = await layout();
      assert.ok(vinyl.coverGap >= 8 && vinyl.sourceGap >= 8 && Math.abs(vinyl.buttonDy) < 1,
        label + ' 黑胶布局 ' + JSON.stringify(vinyl));
      if (width === 640) await capture(page, 'vinyl-wide');
      await page.evaluate(() => PL.setTheme('flow'));
    }
    await page.evaluate(() => { seeks.length = 0; });
    const y = r.bar.top + r.bar.height / 2;
    for (const [dy, x] of [[-22, .25], [-16, .5], [16, .75], [22, .5]]) {
      await page.touchscreen.tap(r.bar.left + r.bar.width * x, y + dy);
    }
    const jumps = await page.evaluate(() => seeks);
    assert.equal(jumps.length, 4, label + ' 进度条上、下边缘都可触达');
    [22500,45000,67500,45000].forEach((ms,i) => assert.ok(Math.abs(jumps[i] - ms) < 400));
    await page.evaluate(s => PL.onMessage(s), state);
  }
  // 横向拖动进度条：拖动期间实时预览时间且不发蓝牙包，滑出热区后松手仅发 1 次 seekTo
  await page.setViewportSize(portrait);
  await page.waitForTimeout(160);
  await page.evaluate(() => { seeks.length = 0; });
  const barBox = await page.locator('#bar').boundingBox();
  const barCy = barBox.y + barBox.height / 2;
  await page.mouse.move(barBox.x + barBox.width * 0.2, barCy);
  await page.mouse.down();
  await page.mouse.move(barBox.x + barBox.width * 0.75, barCy - 38, { steps: 6 });
  assert.equal(await page.evaluate(() => document.querySelector('.progress').classList.contains('seeking')), true);
  assert.equal(await page.textContent('#t-pos'), '1:07');
  assert.equal(await page.evaluate(() => seeks.length), 0, '拖动中不发高频蓝牙跳转');
  await page.mouse.up();
  assert.equal(await page.evaluate(() => document.querySelector('.progress').classList.contains('seeking')), false);
  const dragSeeks = await page.evaluate(() => seeks.slice());
  assert.equal(dragSeeks.length, 1, '拖动松手只发一次 seekTo');
  assert.ok(Math.abs(dragSeeks[0] - 67500) < 500);
  console.log('横屏歌名行、黑胶封面、歌词亮度与进度条 20 次边缘点按及拖动快进通过');
  await page.close();
}

async function mediaTransitions(browser) {
  const page = await browser.newPage({ viewport: portrait, hasTouch: true, isMobile: true });
  watch(page);
  await page.addInitScript(() => {
    window.commands = [];
    window.PLNative = { send: raw => commands.push(JSON.parse(raw)) };
  });
  await page.goto(url);
  const [a, b] = await page.evaluate(() => ['#be6342','#535db7'].map(color => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 16;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = color; ctx.fillRect(0, 0, 16, 16);
    return cv.toDataURL('image/jpeg').split(',')[1];
  }));
  const send = (...msgs) => page.evaluate(data => data.forEach(m => PL.onMessage(m)), msgs);
  const state = { t: 'state', title: '曲目一', artist: '乐队', album: '同一专辑', pkg: 'qq',
    duration: 90000, pos: 2000, playing: false, hasArt: true };
  const none = { t: 'state', none: true, players: [{ pkg:'book', app:'播放器' }] };
  await send({ t:'conn', up:true }, { ...state, art:a });
  await page.waitForSelector('#offline:not(.show)');
  const artIs = data => page.evaluate(art => {
    const img = document.querySelector('#cover-img');
    return !!document.querySelector('#cover.loaded #cover-img.show') && img.src.endsWith(',' + art);
  }, data);
  const problems = [];
  if (!await artIs(a)) problems.push('初始封面');
  for (const [i,mode] of ['列表','大封面'].entries()) {
    if (i) await page.tap('#cover');
    await page.tap('[data-cmd=next]');
    await page.waitForTimeout(510);
    await send({ ...state, title: '同专辑' + i });
    await page.waitForTimeout(280);
    if (!await artIs(a)) problems.push(mode + '慢切同专辑丢图');
  }
  await send({ ...state, title: '新专辑', art:b });
  await page.waitForTimeout(320);
  await page.tap('[data-cmd=prev]');
  await page.waitForTimeout(500);
  await send({ ...state, title: '随机回到本专辑' });
  await page.waitForTimeout(260);
  if (!await artIs(b)) problems.push('主机确认后仍显示预览图');
  await send({ ...state, art:a }, { ...state, hasArt:false });
  await page.waitForTimeout(220);
  if (await page.isVisible('#cover-img.show')) problems.push('解码完成时恢复了已失效的封面');
  await send({ ...state, title: '无图', hasArt:false });
  if (await page.isVisible('#cover-img.show')) problems.push('无封面未清除');
  await send(none);
  await page.evaluate(() => { commands.length = 0; });
  for (const key of ['toggle', 'next', 'prev']) {
    const rect = await page.locator('[data-cmd=' + key + ']').boundingBox();
    await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.waitForTimeout(480);
  }
  if (await page.textContent('#t-pos') !== '0:00') problems.push('无播放器时进度空转');
  await page.setViewportSize(landscape);
  const vp = await page.locator('#lyrics').boundingBox();
  await page.mouse.move(vp.x + vp.width - 10, vp.y + vp.height - 17);
  await page.mouse.down();
  await page.mouse.move(20, vp.y + vp.height - 17, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  await send(none);
  if (await page.locator('.player').count() !== 2) problems.push('无播放器时启动入口消失');
  if (await page.evaluate(() => commands.some(c => ['next','prev','toggle'].includes(c.c)))) problems.push('无效的切歌或播放指令');
  await capture(page, 'no-player-wide');
  assert.deepEqual(problems, []);
  await page.tap('.player:first-child');
  assert.equal(await page.evaluate(() => commands.at(-1).c), 'launch');
  await send({ ...state, art:a });
  await page.waitForTimeout(300);
  await page.tap('[data-cmd=next]');
  await send({ ...state, title:'快切下一首', art:b });
  await page.waitForTimeout(500);
  assert.ok(await artIs(b));
  // 横划露出上一首时，两页处于同一水平线。切歌动画未落定就失去播放器也要回到空闲状态。
  await page.tap('#lyr-btn');
  const artRect = await page.locator('#cover').boundingBox();
  const startX = artRect.x + artRect.width / 2, startY = artRect.y + artRect.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 550, startY, { steps: 10 });
  const alignment = await page.evaluate(() => {
    const box = q => document.querySelector(q).getBoundingClientRect();
    return ['.cover', '.meta'].map(q => Math.abs(box('#track ' + q).top - box('#track-ghost ' + q).top));
  });
  assert.ok(alignment.every(delta => delta < 2), '横划预览与播放页垂直位置偏差 ' + alignment);
  await page.mouse.up();
  await send(none);
  await page.waitForTimeout(550);
  assert.equal(await page.locator('.player').count(), 2);
  assert.equal(await page.textContent('#title'), '主手机没有在播放');
  await send({ ...state, art:a });
  await page.waitForTimeout(300);
  // 180ms 标题淡换窗口内连续换歌再点上一首：不应存下空白快照，且同曲补齐专辑名时应同步刷新
  await send({ ...state, title: '过渡曲二', artist: '歌手二', album: '', art: b });
  await page.waitForTimeout(40);
  await send({ ...state, title: '过渡曲三', artist: '歌手三', album: '专辑三', art: a });
  await page.waitForTimeout(240);
  await page.tap('[data-cmd=prev]');
  await page.waitForTimeout(430);
  assert.equal(await page.textContent('#title'), '过渡曲二');
  assert.ok(await artIs(b));
  await send({ ...state, title: '过渡曲二', artist: '歌手二', album: '', art: b });
  await send({ ...state, title: '过渡曲二', artist: '歌手二', album: '补齐专辑', hasArt: true });
  await page.waitForTimeout(220);
  assert.equal(await page.textContent('#title'), '过渡曲二');
  assert.equal(await page.textContent('#artist'), '歌手二 · 补齐专辑');
  assert.ok(await artIs(b));
  await send({ t:'conn', up:false }, { t:'conn', up:true }, state);
  assert.equal(await page.locator('#cover-img.show').count(), 0);
  await page.close();
  console.log('主机增量封面、切歌预览、无播放器入口和恢复播放通过');
}

async function source(browser) {
  const page = await browser.newPage({ viewport: portrait });
  watch(page);
  await page.addInitScript(() => {
    window.mock = { listener: true, svc: '已连接 副屏', display: '车把副屏', bt: true, battery: true, beat: true,
      nowTitle: '夜骑', nowArtist: '演示乐队', nowApp: 'QQ音乐', ver: '0.11.2', model: '模拟设备', android: 11 };
    window.PLNative = {
      status: () => JSON.stringify(mock), setHide: v => { mock.hide = v; },
      beatTest: () => { mock.audioScreen = true; },
      updateClick: () => PLS.onUpdate('已是最新版', 'v' + mock.ver, false)
    };
  });
  await page.goto(pathToFileURL(path.join(__dirname, '../app/src/main/assets/ui/source.html')).href);
  assert.match(await page.textContent('#st-title'), /已连接/);
  await capture(page, 'source');
  await page.click('#open-settings');
  await page.click('[data-act=beatTest]');
  assert.equal(await page.evaluate(() => mock.audioScreen), true);
  await page.click('#upd');
  assert.equal(await page.textContent('#upd-k'), '已是最新版');
  await page.click('#hide');
  assert.equal(await page.evaluate(() => mock.hide), true);
  await page.waitForTimeout(300);
  await capture(page, 'source-settings');
  await page.click('#hide');
  assert.equal(await page.evaluate(() => mock.hide), false);
  await page.click('#close-settings');
  await page.evaluate(() => Object.assign(mock, {svc:'待机中', nowTitle:''}));
  await page.waitForSelector('body:not(.online)');
  assert.equal(await page.isVisible('#track'), false);
  assert.match(await page.textContent('#st-title'), /待机/);
  await capture(page, 'source-idle');
  await page.evaluate(() => { mock.listener = false; });
  await page.click('#issue.show');
  await page.waitForSelector('body.in-settings');
  console.log('主手机模拟：已连接、待机、权限入口、更新和隐藏最近任务通过');
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await mediaTransitions(browser);
    await demo(browser);
    await touchLayout(browser);
    await playerLayout(browser);
    await simulated(browser);
    await source(browser);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e, errors); process.exitCode = 1; });
