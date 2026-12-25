const test = require('node:test');
const assert = require('node:assert');
const L = require('../js/lyrics.js');

test('parseLrc 基本解析与行时长', () => {
  assert.deepStrictEqual(L.parseLrc('[00:01.50]A\n[00:03.00]B'),
    [{ t: 1500, d: 1500, text: 'A' }, { t: 3000, d: 5000, text: 'B' }]);
});

test('parseLrc 一行多个时间标签、忽略元信息', () => {
  const r = L.parseLrc('[ar:某人]\n[00:05.00][00:01.00]X\n[00:03.000]Y');
  assert.deepStrictEqual(r.map(l => [l.t, l.text]), [[1000, 'X'], [3000, 'Y'], [5000, 'X']]);
});

test('indexAt 当前行', () => {
  const lines = L.parseLrc('[00:01.50]A\n[00:03.00]B');
  assert.strictEqual(L.indexAt(lines, 0), -1);
  assert.strictEqual(L.indexAt(lines, 2000), 0);
  assert.strictEqual(L.indexAt(lines, 99999), 1);
  assert.strictEqual(L.indexAt([], 1000), -1);
});

test('逐行或不完整的时间戳不伪造逐字效果', () => {
  const a = { w: '风', t: 1000, d: 100 };
  assert.equal(L.timedWords({ t: 0, text: '风' }), null);
  assert.equal(L.timedWords({ text: '风', words: [a] }), null);
  for (const next of [{t:1100,d:400,w:'错'}, {t:1000,d:100,w:'声'}, {t:900,d:100,w:'声'}, {t:1200,w:'声'}]) {
    assert.equal(L.timedWords({ text: '风声', words: [a, next] }), null);
  }
});

test('attachTrans 按时间挂翻译，跳过 // 占位和相同文字', () => {
  const lines = [{ t: 0, text: 'Love Story' }, { t: 16500, text: 'We were both young' }, { t: 20230, text: 'I close my eyes' }, { t: 30000, text: '纯中文' }];
  const tr = '[00:00.00]//\n[00:16.50]我们都还年轻\n[00:20.30]我闭上眼睛\n[00:30.00]纯中文';
  L.attachTrans(lines, tr);
  assert.strictEqual(lines[0].tr, undefined);
  assert.strictEqual(lines[1].tr, '我们都还年轻');
  assert.strictEqual(lines[2].tr, '我闭上眼睛');
  assert.strictEqual(lines[3].tr, undefined);
});

test('混合字宽、空格、长短音、停顿和零时长都按各自时标', () => {
  const line = { text: 'iiii WWW 风', words: [
    { t:100, d:100, w:'iiii ' }, { t:600, d:1200, w:'WWW ' }, { t:1800, d:0, w:'风' }
  ] };
  const fills = ms => L.timedWords(line).map(w => L.wordProgress(w, ms));
  assert.deepEqual(fills(150), [.5, 0, 0]);
  assert.deepEqual(fills(500), [1, 0, 0]);
  assert.deepEqual(fills(1200), [1, .5, 0]);
  assert.deepEqual(fills(1800), [1, 1, 1]);
});

test('单个迟到的车载消息或不一致样本不移动时间轴', () => {
  assert.equal(L.stableOffset([1500]), null);
  assert.equal(L.stableOffset([100, 200, 3500]), null);
  assert.equal(L.stableOffset([9000, 9100, 9100]), null);
  assert.equal(L.stableOffset([0, -2110, -2000, -2060]), -2060);
});

test('单词长拖音支持按时长渐进扫亮，叠字句不误匹配其他歌词行', () => {
  const hold = { text: 'Stay', words: [{ t: 2000, d: 2000, w: 'Stay' }] };
  assert.equal(L.timedWords(hold).length, 1);
  assert.equal(L.wordProgress(hold.words[0], 3000), 0.5);
  assert.equal(L.sameLine(L.normLine('啦啦啦啦啦'), L.normLine('啦今天天气好')), false);
  assert.equal(L.sameLine(L.normLine('风从耳边吹过！'), L.normLine('风从耳边掠过')), true);
});
