import type { SimScenario } from '@app/shared';

/** Small deterministic PRNG so a scene looks the same for the same heading. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10_000) / 10_000;
  };
}

/**
 * Draw a synthetic desert campsite as seen at `heading`. Used by the simulated camera in the
 * sim profile so the whole capture → verify flow can be exercised on a laptop. The mock
 * vision provider reads the scenario hint, not these pixels; the drawing is for humans.
 */
export function drawSimulatedScene(ctx: CanvasRenderingContext2D, w: number, h: number, heading: number, scenario: SimScenario, frameNo: number) {
  const rand = rng(Math.round(heading * 10) + frameNo * 7919);

  if (scenario === 'unusable') {
    // Sandstorm haze: bright enough to pass the dark-camera check, too washed out to judge.
    ctx.fillStyle = '#cdb794';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(160, 130, 90, 0.25)';
    ctx.fillRect(0, h * (0.55 + Math.sin((heading / 360) * Math.PI * 2) * 0.03), w, h);
    noise(ctx, w, h, rand, 0.08);
    label(ctx, w, h, heading);
    return;
  }
  if (scenario === 'not_campsite') {
    ctx.fillStyle = '#9aa0a6';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#c9ced3';
    for (let x = 0; x < w; x += 80) ctx.fillRect(x, 0, 40, h * 0.7);
    ctx.fillStyle = '#5f6368';
    ctx.fillRect(0, h * 0.7, w, h * 0.3);
    noise(ctx, w, h, rand, 0.05);
    label(ctx, w, h, heading);
    return;
  }

  // Sky
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.5);
  sky.addColorStop(0, '#7fb2e5');
  sky.addColorStop(1, '#f2d9b5');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h * 0.5);

  // Dune ridges that shift with heading so each frame differs.
  const phase = (heading / 360) * Math.PI * 2;
  const layers = ['#e2b47a', '#d9a466', '#cf9555'];
  layers.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) {
      const y = h * (0.42 + i * 0.07) + Math.sin(x / (120 + i * 40) + phase * (i + 1)) * (18 + i * 6);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  });

  // Ground with tyre tracks
  ctx.fillStyle = '#e8c18e';
  ctx.fillRect(0, h * 0.62, w, h * 0.38);
  ctx.strokeStyle = 'rgba(120, 80, 40, 0.25)';
  ctx.lineWidth = 6;
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.moveTo(w * (0.2 + i * 0.1), h);
    ctx.quadraticCurveTo(w * 0.5, h * 0.7, w * (0.9 - i * 0.1), h * 0.64);
    ctx.stroke();
  }

  // A fire pit in one direction, a tent in another.
  if (heading < 120) {
    ctx.fillStyle = '#4a3b2f';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.8, 50, 16, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (heading > 180 && heading < 300) {
    ctx.fillStyle = '#3d6b8c';
    ctx.beginPath();
    ctx.moveTo(w * 0.35, h * 0.72);
    ctx.lineTo(w * 0.5, h * 0.5);
    ctx.lineTo(w * 0.65, h * 0.72);
    ctx.closePath();
    ctx.fill();
  }

  // Litter
  const items = scenario === 'heavy_litter' ? 9 : scenario === 'light_litter' ? (heading < 90 ? 1 : 0) : 0;
  for (let i = 0; i < items; i++) {
    const x = w * (0.1 + rand() * 0.8);
    const y = h * (0.66 + rand() * 0.3);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rand() * Math.PI);
    if (i % 3 === 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 22, 14, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = i % 3 === 0 ? 'rgba(90,170,220,0.9)' : '#b22222';
      ctx.fillRect(-14, -5, 28, 10);
      ctx.fillStyle = '#fff';
      ctx.fillRect(14, -3, 5, 6);
    }
    ctx.restore();
  }

  noise(ctx, w, h, rand, 0.04);
  label(ctx, w, h, heading);
}

function noise(ctx: CanvasRenderingContext2D, w: number, h: number, rand: () => number, alpha: number) {
  // Sensor-like grain so encoded frames have realistic size and differ byte-for-byte.
  ctx.fillStyle = `rgba(0,0,0,${alpha})`;
  for (let i = 0; i < 2500; i++) ctx.fillRect(rand() * w, rand() * h, 2, 2);
  ctx.fillStyle = `rgba(255,255,255,${alpha})`;
  for (let i = 0; i < 2500; i++) ctx.fillRect(rand() * w, rand() * h, 2, 2);
}

function label(ctx: CanvasRenderingContext2D, w: number, h: number, heading: number) {
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(8, h - 30, 210, 22);
  ctx.fillStyle = '#fff';
  ctx.font = '14px system-ui, sans-serif';
  ctx.fillText(`SIMULATED · ${Math.round(heading)}° · ${new Date().toISOString().slice(11, 19)}`, 14, h - 14);
  void w;
}
