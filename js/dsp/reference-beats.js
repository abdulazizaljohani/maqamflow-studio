/**
 * MaqamFlow Studio — 100%-Owned Procedural Khaleeji & Arabic Reference Rhythm Engine
 * Synthesizes authentic multi-stem percussion beds (Duff, Tar, Mirwas, Tabl, Claps/Safeef)
 * with sample-accurate Dum positions, bar maps, and bit-exact mono reference x[n] for FDKF bleed cancellation.
 * Zero third-party copyrighted samples (100% IP owned).
 */

import { createRng } from './fft.js';

export const RHYTHM_STYLES = {
  samri: {
    id: 'samri',
    nameAr: 'سامري خليجي (3/4)',
    nameEn: 'Khaleeji Samri 3/4',
    defaultBpm: 92,
    beatsPerBar: 3,
    subdivisions: 4, // 16th-note grid per beat => 12 steps/bar
    targetLufs: -10.5,
    delaySubdivision: 0.75,
    reverbMix: 0.24,
    description: 'ضربات طار ومراويس مع صفيق متأرجح وفسحة غنائية رحبة',
    // Step notation: D=Dum, d=soft Dum, T=Tek, C=Clap(صفيق), m=Mirwas
    pattern: [
      { step: 0, type: 'D', vel: 1.0 },
      { step: 2, type: 'm', vel: 0.45 },
      { step: 4, type: 'T', vel: 0.75 },
      { step: 4, type: 'C', vel: 0.8 },
      { step: 6, type: 'd', vel: 0.65 },
      { step: 8, type: 'T', vel: 0.65 },
      { step: 8, type: 'C', vel: 0.7 },
      { step: 10, type: 'm', vel: 0.55 },
    ],
  },
  sheila_mashoub: {
    id: 'sheila_mashoub',
    nameAr: 'شيلة مسحوب (4/4)',
    nameEn: 'Sheila Mas\'houb',
    defaultBpm: 88,
    beatsPerBar: 4,
    subdivisions: 4,
    targetLufs: -10.5,
    delaySubdivision: 0.5,
    reverbMix: 0.30,
    description: 'إيقاع شيلات رصين بدف عميق وصفيق مزدوج وإيقافات درامية',
    pattern: [
      { step: 0, type: 'D', vel: 1.0 },
      { step: 3, type: 'd', vel: 0.55 },
      { step: 4, type: 'T', vel: 0.82 },
      { step: 4, type: 'C', vel: 0.85 },
      { step: 6, type: 'm', vel: 0.48 },
      { step: 8, type: 'D', vel: 0.92 },
      { step: 10, type: 'd', vel: 0.6 },
      { step: 12, type: 'T', vel: 0.85 },
      { step: 12, type: 'C', vel: 0.9 },
      { step: 14, type: 'm', vel: 0.58 },
    ],
  },
  khabayti: {
    id: 'khabayti',
    nameAr: 'خبيتي حجازي/خليجي (4/4)',
    nameEn: 'Khabayti Groove',
    defaultBpm: 108,
    beatsPerBar: 4,
    subdivisions: 4,
    targetLufs: -10.5,
    delaySubdivision: 0.5,
    reverbMix: 0.20,
    description: 'إيقاع حركي متسارع بمراويس حيوية وتقطيع خليجي أصيل',
    pattern: [
      { step: 0, type: 'D', vel: 1.0 },
      { step: 2, type: 'm', vel: 0.62 },
      { step: 3, type: 'T', vel: 0.58 },
      { step: 4, type: 'D', vel: 0.85 },
      { step: 6, type: 'C', vel: 0.88 },
      { step: 8, type: 'd', vel: 0.72 },
      { step: 10, type: 'T', vel: 0.82 },
      { step: 11, type: 'm', vel: 0.56 },
      { step: 12, type: 'D', vel: 0.95 },
      { step: 14, type: 'C', vel: 0.85 },
      { step: 15, type: 'm', vel: 0.52 },
    ],
  },
  ardah: {
    id: 'ardah',
    nameAr: 'عرضة نجدية (4/4)',
    nameEn: 'Najdi Ardah',
    defaultBpm: 84,
    beatsPerBar: 4,
    subdivisions: 4,
    targetLufs: -10.5,
    delaySubdivision: 1.0,
    reverbMix: 0.32,
    description: 'طبول عرضة مهيبة بطبقة تثقيل عميقة وردود تخمير متزنة',
    pattern: [
      { step: 0, type: 'D', vel: 1.05 },
      { step: 4, type: 'd', vel: 0.78 },
      { step: 6, type: 'm', vel: 0.55 },
      { step: 8, type: 'D', vel: 1.0 },
      { step: 10, type: 'T', vel: 0.78 },
      { step: 12, type: 'C', vel: 0.92 },
      { step: 14, type: 'T', vel: 0.62 },
    ],
  },
  inshad: {
    id: 'inshad',
    nameAr: 'إنشاد روحاني / موّال (4/4)',
    nameEn: 'Inshad / Spiritual Duff',
    defaultBpm: 74,
    beatsPerBar: 4,
    subdivisions: 4,
    targetLufs: -13.0,
    delaySubdivision: 1.0,
    reverbMix: 0.38,
    description: 'دفّ دافئ وهادئ يبرز خشوع الأداء ويحافظ على ديناميكية البث',
    pattern: [
      { step: 0, type: 'D', vel: 0.88 },
      { step: 6, type: 'd', vel: 0.45 },
      { step: 8, type: 'T', vel: 0.50 },
      { step: 12, type: 'd', vel: 0.52 },
    ],
  },
};

