/**
 * MaqamFlow Studio — Interactive Research Benchmark Charts (Exact Data from Gemini Share Report)
 * Chart 1: Paths 1-5 Delivery Time (s) & Monthly Cost at 100k songs ($)
 * Chart 2: 12-Stage Post-Stop Critical-Path Latency Budget (1,478 ms vs 2,928 ms)
 * Chart 3: Western 12-TET Flattening (-47.0c error on Bayati Sikah!) vs MaqamFlow (0.0c)
 */

const C = {
  bg: '#111318',
  grid: '#222630',
  text: '#f2efe9',
  muted: '#989388',
  gold: '#d89b3c',
  emerald: '#2db982',
  coral: '#e05a47',
  slate: '#5b6476',
};

function setup(cv) {
  const r = cv.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(260, Math.round(r.width));
  const h = Math.max(180, Number(cv.getAttribute('height')) || 220);
  if (cv.width !== w * dpr || cv.height !== h * dpr) {
    cv.width = w * dpr;
    cv.height = h * dpr;
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);
  return { ctx, w, h };
}

export function drawComparisonChart(canvas) {
  const { ctx, w, h } = setup(canvas);
  const items = [
    { label: 'المسار 1 (RoEx+Audo)', sec: 180.0, cost: '$215k', col: C.coral },
    { label: 'المسار 3 (Suno+LALAL)', sec: 120.0, cost: '$268k', col: C.coral },
    { label: 'المسار 4 (Batch AI)', sec: 12.0, cost: '$2,500', col: C.slate },
    { label: 'المسار 5-ب (الفائز)', sec: 2.93, cost: '$949', col: C.gold },
    { label: 'المسار 5-أ (القياسي)', sec: 1.48, cost: '$532', col: C.emerald },
  ];

  const padL = 160, padR = 95, topY = 26, rowH = (h - 46) / items.length;
  ctx.font = '11px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillStyle = C.muted;
  ctx.textAlign = 'right';
  ctx.fillText('زمن التسليم بعد الإيقاف (ثانية) / التكلفة الشهرية لـ 100 ألف أغنية', w - 12, 16);

  const maxSec = 180;
  items.forEach((it, i) => {
    const y = topY + i * rowH;
    const bh = Math.min(20, rowH * 0.56);
    const cy = y + (rowH - bh) / 2;

    ctx.fillStyle = C.text;
    ctx.textAlign = 'right';
    ctx.font = '11px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(it.label, padL - 10, cy + bh / 2 + 4);

    const trackW = w - padL - padR;
    ctx.fillStyle = '#1b1f27';
    ctx.fillRect(padL, cy, trackW, bh);

    // Log-ish scaled bar so 1.48s and 2.93s remain crisp next to 180s
    const frac = Math.log10(1 + it.sec) / Math.log10(1 + maxSec);
    ctx.fillStyle = it.col;
    ctx.fillRect(padL, cy, Math.max(4, trackW * frac), bh);

    ctx.fillStyle = it.col;
    ctx.textAlign = 'left';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillText(`${it.sec}s · ${it.cost}`, padL + trackW + 8, cy + bh / 2 + 4);
  });
}

export function drawLatencyWaterfall(canvas) {
  const { ctx, w, h } = setup(canvas);
  const stages = [
    ['1. WebTransport Tail', 65, C.slate],
    ['2. GCC-PHAT Verify', 18, C.slate],
    ['3. FDKF Tail (2s)', 22, C.emerald],
    ['4. RoFormer FP16 (4s)', 95, C.emerald],
    ['5. FCPE + Viterbi', 28, C.emerald],
    ['6. Signalsmith (180s)', 140, C.gold],
    ['7. Symbolic Solver', 85, C.gold],
    ['8/9. libsfizz || Stems', 420, C.gold],
    ['10. ONNX DMC (148)', 35, C.emerald],
    ['11. Faust SIMD + R128', 380, C.emerald],
    ['12. FLAC/AAC + CDN', 190, C.slate],
  ];

  const padL = 152, padR = 54, topY = 22, rowH = (h - 32) / stages.length;
  ctx.font = '11px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.muted;
  ctx.textAlign = 'left';
  ctx.fillText('Path 5-a Critical Path = 1,478 ms  |  Path 5-b (+H100 LoRA) = 2,928 ms', 10, 14);

  const total = 1478;
  let cursor = 0;
  stages.forEach(([name, ms, col], i) => {
    const y = topY + i * rowH;
    const bh = Math.max(8, rowH * 0.62);
    const barTrack = w - padL - padR;

    ctx.fillStyle = C.text;
    ctx.textAlign = 'right';
    ctx.font = '10.5px "IBM Plex Mono", monospace';
    ctx.fillText(name, padL - 8, y + bh / 2 + 4);

    ctx.fillStyle = '#1b1f27';
    ctx.fillRect(padL, y + 1, barTrack, bh);

    const x = padL + (cursor / total) * barTrack;
    const bw = Math.max(3, (ms / total) * barTrack);
    ctx.fillStyle = col;
    ctx.fillRect(x, y + 1, bw, bh);

    ctx.fillStyle = C.muted;
    ctx.textAlign = 'left';
    ctx.fillText(`${ms}ms`, padL + barTrack + 6, y + bh / 2 + 4);
    cursor += ms;
  });
}

export function drawTetComparisonChart(canvas) {
  const { ctx, w, h } = setup(canvas);
  const degrees = [
    { name: 'القرار D', maqam: 0, tet: 0 },
    { name: 'السيكاه E½b', maqam: 145, tet: 100 }, // -47c error at D3+2c!
    { name: 'الجهاركاه F', maqam: 300, tet: 300 },
    { name: 'النوى G', maqam: 500, tet: 500 },
    { name: 'الحسيني A', maqam: 700, tet: 700 },
    { name: 'العجم Bb', maqam: 800, tet: 800 },
    { name: 'الكردان C', maqam: 1000, tet: 1000 },
  ];

  const padL = 36, padR = 20, topY = 30, botY = h - 38;
  const chartW = w - padL - padR;
  const colW = chartW / degrees.length;

  ctx.font = '11px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillStyle = C.muted;
  ctx.textAlign = 'right';
  ctx.fillText('خطأ الأوتوتيون الغربي (12-TET): -47 سنت على السيكاه  |  مقام فلو: 0.0 سنت', w - 12, 16);

  degrees.forEach((d, i) => {
    const cx = padL + colW * (i + 0.5);
    const err = d.tet - d.maqam; // -45..-47c on Sikah!
    ctx.fillStyle = err !== 0 ? C.coral : C.emerald;
    const barH = err !== 0 ? (botY - topY) * 0.72 : 10;
    ctx.fillRect(cx - 14, botY - barH, 28, barH);

    ctx.fillStyle = err !== 0 ? C.coral : C.emerald;
    ctx.textAlign = 'center';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillText(err !== 0 ? '\u200e-47¢' : '0¢', cx, botY - barH - 6);

    ctx.fillStyle = C.muted;
    ctx.font = '10px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(d.name, cx, h - 12);
  });
}
