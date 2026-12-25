const test = require('node:test');
const assert = require('node:assert/strict');
const Clock = require('../js/playback.js');

test('补偿消息年龄和播放倍速，暂停不补偿', () => {
  const c = new Clock();
  c.sync({ pos: 1000, playing: true, speed: 1.5 }, 0, 200, true);
  assert.equal(c.read(100), 1450);
  assert.equal(c.sync({ pos: 1450, playing: false }, 200, 300), null);
  assert.equal(c.read(5000), 1450);
  c.sync({ pos: 1450, playing: true, speed: 0 }, 5100, 30);
  assert.equal(c.read(5500), 1450);
});

test('周期校准的正负抖动不造成进度回跳或瞬移，修正速度有界', () => {
  const c = new Clock();
  c.set(0, 0, 1);
  for (let n = 1; n <= 30; n++) {
    const now = n * 5000, error = n % 2 ? -185 : 205;
    const before = c.read(now);
    const target = before + error;
    assert.equal(c.sync({ pos: target, playing: true }, now, 0), error);
    assert.equal(c.read(now), before);
    for (let j = 0; j < 5000; j += 10) {
      const step = c.read(now + j + 10) - c.read(now + j);
      assert.ok(step >= 8.999 && step <= 11.001);
    }
    assert.equal(c.read(now + 5000), target + 5000);
  }
});

test('快进、换曲、倍速变化直接定位，未知进度不把时钟清零', () => {
  const c = new Clock();
  c.set(100, 0, 1);
  assert.equal(c.sync({ pos: 22000, playing: true }, 100, 0), null);
  assert.equal(c.read(100), 22000);
  c.sync({ pos: -1, playing: true }, 110, 0);
  assert.equal(c.read(120), 22020);
  c.sync({ pos: 22040, playing: true, speed: 2 }, 120, 30);
  assert.equal(c.read(200), 22260);
  c.sync({ pos: 22210, playing: true, speed: 2 }, 200, 0, true);
  assert.equal(c.read(200), 22210);
});

test('前奏或句间停顿期直接无感对齐中小误差，避免拖入下一句演唱中途', () => {
  const c = new Clock();
  c.set(1000, 0, 1);
  // 停顿期 340ms 误差：直接对齐到 2340，不再花 3.4 秒慢速追赶，同时保留误差供诊断统计
  const err = c.sync({ pos: 2340, playing: true }, 1000, 0, false, true);
  assert.equal(err, 340);
  assert.equal(c.read(1000), 2340);
  assert.equal(c.read(1500), 2840);
  // 停顿期微小抖动（<80ms）仍保持平滑
  c.sync({ pos: 2880, playing: true }, 1500, 0, false, true);
  assert.equal(c.read(1500), 2840);
});
