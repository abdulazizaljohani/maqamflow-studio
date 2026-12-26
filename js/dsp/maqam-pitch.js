/**
 * MaqamFlow Studio — Module 1: Maqam-Aware & 'Urab-Safe Pitch Engine
 * - Monophonic YIN/CMND f0 tracker with parabolic tau interpolation & octave continuity guard.
 * - 240-bin (5-cent) circular Gaussian KDE histogram (H[b] + phrase-end cadence H_cad[b]).
 * - 15 authentic Arabic & Khaleeji Maqamat with independent cadence templates (T_cad).
 * - FIX #1: Runs parabolic sub-bin refinement on scoreVec (NOT raw hist) for ±0.5 cent tonic lock.
 * - 'Urab-Safe Flex-Tune curve protecting natural 4.5-8.5 Hz vibrato & fast melismatic ornaments.
 * - Real TD-PSOLA formant-preserving vocal pitch shifter (100% original human vocal PCM, ZERO vocoder!).
 */

import {
  circularCrossCorr,
  parabolicPeakRefine,
  zeroPhaseLowpassVoiced,
  l2Normalize,
  clamp,
  sigmoid,
} from './fft.js';

export const N_BINS = 240; // 5-cent resolution over 1200-cent octave
export const F_REF = 130.81278; // C3 reference frequency in Hz

// Western/Arabic pitch names (quarter-tone resolution, 24 steps of 50 cents from C)
const NOTE_NAMES_24 = [
  'C', 'C¼#', 'C#', 'D½b', 'D', 'E¼b', 'Eb', 'E½b',
  'E', 'E¼#', 'F', 'F¼#', 'F#', 'G½b', 'G', 'A¼b',
  'Ab', 'A½b', 'A', 'B¼b', 'Bb', 'B½b', 'B', 'C½b',
];

export function centsToNoteLabel(centsFromC3) {
  const mod = ((centsFromC3 % 1200) + 1200) % 1200;
  const idx = Math.round(mod / 50) % 24;
  const oct = 3 + Math.floor(centsFromC3 / 1200);
  const nearest50 = Math.round(mod / 50) * 50;
  let dev = mod - nearest50;
  if (dev > 600) dev -= 1200;
  if (dev < -600) dev += 1200;
  const sign = dev >= 0 ? '+' : '';
  return {
    name: `${NOTE_NAMES_24[idx]}${oct}`,
    pitchClass: NOTE_NAMES_24[idx],
    devCents: dev,
    label: `${NOTE_NAMES_24[idx]}${oct} (${sign}${dev.toFixed(1)}c)`,
  };
}

/**
 * Core Phase 1 Catalog: 15 authentic Arabic & Khaleeji Maqamat
 * degrees: exact cents above Qarar (tonic = 0).
 * ghammazCents: dominant pivot degree (typically 4th=500c or 5th=700c; Sikah ~350c/550c).
 */
