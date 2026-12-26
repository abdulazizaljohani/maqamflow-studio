/**
 * MaqamFlow Studio — High-DPI Studio Canvas Visualizers
 * 1) Dual Waveform & GCC-PHAT Sync Scope (Raw vs Clean + Reference Dum Markers)
 * 2) 240-Bin Circular Maqam KDE Ring (Quarter-Tone Markers, Floating Tonic Needle)
 * 3) 'Urab-Safe Pitch Trajectory (Raw f0 vs Corrected + Protected Ornament Zones)
 * 4) 4-Band Spectral Unmasking Telemetry Bars (950 / 1650 / 2500 / 3400 Hz)
 */

const COLORS = {
  bg: '#111318',
  ringTrack: '#222630',
  gold: '#d89b3c',
  goldBright: '#f0be67',
  goldSoft: 'rgba(216, 155, 60, 0.22)',
  emerald: '#2db982',
  emeraldSoft: 'rgba(45, 185, 130, 0.20)',
  coral: '#e05a47',
  muted: '#8f8b80',
  text: '#f2efe9',
  rawWave: 'rgba(154, 150, 140, 0.45)',
};

function setupCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(240, Math.round(rect.width));
  const h = Math.max(120, Math.round(rect.height));
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export function drawWaveformSync(canvas, { rawPcm, cleanPcm, dumPositions = [], totalSamples = 1, playheadFrac = 0 }) {
  const { ctx, w, h } = setupCanvas(canvas);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  const mid = h / 2;

  // Subtle center line
  ctx.strokeStyle = '#252a34';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(w, mid);
  ctx.stroke();

  // Reference Dum beat markers
  ctx.strokeStyle = 'rgba(216, 155, 60, 0.22)';
  ctx.lineWidth = 1;
  for (let i = 0; i < dumPositions.length; i++) {
    const x = (dumPositions[i] / Math.max(1, totalSamples)) * w;
    ctx.beginPath();
    ctx.moveTo(x, 6);
    ctx.lineTo(x, h - 6);
    ctx.stroke();
  }

  let dispPeak = 0.05;
  for (const p of [rawPcm, cleanPcm]) {
    if (!p) continue;
    const stride = Math.max(1, Math.floor(p.length / 4000));
    for (let i = 0; i < p.length; i += stride) {
      const a = Math.abs(p[i]);
      if (a > dispPeak) dispPeak = a;
    }
  }
  const yScale = (mid * 0.82) / dispPeak;

  const drawWave = (pcm, color, alpha = 1) => {
    if (!pcm || !pcm.length) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.15;
    const step = Math.max(1, Math.floor(pcm.length / w));
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const start = Math.floor((x / w) * pcm.length);
      let min = 1, max = -1;
      for (let i = 0; i < step && start + i < pcm.length; i++) {
        const s = pcm[start + i];
        if (s < min) min = s;
        if (s > max) max = s;
      }
      const y1 = Math.max(4, Math.min(h - 4, mid - max * yScale));
      const y2 = Math.max(4, Math.min(h - 4, mid - min * yScale));
      ctx.moveTo(x, y1);
      ctx.lineTo(x, Math.max(y1 + 0.6, y2));
    }
    ctx.stroke();
    ctx.restore();
  };

  drawWave(rawPcm, COLORS.rawWave, 0.85);
  drawWave(cleanPcm, COLORS.emerald, 0.92);

  // Active playhead
  if (playheadFrac > 0 && playheadFrac <= 1) {
    const px = playheadFrac * w;
    ctx.strokeStyle = COLORS.goldBright;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }
}

export function drawMaqamWheel(canvas, maqamResult) {
  const { ctx, w, h } = setupCanvas(canvas);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.min(w, h) * 0.36;

  // Base octave rings
  ctx.strokeStyle = COLORS.ringTrack;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#1b1f27';
  ctx.beginPath();
  ctx.arc(cx, cy, maxR * 0.62, 0, Math.PI * 2);
  ctx.stroke();

  // 12 semitone ticks (and 12 quarter-tone minor ticks)
  const noteLabels = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  ctx.font = '11px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2 - Math.PI / 2;
    const isSemi = i % 2 === 0;
    const r0 = maxR * (isSemi ? 0.95 : 0.97);
    const r1 = maxR * (isSemi ? 1.05 : 1.02);
    ctx.strokeStyle = isSemi ? '#444854' : '#2a2e38';
    ctx.lineWidth = isSemi ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.stroke();

    if (isSemi) {
      const rl = maxR * 1.19;
      ctx.fillStyle = COLORS.muted;
      ctx.fillText(noteLabels[i / 2], cx + Math.cos(angle) * rl, cy + Math.sin(angle) * rl);
    }
  }

  if (!maqamResult) return;

  const { hNorm, detected } = maqamResult;
  // Scale ring KDE bars
  let maxH = 0.01;
  for (let b = 0; b < hNorm.length; b++) if (hNorm[b] > maxH) maxH = hNorm[b];

  ctx.strokeStyle = COLORS.emerald;
  ctx.lineWidth = 2;
  for (let b = 0; b < hNorm.length; b++) {
    const mag = hNorm[b] / maxH;
    if (mag < 0.04) continue;
    const angle = (b / 240) * Math.PI * 2 - Math.PI / 2;
    const rInner = maxR * 0.62;
    const rOuter = rInner + mag * (maxR * 0.36);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * rInner, cy + Math.sin(angle) * rInner);
    ctx.lineTo(cx + Math.cos(angle) * rOuter, cy + Math.sin(angle) * rOuter);
    ctx.stroke();
  }

  // Detected scale degree rays
  for (let i = 0; i < detected.scaleCentsRing.length; i++) {
    const degC = detected.scaleCentsRing[i];
    const angle = (degC / 1200) * Math.PI * 2 - Math.PI / 2;
    const isTonic = i === 0;
    ctx.strokeStyle = isTonic ? COLORS.goldBright : COLORS.gold;
    ctx.lineWidth = isTonic ? 2.8 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * (maxR * 0.32), cy + Math.sin(angle) * (maxR * 0.32));
    ctx.lineTo(cx + Math.cos(angle) * (maxR * (isTonic ? 1.07 : 0.99)), cy + Math.sin(angle) * (maxR * (isTonic ? 1.07 : 0.99)));
    ctx.stroke();

    ctx.fillStyle = isTonic ? COLORS.goldBright : COLORS.gold;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR, isTonic ? 5 : 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Center Maqam Arabic readout
  ctx.fillStyle = COLORS.text;
  ctx.font = '600 18px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(detected.maqam.nameAr, cx, cy - 10);
  ctx.fillStyle = COLORS.goldBright;
  ctx.font = '12px "IBM Plex Mono", monospace';
  ctx.fillText(`${detected.tonicNote.pitchClass} · ${(detected.exactTonicCents % 1200).toFixed(0)}c`, cx, cy + 12);
}

