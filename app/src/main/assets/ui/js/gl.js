/* 3D 主题（Three.js / WebGL1）：封面星尘、星云隧道、雨夜霓虹。
 * 省电约束：1 倍分辨率渲染、30 帧上限、暂停后停帧。
 * 节奏原则：平时按自身状态丝滑流动，仅在清晰重鼓时以连续波纹或推进速度响应，绝不做刺眼的镜头缩放抽搐。 */
(function () {
  var PL = window.PL;
  var GL_THEMES = { dust: 1, nebula: 1, rain: 1 };
  var renderer, scene, camera, cv, points, mat, mode = null, lastFrame = 0, elapsed = 0;
  var coverImg = null, palette = [[0.5, 0.6, 1], [0.8, 0.5, 1], [0.4, 0.9, 1]];
  var DUST_SIDE = 112, N_FLOW = 8000;

  var VERT = [
    'attribute vec3 aSeed; attribute vec3 aColor;',
    'uniform float uTime; uniform float uTravel; uniform float uBass; uniform float uBeat; uniform float uWave; uniform float uMode; uniform float uSize;',
    'varying vec3 vColor; varying float vAlpha; varying float vDust;',
    'void main() {',
    '  vec3 p = position;',
    '  float t = uTime;',
    '  vDust = uMode < 0.5 ? 1.0 : 0.0;',
    '  if (uMode < 0.5) {',                       // 封面星尘：高密度清晰浮雕 + 低频立体呼吸 + 重鼓同心波纹（不炸散、不缩放镜头）
    '    float dist = length(p.xy);',
    '    float silk = sin(p.x * 2.1 + t * 0.8) * 0.06 + cos(p.y * 2.0 - t * 0.65) * 0.06;',
    '    float relief = p.z * (1.0 + uBass * 1.35 + uBeat * 0.9);',
    '    float ripple = sin(dist * 6.2 - uWave) * exp(-dist * 0.48) * (uBass * 0.12 + uBeat * 0.34);',
    '    p.z = relief + silk + ripple;',
    '    vec4 mv = modelViewMatrix * vec4(p, 1.0);',
    '    gl_Position = projectionMatrix * mv;',
    '    gl_PointSize = uSize * (3.6 / -mv.z) * (1.0 + max(0.0, ripple) * 0.25);',
    '    vColor = aColor * (0.90 + uBass * 0.18 + max(0.0, ripple) * 1.1);',
    '    float edgeFade = 1.0 - smoothstep(1.22, 1.48, max(abs(p.x), abs(p.y)));',
    '    vAlpha = 0.90 * edgeFade;',
    '    return;',
    '  } else if (uMode < 1.5) {',                // 星云隧道：随低音径向呼吸 + 重鼓弹簧丝滑冲刺
    '    float z = mod(p.z + uTravel, 12.0) - 10.0;',
    '    float r = 1.15 + aSeed.x * 1.55 + sin(z * 0.55 + t * 0.8) * 0.14 + uBass * 0.22 + uBeat * 0.18;',
    '    float a = p.x + z * 0.11 + t * 0.04;',
    '    p = vec3(cos(a) * r, sin(a) * r * 0.85, z);',
    '  } else {',                                 // 雨夜霓虹：雨丝随低音与重鼓丝滑提速
    '    p.y = mod(p.y - uTravel * (1.5 + aSeed.x * 1.1), 6.0) - 3.0;',
    '  }',
    '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
    '  gl_Position = projectionMatrix * mv;',
    '  float s = uSize * (0.62 + aSeed.y) * (1.0 + uBass * 0.28 + uBeat * 0.35);',
    '  gl_PointSize = s * (3.0 / -mv.z);',
    '  vColor = aColor;',
    '  vAlpha = clamp(1.4 - (-mv.z) * 0.09, 0.0, 1.0) * (0.34 + uBass * 0.22 + uBeat * 0.30);',
    '}'
  ].join('\n');
  var FRAG = [
    'uniform float uRain;',
    'varying vec3 vColor; varying float vAlpha; varying float vDust;',
    'void main() {',
    '  vec2 c = gl_PointCoord - 0.5;',
    '  if (uRain > 0.5) c.x *= 4.0;',               // 雨丝：竖向拉长
    '  float d = length(c);',
    '  if (d > 0.5) discard;',
    '  if (vDust > 0.5) {',                       // 封面星尘：柔和圆点实色混合，保留清晰封面色彩与层次
    '    float mask = 1.0 - smoothstep(0.28, 0.5, d);',
    '    gl_FragColor = vec4(vColor, mask * vAlpha);',
    '    return;',
    '  }',
    '  float glow = 1.0 - smoothstep(0.0, 0.5, d);',
    '  gl_FragColor = vec4(vColor * (0.6 + glow), glow * glow * vAlpha);',
    '}'
  ].join('\n');

  function init() {
    if (!window.THREE || renderer) return !!renderer;
    cv = document.getElementById('gl');
    try {
      renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: false, powerPreference: 'low-power' });
    } catch (e) { console.warn('WebGL 不可用', e); return false; }
    renderer.setPixelRatio(1); // 省电关键：按 CSS 像素渲染
    renderer.setSize(innerWidth, innerHeight, false);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.1, 50);
    camera.position.set(0, 0, 3.8);
    addEventListener('resize', function () {
      renderer.setSize(innerWidth, innerHeight, false);
      camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    });
    mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uTravel: { value: 0 }, uBass: { value: 0 }, uBeat: { value: 0 }, uWave: { value: 0 }, uMode: { value: 0 }, uSize: { value: 9 }, uRain: { value: 0 } }
    });
    return true;
  }

  function rand(seed) { var x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); }

  /** 按主题生成粒子几何（只在切主题或换封面时做一次） */
  function build(m) {
    if (points) { scene.remove(points); points.geometry.dispose(); }
    var isDust = m === 'dust';
    var count = isDust ? DUST_SIDE * DUST_SIDE : N_FLOW;
    var pos = new Float32Array(count * 3), seed = new Float32Array(count * 3), col = new Float32Array(count * 3);
    var px = null;
    if (isDust && coverImg) {
      var c = document.createElement('canvas'); c.width = c.height = DUST_SIDE;
      var g = c.getContext('2d'); g.drawImage(coverImg, 0, 0, DUST_SIDE, DUST_SIDE);
      px = g.getImageData(0, 0, DUST_SIDE, DUST_SIDE).data;
    }
    var span = 2.95;
    for (var i = 0; i < count; i++) {
      var a = rand(i + 1), b = rand(i + 7.3), d = rand(i + 3.1);
      seed[i * 3] = a; seed[i * 3 + 1] = b; seed[i * 3 + 2] = d;
      var pal = palette[i % 3], r = pal[0], gg = pal[1], bb = pal[2];
      if (isDust) {
        var ix = i % DUST_SIDE, iy = Math.floor(i / DUST_SIDE);
        var u = ix / (DUST_SIDE - 1), v = iy / (DUST_SIDE - 1);
        var x = (u - 0.5) * span, y = (0.5 - v) * span;
        var lum = 0.5;
        if (px) {
          var k = (iy * DUST_SIDE + ix) * 4;
          r = px[k] / 255; gg = px[k + 1] / 255; bb = px[k + 2] / 255;
          lum = 0.299 * r + 0.587 * gg + 0.114 * bb;
        }
        // 规则高密度点阵 + 微小景深浮雕，让封面图案一眼清晰可辨
        pos[i * 3] = x + (a - 0.5) * 0.008;
        pos[i * 3 + 1] = y + (b - 0.5) * 0.008;
        pos[i * 3 + 2] = (lum - 0.5) * 0.28;
      } else if (m === 'nebula') {
        pos[i * 3] = a * Math.PI * 2; pos[i * 3 + 1] = 0; pos[i * 3 + 2] = d * 12;
      } else {
        pos[i * 3] = (a - 0.5) * 7; pos[i * 3 + 1] = (b - 0.5) * 6; pos[i * 3 + 2] = -d * 6;
        if (i % 7 === 0) { r = 1; gg = 0.25 + d * 0.3; bb = 0.8; } // 少量霓虹粉
      }
      col[i * 3] = r; col[i * 3 + 1] = gg; col[i * 3 + 2] = bb;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    mat.blending = isDust ? THREE.NormalBlending : THREE.AdditiveBlending;
    mat.needsUpdate = true;
    points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    scene.add(points);
    mat.uniforms.uMode.value = isDust ? 0 : m === 'nebula' ? 1 : 2;
    mat.uniforms.uRain.value = m === 'rain' ? 1 : 0;
    // 封面星尘按画布短边自动匹配圆点直径，保证点阵紧密衔接、呈现清晰封面
    var minSide = Math.min(innerWidth, innerHeight);
    mat.uniforms.uSize.value = isDust ? Math.max(5.5, Math.min(13, minSide / DUST_SIDE * 1.85))
      : m === 'nebula' ? 8.5 : 13.5;
    scene.background = new THREE.Color(m === 'rain' ? 0x05040c : isDust ? 0x090a0d : 0x03050a);
  }

  function frame(now) {
    if (!mode || document.hidden) return;
    var dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0;
    lastFrame = now;
    var st = (PL.bg && PL.bg.state) || { bass: 0, spring: 0, beat: 0 };
    var bass = st.bass || 0;
    var spring = st.spring != null ? st.spring : (st.beat || 0);
    elapsed += dt;
    var t = elapsed;
    // 连续速度积分：平时优雅巡航，低音与弹簧重鼓到来时明显丝滑加速，绝不跳变抽搐
    mat.uniforms.uTravel.value += dt * (mode === 'nebula' ? 0.60 + bass * 2.2 + spring * 4.2 : 1.0 + bass * 1.4 + spring * 2.4);
    mat.uniforms.uWave.value += dt * (2.6 + bass * 3.0 + spring * 5.2);
    mat.uniforms.uTime.value = t;
    mat.uniforms.uBass.value = bass;
    mat.uniforms.uBeat.value = spring;
    // 镜头不做丑陋的前后放大推拉，只做平滑电影感视差摆动（封面星尘随重鼓优雅侧倾透视）
    if (mode === 'dust') {
      camera.position.x = Math.sin(t * 0.16) * (0.48 + spring * 0.26);
      camera.position.y = Math.cos(t * 0.13) * (0.26 + bass * 0.14);
      camera.position.z = innerWidth > innerHeight ? 3.45 : 3.95;
      camera.rotation.z = 0;
      camera.lookAt(0, 0, 0);
    } else if (mode === 'nebula') {
      camera.position.x = Math.sin(t * 0.09) * (0.26 + spring * 0.12);
      camera.position.y = Math.sin(t * 0.07 + 1) * (0.18 + bass * 0.10);
      camera.position.z = 0.6;
      camera.lookAt(0, 0, -5);
    } else {
      camera.position.x = Math.sin(t * 0.08) * (0.26 + spring * 0.10);
      camera.position.y = Math.sin(t * 0.06 + 1) * 0.18;
      camera.position.z = 4.0;
      camera.lookAt(0, 0, 0);
      camera.rotation.z = Math.sin(t * 0.06) * (0.025 + spring * 0.02);
    }
    renderer.render(scene, camera);
  }

  function apply(theme) {
    var on = !!GL_THEMES[theme];
    document.body.classList.toggle('gl-on', on);
    if (!on) { mode = null; return; }
    if (!init()) { PL.setTheme('flow'); return; } // 不支持 WebGL 时退回 2D
    if (mode !== theme) { mode = theme; lastFrame = 0; mat.uniforms.uTravel.value = 0; mat.uniforms.uWave.value = 0; build(theme); }
  }

  PL.gl = {
    render: frame,
    isGl: function (t) { return !!GL_THEMES[t]; },
    setCover: function (img, pal) {
      coverImg = img;
      if (pal) palette = pal.map(function (c) { return [c[0] / 160, c[1] / 160, c[2] / 160]; });
      if (mode) build(mode);
    }
  };
  PL.on('_theme', apply);
  document.addEventListener('DOMContentLoaded', function () { if (PL.theme) apply(PL.theme); });
})();