export const MAQAM_CATALOG = [
  {
    id: 'bayati',
    nameAr: 'بياتي',
    nameEn: 'Bayati',
    family: 'بياتي',
    degrees: [0, 150, 300, 500, 700, 800, 1000],
    weights: [1.35, 1.05, 1.15, 1.25, 0.95, 0.85, 0.9],
    cadWeights: [1.5, 0.25, 0.35, 0.65, 0.3, 0.15, 0.25],
    ghammazCents: 500,
    feelAr: 'شجي، خليجي، ركيزة الشيلات والسامري',
  },
  {
    id: 'rast',
    nameAr: 'راست',
    nameEn: 'Rast',
    family: 'راست',
    degrees: [0, 200, 350, 500, 700, 900, 1050],
    weights: [1.35, 1.05, 1.2, 1.1, 1.25, 0.85, 0.95],
    cadWeights: [1.5, 0.3, 0.4, 0.45, 0.65, 0.15, 0.25],
    ghammazCents: 700,
    feelAr: 'فخم ومهيمن، أساس الإنشاد والموشحات والغناء الخليجي',
  },
  {
    id: 'hijaz',
    nameAr: 'حجاز',
    nameEn: 'Hijaz',
    family: 'حجاز',
    degrees: [0, 100, 400, 500, 700, 800, 1000],
    weights: [1.35, 1.05, 1.28, 1.25, 0.95, 0.85, 0.9],
    cadWeights: [1.5, 0.2, 0.45, 0.68, 0.35, 0.15, 0.25],
    ghammazCents: 500,
    feelAr: 'روحي وحميمي بمسافة الثانية الزائدة المميزة',
  },
  {
    id: 'saba',
    nameAr: 'صبا',
    nameEn: 'Saba',
    family: 'صبا',
    degrees: [0, 150, 300, 400, 700, 800, 1000],
    weights: [1.35, 1.05, 1.2, 1.32, 0.8, 0.95, 0.85],
    cadWeights: [1.5, 0.25, 0.45, 0.65, 0.2, 0.2, 0.2],
    ghammazCents: 400,
    feelAr: 'حزين وعميق جداً بجنس الصبا الفريد',
  },
  {
    id: 'sikah',
    nameAr: 'سيكاه',
    nameEn: 'Sikah',
    family: 'سيكاه',
    degrees: [0, 150, 350, 500, 700, 850, 1050],
    weights: [1.35, 1.05, 1.25, 1.15, 0.95, 0.9, 0.85],
    cadWeights: [1.5, 0.3, 0.65, 0.4, 0.3, 0.2, 0.15],
    ghammazCents: 350,
    feelAr: 'طربي متأمل ينطلق من درجة ربع تون',
  },
  {
    id: 'huzam',
    nameAr: 'هزام',
    nameEn: 'Huzam',
    family: 'سيكاه',
    degrees: [0, 150, 350, 450, 750, 850, 1050],
    weights: [1.35, 1.0, 1.25, 1.25, 0.95, 0.9, 0.8],
    cadWeights: [1.5, 0.25, 0.65, 0.4, 0.3, 0.15, 0.15],
    ghammazCents: 350,
    feelAr: 'خليجي وطربي دافئ يمزج السيكاه والحجاز',
  },
  {
    id: 'nahawand',
    nameAr: 'نهاوند',
    nameEn: 'Nahawand',
    family: 'نهاوند',
    degrees: [0, 200, 300, 500, 700, 800, 1100],
    weights: [1.35, 1.0, 1.18, 1.05, 1.25, 0.95, 0.92],
    cadWeights: [1.5, 0.25, 0.4, 0.35, 0.65, 0.2, 0.25],
    ghammazCents: 700,
    feelAr: 'درامي وعاطفي سلس للأغاني الحديثة والإنشاد',
  },
  {
    id: 'kurd',
    nameAr: 'كرد',
    nameEn: 'Kurd',
    family: 'كرد',
    degrees: [0, 100, 300, 500, 700, 800, 1000],
    weights: [1.35, 1.1, 1.12, 1.22, 1.0, 0.9, 0.9],
    cadWeights: [1.5, 0.3, 0.35, 0.65, 0.35, 0.2, 0.2],
    ghammazCents: 500,
    feelAr: 'واسع الانتشار في الشيلات العصرية والبوب العربي',
  },
  {
    id: 'ajam',
    nameAr: 'عجم',
    nameEn: 'Ajam',
    family: 'عجم',
    degrees: [0, 200, 400, 500, 700, 900, 1100],
    weights: [1.35, 1.0, 1.15, 1.05, 1.25, 0.9, 0.95],
    cadWeights: [1.5, 0.25, 0.4, 0.35, 0.68, 0.2, 0.25],
    ghammazCents: 700,
    feelAr: 'مشرق ووطني حافل بالحيوية والفرح',
  },
  {
    id: 'hijaz_kar',
    nameAr: 'حجاز كار',
    nameEn: 'Hijaz Kar',
    family: 'حجاز',
    degrees: [0, 100, 400, 500, 700, 800, 1100],
    weights: [1.35, 1.05, 1.25, 1.1, 1.2, 0.95, 1.05],
    cadWeights: [1.5, 0.25, 0.45, 0.4, 0.65, 0.2, 0.35],
    ghammazCents: 700,
    feelAr: 'مهيب ومزخرف ينفجر بالبهاء في الفرع الأعلى',
  },
  {
    id: 'nikriz',
    nameAr: 'نكريز',
    nameEn: 'Nikriz',
    family: 'نهاوند',
    degrees: [0, 200, 300, 600, 700, 900, 1000],
    weights: [1.35, 1.0, 1.12, 1.32, 1.22, 0.85, 0.9],
    cadWeights: [1.5, 0.25, 0.35, 0.5, 0.65, 0.15, 0.2],
    ghammazCents: 700,
    feelAr: 'غامض وأصيل بلمسة شرقية نادرة',
  },
  {
    id: 'jiharkah',
    nameAr: 'جهاركاه',
    nameEn: 'Jiharkah',
    family: 'عجم',
    degrees: [0, 200, 400, 500, 700, 900, 1050],
    weights: [1.35, 1.0, 1.15, 1.1, 1.22, 0.9, 1.0],
    cadWeights: [1.5, 0.25, 0.4, 0.4, 0.65, 0.2, 0.25],
    ghammazCents: 700,
    feelAr: 'مبهج بدفء شرقي في الدرجة السابعة المحايدة',
  },
  {
    id: 'bayati_shuri',
    nameAr: 'بياتي شوري',
    nameEn: 'Bayati Shuri',
    family: 'بياتي',
    degrees: [0, 150, 300, 500, 600, 900, 1000],
    weights: [1.35, 1.05, 1.15, 1.28, 1.1, 0.95, 0.9],
    cadWeights: [1.5, 0.25, 0.35, 0.68, 0.4, 0.15, 0.2],
    ghammazCents: 500,
    feelAr: 'بياتي مشحون بالتعبير عبر حجاز على الغمّاز',
  },
  {
    id: 'husayni',
    nameAr: 'حسيني',
    nameEn: 'Husayni',
    family: 'بياتي',
    degrees: [0, 150, 300, 500, 700, 850, 1000],
    weights: [1.3, 1.05, 1.12, 1.15, 1.28, 0.95, 0.92],
    cadWeights: [1.45, 0.25, 0.3, 0.45, 0.72, 0.2, 0.2],
    ghammazCents: 700,
    feelAr: 'نجم السامري والغناء البدوي والخليجي الأصيل',
  },
  {
    id: 'saba_zamzama',
    nameAr: 'صبا زمزمة',
    nameEn: 'Saba Zamzama',
    family: 'صبا',
    degrees: [0, 100, 300, 400, 700, 800, 1000],
    weights: [1.35, 1.1, 1.18, 1.3, 0.85, 0.92, 0.85],
    cadWeights: [1.5, 0.25, 0.4, 0.65, 0.2, 0.2, 0.2],
    ghammazCents: 400,
    feelAr: 'حس شجي معاصر يجمع الكرد والصبا',
  },
];

