/* 从封面提取一个低饱和色相，限制亮度。白色封面、黑白封面和空封面保持中性。 */
(function () {
  function palette(pixels) {
    var rgb = [0, 0, 0], weight = 0;
    for (var i = 0; pixels && i < pixels.length; i += 4) {
      var r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      var spread = Math.max(r, g, b) - Math.min(r, g, b);
      var w = (.25 + spread / 255) * pixels[i + 3] / 255;
      rgb[0] += r * w; rgb[1] += g * w; rgb[2] += b * w;
      weight += w;
    }
    var mean = rgb.map(function (v) { return weight ? v / weight : 0; });
    var luma = mean[0] * .213 + mean[1] * .715 + mean[2] * .072;
    var gain = Math.min(.43, 36 / Math.max(1, Math.max.apply(null, mean) - Math.min.apply(null, mean)));
    function tone(base, tint) {
      return mean.map(function (v) { return Math.round(base + (v - luma) * gain * tint); });
    }
    return [tone(56, 1), tone(23, .19), tone(38, .52)];
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = palette;
  else window.PL.coverPalette = palette;
})();
