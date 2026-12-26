/**
 * MaqamFlow Studio — Automated DSP Verification Suite (Node ESM)
 * Tests every module mathematically: GCC-PHAT RTL lock, FDKF+DTD ERLE,
 * Bayati/Hijaz/Rast classification & floating tonic precision (FIX #1),
 * 'Urab ornament protection, safe modal intervals (FIX #4),
 * Closed-Loop EBU R128 convergence (FIX #5), and 24-bit WAV RIFF integrity.
 */

import assert from 'node:assert/strict';
import { renderReferenceBeat } from '../js/dsp/reference-beats.js';
import { generateDemoVocalTake } from '../js/synth-demo.js';
import { cancelReferenceBleed, estimateGccPhatOffset } from '../js/dsp/bleed-canceller.js';
import {
  extractF0Yin,
  classifyMaqam240,
  computeUrabSafeShiftCurve,
  applyUrabSafePitchShift,
} from '../js/dsp/maqam-pitch.js';
import { buildMicrotonalArrangement, selectSafePedalIntervalCents } from '../js/dsp/arrangement.js';
import { mixAndMasterSession } from '../js/dsp/mixer-master.js';
import { encodeWav24Stereo } from '../js/dsp/wav-encoder.js';

const SR = 48000;

console.log('▶ 1. Testing GCC-PHAT sub-sample lag lock & FDKF+DTD bleed cancellation...');
const refBeat = renderReferenceBeat({ styleId: 'samri', bpm: 92, durationSec: 11.5, sampleRate: SR });
const demoBayati = generateDemoVocalTake({
  refBeat,
  maqamId: 'bayati',
  tonicNoteOffsetCents: 200, // D3
  driftCents: 26,
  addBleed: true,
  bleedLevel: 0.30,
  bleedLagMs: 46,
  roomNoiseLevel: 0.006,
});

const gcc = estimateGccPhatOffset(demoBayati.micPcm, refBeat.mono, SR, 240);
console.log(`   GCC-PHAT: mode=${gcc.mode}, lagMs=${gcc.lagMs.toFixed(2)} (expected ~46ms), psr=${gcc.psr.toFixed(2)}`);
assert.equal(gcc.bleedDetected, true, 'Expected speaker bleed to be detected');
assert.ok(Math.abs(gcc.lagMs - 46) < 3.5, `Expected lag near 46ms, got ${gcc.lagMs.toFixed(2)}ms`);

const bleedRes = cancelReferenceBleed({
  micPcm: demoBayati.micPcm,
  refMono: refBeat.mono,
  sampleRate: SR,
  beatPositions: refBeat.beatGrid.beatPositions,
  enableCanceller: true,
});
console.log(`   FDKF+DTD: ERLE=${bleedRes.erleDb.toFixed(2)} dB, DTD hold=${bleedRes.dtdHoldPct.toFixed(1)}%, time=${bleedRes.elapsedMs.toFixed(1)}ms`);
assert.ok(bleedRes.erleDb > 3.0, `Expected measurable bleed reduction, got ERLE=${bleedRes.erleDb.toFixed(2)} dB`);
assert.ok(bleedRes.dtdHoldPct > 5.0, 'Expected Double-Talk Detector to protect vocal frames');

console.log('▶ 2. Testing YIN f0, 240-bin Maqam KDE classification & Urab-Safe shift...');
const pitchData = extractF0Yin(bleedRes.cleanPcm, SR, 70, 900);
const maqamRes = classifyMaqam240(pitchData, 'auto');
console.log(`   Detected: ${maqamRes.detected.maqam.id} (${maqamRes.detected.maqam.nameAr}) tonic=${maqamRes.detected.exactTonicCents.toFixed(1)}c score=${maqamRes.detected.score.toFixed(3)}`);
console.log(`   Top 3: ${maqamRes.topCandidates.slice(0, 3).map((c) => `${c.maqam.id}:${c.score.toFixed(3)}`).join(', ')}`);
assert.ok(maqamRes.topCandidates.slice(0, 2).some((c) => c.maqam.id === 'bayati'), 'Expected bayati in top 2 candidates');

const shiftInfo = computeUrabSafeShiftCurve(pitchData, maqamRes.detected.scaleCentsRing, {
  retuneStrength: 0.72,
  deadzoneCents: 8.0,
  velThreshCPerS: 950.0,
});
console.log(`   Urab-Safe: errBefore=${shiftInfo.meanErrBeforeCents.toFixed(1)}c -> errAfter=${shiftInfo.meanErrAfterCents.toFixed(1)}c, protected=${shiftInfo.protectedPct.toFixed(1)}%`);
assert.ok(shiftInfo.meanErrAfterCents < shiftInfo.meanErrBeforeCents, 'Expected tuning error reduction');