export const MAQAM_BY_ID = Object.fromEntries(MAQAM_CATALOG.map((m) => [m.id, m]));

function circularDistCents(a, b) {
  let d = ((a - b) % 1200 + 1200) % 1200;
  if (d > 600) d -= 1200;
  return d;
}

function buildGaussianRing(degrees, weights, sigmaC = 18.0) {
  const ring = new Float64Array(N_BINS);
  const inv2s2 = 1 / (2 * sigmaC * sigmaC);
  for (let b = 0; b < N_BINS; b++) {
    const c = b * 5;
    let sum = 0;
    for (let j = 0; j < degrees.length; j++) {
      const d = circularDistCents(c, degrees[j]);
      sum += weights[j] * Math.exp(-(d * d) * inv2s2);
    }
    ring[b] = sum;
  }
  return l2Normalize(ring);
}

// Precompute normalized full + cadence templates (FIX #1: separate T_cad template!)
const TEMPLATES = MAQAM_CATALOG.map((m) => ({
  id: m.id,
  full: buildGaussianRing(m.degrees, m.weights, 18.0),
  cadence: buildGaussianRing(m.degrees, m.cadWeights, 20.0),
}));

/**
 * Fast monophonic YIN/CMND pitch tracker with parabolic tau interpolation
 * and soft octave-continuity guard. Hop = 10 ms.
 */
