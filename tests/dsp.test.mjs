/**
 * MaqamFlow Studio — Complete Research Spec Automated Test Suite (12 Checks)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RHYTHM_KITS_40, renderReferenceBeat } from '../js/dsp/reference-beats.js';
import { generateDemoVocalTake } from '../js/synth-demo.js';
import { cancelReferenceBleed, estimateGccPhatOffset } from '../js/dsp/bleed-canceller.js';
import {
  MAQAM_CATALOG,
  extractF0Yin,
  classifyMaqam240,
  computeUrabSafeShiftCurve,
  applyUrabSafePitchShift,
  trackAjnasModulations,
} from '../js/dsp/maqam-pitch.js';
import { buildMicrotonalArrangement, selectSafePedalIntervalCents } from '../js/dsp/arrangement.js';
import { mixAndMasterSession } from '../js/dsp/mixer-master.js';
import { encodeWav24Stereo } from '../js/dsp/wav-encoder.js';
import { simulateZeroWaitStream } from '../js/dsp/streaming-engine.js';
import { createStreamServer } from '../server/stream-server.mjs';

const SR = 48000;

console.log('▶ 1. Verifying 56 Maqamat catalog & 40 Multi-Stem Khaleeji/Arabic rhythm kits...');
assert.equal(MAQAM_CATALOG.length, 56, `Expected 56 Maqamat, got ${MAQAM_CATALOG.length}`);
assert.equal(new Set(MAQAM_CATALOG.map((m) => m.id)).size, 56, 'Duplicate Maqam IDs detected');
assert.equal(RHYTHM_KITS_40.length, 40, `Expected 40 rhythm kits, got ${RHYTHM_KITS_40.length}`);
assert.equal(new Set(RHYTHM_KITS_40.map((k) => k.id)).size, 40, 'Duplicate kit IDs detected');
console.log('   ✅ 56 unique Maqamat + 40 unique Khaleeji/Arabic kits verified!');

console.log('▶ 2. Verifying Zero-Wait 200ms Streaming Engine & Clock Drift tracker...');
const refBeat = renderReferenceBeat({ styleId: 'sheila_choir_bed', bpm: 88, durationSec: 12.0, sampleRate: SR });
const demoBayati = generateDemoVocalTake({
  refBeat,
  maqamId: 'bayati',
  tonicNoteOffsetCents: 200,
  driftCents: 26,
  addBleed: true,
  bleedLevel: 0.30,
  bleedLagMs: 46,
  roomNoiseLevel: 0.006,
});
const streamSess = simulateZeroWaitStream(demoBayati.micPcm, refBeat.mono, SR, 200);
const streamRep = streamSess.flushTailReport(1400, 12.0);
console.log(`   Stream: ${streamRep.chunksProcessed} chunks, pre=${streamRep.preProcessedPct.toFixed(1)}%, gccLocked=${streamRep.gccLocked}, lag=${streamRep.gccLagMs.toFixed(2)}ms`);
assert.ok(streamRep.chunksProcessed >= 55, 'Expected ~60 chunks of 200ms');
assert.equal(streamRep.gccLocked, true, 'Expected streaming GCC-PHAT lock');
assert.ok(Math.abs(streamRep.gccLagMs - 46) < 4.0, 'Streaming lag lock drifted');

console.log('▶ 3. Verifying GCC-PHAT + FDKF + DTD bleed cancellation...');
const gcc = estimateGccPhatOffset(demoBayati.micPcm, refBeat.mono, SR, 240);
const bleedRes = cancelReferenceBleed({
  micPcm: demoBayati.micPcm,
  refMono: refBeat.mono,
  sampleRate: SR,
  beatPositions: refBeat.beatGrid.beatPositions,
  enableCanceller: true,
});
console.log(`   GCC=${gcc.lagMs.toFixed(2)}ms (PSR ${gcc.psr.toFixed(1)}), ERLE=${bleedRes.erleDb.toFixed(2)} dB, DTD=${bleedRes.dtdHoldPct.toFixed(1)}%`);
assert.ok(bleedRes.erleDb > 3.0, `Expected ERLE > 3 dB, got ${bleedRes.erleDb.toFixed(2)}`);
assert.ok(bleedRes.dtdHoldPct > 10.0, 'Expected DTD vocal protection');

console.log('▶ 4. Verifying 56-Maqam classification (Bayati/Najdi family + score_vec refine)...');
const pitchData = extractF0Yin(bleedRes.cleanPcm, SR, 70, 900);
const maqamRes = classifyMaqam240(pitchData, 'auto');
console.log(`   Top 3 of 56: ${maqamRes.topCandidates.slice(0, 3).map((c) => `${c.maqam.id}:${c.score.toFixed(3)}`).join(', ')}`);
assert.ok(maqamRes.topCandidates.slice(0, 3).some((c) => c.maqam.family === 'بياتي'), 'Expected Bayati family in top 3 of 56 Maqamat');

console.log('▶ 5. Verifying Viterbi Ajnas modulation tracker...');
const modTrack = trackAjnasModulations({
  pitchData,
  tonicCents: maqamRes.detected.exactTonicCents,
  globalMaqamId: maqamRes.detected.maqam.id,
});
console.log(`   Modulation spans: ${modTrack.spans.map((s) => `${s.maqamId}(${s.startSec.toFixed(1)}-${s.endSec.toFixed(1)}s)`).join(' -> ')}`);
assert.ok(modTrack.spans.length >= 1);

console.log('▶ 6. Verifying Urab-Safe TD-PSOLA pitch correction...');
const shiftInfo = computeUrabSafeShiftCurve(pitchData, maqamRes.detected.scaleCentsRing);
const shifted = applyUrabSafePitchShift(bleedRes.cleanPcm, pitchData, shiftInfo.shiftSemitones, SR);
console.log(`   Err: ${shiftInfo.meanErrBeforeCents.toFixed(1)}c -> ${shiftInfo.meanErrAfterCents.toFixed(1)}c, protected=${shiftInfo.protectedPct.toFixed(1)}%`);
assert.ok(shiftInfo.meanErrAfterCents < shiftInfo.meanErrBeforeCents);
assert.equal(shifted.correctedPcm.length, bleedRes.cleanPcm.length);

console.log('▶ 7. Verifying safe modal pedal interval check (FIX #4)...');
assert.equal(selectSafePedalIntervalCents([0, 150, 300, 400, 700, 800, 1000], 0), 700);
assert.equal(selectSafePedalIntervalCents([0, 150, 300, 400, 600, 800, 1000], 0), 1200);
assert.equal(selectSafePedalIntervalCents([0, 150, 350, 500, 650, 850, 1050], 0), 500);

console.log('▶ 8. Verifying full 8-instrument ensemble + Ah\'at + Path 5-b hybrid texture...');
const arr5b = buildMicrotonalArrangement({
  beatGrid: refBeat.beatGrid,
  refBpm: refBeat.bpm,
  maqamId: maqamRes.detected.maqam.id,
  tonicCents: maqamRes.detected.exactTonicCents,
  pitchData,
  totalSamples: demoBayati.micPcm.length,
  sampleRate: SR,
  styleId: 'sheila_choir_bed',
  hasAhat: true,
  mode: '5b',
});
console.log(`   Active instruments (5-b): ${arr5b.activeInstruments.join(', ')} | Lazzma fills=${arr5b.lazzmaCount}`);
assert.ok(arr5b.activeInstruments.includes('ahat_choir'));
assert.ok(arr5b.activeInstruments.includes('hybrid_lora_texture'));
assert.ok(arr5b.activeInstruments.includes('oud') && arr5b.activeInstruments.includes('cello'));

console.log('▶ 9. Verifying 148-param mixer & Closed-Loop EBU R128 mastering (FIX #5)...');
const mix = mixAndMasterSession({ vocalPcm: shifted.correctedPcm, arrangement: arr5b, refBeat, minF0Hz: maqamRes.minF0, sampleRate: SR });
console.log(`   EBU R128: pre=${mix.telemetry.preLufs.toFixed(2)} pass1=${mix.telemetry.pass1Lufs.toFixed(2)} final=${mix.telemetry.finalLufs.toFixed(2)} TP=${mix.telemetry.truePeakDb.toFixed(2)} dBTP`);
assert.equal(mix.params.paramCount, 148);
assert.ok(mix.telemetry.truePeakDb <= -0.95);
assert.ok(Math.abs(mix.telemetry.finalLufs - mix.telemetry.targetLufs) < 1.2);

console.log('▶ 10. Verifying 24-bit Stereo WAV RIFF output...');
const wav = encodeWav24Stereo(mix.masterL, mix.masterR, SR);
assert.equal(wav.size, 44 + mix.masterL.length * 6);

console.log('▶ 11. Verifying Faust DSP, Modal GPU, ML training & IP audit files...');
for (const f of [
  'dsp-faust/maqamflow_console.dsp',
  'gpu-workers/modal_app.py',
  'ml-training/train_dmc_nablafx.py',
  'ml-training/train_maqam_lora_acestep.py',
  'docs/LEGAL-IP-AUDIT.md',
  'server/stream-server.mjs',
]) {
  assert.ok(fs.existsSync(f), `Missing deliverable file: ${f}`);
}
const faustCode = fs.readFileSync('dsp-faust/maqamflow_console.dsp', 'utf8');
assert.ok(faustCode.includes('fi.highpass(3') && faustCode.includes('unmaskBand(950') && faustCode.includes('msEnhance'));

console.log('▶ 12. Verifying WebSocket streaming server /healthz...');
const srv = createStreamServer();
await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
const port = srv.address().port;
const res = await fetch(`http://127.0.0.1:${port}/healthz`);
const body = await res.json();
srv.close();
assert.equal(body.ok, true);
console.log(`   Stream Server healthz OK on ephemeral port ${port}: ${JSON.stringify(body)}`);

console.log('\n✅ ALL 12 FULL-RESEARCH-SPEC CHECKS PASSED!');
