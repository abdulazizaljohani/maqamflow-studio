//! MaqamFlow Studio — Core Zero-Resynthesis DSP Kernels (Rust Reference Implementation)
//!
//! Includes verified implementations of the critical fixes over the baseline blueprint:
//! 1. Independent cadence template `T_cad` + parabolic sub-bin refinement on `score_vec`.
//! 2. Double-Talk Detector (DTD) guard for Frequency-Domain Kalman Filter (FDKF) adaptation.
//! 3. Cent-interval verification before voicing modal pedal dyads (protects Saba/Sikah/Hijaz).
//! 4. Closed-loop two-pass EBU R128 loudness trim helper after true-peak limiting.

pub const N_BINS: usize = 240; // 5-cent resolution over 1200-cent octave
pub const F_REF_C3_HZ: f64 = 130.81278;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PeakRefinement {
    pub index: f64,
    pub value: f64,
}

/// Parabolic sub-bin interpolation (supports circular wrap on the 240-bin Maqam ring).
pub fn parabolic_peak_refine(arr: &[f64], idx: usize, circular: bool) -> PeakRefinement {
    let n = arr.len();
    if n < 3 {
        return PeakRefinement {
            index: idx as f64,
            value: arr.get(idx).copied().unwrap_or(0.0),
        };
    }
    if !circular && (idx == 0 || idx + 1 == n) {
        return PeakRefinement {
            index: idx as f64,
            value: arr[idx],
        };
    }
    let prev = if circular { (idx + n - 1) % n } else { idx - 1 };
    let next = if circular { (idx + 1) % n } else { idx + 1 };
    let y0 = arr[prev];
    let y1 = arr[idx];
    let y2 = arr[next];
    let denom = y0 - 2.0 * y1 + y2;
    if denom.abs() < 1e-12 {
        return PeakRefinement {
            index: idx as f64,
            value: y1,
        };
    }
    let delta = (0.5 * (y0 - y2) / denom).clamp(-0.5, 0.5);
    let refined_val = y1 - 0.25 * (y0 - y2) * delta;
    let refined_idx = if circular {
        (idx as f64 + delta).rem_euclid(n as f64)
    } else {
        idx as f64 + delta
    };
    PeakRefinement {
        index: refined_idx,
        value: refined_val,
    }
}

/// Circular shortest signed distance in cents on a 1200-cent ring.
pub fn circular_diff_cents(a: f64, b: f64) -> f64 {
    let mut d = (a - b).rem_euclid(1200.0);
    if d > 600.0 {
        d -= 1200.0;
    }
    d
}

/// FIX #2: Double-Talk Detector protecting human vocal harmonics from FDKF adaptation.
pub fn is_double_talk(mic_rms: f32, ref_rms: f32) -> bool {
    mic_rms > (ref_rms * 1.45).max(0.032)
}

/// FIX #4: Verify exact cent interval before voicing a modal pedal dyad.
/// Returns a pure 5th (700 ± 25c) when present, else pure 4th (500 ± 25c), else octave (1200c).
pub fn select_safe_pedal_interval_cents(maqam_degrees: &[f64], anchor_idx: usize) -> f64 {
    let len = maqam_degrees.len();
    if len == 0 {
        return 1200.0;
    }
    let base = maqam_degrees[anchor_idx % len];
    let mut best = 1200.0;
    for d in 1..len {
        let diff = (maqam_degrees[(anchor_idx + d) % len] - base).rem_euclid(1200.0);
        if (diff - 700.0).abs() <= 25.0 {
            return diff;
        }
        if (diff - 500.0).abs() <= 25.0 {
            best = diff;
        }
    }
    best
}

/// FIX #5: Closed-loop two-pass EBU R128 trim delta after limiter compression.
pub fn ebur128_closed_loop_trim_db(target_lufs: f64, post_limiter_lufs: f64) -> f64 {
    let delta = target_lufs - post_limiter_lufs;
    if delta.abs() <= 0.2 {
        0.0
    } else {
        delta.clamp(-4.0, 4.0)
    }
}

pub fn l2_normalize(vec: &[f64]) -> Vec<f64> {
    let norm = vec.iter().map(|v| v * v).sum::<f64>().sqrt();
    if norm < 1e-12 {
        return vec![0.0; vec.len()];
    }
    vec.iter().map(|v| v / norm).collect()
}

