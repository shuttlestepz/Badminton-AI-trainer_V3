// Neon green cursor trail. The normal cursor stays visible.
(function () {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var COLOR = '#39E07A';
  var LIFE = 450;   // trail length in milliseconds
  var SIZE = 7;     // trail thickness in pixels

  var canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:9998';
  document.body.appendChild(canvas);
  var ctx = canvas.getContext('2d');

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  addEventListener('resize', resize);

  var points = [];
  var running = false;

  function draw() {
    var now = performance.now();
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    while (points.length && now - points[0].t > LIFE) points.shift();

    ctx.strokeStyle = COLOR;
    ctx.shadowColor = COLOR;
    ctx.shadowBlur = 12;
    ctx.lineCap = 'round';

    for (var i = 1; i < points.length; i++) {
      var fade = Math.max(0, 1 - (now - points[i].t) / LIFE);
      ctx.globalAlpha = fade * 0.8;
      ctx.lineWidth = fade * SIZE;
      ctx.beginPath();
      ctx.moveTo(points[i - 1].x, points[i - 1].y);
      ctx.lineTo(points[i].x, points[i].y);
      ctx.stroke();
    }

    // stop the loop when the trail is gone
    running = points.length > 0;
    if (running) requestAnimationFrame(draw);
  }

  addEventListener('pointermove', function (e) {
    points.push({ x: e.clientX, y: e.clientY, t: performance.now() });
    if (!running) {
      running = true;
      requestAnimationFrame(draw);
    }
  }, { passive: true });
})();
