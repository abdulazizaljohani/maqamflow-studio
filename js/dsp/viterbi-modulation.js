/**
 * MaqamFlow Studio — Viterbi Ajnas & Maqam Modulation Tracker (Phase 2 Spec)
 * Tracks intra-song modulations across segments (e.g., Bayati -> Hijaz on Ghammaz -> Bayati)
 * using dynamic programming over the 56-Maqam catalog anchored to the floating tonic.
 */

import { MAQAM_CATALOG_56 } from './maqam-catalog-56.js';
import { l2Normalize } from './fft.js';

const N_BINS = 240;
const F_REF = 130.81278;

function circularDist(a, b) {
  let d = ((a - b) % 1200 + 1200) % 1200;
  return d > 600 ? d - 1200 : d;
}

// Precompute ring templates centered at tonic = 0
const TPL_ZERO = MAQAM_CATALOG_56.map((m) => {
  const ring = new Float64Array(N_BINS);
  for (let b = 0; b < N_BINS; b++) {
    let s = 0;
    for (let j = 0; j < m.degrees.length; j++) {
      const d = circularDist(b * 5, m.degrees[j]);
      s += m.weights[j] * Math.exp(-(d * d) / (2 * 18 * 18));
    }
    ring[b] = s;
  }
  return { id: m.id, nameAr: m.nameAr, family: m.family, vec: l2Normalize(ring) };
});

/**
 * Runs Viterbi decoding across overlapping segment windows (default 2.4s)
 * anchored to the detected global floating tonic.
 */
export function trackAjnasModulations({
  pitchData,
  tonicCents,
  globalMaqamId,
  segmentSec = 2.4,
  stayBias = 0.22,
  sameFamilyBonus = 0.06,
}) {
  const { f0Hz, confidence, fsFrames } = pitchData;
  const segFrames = Math.max(40, Math.round(segmentSec * fsFrames));
  const numSegs = Math.max(1, Math.ceil(f0Hz.length / segFrames));
  const M = TPL_ZERO.length;
  const tonicShiftBin = Math.round(((tonicCents % 1200) + 1200) % 1200 / 5) % N_BINS;

  // Build emission matrix E[seg][m]
  const emissions = [];
  const segMeta = [];

  for (let s = 0; s < numSegs; s++) {
    const start = s * segFrames;
    const end = Math.min(f0Hz.length, start + segFrames);
    const localHist = new Float64Array(N_BINS);
    let voiced = 0;

    for (let t = start; t < end; t++) {
      if (f0Hz[t] <= 55 || confidence[t] < 0.5) continue;
      voiced++;
      const absC = ((1200 * Math.log2(f0Hz[t] / F_REF)) % 1200 + 1200) % 1200;
      const relC = ((absC - tonicCents) % 1200 + 1200) % 1200;
      const cb = Math.round(relC / 5) % N_BINS;
      for (let o = -6; o <= 6; o++) {
        const b = (cb + o + N_BINS) % N_BINS;
        const d = circularDist(b * 5, relC);
        localHist[b] += Math.exp(-(d * d) / 288) * confidence[t];
      }
    }

    const hNorm = l2Normalize(localHist);
    const row = new Float64Array(M);
    for (let m = 0; m < M; m++) {
      if (voiced < 12) {
        row[m] = TPL_ZERO[m].id === globalMaqamId ? 0.5 : 0;
        continue;
      }
      let dot = 0;
      const v = TPL_ZERO[m].vec;
      for (let b = 0; b < N_BINS; b++) dot += hNorm[b] * v[b];
      // Gentle anchor bias toward detected global Maqam to prevent jitter
      row[m] = dot + (TPL_ZERO[m].id === globalMaqamId ? 0.045 : 0);
    }
    emissions.push(row);
    segMeta.push({
      startSec: start / fsFrames,
      endSec: end / fsFrames,
      voicedFrames: voiced,
      tonicShiftBin,
    });
  }

  // Viterbi DP forward pass
  const dp = Array.from({ length: numSegs }, () => new Float64Array(M));
  const back = Array.from({ length: numSegs }, () => new Int16Array(M));
  for (let m = 0; m < M; m++) dp[0][m] = emissions[0][m];

  for (let s = 1; s < numSegs; s++) {
    for (let cur = 0; cur < M; cur++) {
      let bestScore = -Infinity;
      let bestPrev = 0;
      const curFam = TPL_ZERO[cur].family;
      for (let prev = 0; prev < M; prev++) {
        const trans =
          prev === cur ? stayBias : TPL_ZERO[prev].family === curFam ? sameFamilyBonus : 0;
        const cand = dp[s - 1][prev] + trans + emissions[s][cur];
        if (cand > bestScore) {
          bestScore = cand;
          bestPrev = prev;
        }
      }
      dp[s][cur] = bestScore;
      back[s][cur] = bestPrev;
    }
  }

  // Backtrack best modulation path
  let bestLast = 0;
  for (let m = 1; m < M; m++) if (dp[numSegs - 1][m] > dp[numSegs - 1][bestLast]) bestLast = m;

  const path = new Array(numSegs);
  let idx = bestLast;
  for (let s = numSegs - 1; s >= 0; s--) {
    const info = TPL_ZERO[idx];
    path[s] = {
      segment: s,
      startSec: segMeta[s].startSec,
      endSec: segMeta[s].endSec,
      maqamId: info.id,
      nameAr: info.nameAr,
      family: info.family,
      score: emissions[s][idx],
      voicedFrames: segMeta[s].voicedFrames,
    };
    idx = back[s][idx];
  }

  // Compress consecutive identical Maqamat into clean modulation spans
  const spans = [];
  for (const p of path) {
    const last = spans[spans.length - 1];
    if (last && last.maqamId === p.maqamId) {
      last.endSec = p.endSec;
      last.segments++;
    } else {
      spans.push({
        maqamId: p.maqamId,
        nameAr: p.nameAr,
        family: p.family,
        startSec: p.startSec,
        endSec: p.endSec,
        segments: 1,
      });
    }
  }

  return {
    segments: path,
    spans,
    modulationCount: Math.max(0, spans.length - 1),
  };
}
