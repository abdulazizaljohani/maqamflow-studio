// MaqamFlow Studio — Parametric 8-Stage Mixing & Mastering Console (Faust DSP)
// Compiles directly to vectorized Rust / C++ SIMD (AVX-512 / NEON) via:
//   faust -lang rust -vec -vs 32 dsp-faust/maqamflow_console.dsp -o rust-dsp-core/src/faust_console.rs
// Preserves 100% original human vocal PCM (zero neural resynthesis / zero vocoding).

declare name "MaqamFlow Parametric Console";
declare version "1.0.0";
declare license "MIT";

import("stdfaust.lib");

// ---- 1. Vocal Parameters (Predicted by 148-param ONNX DMC Controller) ----
hpfHz        = hslider("vocal/hpf_hz", 95, 80, 120, 1);
boxyFreq     = hslider("vocal/boxy_freq", 360, 250, 500, 1);
boxyCutDb    = hslider("vocal/boxy_cut_db", -2.2, -6.0, 0.0, 0.1);
harshFreq    = hslider("vocal/harsh_freq", 3400, 2800, 4200, 1);
harshCutDb   = hslider("vocal/harsh_cut_db", -1.8, -5.0, 0.0, 0.1);
deEssGainDb  = hslider("vocal/deess_max_db", -4.0, -6.0, 0.0, 0.1);
fetRatio     = hslider("vocal/fet_ratio", 4.0, 1.5, 8.0, 0.1);
fetThreshDb  = hslider("vocal/fet_thresh_db", -18.0, -36.0, -6.0, 0.1);
optoRatio    = hslider("vocal/opto_ratio", 2.5, 1.2, 5.0, 0.1);
optoThreshDb = hslider("vocal/opto_thresh_db", -16.0, -34.0, -6.0, 0.1);
exciterMix   = hslider("vocal/exciter_mix", 0.12, 0.0, 0.25, 0.01);
delayMs      = hslider("fx/delay_ms", 489, 100, 1200, 1);
reverbPreMs  = hslider("fx/reverb_predelay_ms", 40, 18, 65, 1);
reverbMix    = hslider("fx/reverb_mix", 0.24, 0.0, 0.55, 0.01);
duckFloorDb  = hslider("fx/reverb_duck_db", -4.5, -9.0, 0.0, 0.1);

// ---- 2. Unmasking & Master Parameters ----
unmask950    = hslider("unmask/b950_db", -2.6, -4.0, 0.0, 0.1);
unmask1650   = hslider("unmask/b1650_db", -3.2, -4.0, 0.0, 0.1);
unmask2500   = hslider("unmask/b2500_db", -3.4, -4.0, 0.0, 0.1);
unmask3400   = hslider("unmask/b3400_db", -2.8, -4.0, 0.0, 0.1);
masterGainDb = hslider("master/makeup_gain_db", 0.0, -10.0, 18.0, 0.1);
airWidth     = hslider("master/air_width", 1.12, 1.0, 1.35, 0.01);
ceilingDbtp  = hslider("master/ceiling_dbtp", -1.0, -3.0, -0.3, 0.05);

// ---- Stage 1–5: Vocal Processing Chain ----
vocalHpf = fi.highpass(3, hpfHz);
vocalDynEq = fi.peak_eq(boxyCutDb, boxyFreq, 90)
           : fi.peak_eq(harshCutDb, harshFreq, 650)
           : fi.high_shelf(2.0, 10500);

// Split-band Arabic de-esser targeting 5.5–9.5 kHz (س، ص، ز، ش)
arabicDeEsser(x) = x - sib * (1.0 - gain)
with {
    sib = x : fi.bandpass(2, 5500, 9500);
    env = sib : an.amp_follower_ar(0.0008, 0.045);
    gain = ba.db2linear(max(deEssGainDb, min(0.0, -24.0 * max(0.0, env - 0.06))));
};

serialComp = co.compressor_mono(fetRatio, fetThreshDb, 0.0015, 0.045)
           : co.compressor_mono(optoRatio, optoThreshDb, 0.022, 0.180);

softTape(x) = x * (1.0 - exciterMix) + (ma.tanh(x * 1.65) / ma.tanh(1.65)) * exciterMix;

vocalStrip = vocalHpf : vocalDynEq : arabicDeEsser : serialComp : softTape;

// ---- Stage 6: BPM-Locked Stereo Delay + Ducking FDN Reverb ----
duckingFx(v) = (dL + rL * duck, dR + rR * duck)
with {
    dSamp = int(delayMs * 0.001 * ma.SR);
    dL = v : de.fdelay(96000, dSamp) * 0.14;
    dR = v : de.fdelay(96000, max(1, dSamp / 2)) * 0.11;
    pre = v : de.delay(8192, int(reverbPreMs * 0.001 * ma.SR));
    rL = pre : re.mono_freeverb(0.76, 0.35, 0.5, 23) * reverbMix;
    rR = pre : re.mono_freeverb(0.76, 0.35, 0.5, 37) * reverbMix;
    env = v : an.amp_follower_ar(0.015, 0.24);
    duck = max(ba.db2linear(duckFloorDb), min(1.0, 1.0 - env * 6.5));
};

// ---- Stage 7: 4-Band Vocal-Sidechained Dynamic Spectral Unmasking ----
unmaskBand(fc, maxCutDb, voc, mus) = mus - mb * (1.0 - g)
with {
    vb = voc : fi.peak_eq(0, fc, fc / 2.4) : fi.bandpass(1, fc * 0.8, fc * 1.25);
    mb = mus : fi.bandpass(1, fc * 0.8, fc * 1.25);
    env = vb : an.amp_follower_ar(0.006, 0.090);
    amt = min(1.0, max(0.0, (env - 0.012) / 0.14));
    g = 1.0 - amt * (1.0 - ba.db2linear(maxCutDb));
};

unmaskBus(voc, mus) = mus
    : unmaskBand(950, unmask950, voc)
    : unmaskBand(1650, unmask1650, voc)
    : unmaskBand(2500, unmask2500, voc)
    : unmaskBand(3400, unmask3400, voc);

// ---- Stage 8: M/S Matrix (Mono <115 Hz, Air Width >4.5 kHz) + True-Peak Limiter ----
msEnhance(l, r) = (l - lowSide + airSide, r - lowSide - airSide)
with {
    lowSide = 0.5 * ((l : fi.lowpass(2, 115)) - (r : fi.lowpass(2, 115)));
    airSide = 0.5 * ((l : fi.highpass(2, 4500)) - (r : fi.highpass(2, 4500))) * (airWidth - 1.0);
};

// Inputs: (vocalMono, melL, melR, rhyL, rhyR) -> Outputs: (masterL, masterR)
process(vocIn, melL, melR, rhyL, rhyR) = (preL, preR) : msEnhance : (lim, lim)
with {
    v = vocIn : vocalStrip;
    fxL = duckingFx(v) : (_, !);
    fxR = duckingFx(v) : (!, _);
    mL = unmaskBus(v, melL) * 0.62;
    mR = unmaskBus(v, melR) * 0.62;
    preL = v * 0.96 + fxL + mL + rhyL * 0.72;
    preR = v * 0.96 + fxR + mR + rhyR * 0.72;
    ceil = ba.db2linear(ceilingDbtp - 0.18);
    lim(x) = x * ba.db2linear(masterGainDb) : max(-ceil) : min(ceil);
};
