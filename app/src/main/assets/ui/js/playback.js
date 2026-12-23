/* 副屏播放时钟。所有输入均为毫秒，now 使用副屏 performance.now()。 */
(function () {
  function Clock() {
    this.pos = this.at = this.correction = this.windowMs = 0;
    this.rate = 0;
    this.ready = false;
  }

  Clock.prototype.read = function (now) {
    var dt = Math.max(0, now - this.at);
    var corrected = this.windowMs ? this.correction * Math.min(1, dt / this.windowMs) : 0;
    return this.pos + dt * this.rate + corrected;
  };

  Clock.prototype.set = function (pos, now, rate) {
    this.pos = Math.max(0, pos);
    this.at = now;
    this.rate = rate;
    this.correction = this.windowMs = 0;
    this.ready = true;
  };

  // 曲目、播放状态、倍速变化及明显跳转直接定位。小误差逐步吸收，变速幅度限制在 10%。
  Clock.prototype.sync = function (s, now, ageMs, reset) {
    var rate = s.playing ? (Number.isFinite(s.speed) ? s.speed : 1) : 0;
    var current = this.read(now);
    var valid = Number.isFinite(s.pos) && s.pos >= 0;
    var target = valid ? s.pos + Math.max(0, ageMs) * rate : (reset ? 0 : current);
    var error = target - current;
    var continuous = !reset && this.ready && rate > 0 && rate === this.rate && Math.abs(error) < 600;
    this.set(continuous ? current : target, now, rate);
    if (continuous && valid) {
      this.correction = error;
      this.windowMs = Math.max(750, Math.abs(error) * 10 / rate);
      return error;
    }
    return null;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Clock;
  else (window.PL = window.PL || {}).PlaybackClock = Clock;
})();
