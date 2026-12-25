/* 频谱 → 动效。按采样时刻排队，分离底鼓低频(30-160Hz)与人声频段(250-2000Hz)，
 * 结合动态峰值压缩、去人声重鼓检测与段落能量自适应，输出丝滑、有弹性、不随人声抽搐的律动状态。 */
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
    this.lastBeat = -Infinity;
    this.hitStrength = 0;
    // 分频动态追踪：bassPeak 专注底鼓，vocalPeak 专注人声用于去人声校验，section 追踪前奏/副歌段落张力
    this.bassPeak = 0.032;
    this.vocalPeak = 0.030;
    this.smoothBass = 0;
    this.prevBass = 0;
    this.beatPulse = 0;
    this.sectionAvg = 0;
    this.sectionPeak = 0.32;
    this.sectionScale = 0.72;
    this.state = {
      bands: Array(8).fill(0), punch: 0, glow: 0, spark: 0, hit: 0,
      bass: 0, beat: 0, section: 0.72
    };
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
    var dtSec = dt / 1000;
    var out = this.state, i, gotOnset = false, onsetStrength = 0;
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
        gotOnset = true;
        onsetStrength = Math.max(onsetStrength, this.hitStrength);
      }
    }
    var stale = now - this.lastSample > 155;
    var fade = Math.exp(-dt / 3700);
    for (i = 0; i < 8; i++) {
      var v = stale ? 0 : this.raw[i];
      this.peak[i] = Math.max(FLOOR[i], this.peak[i] * fade, v);
      // 相对峰值保留动态，绝对幅度门限抑制安静段的量化噪声。
      var level = clamp((v - .006) / this.peak[i]);
      var target = Math.pow(level, .82) * clamp(v / FLOOR[i]);
      var tau = target > this.smooth[i] ? 28 : 195 - i * 12;
      this.smooth[i] += (target - this.smooth[i]) * (1 - Math.exp(-dt / tau));
      out.bands[i] = clamp(this.smooth[i] * gain);
    }

    // 1) 独立底鼓低频(b[0..1] + 少量 b[2])与人声频段(b[3..5])，避免唱歌人声被误当成低频鼓点
    var rawKick = stale ? 0 : (this.raw[0] * 0.48 + this.raw[1] * 0.86 + this.raw[2] * 0.14);
    var rawVocal = stale ? 0 : (this.raw[3] * 0.35 + this.raw[4] * 0.45 + this.raw[5] * 0.30);
    var peakFade = Math.exp(-dt / 4200);
    this.bassPeak = Math.max(0.030, this.bassPeak * peakFade, rawKick);
    this.vocalPeak = Math.max(0.028, this.vocalPeak * peakFade, rawVocal);

    // 压缩归一化：小音量或安静段也能保留动态，同时用静音底噪门限防止底噪抖动
    var kickGate = clamp((rawKick - 0.008) / 0.026);
    var normKick = clamp(Math.pow(clamp(rawKick / Math.max(0.032, this.bassPeak * 0.68)), 0.78)) * kickGate;
    var normVocal = clamp(rawVocal / Math.max(0.030, this.vocalPeak * 0.72));

    // 低频突增 + 低频主导度（去人声校验）：人声大于低频时不误触发重鼓脉冲
    var bassRise = Math.max(0, normKick - this.smoothBass);
    var stepRise = Math.max(0, normKick - this.prevBass);
    this.prevBass = normKick;
    var lowDom = normKick / Math.max(0.14, normKick + normVocal * 0.65);

    var bassTau = normKick > this.smoothBass ? 46 : 230;
    this.smoothBass += (normKick - this.smoothBass) * (1 - Math.exp(-dt / bassTau));

    // 2) 段落动态自适应：前奏轻柔克制，副歌/Drop 自动张开
    var secVal = clamp(normKick * 0.62 + (out.bands[6] * 0.5 + out.bands[7] * 0.5) * 0.38);
    var secTau = secVal > this.sectionAvg ? 1400 : 3200;
    this.sectionAvg += (secVal - this.sectionAvg) * (1 - Math.exp(-dt / secTau));
    this.sectionPeak = Math.max(0.30, this.sectionPeak * Math.exp(-dt / 9000), secVal);
    var secFloor = Math.max(0.08, this.sectionAvg * 0.80);
    var secLift = clamp((secVal - secFloor) / Math.max(0.18, this.sectionPeak - secFloor));
    secLift = secLift * secLift * (3 - 2 * secLift);
    var secTarget = 0.52 + secLift * 0.58 + clamp((normKick - this.sectionAvg) * 0.55) * 0.16;
    if (this.sectionAvg < 0.12 && normKick < 0.28) secTarget *= 0.75;
    secTarget = Math.max(0.40, Math.min(1.18, secTarget));
    this.sectionScale += (secTarget - this.sectionScale) * (1 - Math.exp(-dt / (secTarget > this.sectionScale ? 450 : 900)));

    // 3) 融合主手机 onset 与副屏本地去人声重鼓检测，产生丝滑且有余韵的重鼓脉冲(0.75s 自然衰减)
    var canBeat = now - this.lastBeat >= 210;
    var localKickHit = !stale && canBeat && normKick > 0.34 && bassRise > 0.11 && stepRise > 0.06 && lowDom > 0.52;
    var hostKickHit = gotOnset && (normKick > 0.20 || onsetStrength > 0.55);
    if (hostKickHit || localKickHit) {
      this.lastBeat = now;
      var strength = hostKickHit
        ? Math.max(onsetStrength * 0.85, normKick * 0.90)
        : clamp(0.36 + normKick * 0.45 + bassRise * 0.75);
      var pulsed = clamp(strength * this.sectionScale * gain);
      this.beatPulse = Math.max(this.beatPulse, pulsed);
    }
    this.beatPulse *= Math.pow(0.22, dtSec);
    if (this.beatPulse < 0.002) this.beatPulse = 0;

    var b = out.bands;
    out.hit = clamp(Math.exp(-(now - this.lastHit) / 115) * gain * this.hitStrength);
    out.punch = clamp(.52 * Math.max(b[0], b[1]) + .12 * b[2] + .52 * out.hit);
    out.glow = .25 * b[2] + .35 * b[3] + .25 * b[4] + .15 * b[5];
    out.spark = .2 * b[5] + .45 * b[6] + .35 * b[7];
    out.bass = clamp(this.smoothBass * this.sectionScale * gain);
    out.beat = clamp(this.beatPulse);
    out.section = this.sectionScale;
    return out;
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Rhythm;
  else (window.PL = window.PL || {}).Rhythm = Rhythm;
})();
