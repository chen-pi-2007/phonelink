/* 频谱 → 动效。按采样时刻排队，按经过的毫秒数平滑，所有主题使用同一份输出。 */
(function () {
  var FLOOR = [.04, .04, .032, .025, .022, .02, .018, .015];
  function clamp(v) { return Math.max(0, Math.min(1, v || 0)); }
  function Rhythm() { this.reset(); }
  Rhythm.prototype.reset = function () {
    this.queue = [];
    this.peak = FLOOR.slice();
    this.raw = Array(8).fill(0);
    this.smooth = Array(8).fill(0);
    this.lastFrame = null;
    this.lastHit = this.lastSample = this.lastPacket = this.lastSound = -Infinity;
    this.hitStrength = 0;
    this.state = { bands: Array(8).fill(0), punch: 0, glow: 0, spark: 0, hit: 0 };
  };
  Rhythm.prototype.push = function (msg, now, delay) {
    var at = now - Math.max(0, msg.age || 0) + delay;
    // 更改延迟时外部会清空队列。丢弃迟到或已错过的音频帧，避免蓝牙堵塞后集中闪动。
    var tail = this.queue[this.queue.length - 1];
    if (now - at > 200 || at < (tail ? tail.at : this.lastSample)) return;
    this.lastPacket = now;
    var b = msg.b || [msg.e, msg.e, msg.e * .5];
    this.queue.push({ at: at, b: b, onset: !!msg.onset, e: msg.e });
    if (this.queue.length > 24) this.queue.shift();
  };
  Rhythm.prototype.step = function (now, gain) {
    var dt = this.lastFrame === null ? 33 : Math.max(0, Math.min(240, now - this.lastFrame));
    this.lastFrame = now;
    var out = this.state, i;
    while (this.queue.length && this.queue[0].at <= now) {
      var sample = this.queue.shift();
      if (now - sample.at > 200) continue;
      this.lastSample = sample.at;
      for (i = 0; i < 8; i++) {
        this.raw[i] = clamp(sample.b[i]);
        if (this.raw[i] > .009) this.lastSound = sample.at;
      }
      if (sample.onset && sample.at - this.lastHit >= 160) {
        this.lastHit = sample.at;
        this.hitStrength = sample.e == null ? 1 : .45 + .55 * clamp(sample.e);
      }
    }
    var fade = Math.exp(-dt / 3700);
    for (i = 0; i < 8; i++) {
      var v = now - this.lastSample > 155 ? 0 : this.raw[i];
      this.peak[i] = Math.max(FLOOR[i], this.peak[i] * fade, v);
      // 相对峰值保留动态，绝对幅度门限抑制安静段的量化噪声。
      var level = clamp((v - .006) / this.peak[i]);
      var target = Math.pow(level, .82) * clamp(v / FLOOR[i]);
      var tau = target > this.smooth[i] ? 28 : 195 - i * 12;
      this.smooth[i] += (target - this.smooth[i]) * (1 - Math.exp(-dt / tau));
      out.bands[i] = clamp(this.smooth[i] * gain);
    }
    var b = out.bands;
    out.hit = clamp(Math.exp(-(now - this.lastHit) / 115) * gain * this.hitStrength);
    out.punch = clamp(.52 * Math.max(b[0], b[1]) + .12 * b[2] + .52 * out.hit);
    out.glow = .25 * b[2] + .35 * b[3] + .25 * b[4] + .15 * b[5];
    out.spark = .2 * b[5] + .45 * b[6] + .35 * b[7];
    return out;
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Rhythm;
  else (window.PL = window.PL || {}).Rhythm = Rhythm;
})();
