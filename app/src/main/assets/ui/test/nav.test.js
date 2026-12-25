const test = require('node:test');
const assert = require('node:assert/strict');
const nav = require('../js/nav.js');

test('导航方向角区分靠左直行、轻转、后转与常规转弯', () => {
  assert.equal(nav.arrowAngle({ title: '300米 靠左直行', text: '沿中山路继续行驶' }), 0);
  assert.equal(nav.arrowAngle({ title: '300米 靠右侧车道直行' }), 0);
  assert.equal(nav.arrowAngle({ title: '200米 靠左行驶' }), -45);
  assert.equal(nav.arrowAngle({ title: '200米 向右前方行驶' }), 45);
  assert.equal(nav.arrowAngle({ title: '150米 左后方转弯' }), -135);
  assert.equal(nav.arrowAngle({ title: '150米 右后转弯' }), 135);
  assert.equal(nav.arrowAngle({ title: '280米 左转' }), -90);
  assert.equal(nav.arrowAngle({ title: '280米 右转' }), 90);
  assert.equal(nav.arrowAngle({ title: '80米 掉头' }), 180);
});

test('导航标题拆分兼容手机版前方/骑行前缀与后置动作', () => {
  assert.deepEqual(nav.split({ title: '前方280米后左转' }), { dist: '280米', act: '左转' });
  assert.deepEqual(nav.split({ title: '约 1.2公里 靠右行驶' }), { dist: '1.2公里', act: '靠右行驶' });
  assert.deepEqual(nav.split({ title: '300米 直行' }), { dist: '300米', act: '直行' });
});
