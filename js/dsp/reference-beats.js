/**
 * MaqamFlow Studio — 100%-Owned Procedural Khaleeji & Arabic Reference Rhythm Engine
 * Powered by ALL 40 distinct multi-stem kits (RHYTHM_KITS_40): Samri 3/4, Samri 4/4,
 * Sheila & Mas'houb, Khabayti, Najdi Ardah, and Inshad & Spiritual.
 * Generates bit-exact mono reference x[n] + rhythmLow + rhythmHigh + sample-accurate Dum grid.
 */

import { createRng } from './fft.js';
import { RHYTHM_KITS_40, RHYTHM_KITS_BY_ID } from './rhythm-kits-40.js';

export { RHYTHM_KITS_40, RHYTHM_KITS_BY_ID };
export const RHYTHM_STYLES = RHYTHM_KITS_BY_ID;

function addSample(L, R, idx, val, pan = 0) {
  if (idx < 0 || idx >= L.length) return;
  const angle = ((pan + 1) * Math.PI) / 4;
  L[idx] += val * Math.cos(angle);
  R[idx] += val * Math.sin(angle);
}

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
    const slapNoise = rng() * 2 - 1;
    lp += 0.14 * (slapNoise - lp);
    const skin = lp * Math.exp(-t * 52) * 0.5;
    addSample(L, R, startIdx + i, (body + overtone + skin) * vel * 0.72, 0);
  }
}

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
    addSample(L, R, startIdx + i, (ring + bp * Math.exp(-t * 95) * 0.9) * vel * 0.36, pan);
  }
}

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
      const env = Math.exp(-t * 48) * (i < 40 ? i / 40 : 1);
      addSample(L, R, startIdx + off + i, (lp1 - lp2) * env * vel * 0.22, pans[k]);
    }
  }
}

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
      mono[start + i] = (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * f * 1.51 * t)) * env * 0.55;
    }
  }
  return { mono, beatSamples, totalSamples };
}

export function renderReferenceBeat({ styleId = 'samri', bpm = null, durationSec = 14, sampleRate = 48000 }) {
  const style = RHYTHM_KITS_BY_ID[styleId] || RHYTHM_KITS_BY_ID.samri;
  const refBpm = bpm || style.defaultBpm;
  const totalSamples = Math.round(durationSec * sampleRate);

  const lowL = new Float32Array(totalSamples);
  const lowR = new Float32Array(totalSamples);
  const highL = new Float32Array(totalSamples);
  const highR = new Float32Array(totalSamples);

  const secPerBeat = 60 / refBpm;
  const secPerStep = secPerBeat / style.subdivisions;
  const stepsPerBar = style.beatsPerBar * style.subdivisions;
  const rng = createRng(style.id.length * 9176 + Math.round(refBpm * 13) + style.pattern.length * 31);

  const bars = [];
  const dumPositions = [];
  const beatPositions = [];

  const totalSteps = Math.ceil(durationSec / secPerStep);
  const numBars = Math.ceil(totalSteps / stepsPerBar);
  const isHeavyKit = style.family === 'عرضة نجدية' || style.id.includes('heavy') || style.id.includes('fakhr');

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
      const swing = ev.step % 2 === 1 ? style.swing || 0 : 0;
      const samplePos = Math.round((barIdx * stepsPerBar + ev.step) * secPerStep * sampleRate + swing * sampleRate);
      if (samplePos >= totalSamples) continue;

      const microVel = ev.vel * (0.94 + rng() * 0.12);
      if (ev.type === 'D') {
        synthDum(lowL, lowR, samplePos, sampleRate, microVel, rng, isHeavyKit);
        barDums.push(samplePos);
        dumPositions.push(samplePos);
      } else if (ev.type === 'd') {
        synthDum(lowL, lowR, samplePos, sampleRate, microVel * 0.72, rng, false);
      } else if (ev.type === 'T') {
        synthTek(highL, highR, samplePos, sampleRate, microVel, rng, barIdx % 2 === 0 ? 0.25 : -0.25);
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