export function drawPitchTrajectory(canvas, pitchData, shiftInfo) {
  const { ctx, w, h } = setupCanvas(canvas);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  if (!pitchData || !pitchData.f0Hz || !pitchData.f0Hz.length) return;
  const raw = pitchData.f0Hz;
  const corr = shiftInfo ? shiftInfo.correctedF0Hz : raw;
  const prot = shiftInfo ? shiftInfo.protectedFlags : null;
  const n = raw.length;

  let minMidi = 127, maxMidi = 0;
  for (let i = 0; i < n; i++) {
    if (raw[i] > 55) {
      const m = 69 + 12 * Math.log2(raw[i] / 440);
      if (m < minMidi) minMidi = m;
      if (m > maxMidi) maxMidi = m;
    }
  }
  if (maxMidi <= minMidi) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = '13px "IBM Plex Sans Arabic", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('لا توجد نغمات مجهورة بعد — اضغط تشغيل المثال أو ابدأ التسجيل', w / 2, h / 2);
    return;
  }
  minMidi = Math.floor(minMidi - 1.5);
  maxMidi = Math.ceil(maxMidi + 1.5);
  const span = Math.max(4, maxMidi - minMidi);

  const toY = (f0) => {
    const m = 69 + 12 * Math.log2(f0 / 440);
    return h - 18 - ((m - minMidi) / span) * (h - 32);
  };

  // Subtle horizontal semitone guide lines
  ctx.strokeStyle = '#1f232c';
  ctx.lineWidth = 1;
  for (let m = Math.ceil(minMidi); m <= Math.floor(maxMidi); m++) {
    const y = h - 18 - ((m - minMidi) / span) * (h - 32);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Highlight protected Arabic 'Urab ornament zones
  if (prot) {
    ctx.fillStyle = COLORS.goldSoft;
    for (let i = 0; i < n; i++) {
      if (prot[i]) {
        const x = (i / Math.max(1, n - 1)) * w;
        ctx.fillRect(x - 1, 8, Math.max(2.5, w / n + 1), h - 22);
      }
    }
  }

  const drawContour = (arr, color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    let penDown = false;
    for (let i = 0; i < n; i++) {
      if (arr[i] <= 55) {
        penDown = false;
        continue;
      }
      const x = (i / Math.max(1, n - 1)) * w;
      const y = toY(arr[i]);
      if (!penDown) {
        ctx.moveTo(x, y);
        penDown = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  };

  drawContour(raw, 'rgba(154, 150, 140, 0.7)', 1.6);
  drawContour(corr, COLORS.emerald, 2.2);

  // Legend
  ctx.font = '11px "IBM Plex Sans Arabic", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.muted;
  ctx.fillText('رمادي: الخام الأصلي   ·   أخضر: المصحح مقامياً   ·   مظلل ذهبي: عُرَب محمية', w - 12, h - 5);
}

export function drawUnmaskMeters(canvas, unmaskBands = []) {
  const { ctx, w, h } = setupCanvas(canvas);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  const bands = unmaskBands.length
    ? unmaskBands
    : [950, 1650, 2500, 3400].map((f) => ({ freqHz: f, avgCutDb: 0, peakCutDb: 0, maxAllowedCutDb: -3.2 }));

  const padX = 28;
  const colW = (w - padX * 2) / bands.length;
  const barW = Math.min(48, colW * 0.52);
  const topY = 20;
  const maxBarH = h - 52;

  ctx.textAlign = 'center';
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    const cx = padX + colW * (i + 0.5);

    ctx.fillStyle = '#1b1f27';
    ctx.fillRect(cx - barW / 2, topY, barW, maxBarH);

    // Peak cut hangs down from 0 dB top line (carving spectral pocket!)
    const peakFrac = Math.min(1, Math.abs(b.peakCutDb) / 4.5);
    const avgFrac = Math.min(1, Math.abs(b.avgCutDb) / 4.5);

    ctx.fillStyle = COLORS.goldSoft;
    ctx.fillRect(cx - barW / 2, topY, barW, maxBarH * peakFrac);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(cx - barW / 2, topY, barW, Math.max(2, maxBarH * avgFrac));

    ctx.fillStyle = COLORS.goldBright;
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillText(`${b.peakCutDb.toFixed(1)} dB`, cx, topY + maxBarH + 14);
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(`${b.freqHz} Hz`, cx, topY + maxBarH + 28);
  }
}
