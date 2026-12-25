/* 歌词工具：解析 LRC、按播放进度定位当前行、计算逐字进度。浏览器和 Node 通用。 */
(function () {
  var TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  function parseLrc(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (raw) {
      var times = [], m, last = 0;
      TAG.lastIndex = 0;
      while ((m = TAG.exec(raw)) !== null) {
        var frac = m[3] ? parseInt((m[3] + '00').slice(0, 3), 10) : 0;
        times.push(parseInt(m[1], 10) * 60000 + parseInt(m[2], 10) * 1000 + frac);
        last = TAG.lastIndex;
      }
      if (!times.length) return; // 元信息标签如 [ar:xx] 不匹配时间格式，直接忽略
      var body = raw.slice(last).trim();
      times.forEach(function (t) { out.push({ t: t, text: body }); });
    });
    out.sort(function (a, b) { return a.t - b.t; });
    for (var i = 0; i < out.length; i++) {
      out[i] = { t: out[i].t, d: i + 1 < out.length ? out[i + 1].t - out[i].t : 5000, text: out[i].text };
    }
    return out;
  }

  /** 当前行下标；第一行之前返回 -1。二分查找。 */
  function indexAt(lines, ms) {
    var lo = 0, hi = lines.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lines[mid].t <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

  // 只在时间标签与原文一致时拆词。多词要求时标递增变化；单词长拖音（>=600ms）也支持按时长扫亮。
  function timedWords(line) {
    var words = line.words;
    if (!Array.isArray(words) || !words.length) return null;
    var text = '', varied = false;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!w || typeof w.w !== 'string' || !Number.isFinite(w.t) ||
          !Number.isFinite(w.d) || w.d < 0 || (i && w.t < words[i - 1].t)) return null;
      if (w.t > words[0].t) varied = true;
      text += w.w;
    }
    var match = text.trim() === String(line.text || '').trim();
    if (!match) return null;
    if (words.length === 1) return words[0].d >= 600 ? words : null;
    return varied ? words : null;
  }

  function normLine(t) {
    return String(t || '').replace(/[\s，。,.!?！？、'"“”‘’()（）\[\]【】《》~～·\-—:：;；/]/g, '').toLowerCase();
  }

  /** 按字符频次扣减匹配同一句，避免叠字句（如“啦啦啦啦啦”）误命中仅含单个相同字的其他歌词行 */
  function sameLine(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    var s = a.length < b.length ? a : b, l = a.length < b.length ? b : a;
    if (s.length >= 4 && l.indexOf(s) >= 0 && s.length / l.length >= 0.6) return true;
    if (Math.abs(a.length - b.length) > 3 || s.length < 5) return false;
    var counts = {}, i, ch, hit = 0;
    for (i = 0; i < l.length; i++) { ch = l.charAt(i); counts[ch] = (counts[ch] || 0) + 1; }
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      if (counts[ch] > 0) { counts[ch]--; hit++; }
    }
    return hit / l.length >= 0.8;
  }

  // 每个词单独画，百分比相对它自己排版后的宽度。停顿时后一个字保持未唱状态。
  function wordProgress(word, ms) {
    if (ms < word.t) return 0;
    return word.d > 0 ? clamp01((ms - word.t) / word.d) : 1;
  }

  // 换句消息可能重复或延迟，至少三次相近的观测才允许移动非原曲时间轴。
  function stableOffset(samples) {
    if (samples.length < 3) return null;
    var a = samples.slice(-3).sort(function (x, y) { return x - y; });
    return a[2] - a[0] <= 350 && Math.abs(a[1]) <= 8000 ? Math.round(a[1]) : null;
  }

  /** 把翻译歌词（同样是 LRC）按时间挂到原歌词每一行的 tr 上；“//” 是 QQ 的空翻译占位，跳过 */
  function attachTrans(lines, tlrc) {
    var tr = parseLrc(tlrc).filter(function (l) { return l.text && l.text !== '//'; });
    if (!tr.length) return lines;
    var j = 0;
    lines.forEach(function (l) {
      while (j + 1 < tr.length && Math.abs(tr[j + 1].t - l.t) <= Math.abs(tr[j].t - l.t)) j++;
      if (Math.abs(tr[j].t - l.t) <= 600 && tr[j].text !== l.text) l.tr = tr[j].text;
    });
    return lines;
  }

  var api = { parseLrc: parseLrc, indexAt: indexAt, timedWords: timedWords, wordProgress: wordProgress,
    stableOffset: stableOffset, attachTrans: attachTrans, normLine: normLine, sameLine: sameLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (window.PL = window.PL || {}).lyrics = api;
})();