function addSample(L, R, idx, val, pan = 0) {
  if (idx < 0 || idx >= L.length) return;
  const angle = ((pan + 1) * Math.PI) / 4;
  L[idx] += val * Math.cos(angle);
  R[idx] += val * Math.sin(angle);
}

/** Deep frame-drum Dum (Duff / Tar / Tabl) */
function synthDum(L, R, startIdx, sr, vel, rng, isHeavy = false) {
  const dur = Math.round(sr * (isHeavy ? 0.46 : 0.36));
  const fStart = isHeavy ? 112 : 128;
  const fEnd = isHeavy ? 52 : 62;
  let phase = 0;
  let lp = 0;
  for (let i = 0; i < dur; i++) {
    const t = i / sr;
    const freq = fEnd + (fStart - fEnd) * Math.exp(-t * 28);
    phase += (2 * Math.PI * freq) / sr;
    const body = Math.sin(phase) * Math.exp(-t * (isHeavy ? 6.8 : 9.2));
    const overtone = Math.sin(phase * 1.62) * 0.22 * Math.exp(-t * 18);
    const slapNoise = (rng() * 2 - 1);
    lp += 0.14 * (slapNoise - lp);
    const skin = lp * Math.exp(-t * 52) * 0.5;
    const out = (body + overtone + skin) * vel * 0.72;
    addSample(L, R, startIdx + i, out, 0);
  }
}

/** Crisp rim Tek */
function synthTek(L, R, startIdx, sr, vel, rng, pan = 0.25) {
  const dur = Math.round(sr * 0.11);
  let phase = 0;
  let bp = 0;
  let prev = 0;
  for (let i = 0; i < dur; i++) {
    const t = i / sr;
    const freq = 420 + 280 * Math.exp(-t * 85);
    phase += (2 * Math.PI * freq) / sr;
    const ring = (Math.sin(phase) * 0.55 + Math.sin(phase * 2.38) * 0.3) * Math.exp(-t * 36);
    const n = rng() * 2 - 1;
    const hp = n - prev;
    prev = n;
    bp += 0.42 * (hp - bp);
    const transient = bp * Math.exp(-t * 95) * 0.9;
    addSample(L, R, startIdx + i, (ring + transient) * vel * 0.36, pan);
  }
}

/** Mirwas double-headed hand accent */
function synthMirwas(L, R, startIdx, sr, vel, rng, pan = -0.3) {
  const dur = Math.round(sr * 0.085);
  let phase = 0;
  for (let i = 0; i < dur; i++) {
    const t = i / sr;
    const freq = 275 + 140 * Math.exp(-t * 90);
    phase += (2 * Math.PI * freq) / sr;
    const hit = (Math.sin(phase) * 0.65 + (rng() * 2 - 1) * 0.32 * Math.exp(-t * 75)) * Math.exp(-t * 42);
    addSample(L, R, startIdx + i, hit * vel * 0.34, pan);
  }
}

/** Layered Khaleeji hand-claps (صفيق) */
function synthSafeef(L, R, startIdx, sr, vel, rng) {
  const offsets = [0, 0.008, 0.017, 0.025];
  const pans = [-0.45, -0.15, 0.2, 0.48];
  const dur = Math.round(sr * 0.14);
  for (let k = 0; k < offsets.length; k++) {
    const off = Math.round(offsets[k] * sr);
    let lp1 = 0;
    let lp2 = 0;
    for (let i = 0; i < dur; i++) {
      const t = i / sr;
      const n = rng() * 2 - 1;
      lp1 += 0.38 * (n - lp1);
      lp2 += 0.12 * (lp1 - lp2);
      const bp = lp1 - lp2;
      const env = Math.exp(-t * 48) * (i < 40 ? i / 40 : 1);
      addSample(L, R, startIdx + off + i, bp * env * vel * 0.22, pans[k]);
    }
  }
}

/**
 * Generates high-frequency acoustic Count-In click signature (for sub-sample GCC-PHAT lock).
 * 4 crisp ticks preceding Bar 1.
 */
