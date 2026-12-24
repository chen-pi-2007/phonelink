const test = require('node:test');
const assert = require('node:assert/strict');
const palette = require('../js/palette');

test('空封面、透明封面及黑白封面没有固定色偏', () => {
  for (const p of [undefined, [], [230,10,250,0], [255,255,255,255], [0,0,0,255,145,145,145,255]]) {
    assert.ok(palette(p).every(([r, g, b]) => r === g && r === b));
  }
});

test('红蓝封面分别偏暖偏冷，极端颜色仍是可压白字的深底', () => {
  const red = palette([255,0,0,255])[0], blue = palette([0,0,255,255])[0];
  assert.ok(red[0] > red[2] && blue[2] > blue[0]);
  for (let i = 0; i < 8; i++) {
    for (const rgb of palette([i&1 ? 255 : 0, i&2 ? 255 : 0, i&4 ? 255 : 0, 255])) {
      assert.ok(Math.max(...rgb) - Math.min(...rgb) <= 36);
      assert.ok(rgb.every(v => v >= 0 && v <= 90));
    }
  }
});
