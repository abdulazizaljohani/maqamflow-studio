//! MaqamFlow Studio — Full Production Zero-Resynthesis DSP Core (Rust)
//!
//! Pure std-Rust implementation (zero external crate dependencies) covering:
//! 1. `StreamPacket200ms` binary streaming frame codec (WebTransport / WebSocket fallback).
//! 2. `ClockDriftTracker` (WebRTC AEC3-style ppm linear drift estimator).
//! 3. `DoubleTalkDetector` with hangover guard for FDKF adaptation (FIX #2).
//! 4. `lock_maqam_floating_tonic` with independent `T_cad` + `score_vec` parabolic refine (FIX #1).
//! 5. `viterbi_decode_modulations` dynamic programming Ajnas modulation tracker.
//! 6. `urab_safe_shift_cents` flex-tune curve preserving Arabic ornaments & vibrato.
//! 7. `select_safe_pedal_interval_cents` verifying pure 5th/4th dyads (FIX #4).
//! 8. `align_onsets_to_beat_grid_ms` phase locker eliminating ACE-Step Issue #117 drift.
//! 9. `ParamMatrix148` interpretable mixing console schema (zero waveform generation).
//! 10. `ebur128_closed_loop_trim_db` two-pass closed-loop loudness trim (FIX #5).

pub const N_BINS: usize = 240; // 5-cent resolution over 1200-cent octave
pub const F_REF_C3_HZ: f64 = 130.81278;
pub const STREAM_MAGIC: [u8; 4] = *b"MFST";
pub const HEADER_BYTES: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PeakRefinement {
    pub index: f64,
    pub value: f64,
}

/// Binary packet header for 200 ms raw 48 kHz Float32 microphone streaming chunks.
#[derive(Debug, Clone, PartialEq)]
pub struct StreamPacket {
    pub seq: u32,
    pub sample_index: u64,
    pub sample_rate: u32,
    pub pcm: Vec<f32>,
}

impl StreamPacket {
    pub fn encode(&self) -> Vec<u8> {
        let mut buf = Vec::with_capacity(HEADER_BYTES + self.pcm.len() * 4);
        buf.extend_from_slice(&STREAM_MAGIC);
        buf.extend_from_slice(&self.seq.to_le_bytes());
        buf.extend_from_slice(&self.sample_index.to_le_bytes());
        buf.extend_from_slice(&self.sample_rate.to_le_bytes());
        for &s in &self.pcm {
            buf.extend_from_slice(&s.to_le_bytes());
        }
        buf
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() < HEADER_BYTES || bytes[0..4] != STREAM_MAGIC {
            return Err("invalid_header");
        }
        let seq = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
        let sample_index = u64::from_le_bytes(bytes[8..16].try_into().unwrap());
        let sample_rate = u32::from_le_bytes(bytes[16..20].try_into().unwrap());
        let payload = &bytes[HEADER_BYTES..];
        if payload.len() % 4 != 0 {
            return Err("unaligned_pcm_payload");
        }
        let mut pcm = Vec::with_capacity(payload.len() / 4);
        for chunk in payload.chunks_exact(4) {
            pcm.push(f32::from_le_bytes(chunk.try_into().unwrap()));
        }
        Ok(Self {
            seq,
            sample_index,
            sample_rate,
            pcm,
        })
    }
}

/// WebRTC-AEC3-style slow audio clock drift estimator (in parts per million).
#[derive(Debug, Default)]
pub struct ClockDriftTracker {
    points: Vec<(f64, f64)>, // (t_sec, lag_samples)
}

impl ClockDriftTracker {
    pub fn record(&mut self, t_sec: f64, lag_samples: f64) {
        self.points.push((t_sec, lag_samples));
    }

    pub fn drift_ppm(&self, sample_rate: f64) -> f64 {
        if self.points.len() < 2 {
            return 0.0;
        }
        let (t0, l0) = self.points[0];
        let (t1, l1) = *self.points.last().unwrap();
        let dt = t1 - t0;
        if dt <= 0.5 || sample_rate <= 0.0 {
            return 0.0;
        }
        (((l1 - l0) / (dt * sample_rate)) * 1_000_000.0).clamp(-500.0, 500.0)
    }
}

/// FIX #2: Double-Talk Detector with frame hangover protecting vocal harmonics from FDKF adaptation.
#[derive(Debug, Default)]
pub struct DoubleTalkDetector {
    hangover: u32,
}

impl DoubleTalkDetector {
    pub fn check(&mut self, mic_rms: f32, ref_rms: f32) -> bool {
        let raw = is_double_talk(mic_rms, ref_rms);
        if raw {
            self.hangover = 3;
        } else if self.hangover > 0 {
            self.hangover -= 1;
        }
        raw || self.hangover > 0
    }
}

