/* 进度上方的小画布。频率从左到右排列，较慢的一层保留短暂余辉。 */
(function () {
  var PL = window.PL, cv, ctx, width, height, ink, lit = false;
  var slow = Array(8).fill(0), last = 0;
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = cv.width = Math.round(cv.clientWidth * dpr);
    height = cv.height = Math.round(cv.clientHeight * dpr);
    lit = false;
    ink = ctx.createLinearGradient(0, 0, width, 0);
    ink.addColorStop(0, '#69edcf');
    ink.addColorStop(.48, '#7eddfc');
    ink.addColorStop(1, '#bdadff');
  }
  function clear() {
    if (lit) ctx.clearRect(0, 0, width, height);
    slow.fill(0); lit = false; last = 0;
  }
  function value(b, x) {
    var p = x * 7, i = Math.floor(p), k = p - i;
    k = k * k * (3 - 2 * k);
    return b[i] + (b[Math.min(7, i + 1)] - b[i]) * k;
  }
  function draw(now, state) {
    if (!width || !height) return;
    var dt = last ? Math.min(now - last, 160) : 40;
    last = now;
    var bands = state.bands, max = 0;
    for (var i = 0; i < 8; i++) {
      slow[i] += (bands[i] - slow[i]) * (1 - Math.exp(-dt / 190));
      max = Math.max(max, bands[i], slow[i]);
    }
    if (max < .018) return clear();
    lit = true;
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = ink;
    ctx.lineCap = 'round';
    var n = Math.min(88, Math.max(30, Math.round(width / height * 9)));
    var step = width / n;
    for (var layer = 0; layer < 2; layer++) {
      ctx.globalAlpha = layer ? .92 : .24;
      ctx.lineWidth = layer ? Math.max(1, step * .48) : Math.max(1, step * .75);
      ctx.beginPath();
      for (var j = 0; j < n; j++) {
        var x = (j + .5) / n;
        var amp = value(layer ? bands : slow, x);
        var taper = Math.min(1, x * 9, (1 - x) * 9);
        var h = (height - step) * amp * taper;
        // 细刻度只跟随采样变化，不自行模拟鼓点。
        h *= .78 + .22 * Math.cos(j * 2.38 + amp * 3);
        ctx.moveTo(x * width, height - step / 2);
        ctx.lineTo(x * width, height - step / 2 - h);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  PL.spectrum = { draw: draw, clear: clear };
  document.addEventListener('DOMContentLoaded', function () {
    cv = document.getElementById('spectrum');
    ctx = cv.getContext('2d');
    resize();
    if (window.ResizeObserver) new ResizeObserver(resize).observe(cv);
    else window.addEventListener('resize', resize);
  });
})();