pub fn circular_cross_corr(a: &[f64], b: &[f64]) -> Vec<f64> {
    let n = a.len();
    let mut out = vec![0.0; n];
    for shift in 0..n {
        let mut acc = 0.0;
        for i in 0..n {
            acc += a[(i + shift) % n] * b[i];
        }
        out[shift] = acc;
    }
    out
}

/// FIX #1: Correlates full histogram with `tpl_full` and cadence histogram with `tpl_cad`,
/// then runs parabolic refinement strictly on `score_vec` (NOT raw histogram).
pub fn lock_maqam_floating_tonic(
    hist: &[f64; N_BINS],
    cad_hist: &[f64; N_BINS],
    tpl_full: &[f64; N_BINS],
    tpl_cad: &[f64; N_BINS],
) -> (f64, f64) {
    let h_norm = l2_normalize(hist);
    let c_norm = l2_normalize(cad_hist);
    let tf = l2_normalize(tpl_full);
    let tc = l2_normalize(tpl_cad);

    let full_corr = circular_cross_corr(&h_norm, &tf);
    let cad_corr = circular_cross_corr(&c_norm, &tc);

    let mut score_vec = [0.0; N_BINS];
    let mut best_bin = 0;
    let mut best_val = f64::NEG_INFINITY;
    for b in 0..N_BINS {
        let s = full_corr[b] + 0.35 * cad_corr[b];
        score_vec[b] = s;
        if s > best_val {
            best_val = s;
            best_bin = b;
        }
    }
    let refined = parabolic_peak_refine(&score_vec, best_bin, true);
    (refined.index * 5.0, refined.value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_ring(degrees: &[f64], tonic_cents: f64, sigma: f64) -> [f64; N_BINS] {
        let mut ring = [0.0; N_BINS];
        for b in 0..N_BINS {
            let c = (b as f64) * 5.0;
            let mut sum = 0.0;
            for deg in degrees {
                let d = circular_diff_cents(c, (tonic_cents + deg).rem_euclid(1200.0));
                sum += (-d * d / (2.0 * sigma * sigma)).exp();
            }
            ring[b] = sum;
        }
        ring
    }

    #[test]
    fn test_maqam_bayati_floating_tonic_refines_on_score_vec() {
        let bayati = [0.0, 150.0, 300.0, 500.0, 700.0, 800.0, 1000.0];
        let tonic_true = 202.5; // D3 + 2.5c floating tonic
        let hist = build_ring(&bayati, tonic_true, 12.0);
        let cad = build_ring(&[0.0], tonic_true, 12.0);
        let tpl_full = build_ring(&bayati, 0.0, 18.0);
        let tpl_cad = build_ring(&[0.0], 0.0, 20.0);

        let (est_tonic, score) = lock_maqam_floating_tonic(&hist, &cad, &tpl_full, &tpl_cad);
        let err = circular_diff_cents(est_tonic, tonic_true).abs();
        assert!(err < 1.5, "Expected tonic within 1.5c, got err={err} (est={est_tonic})");
        assert!(score > 0.9);
    }

    #[test]
    fn test_double_talk_detector_freezes_on_loud_vocal() {
        assert!(is_double_talk(0.22, 0.08));
        assert!(!is_double_talk(0.025, 0.08));
    }

    #[test]
    fn test_safe_modal_pedal_prevents_saba_clash() {
        // Saba on degree 0 has 700c at index 4 (pure 5th) -> returns 700.0
        let saba = [0.0, 150.0, 300.0, 400.0, 700.0, 800.0, 1000.0];
        assert_eq!(select_safe_pedal_interval_cents(&saba, 0), 700.0);
        // Synthetic altered degree lacking pure 5th or 4th falls back safely to octave (1200c)
        let diminished = [0.0, 150.0, 300.0, 400.0, 600.0, 800.0, 1000.0];
        assert_eq!(select_safe_pedal_interval_cents(&diminished, 0), 1200.0);
    }

    #[test]
    fn test_ebur128_closed_loop_trim() {
        assert_eq!(ebur128_closed_loop_trim_db(-10.5, -10.4), 0.0);
        assert!((ebur128_closed_loop_trim_db(-10.5, -11.7) - 1.2).abs() < 1e-6);
        assert_eq!(ebur128_closed_loop_trim_db(-10.5, -20.0), 4.0);
    }
}
