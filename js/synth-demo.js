/**
 * MaqamFlow Studio — Built-in Realistic Arabic Vocal Test Take Generator
 * Generates a realistic synthetic Arabic/Khaleeji vocal performance (Bayati / Hijaz / Rast)
 * with intentional pitch drift (+26 cents), 5.6 Hz vibrato, rapid 'Urab grace ornaments,
 * phrase breath pauses (to trigger Qanun/Nay Lazzma fills), room noise, AND optional
 * speaker bleed of the exact Reference Beat — enabling instant zero-mic verification!
 */

import { MAQAM_BY_ID, F_REF } from './dsp/maqam-pitch.js';
import { createRng } from './dsp/fft.js';

const PHRASES = {
  bayati: [
    // [degree, startBeat, durBeats, hasUrab]
    [0, 1.0, 1.4, false],
    [1, 2.5, 1.2, true],   // E1/2b quarter-tone Sikah!
    [2, 3.8, 1.2, false],
    [3, 5.1, 1.8, true],   // Gammaz (4th)
    // Pause ~2.2 beats for Lazzma!
    [3, 9.2, 1.0, false],
    [2, 10.3, 1.1, true],
    [1, 11.5, 1.3, true],
    [0, 12.9, 2.2, false], // Qarar cadence
  ],
  hijaz: [
    [0, 1.0, 1.2, false],
    [1, 2.3, 1.0, true],
    [2, 3.4, 1.8, true],   // Augmented 2nd characteristic leap!
    [3, 5.3, 1.6, false],
    // Pause for Lazzma
    [4, 9.2, 1.1, false],
    [3, 10.4, 1.0, true],
    [2, 11.5, 1.2, false],
    [1, 12.8, 0.9, true],
    [0, 13.8, 1.8, false],
  ],
  rast: [
    [0, 1.0, 1.3, false],
    [1, 2.4, 1.1, false],
    [2, 3.6, 1.6, true],   // Quarter-tone neutral 3rd
    [3, 5.3, 1.5, false],
    // Pause for Lazzma
    [4, 9.2, 1.5, true],   // Gammaz 5th
    [3, 10.8, 1.1, false],
    [2, 12.0, 1.2, true],
    [1, 13.3, 0.9, false],
    [0, 14.3, 1.7, false],
  ],
};

function vowelResonanceFilter(x, state, sr, f1, f2) {
  // Two gentle parallel formant resonators simulating Arabic "آه / يا" vowel timbre
  const w1 = (2 * Math.PI * f1) / sr;
  const w2 = (2 * Math.PI * f2) / sr;
  const r1 = 0.962;
  const r2 = 0.955;

  const y1 = x + 2 * r1 * Math.cos(w1) * state.a1 - r1 * r1 * state.a2;
  state.a2 = state.a1;
  state.a1 = y1;

  const y2 = x + 2 * r2 * Math.cos(w2) * state.b1 - r2 * r2 * state.b2;
  state.b2 = state.b1;
  state.b1 = y2;

  return y1 * 0.045 + y2 * 0.025;
}

export function generateDemoVocalTake({
  refBeat,
  maqamId = 'bayati',
  tonicNoteOffsetCents = 200, // D3 default
  driftCents = 24,
  addBleed = true,
  bleedLevel = 0.28,
  bleedLagMs = 46,
  roomNoiseLevel = 0.008,
}) {
  const sr = refBeat.sampleRate;
  const bpm = refBeat.bpm;
  const secPerBeat = 60 / bpm;
  const n = refBeat.totalSamples;
  const maqam = MAQAM_BY_ID[maqamId] || MAQAM_BY_ID.bayati;
  const phrase = PHRASES[maqamId] || PHRASES.bayati;
  const rng = createRng(5521 + maqamId.length * 73);

  const dryVocal = new Float32Array(n);
  const fState = { a1: 0, a2: 0, b1: 0, b2: 0 };
  let phase = 0;

  for (let pIdx = 0; pIdx < phrase.length; pIdx++) {
    const [deg, startBeat, durBeats, hasUrab] = phrase[pIdx];
    const sStart = Math.round(startBeat * secPerBeat * sr);
    const sDur = Math.round(durBeats * secPerBeat * sr);
    const degCents = maqam.degrees[deg % maqam.degrees.length];
    const targetHz = F_REF * Math.pow(2, (tonicNoteOffsetCents + degCents) / 1200);

    // Deliberate subtle human drift so 'Urab-Safe corrector visibly improves tuning!
    const noteDrift = (pIdx % 2 === 0 ? driftCents : -driftCents * 0.85);
    const f1 = pIdx % 2 === 0 ? 680 : 510;
    const f2 = pIdx % 2 === 0 ? 1180 : 1480;

    for (let i = 0; i < sDur && sStart + i < n; i++) {
      const t = i / sr;
      const norm = i / Math.max(1, sDur);

      // Natural 5.6 Hz vibrato kicking in after attack
      const vibCents = norm > 0.22 ? 14 * Math.sin(2 * Math.PI * 5.6 * t) * Math.min(1, (norm - 0.22) * 3) : 0;

      // Rapid Arabic 'Urab grace ornament (flick up +125 cents and back in 95 ms!)
      let urabCents = 0;
      if (hasUrab && t > 0.14 && t < 0.26) {
        const u = (t - 0.14) / 0.12;
        urabCents = 135 * Math.sin(Math.PI * u);
      }

      const instHz = targetHz * Math.pow(2, (noteDrift + vibCents + urabCents) / 1200);
      phase += (2 * Math.PI * instHz) / sr;

      // Rich sawtooth-like glottal pulse train (rich harmonics like human singing)
      let glottal = 0;
      for (let h = 1; h <= 7; h++) {
        glottal += (Math.sin(phase * h) / Math.pow(h, 0.92)) * 0.45;
      }
      // Subtle breath + Arabic sibilant touch at start
      const breath = (rng() * 2 - 1) * (norm < 0.08 ? 0.12 : 0.025);
      const shaped = vowelResonanceFilter(glottal + breath, fState, sr, f1, f2);

      const att = Math.min(1, t / 0.055);
      const rel = norm > 0.86 ? (1 - norm) / 0.14 : 1;
      dryVocal[sStart + i] += shaped * att * rel * 0.62;
    }
  }

  // Simulate realistic phone mic signal y[n] = vocal + room-filtered speaker bleed + noise
  const micPcm = new Float32Array(n);
  const lagSamples = Math.round((bleedLagMs / 1000) * sr);
  let roomLp = 0;
  for (let i = 0; i < n; i++) {
    let bleed = 0;
    if (addBleed && i >= lagSamples) {
      const refSample = refBeat.mono[i - lagSamples];
      // Simulate tiny phone speaker room impulse response (slight lowpass + early echo)
      roomLp += 0.36 * (refSample - roomLp);
      const echo = i >= lagSamples + 320 ? refBeat.mono[i - lagSamples - 320] * 0.18 : 0;
      bleed = (roomLp * 0.88 + echo) * bleedLevel;
    }
    const noise = (rng() * 2 - 1) * roomNoiseLevel;
    micPcm[i] = dryVocal[i] + bleed + noise;
  }

  return {
    micPcm,
    dryVocal,
    meta: {
      maqamId,
      tonicNoteOffsetCents,
      driftCents,
      addBleed,
      bleedLagMs,
      sampleRate: sr,
    },
  };
}
