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

test('wordProgress 按行与按字', () => {
  assert.strictEqual(L.wordProgress({ t: 1000, d: 1000 }, 1500), 1);   // 只有逐行时间：整句直接亮，不做假匀速
  assert.strictEqual(L.wordProgress({ t: 1000, d: 1000 }, 500), 0);
  assert.strictEqual(L.wordProgress({ t: 1000, d: 1000 }, 3000), 1);
  const line = { t: 0, d: 400, words: [{ t: 0, d: 100, w: 'a' }, { t: 100, d: 300, w: 'b' }] };
  assert.strictEqual(L.wordProgress(line, 100), 0.5);   // 第 1 个字唱完 = 2 个字中的 1 个
  assert.strictEqual(L.wordProgress(line, 250), 0.75);  // 第 2 个字唱到一半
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

test('wordProgress 逐字按文字长度加权、不匀速', () => {
  // “Hello”唱 1 秒、“我”唱 0.2 秒：唱完 Hello 时进度 = 5/6
  const line = { t: 0, d: 1200, words: [{ t: 0, d: 1000, w: 'Hello' }, { t: 1000, d: 200, w: '我' }] };
  assert.ok(Math.abs(L.wordProgress(line, 1000) - 5 / 6) < 1e-9);
  assert.ok(Math.abs(L.wordProgress(line, 1100) - 5.5 / 6) < 1e-9);
});