pub fn is_double_talk(mic_rms: f32, ref_rms: f32) -> bool {
    mic_rms > (ref_rms * 0.68).max(0.018)
}

/// Parabolic sub-bin interpolation (supports circular wrap on 240-bin Maqam ring).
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

pub fn circular_diff_cents(a: f64, b: f64) -> f64 {
    let mut d = (a - b).rem_euclid(1200.0);
    if d > 600.0 {
        d -= 1200.0;
    }
    d
}

pub fn sigmoid(x: f64) -> f64 {
    if x >= 20.0 {
        1.0
    } else if x <= -20.0 {
        0.0
    } else {
        1.0 / (1.0 + (-x).exp())
    }
}

/// 'Urab-Safe Flex-Tune shift formula protecting rapid Arabic melismatic transitions & vibrato.
pub fn urab_safe_shift_cents(
    err_cents: f64,
    pitch_velocity_c_per_s: f64,
    retune_strength: f64,
    deadzone_cents: f64,
    vel_thresh_c_per_s: f64,
) -> f64 {
    let ornament_gate = sigmoid((vel_thresh_c_per_s - pitch_velocity_c_per_s) / 120.0);
    let eff_err = (err_cents.abs() - deadzone_cents).max(0.0);
    let flex_pull = 1.0 - (-(eff_err * eff_err) / (2.0 * 16.0 * 16.0)).exp();
    (-retune_strength * ornament_gate * flex_pull * err_cents).clamp(-150.0, 150.0)
}

/// FIX #4: Verify exact cent interval before voicing a modal pedal dyad.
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

/// Phase-locks ACE-Step 1.5 generated hits onto exact Reference Beat Grid (fixes Issue #117 drift).
pub fn align_onsets_to_beat_grid_ms(
    generated_onsets_ms: &[f64],
    target_grid_ms: &[f64],
    max_warp_ms: f64,
) -> Vec<(f64, f64)> {
    let mut anchors = vec![(0.0, 0.0)];
    for &g in generated_onsets_ms {
        if let Some(&nearest) = target_grid_ms
            .iter()
            .min_by(|a, b| (*a - g).abs().partial_cmp(&(*b - g).abs()).unwrap())
        {
            if (nearest - g).abs() <= max_warp_ms {
                anchors.push((g, nearest));
            }
        }
    }
    anchors
}

/// Dynamic programming Viterbi decoder for Ajnas/Maqam modulations across song segments.
pub fn viterbi_decode_modulations(emissions: &[Vec<f64>], stay_bias: f64) -> Vec<usize> {
    let t_len = emissions.len();
    if t_len == 0 {
        return Vec::new();
    }
    let m_len = emissions[0].len();
    let mut dp = vec![vec![0.0; m_len]; t_len];
    let mut back = vec![vec![0usize; m_len]; t_len];
    dp[0].copy_from_slice(&emissions[0]);

    for t in 1..t_len {
        for cur in 0..m_len {
            let mut best = f64::NEG_INFINITY;
            let mut best_prev = 0;
            for prev in 0..m_len {
                let trans = if prev == cur { stay_bias } else { 0.0 };
                let cand = dp[t - 1][prev] + trans + emissions[t][cur];
                if cand > best {
                    best = cand;
                    best_prev = prev;
                }
            }
            dp[t][cur] = best;
            back[t][cur] = best_prev;
        }
    }

    let mut best_last = 0;
    for m in 1..m_len {
        if dp[t_len - 1][m] > dp[t_len - 1][best_last] {
            best_last = m;
        }
    }
    let mut path = vec![0usize; t_len];
    let mut cur = best_last;
    for t in (0..t_len).rev() {
        path[t] = cur;
        cur = back[t][cur];
    }
    path
}

/// 148-element interpretable mixing parameter matrix matching Faust console & ONNX DMC v1.
#[derive(Debug, Clone)]
pub struct ParamMatrix148 {
    pub values: [f32; 148],
}

impl Default for ParamMatrix148 {
    fn default() -> Self {
        let mut values = [0.0f32; 148];
        values[0] = 95.0;   // HPF Hz
        values[1] = 18.0;   // dB/oct
        values[2] = 360.0;  // boxy Hz
        values[3] = 4.5;    // boxy Q
        values[4] = -2.2;   // boxy cut dB
        values[5] = 3400.0; // harsh Hz
        values[6] = 5.2;    // harsh Q
        values[7] = -1.8;   // harsh cut dB
        values[10] = -6.0;  // Arabic de-esser max dB
        values[13] = 4.0;   // FET ratio
        values[17] = 2.5;   // Opto ratio
        values[37] = -10.5; // Target LUFS
        values[38] = -1.0;  // True Peak dBTP ceiling
        Self { values }
    }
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

/// FIX #1: Independent `tpl_cad` correlation + parabolic refine strictly on `score_vec`.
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
        let tonic_true = 202.5;
        let hist = build_ring(&bayati, tonic_true, 12.0);
        let cad = build_ring(&[0.0], tonic_true, 12.0);
        let tpl_full = build_ring(&bayati, 0.0, 18.0);
        let tpl_cad = build_ring(&[0.0], 0.0, 20.0);