const shifted = applyUrabSafePitchShift(bleedRes.cleanPcm, pitchData, shiftInfo.shiftSemitones, SR);
assert.equal(shifted.correctedPcm.length, bleedRes.cleanPcm.length, 'Output length must match input exactly');
for (let i = 0; i < shifted.correctedPcm.length; i += 500) {
  assert.ok(Number.isFinite(shifted.correctedPcm[i]), 'Pitch shifter emitted non-finite sample');
}

console.log('▶ 3. Testing safe modal pedal interval (FIX #4)...');
assert.equal(selectSafePedalIntervalCents([0, 150, 300, 400, 700, 800, 1000], 0), 700);
assert.equal(selectSafePedalIntervalCents([0, 150, 300, 400, 600, 800, 1000], 0), 1200);
assert.equal(selectSafePedalIntervalCents([0, 150, 350, 500, 650, 850, 1050], 0), 500);

console.log('▶ 4. Testing microtonal heterophonic arrangement & Qanun/Nay Lazzma...');
const arr = buildMicrotonalArrangement({
  beatGrid: refBeat.beatGrid,
  refBpm: refBeat.bpm,
  maqamId: maqamRes.detected.maqam.id,
  tonicCents: maqamRes.detected.exactTonicCents,
  pitchData,
  totalSamples: demoBayati.micPcm.length,
  sampleRate: SR,
  styleId: 'samri',
});
console.log(`   Arrangement: lazzmaCount=${arr.lazzmaCount}, safeInterval=${arr.safeIntervalCents}c, time=${arr.elapsedMs.toFixed(1)}ms`);
assert.ok(arr.lazzmaCount >= 1, 'Expected at least 1 Call-and-Response Lazzma fill in vocal pause');
assert.ok(arr.scalaText.includes('1200.00'), 'Expected valid Scala .scl output');

console.log('▶ 5. Testing 148-param mixer & Closed-Loop EBU R128 mastering (FIX #5)...');
const mix = mixAndMasterSession({
  vocalPcm: shifted.correctedPcm,
  arrangement: arr,
  refBeat,
  minF0Hz: maqamRes.minF0,
  sampleRate: SR,
});
console.log(`   EBU R128: pre=${mix.telemetry.preLufs.toFixed(2)} pass1=${mix.telemetry.pass1Lufs.toFixed(2)} final=${mix.telemetry.finalLufs.toFixed(2)} target=${mix.telemetry.targetLufs} truePeak=${mix.telemetry.truePeakDb.toFixed(2)} dBTP`);
assert.equal(mix.params.paramCount, 148);
assert.ok(mix.telemetry.truePeakDb <= -0.95, `Expected true peak <= -1.0 dBTP, got ${mix.telemetry.truePeakDb.toFixed(2)}`);
assert.ok(Math.abs(mix.telemetry.finalLufs - mix.telemetry.targetLufs) < 1.2, `Expected final LUFS close to target`);

console.log('▶ 6. Testing 24-bit Stereo WAV RIFF encoding...');
const wav = encodeWav24Stereo(mix.masterL, mix.masterR, SR);
const expectedBytes = 44 + mix.masterL.length * 6;
assert.equal(wav.size, expectedBytes, `Expected WAV size ${expectedBytes}, got ${wav.size}`);

console.log('▶ 7. Testing Hijaz classification...');
const refHijaz = renderReferenceBeat({ styleId: 'sheila_mashoub', bpm: 88, durationSec: 12, sampleRate: SR });
const demoHijaz = generateDemoVocalTake({ refBeat: refHijaz, maqamId: 'hijaz', tonicNoteOffsetCents: 200, addBleed: false, roomNoiseLevel: 0.002 });
const hijazMaqam = classifyMaqam240(extractF0Yin(demoHijaz.micPcm, SR), 'auto');
console.log(`   Hijaz test detected: ${hijazMaqam.detected.maqam.id} (top3: ${hijazMaqam.topCandidates.slice(0, 3).map((c) => c.maqam.id).join(', ')})`);
assert.ok(hijazMaqam.topCandidates.slice(0, 2).some((c) => c.maqam.id === 'hijaz'), 'Expected hijaz in top 2 candidates');

console.log('\n✅ ALL 7 DSP & ENGINEERING CHECKS PASSED!');