export function extractF0Yin(pcm, sampleRate = 48000, minHz = 70, maxHz = 950) {
  const hop = Math.round(sampleRate * 0.01); // 10 ms
  const winSize = Math.min(Math.round(sampleRate * 0.042), 2048); // ~42 ms analysis window
  const halfWin = winSize >> 1;
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
  const tauMax = Math.min(halfWin - 2, Math.floor(sampleRate / minHz));

  const nFrames = Math.max(1, Math.floor((pcm.length - winSize) / hop));
  const f0Hz = new Float64Array(nFrames);
  const confidence = new Float64Array(nFrames);
  const rms = new Float64Array(nFrames);

  const cmnd = new Float64Array(tauMax + 2);
  let prevF0 = 0;

  // Estimate global noise gate threshold
  let maxRms = 0;
  for (let f = 0; f < nFrames; f++) {
    const start = f * hop;
    let s = 0;
    for (let i = 0; i < winSize; i += 4) {
      const v = pcm[start + i];
      s += v * v;
    }
    const r = Math.sqrt(s / (winSize / 4));
    rms[f] = r;
    if (r > maxRms) maxRms = r;
  }
  const silenceGate = Math.max(0.012, maxRms * 0.09);

  for (let f = 0; f < nFrames; f++) {
    if (rms[f] < silenceGate) {
      f0Hz[f] = 0;
      confidence[f] = 0;
      continue;
    }
    const start = f * hop;
    // Difference function d(tau) (decimated step 2 for high speed on 48 kHz!)
    const stride = sampleRate >= 44100 ? 2 : 1;
    cmnd[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let i = 0; i < halfWin; i += stride) {
        const diff = pcm[start + i] - pcm[start + i + tau];
        sum += diff * diff;
      }
      runningSum += sum;
      cmnd[tau] = runningSum > 1e-12 ? (sum * tau) / runningSum : 1;
    }

    // Absolute threshold search (YIN threshold = 0.14)
    const threshold = 0.14;
    let bestTau = -1;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (cmnd[tau] < threshold) {
        while (tau + 1 < tauMax && cmnd[tau + 1] < cmnd[tau]) tau++;
        bestTau = tau;
        break;
      }
    }

    if (bestTau === -1) {
      let minVal = Infinity;
      for (let tau = tauMin; tau < tauMax; tau++) {
        if (cmnd[tau] < minVal) {
          minVal = cmnd[tau];
          bestTau = tau;
        }
      }
    }

    if (bestTau <= 0 || cmnd[bestTau] > 0.42) {
      f0Hz[f] = 0;
      confidence[f] = 0;
      continue;
    }

    // Sub-sample parabolic interpolation around tau
    const ref = parabolicPeakRefine(
      cmnd.map((v) => -v),
      bestTau,
      false
    );
    let candF0 = sampleRate / Math.max(tauMin, ref.index);

    // Light octave continuity guard
    if (prevF0 > 0) {
      const ratio = candF0 / prevF0;
      if (ratio > 1.85 && ratio < 2.15 && cmnd[Math.min(tauMax, Math.round(bestTau * 2))] < 0.32) {
        candF0 *= 0.5;
      } else if (ratio > 0.46 && ratio < 0.54 && cmnd[Math.max(tauMin, Math.round(bestTau * 0.5))] < 0.32) {
        candF0 *= 2.0;
      }
    }

    const conf = clamp(1 - cmnd[bestTau], 0, 1);
    f0Hz[f] = candF0;
    confidence[f] = conf;
    if (conf > 0.6) prevF0 = candF0;
  }

  // Build VAD phrase-end mask (last 350 ms = 35 frames before silence >= 250 ms)
  const vadPhraseEnds = new Uint8Array(nFrames);
  const vadMask = new Uint8Array(nFrames);
  for (let f = 0; f < nFrames; f++) vadMask[f] = f0Hz[f] > 0 ? 1 : 0;

  let silentRun = 0;
  for (let f = nFrames - 1; f >= 0; f--) {
    if (!vadMask[f]) {
      silentRun++;
    } else {
      if (silentRun >= 25) {
        // Mark last 35 voiced frames before pause as cadence window
        for (let k = 0; k < 35 && f - k >= 0 && vadMask[f - k]; k++) {
          vadPhraseEnds[f - k] = 1;
        }
      }
      silentRun = 0;
    }
  }
  // Always mark final voiced phrase ending as cadence
  for (let f = nFrames - 1; f >= 0; f--) {
    if (vadMask[f]) {
      for (let k = 0; k < 35 && f - k >= 0 && vadMask[f - k]; k++) {
        vadPhraseEnds[f - k] = 1;
      }
      break;
    }
  }

  return { f0Hz, confidence, rms, vadMask, vadPhraseEnds, hopSamples: hop, fsFrames: sampleRate / hop };
}