        let (est_tonic, score) = lock_maqam_floating_tonic(&hist, &cad, &tpl_full, &tpl_cad);
        let err = circular_diff_cents(est_tonic, tonic_true).abs();
        assert!(err < 1.5, "Expected tonic within 1.5c, got err={err}");
        assert!(score > 0.9);
    }

    #[test]
    fn test_stream_packet_roundtrip() {
        let pkt = StreamPacket {
            seq: 42,
            sample_index: 9600 * 42,
            sample_rate: 48_000,
            pcm: vec![0.1, -0.25, 0.75, 0.0],
        };
        let encoded = pkt.encode();
        let decoded = StreamPacket::decode(&encoded).unwrap();
        assert_eq!(decoded, pkt);
    }

    #[test]
    fn test_clock_drift_tracker_ppm() {
        let mut tr = ClockDriftTracker::default();
        tr.record(0.0, 2208.0);
        tr.record(10.0, 2220.0); // +12 samples over 10s @ 48kHz = +25 ppm
        let ppm = tr.drift_ppm(48_000.0);
        assert!((ppm - 25.0).abs() < 0.01, "Expected 25 ppm, got {ppm}");
    }

    #[test]
    fn test_double_talk_detector_with_hangover() {
        let mut dtd = DoubleTalkDetector::default();
        assert!(!dtd.check(0.01, 0.08));
        assert!(dtd.check(0.22, 0.08)); // Vocal enters -> hold
        assert!(dtd.check(0.01, 0.08)); // Hangover still protects tail!
        assert!(dtd.check(0.01, 0.08));
        assert!(!dtd.check(0.01, 0.08)); // Hangover expired
    }

    #[test]
    fn test_urab_safe_protects_fast_ornaments() {
        let slow = urab_safe_shift_cents(25.0, 80.0, 0.72, 8.0, 950.0);
        let fast = urab_safe_shift_cents(25.0, 2200.0, 0.72, 8.0, 950.0);
        assert!(slow.abs() > 6.0, "Steady note should be corrected, got {slow}");
        assert!(fast.abs() < 0.5, "Fast 'Urab ornament must remain untouched, got {fast}");
    }

    #[test]
    fn test_safe_modal_pedal_prevents_saba_clash() {
        let saba = [0.0, 150.0, 300.0, 400.0, 700.0, 800.0, 1000.0];
        assert_eq!(select_safe_pedal_interval_cents(&saba, 0), 700.0);
        let diminished = [0.0, 150.0, 300.0, 400.0, 600.0, 800.0, 1000.0];
        assert_eq!(select_safe_pedal_interval_cents(&diminished, 0), 1200.0);
    }

    #[test]
    fn test_viterbi_modulation_tracks_bayati_to_hijaz() {
        let emissions = vec![
            vec![0.95, 0.3],
            vec![0.92, 0.4],
            vec![0.35, 0.96],
            vec![0.30, 0.94],
            vec![0.91, 0.38],
        ];
        let path = viterbi_decode_modulations(&emissions, 0.2);
        assert_eq!(path, vec![0, 0, 1, 1, 0]);
    }

    #[test]
    fn test_beat_grid_phase_locker_fixes_issue_117_drift() {
        let target = vec![500.0, 1000.0, 1500.0, 2000.0];
        let drifted = vec![542.0, 965.0, 1558.0, 2400.0]; // 2400 outside 80ms cap
        let anchors = align_onsets_to_beat_grid_ms(&drifted, &target, 80.0);
        assert_eq!(anchors.len(), 4); // (0,0) + 3 snapped anchors
        assert_eq!(anchors[1], (542.0, 500.0));
        assert_eq!(anchors[2], (965.0, 1000.0));
    }

    #[test]
    fn test_param_matrix_148_defaults() {
        let p = ParamMatrix148::default();
        assert_eq!(p.values.len(), 148);
        assert_eq!(p.values[37], -10.5);
        assert_eq!(p.values[38], -1.0);
    }

    #[test]
    fn test_ebur128_closed_loop_trim() {
        assert_eq!(ebur128_closed_loop_trim_db(-10.5, -10.4), 0.0);
        assert!((ebur128_closed_loop_trim_db(-10.5, -11.7) - 1.2).abs() < 1e-6);
        assert_eq!(ebur128_closed_loop_trim_db(-10.5, -20.0), 4.0);
    }
}
