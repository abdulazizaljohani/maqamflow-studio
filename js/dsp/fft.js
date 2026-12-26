/**
 * MaqamFlow Studio — Pure JS High-Speed DSP Math & FFT Core
 * Radix-2 Cooley-Tukey FFT/IFFT, exact circular cross-correlation,
 * parabolic sub-bin interpolation, and zero-phase smoothing.
 */

export function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

const twiddleCache = new Map();

function getTwiddles(size) {
  if (twiddleCache.has(size)) return twiddleCache.get(size);
  const half = size >> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  const step = (-2 * Math.PI) / size;
  for (let i = 0; i < half; i++) {
    cos[i] = Math.cos(step * i);
    sin[i] = Math.sin(step * i);
  }
  const entry = { cos, sin };
  twiddleCache.set(size, entry);
  return entry;
}

/**
 * In-place complex radix-2 FFT.
 * @param {Float64Array|Float32Array} re Real array (length must be power of 2)
 * @param {Float64Array|Float32Array} im Imag array (same length)
 * @param {boolean} inverse True for IFFT (scaled by 1/N)
 */
export function fftInPlace(re, im, inverse = false) {
  const n = re.length;
  if (n <= 1) return;

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }

  const { cos, sin } = getTwiddles(n);
  const sign = inverse ? -1 : 1;

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const stride = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const idx = k * stride;
        const wr = cos[idx];
        const wi = sign * sin[idx];
        const j = i + k + half;
        const vr = wr * re[j] - wi * im[j];
        const vi = wr * im[j] + wi * re[j];
        const ur = re[i + k];
        const ui = im[i + k];
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[j] = ur - vr;
        im[j] = ui - vi;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/**
 * Exact O(N^2) circular cross-correlation for compact 240-bin Maqam rings.
 * Fast enough in JS (<0.08 ms per template) and exact without resampling 240 -> 256.
 * Returns corr[shift] = sum_i a[(i + shift) % N] * b[i]
 */
export function circularCrossCorr(a, b) {
  const n = a.length;
  const out = new Float64Array(n);
  for (let shift = 0; shift < n; shift++) {
    let acc = 0;
    for (let i = 0; i < n; i++) {
      let idx = i + shift;
      if (idx >= n) idx -= n;
      acc += a[idx] * b[i];
    }
    out[shift] = acc;
  }
  return out;
}

/**
 * Parabolic sub-bin interpolation with circular wrap support.
 * Returns refined fractional index and interpolated peak value.
 */
export function parabolicPeakRefine(arr, idx, circular = false) {
  const n = arr.length;
  if (n < 3) return { index: idx, value: arr[idx] || 0 };
  const prevIdx = circular ? (idx - 1 + n) % n : Math.max(0, idx - 1);
  const nextIdx = circular ? (idx + 1) % n : Math.min(n - 1, idx + 1);
  if (!circular && (idx === 0 || idx === n - 1)) {
    return { index: idx, value: arr[idx] };
  }
  const y0 = arr[prevIdx];
  const y1 = arr[idx];
  const y2 = arr[nextIdx];
  const denom = y0 - 2 * y1 + y2;
  if (Math.abs(denom) < 1e-12) {
    return { index: idx, value: y1 };
  }
  const delta = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom));
  const refinedVal = y1 - 0.25 * (y0 - y2) * delta;
  const refinedIdx = circular ? ((idx + delta) % n + n) % n : idx + delta;
  return { index: refinedIdx, value: refinedVal };
}

/**
 * Zero-phase forward-backward lowpass filter for macro-pitch extraction
 * (separates steady melody center from 4.5-8.5 Hz vibrato & 'Urab transitions).
 * Handles gaps (unvoiced frames <= 0) without smearing zeros into voiced contours.
 */
export function zeroPhaseLowpassVoiced(values, voicedMask, cutoffHz = 3.8, fsFrames = 100.0) {
  const n = values.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / fsFrames;
  const alpha = dt / (rc + dt);

  // Forward pass segmented across voiced islands
  const fwd = new Float64Array(n);
  let active = false;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    if (!voicedMask[i]) {
      fwd[i] = values[i];
      active = false;
      continue;
    }
    if (!active) {
      acc = values[i];
      active = true;
    } else {
      acc += alpha * (values[i] - acc);
    }
    fwd[i] = acc;
  }

  // Backward pass for true zero-phase alignment
  active = false;
  acc = 0;
  for (let i = n - 1; i >= 0; i--) {
    if (!voicedMask[i]) {
      out[i] = fwd[i];
      active = false;
      continue;
    }
    if (!active) {
      acc = fwd[i];
      active = true;
    } else {
      acc += alpha * (fwd[i] - acc);
    }
    out[i] = acc;
  }
  return out;
}

export function hannWindow(size) {
  const w = new Float32Array(size);
  const denom = size > 1 ? size - 1 : 1;
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
  }
  return w;
}

export function clamp(x, min, max) {
  return x < min ? min : x > max ? max : x;
}

export function sigmoid(x) {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}

export function l2Normalize(arr) {
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i] * arr[i];
  const norm = Math.sqrt(sum);
  const out = new Float64Array(arr.length);
  if (norm < 1e-12) return out;
  const inv = 1 / norm;
  for (let i = 0; i < arr.length; i++) out[i] = arr[i] * inv;
  return out;
}

export function dbToLin(db) {
  return Math.pow(10, db / 20);
}

export function linToDb(lin, floor = -120) {
  const a = Math.abs(lin);
  if (a < 1e-12) return floor;
  return Math.max(floor, 20 * Math.log10(a));
}

export function computeRms(buf, start = 0, end = buf.length) {
  const len = Math.max(1, end - start);
  let sum = 0;
  for (let i = start; i < end; i++) {
    const s = buf[i];
    sum += s * s;
  }
  return Math.sqrt(sum / len);
}

export function computePeak(buf, start = 0, end = buf.length) {
  let p = 0;
  for (let i = start; i < end; i++) {
    const a = Math.abs(buf[i]);
    if (a > p) p = a;
  }
  return p;
}

/**
 * Simple deterministic PRNG for reproducible acoustic percussion & dithering synthesis.
 */
export function createRng(seed = 20261226) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