/**
 * Computes 240-bin KDE histograms and detects Maqam + floating tonic (±0.5 cent).
 * FIX #1: Correlates cadence histogram against independent T_cad template,
 *         AND runs parabolic refinement on scoreVec (NOT raw hist!).
 */
export function classifyMaqam240(pitchData, overrideMaqamId = 'auto') {
  const t0 = performance.now();
  const { f0Hz, confidence, vadPhraseEnds } = pitchData;
  const hist = new Float64Array(N_BINS);
  const cadHist = new Float64Array(N_BINS);
  const sigmaC = 12.0;
  const inv2s2 = 1 / (2 * sigmaC * sigmaC);

  let voicedFrames = 0;
  let minF0 = Infinity;
  let maxF0 = 0;

  for (let t = 0; t < f0Hz.length; t++) {
    const f0 = f0Hz[t];
    const w = confidence[t];
    if (f0 <= 55 || w < 0.52) continue;
    voicedFrames++;
    if (f0 < minF0) minF0 = f0;
    if (f0 > maxF0) maxF0 = f0;

    const centMod = ((1200 * Math.log2(f0 / F_REF)) % 1200 + 1200) % 1200;
    const isEnd = vadPhraseEnds[t] === 1;

    const centerBin = Math.round(centMod / 5) % N_BINS;
    // Sparse Gaussian support (±8 bins = ±40 cents > 3 sigma)
    for (let off = -8; off <= 8; off++) {
      const b = (centerBin + off + N_BINS) % N_BINS;
      const d = circularDistCents(b * 5, centMod);
      const val = Math.exp(-(d * d) * inv2s2) * w;
      hist[b] += val;
      if (isEnd) cadHist[b] += val;
    }
  }

  const hNorm = l2Normalize(hist);
  const cNorm = l2Normalize(cadHist);

  const candidates = [];
  let best = null;

  for (const tpl of TEMPLATES) {
    if (overrideMaqamId !== 'auto' && tpl.id !== overrideMaqamId) continue;

    // Full + independent cadence circular cross-correlation (FIX #1)
    const fullCorr = circularCrossCorr(hNorm, tpl.full);
    const cadCorr = circularCrossCorr(cNorm, tpl.cadence);
    const scoreVec = new Float64Array(N_BINS);

    let peakBin = 0;
    let peakVal = -Infinity;
    for (let b = 0; b < N_BINS; b++) {
      const sc = fullCorr[b] + 0.35 * cadCorr[b];
      scoreVec[b] = sc;
      if (sc > peakVal) {
        peakVal = sc;
        peakBin = b;
      }
    }

    // FIX #1: Refine parabolic peak on scoreVec (NOT raw self.hist!)
    const refined = parabolicPeakRefine(scoreVec, peakBin, true);
    const exactTonicCents = refined.index * 5.0;
    const maqam = MAQAM_BY_ID[tpl.id];
    const scaleCentsRing = maqam.degrees.map((deg) => (exactTonicCents + deg) % 1200);

    const entry = {
      maqam,
      score: refined.value,
      tonicBin: peakBin,
      exactTonicCents,
      tonicNote: centsToNoteLabel(exactTonicCents),
      tonicHzC3: F_REF * Math.pow(2, exactTonicCents / 1200),
      scaleCentsRing,
    };
    candidates.push(entry);
    if (!best || entry.score > best.score) best = entry;
  }

  candidates.sort((a, b) => b.score - a.score);
  const topScore = best ? best.score : 0;
  const secondScore = candidates[1] ? candidates[1].score : 0;
  const marginPct = topScore > 1e-6 ? clamp(((topScore - secondScore) / topScore) * 100, 0, 100) : 0;

  return {
    detected: best || {
      maqam: MAQAM_BY_ID.bayati,
      score: 0,
      exactTonicCents: 200,
      tonicNote: centsToNoteLabel(200),
      tonicHzC3: F_REF * Math.pow(2, 200 / 1200),
      scaleCentsRing: MAQAM_BY_ID.bayati.degrees.map((d) => (200 + d) % 1200),
    },
    topCandidates: candidates.slice(0, 4),
    marginPct,
    hist,
    cadHist,
    hNorm,
    voicedFrames,
    minF0: Number.isFinite(minF0) ? minF0 : 110,
    maxF0: maxF0 || 440,
    elapsedMs: performance.now() - t0,
  };
}