export function generateCountInBuffer(sampleRate = 48000, bpm = 92) {
  const beatSamples = Math.round((60 / bpm) * sampleRate);
  const totalSamples = beatSamples * 4;
  const mono = new Float32Array(totalSamples);
  for (let b = 0; b < 4; b++) {
    const start = b * beatSamples;
    const f = b === 0 ? 3150 : 2350;
    const dur = Math.round(sampleRate * 0.032);
    for (let i = 0; i < dur && start + i < totalSamples; i++) {
      const t = i / sampleRate;
      const env = Math.exp(-t * 145) * (i < 16 ? i / 16 : 1);
      mono[start + i] = (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * (f * 1.51) * t)) * env * 0.55;
    }
  }
  return { mono, beatSamples, totalSamples };
}

/**
 * Builds the complete sample-accurate Reference Beat & Beat Grid map.
 */
export function renderReferenceBeat({ styleId = 'samri', bpm = null, durationSec = 14, sampleRate = 48000 }) {
  const style = RHYTHM_STYLES[styleId] || RHYTHM_STYLES.samri;
  const refBpm = bpm || style.defaultBpm;
  const totalSamples = Math.round(durationSec * sampleRate);

  const lowL = new Float32Array(totalSamples);
  const lowR = new Float32Array(totalSamples);
  const highL = new Float32Array(totalSamples);
  const highR = new Float32Array(totalSamples);

  const secPerBeat = 60 / refBpm;
  const secPerStep = secPerBeat / style.subdivisions;
  const stepsPerBar = style.beatsPerBar * style.subdivisions;
  const rng = createRng(styleId.length * 9176 + Math.round(refBpm * 13));

  const bars = [];
  const dumPositions = [];
  const beatPositions = [];

  const totalSteps = Math.ceil(durationSec / secPerStep);
  const numBars = Math.ceil(totalSteps / stepsPerBar);

  for (let barIdx = 0; barIdx < numBars; barIdx++) {
    const barStartSample = Math.round(barIdx * stepsPerBar * secPerStep * sampleRate);
    const barEndSample = Math.min(totalSamples, Math.round((barIdx + 1) * stepsPerBar * secPerStep * sampleRate));
    if (barStartSample >= totalSamples) break;

    const barDums = [];
    for (let b = 0; b < style.beatsPerBar; b++) {
      const bSample = Math.round((barIdx * style.beatsPerBar + b) * secPerBeat * sampleRate);
      if (bSample < totalSamples) beatPositions.push(bSample);
    }

    for (const ev of style.pattern) {
      // Subtle humanize jitter (+/- 3 ms) kept deterministic so ref x[n] is bit-identical
      const swing = (ev.step % 2 === 1 && styleId === 'samri') ? 0.012 : 0;
      const samplePos = Math.round((barIdx * stepsPerBar + ev.step) * secPerStep * sampleRate + swing * sampleRate);
      if (samplePos >= totalSamples) continue;

      const microVel = ev.vel * (0.94 + rng() * 0.12);
      if (ev.type === 'D') {
        synthDum(lowL, lowR, samplePos, sampleRate, microVel, rng, styleId === 'ardah');
        barDums.push(samplePos);
        dumPositions.push(samplePos);
      } else if (ev.type === 'd') {
        synthDum(lowL, lowR, samplePos, sampleRate, microVel * 0.72, rng, false);
      } else if (ev.type === 'T') {
        synthTek(highL, highR, samplePos, sampleRate, microVel, rng, (barIdx % 2 === 0 ? 0.25 : -0.25));
      } else if (ev.type === 'm') {
        synthMirwas(highL, highR, samplePos, sampleRate, microVel, rng, -0.32);
      } else if (ev.type === 'C') {
        synthSafeef(highL, highR, samplePos, sampleRate, microVel, rng);
      }
    }

    bars.push({
      index: barIdx,
      startSample: barStartSample,
      endSample: barEndSample,
      startSec: barStartSample / sampleRate,
      endSec: barEndSample / sampleRate,
      dumPositions: barDums.length ? barDums : [barStartSample],
    });
  }

  // Combine stereo + bit-exact mono reference x[n]
  const refL = new Float32Array(totalSamples);
  const refR = new Float32Array(totalSamples);
  const refMono = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    refL[i] = lowL[i] + highL[i];
    refR[i] = lowR[i] + highR[i];
    refMono[i] = 0.5 * (refL[i] + refR[i]);
  }

  return {
    style,
    bpm: refBpm,
    sampleRate,
    durationSec,
    totalSamples,
    beatGrid: { bars, dumPositions, beatPositions, secPerBeat, beatsPerBar: style.beatsPerBar },
    stems: {
      rhythmLow: { L: lowL, R: lowR },
      rhythmHigh: { L: highL, R: highR },
    },
    stereo: { L: refL, R: refR },
    mono: refMono,
  };
}
