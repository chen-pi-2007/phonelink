const test = require('node:test');
const assert = require('node:assert/strict');
const cover = require('../js/cover');

test('主机发送一次封面，后续同专辑切歌和进度消息可以只发 hasArt', () => {
  const previous = cover('', { art: 'A', hasArt: true });
  assert.equal(previous, 'A');
  assert.equal(cover(previous, { title: '下一首', hasArt: true }), 'A');
  assert.equal(cover(previous, { art: 'B' }), 'B');
});

test('不借用预览图或旧会话封面，明确清空优先', () => {
  assert.equal(cover('', { hasArt: true }), '');
  assert.equal(cover('A', { none: true, hasArt: true }), '');
  assert.equal(cover('A', { art: 'B', hasArt: false }), '');
  assert.equal(cover('A', {}), '');
});