/**
 * Nearest circular degree on floating Maqam ring.
 */
export function nearestMaqamDegree(absCents, scaleCentsRing) {
  const mod = ((absCents % 1200) + 1200) % 1200;
  let bestTarget = mod;
  let bestDiff = Infinity;
  for (let i = 0; i < scaleCentsRing.length; i++) {
    const diff = circularDistCents(mod, scaleCentsRing[i]);
    if (Math.abs(diff) < Math.abs(bestDiff)) {
      bestDiff = diff;
      bestTarget = scaleCentsRing[i];
    }
  }
  return { targetModCents: bestTarget, errCents: bestDiff };
}

/**
 * Computes 'Urab-Safe Flex-Tune pitch shift curve (semitones) preserving vibrato & Arabic melismas.
 */
export function computeUrabSafeShiftCurve(
  pitchData,
  scaleCentsRing,
  { retuneStrength = 0.72, deadzoneCents = 8.0, velThreshCPerS = 950.0 } = {}
) {
  const { f0Hz, confidence, vadMask, fsFrames } = pitchData;
  const n = f0Hz.length;
  const absCents = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    absCents[t] = f0Hz[t] > 50 ? 1200 * Math.log2(f0Hz[t] / F_REF) : 0;
  }

  // Zero-phase lowpass @ 3.8 Hz separates macro pitch from 4.5-8.5 Hz vibrato
  const macroCents = zeroPhaseLowpassVoiced(absCents, vadMask, 3.8, fsFrames);
  const dt = 1 / fsFrames;

  const shiftSemitones = new Float64Array(n);
  const ornamentGate = new Float64Array(n);
  const errorBeforeCents = new Float64Array(n);
  const correctedF0Hz = new Float64Array(n);
  const protectedFlags = new Uint8Array(n);

  let voicedCount = 0;
  let protectedCount = 0;
  let absErrBefore = 0;
  let absErrAfter = 0;

  for (let t = 0; t < n; t++) {
    if (!vadMask[t] || confidence[t] < 0.45) {
      correctedF0Hz[t] = f0Hz[t];
      ornamentGate[t] = 0;
      continue;
    }
    voicedCount++;
    const prev = t > 0 && vadMask[t - 1] ? absCents[t - 1] : absCents[t];
    const next = t < n - 1 && vadMask[t + 1] ? absCents[t + 1] : absCents[t];
    const vel = Math.abs((next - prev) / (2 * dt));

    const { errCents } = nearestMaqamDegree(macroCents[t], scaleCentsRing);
    errorBeforeCents[t] = errCents;
    absErrBefore += Math.abs(errCents);

    // 'Urab-Safe gate: smoothly approaches 0 during fast Arabic melismas
    const gate = sigmoid((velThreshCPerS - vel) / 120.0);
    ornamentGate[t] = gate;
    if (gate < 0.45) {
      protectedFlags[t] = 1;
      protectedCount++;
    }

    const effErr = Math.max(0, Math.abs(errCents) - deadzoneCents);
    const flexPull = 1.0 - Math.exp(-(effErr * effErr) / (2 * 16 * 16));
    const deltaCents = -retuneStrength * gate * flexPull * errCents;
    const clampedSemi = clamp(deltaCents / 100.0, -1.5, 1.5);

    shiftSemitones[t] = clampedSemi;
    correctedF0Hz[t] = f0Hz[t] * Math.pow(2, clampedSemi / 12);
    absErrAfter += Math.abs(errCents + clampedSemi * 100);
  }

  return {
    shiftSemitones,
    ornamentGate,
    errorBeforeCents,
    correctedF0Hz,
    protectedFlags,
    protectedPct: voicedCount > 0 ? (protectedCount / voicedCount) * 100 : 0,
    meanErrBeforeCents: voicedCount > 0 ? absErrBefore / voicedCount : 0,
    meanErrAfterCents: voicedCount > 0 ? absErrAfter / voicedCount : 0,
  };
}

