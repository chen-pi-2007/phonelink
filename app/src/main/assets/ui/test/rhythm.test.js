const test = require('node:test');
const assert = require('node:assert/strict');
const Rhythm = require('../js/rhythm');

test('弱拍的封面冲击小于强拍，兼容未传强度的主机', () => {
  function hit(e) {
    const r = new Rhythm();
    r.push({ b: [.1, .1], e, onset: true }, 0, 0);
    return r.step(0, 1).hit;
  }
  assert.ok(hit(.45) > 0 && hit(.45) < hit(.9));
  assert.equal(hit(undefined), hit(1));
});

test('扣除已有的传输延迟，过期鼓点不集中补播', () => {
  const r = new Rhythm();
  r.push({ age: 70, onset: true, b: [.9] }, 1000, 150);
  assert.equal(r.step(1079, 1).hit, 0);
  assert.equal(r.step(1080, 1).hit, 1);
  r.push({ age: 440, onset: true, b: [.9] }, 2000, 100);
  assert.ok(r.step(2000, 1).hit < .001);
  r.push({ onset: true, b: [.9] }, 3000, 0);
  assert.ok(r.step(3300, 1).hit < .001);
});

test('低、中、高频分别驱动冲击、光带、粒子', () => {
  for (const [i, name] of [[0, 'punch'], [3, 'glow'], [7, 'spark']]) {
    const r = new Rhythm(), b = Array(8).fill(0);
    b[i] = .8;
    r.push({ b }, 0, 0);
    const out = r.step(0, 1);
    for (const field of ['punch', 'glow', 'spark']) {
      assert.equal(out[field] > .15, name === field);
    }
  }
});

test('静音、断流和切歌都能回落，不放大底噪', () => {
  const r = new Rhythm();
  r.push({ b: [.005, .003] }, 0, 0);
  assert.equal(r.step(0, 1).punch, 0);
  r.push({ e: .8, onset: true }, 100, 0);
  assert.ok(r.step(100, 1).punch > .8);
  for (let t = 150; t <= 1800; t += 50) r.step(t, 1);
  assert.ok(r.state.punch < .001);
  r.push({ e: .8, onset: true }, 2000, 450);
  r.reset();
  assert.equal(r.step(2450, 1).punch, 0);
});

test('帧率变化时持续音的响应一致，强度调节有界', () => {
  function run(interval, gain) {
    const r = new Rhythm();
    r.step(0, gain);
    r.push({ b: [.08, .02, .09, .42, .9, .2, .89, .6] }, 0, 0);
    for (let t = interval; t <= 120; t += interval) r.step(t, gain);
    return r.state;
  }
  assert.ok(Math.abs(run(20, 1).punch - run(40, 1).punch) < .001);
  assert.ok(run(30, .5).glow < run(30, 1).glow);
  assert.ok(run(30, 1.4).bands.every(v => v >= 0 && v <= 1));
});

test('分频去人声：纯人声不触发假鼓点，底鼓突增触发丝滑重鼓脉冲', () => {
  const r = new Rhythm();
  for (let t = 0; t <= 400; t += 50) {
    // 仅中频人声波动，低频极弱
    r.push({ b: [.006, .006, .02, .55, .7, .45, .15, .05], e: .4, onset: false }, t, 0);
    r.step(t, 1);
  }
  assert.equal(r.state.beat, 0, '纯人声不应触发假重鼓脉冲');
  assert.ok(r.state.bass < .05, '纯人声不应污染底鼓低频通道');
  // 底鼓进场（无需主手机 onset 也能在副屏本地检出真重鼓）
  r.push({ b: [.45, .62, .2, .12, .1, .08, .06, .04], e: .75, onset: false }, 450, 0);
  const hit = r.step(450, 1);
  assert.ok(hit.beat > .4, '真实底鼓应产生清晰重鼓脉冲 ' + hit.beat);
  assert.ok(hit.bass > .25, '真实底鼓应同步拉起 bass 包络 ' + hit.bass);
});