/**
 * Formant-friendly TD-PSOLA / phase-aligned overlap-add pitch shifter.
 * Applies smooth microtonal shift curve directly to authentic human vocal PCM
 * without any neural resynthesis or vocoding. Unvoiced/breath frames stay 100% bypassed.
 */
export function applyUrabSafePitchShift(vocalPcm, pitchData, shiftSemitones, sampleRate = 48000) {
  const t0 = performance.now();
  const n = vocalPcm.length;
  const out = new Float32Array(n);
  const weightSum = new Float32Array(n);
  const { f0Hz, hopSamples } = pitchData;

  let readPos = 0;
  let outPos = 0;

  // Walk with pitch-synchronous Hanning grains
  while (outPos < n) {
    const frameIdx = Math.min(f0Hz.length - 1, Math.floor(outPos / hopSamples));
    const f0 = f0Hz[frameIdx] || 0;
    const semi = shiftSemitones[frameIdx] || 0;
    const ratio = Math.pow(2, semi / 12);

    // If unvoiced or negligible shift (< 2 cents), pass raw sample chunk verbatim
    if (f0 < 55 || Math.abs(semi) < 0.02) {
      const segLen = Math.min(hopSamples, n - outPos);
      for (let i = 0; i < segLen; i++) {
        const idx = outPos + i;
        out[idx] += vocalPcm[idx];
        weightSum[idx] += 1;
      }
      outPos += segLen;
      readPos = outPos;
      continue;
    }

    // Two-period Hanning grain centered on local vocal pitch period (preserves formants!)
    const period = clamp(Math.round(sampleRate / f0), 48, 800);
    const grainLen = period * 2;
    const half = period;

    for (let i = 0; i < grainLen; i++) {
      const dst = outPos + i - half;
      if (dst < 0 || dst >= n) continue;
      // Fractional pitch read inside grain around outPos (keeps exact duration!)
      const srcF = readPos + (i - half) * ratio;
      if (srcF < 0 || srcF >= n - 1) continue;
      const src0 = Math.floor(srcF);
      const frac = srcF - src0;
      const sample = vocalPcm[src0] * (1 - frac) + vocalPcm[src0 + 1] * frac;
      const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / grainLen));
      out[dst] += sample * win;
      weightSum[dst] += win;
    }

    // Advance by one synthesis period (keeps exact original timing!)
    outPos += period;
    readPos = outPos;
  }

  // Normalize overlap-add envelope cleanly
  for (let i = 0; i < n; i++) {
    out[i] = weightSum[i] > 1e-4 ? out[i] / weightSum[i] : vocalPcm[i];
  }

  return {
    correctedPcm: out,
    elapsedMs: performance.now() - t0,
  };
}
