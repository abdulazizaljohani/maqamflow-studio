/**
 * MaqamFlow Studio — Full Research Spec Controller
 * Drives: 56 Maqamat + Viterbi Ajnas modulation, 40 proprietary Khaleeji/Arabic rhythm kits,
 * 8 Eastern instruments + Ah'at choir, Path 5-a / 5-b switcher, Zero-Wait 200ms streaming session
 * with Clock Drift tracking, instant A/B toggle, 4 live studio canvases, 3 research benchmark charts,
 * and 24-bit WAV / Scala .scl / 148-params JSON export.
 */

import { RHYTHM_KITS_40, RHYTHM_STYLES, renderReferenceBeat, generateCountInBuffer } from './dsp/reference-beats.js';
import { cancelReferenceBleed } from './dsp/bleed-canceller.js';
import {
  MAQAM_CATALOG,
  extractF0Yin,
  classifyMaqam240,
  computeUrabSafeShiftCurve,
  applyUrabSafePitchShift,
  trackAjnasModulations,
} from './dsp/maqam-pitch.js';
import { buildMicrotonalArrangement } from './dsp/arrangement.js';
import { mixAndMasterSession } from './dsp/mixer-master.js';
import { encodeWav24Stereo, triggerDownload } from './dsp/wav-encoder.js';
import { simulateZeroWaitStream } from './dsp/streaming-engine.js';
import { generateDemoVocalTake } from './synth-demo.js';
import {
  drawWaveformSync,
  drawMaqamWheel,
  drawPitchTrajectory,
  drawUnmaskMeters,
} from './visualizers.js';
import {
  drawComparisonChart,
  drawLatencyWaterfall,
  drawTetComparisonChart,
} from './research-charts.js';
import { linToDb, clamp } from './dsp/fft.js';

const el = (id) => document.getElementById(id);

const INST_LABELS_AR = {
  bass: 'باص مقامي',
  cello: 'تشيللو',
  strings: 'كمانات عربية',
  oud: 'عود',
  qanun: 'قانون',
  nay: 'ناي',
  kola: 'كولة',
  rababa: 'ربابة',
  ahat_choir: 'كورال آهات',
  hybrid_lora_texture: 'نسيج 5-ب مقفل الشبكة',
};

const ui = {
  statusDot: el('statusDot'),
  statusText: el('statusText'),
  srBadge: el('srBadge'),
  hwWarning: el('hwWarning'),
  hwWarningText: el('hwWarningText'),
  btnDemo: el('btnDemo'),
  btnRecord: el('btnRecord'),
  fileUpload: el('fileUpload'),
  liveMeterFill: el('liveMeterFill'),
  liveMeterDb: el('liveMeterDb'),
  selStyle: el('selStyle'),
  rngBpm: el('rngBpm'),
  bpmVal: el('bpmVal'),
  selMaqam: el('selMaqam'),
  rngRetune: el('rngRetune'),
  retuneVal: el('retuneVal'),
  selDemoMaqam: el('selDemoMaqam'),
  selArchPath: el('selArchPath'),
  chkBleed: el('chkBleed'),
  countInBar: el('countInBar'),
  countInText: el('countInText'),
  btnPlay: el('btnPlay'),
  btnStopPlay: el('btnStopPlay'),
  timeReadout: el('timeReadout'),
  abButtons: [...document.querySelectorAll('.ab-btn')],
  mTotalMs: el('mTotalMs'),
  mMaqam: el('mMaqam'),
  mBleed: el('mBleed'),
  mUrab: el('mUrab'),
  mLufs: el('mLufs'),
  syncDetail: el('syncDetail'),
  tonicDetail: el('tonicDetail'),
  pitchErrDetail: el('pitchErrDetail'),
  lufsLoopNote: el('lufsLoopNote'),
  candidateList: el('candidateList'),
  instBadges: el('instBadges'),
  modSpans: el('modSpans'),
  pipelineBreakdown: el('pipelineBreakdown'),
  cvWaveform: el('cvWaveform'),
  cvMaqam: el('cvMaqam'),
  cvPitch: el('cvPitch'),
  cvUnmask: el('cvUnmask'),
  cvBenchCompare: el('cvBenchCompare'),
  cvBenchWaterfall: el('cvBenchWaterfall'),
  cvBenchTet: el('cvBenchTet'),
  btnExpMaster: el('btnExpMaster'),
  btnExpVocal: el('btnExpVocal'),
  btnExpArr: el('btnExpArr'),
  btnExpScala: el('btnExpScala'),
  btnExpJson: el('btnExpJson'),
};

const state = {
  audioCtx: null,
  isRecording: false,
  recStream: null,
  workletNode: null,
  micChunks: [],
  recBeatSource: null,
  recStartSampleRate: 48000,
  reportedLatencyMs: 0,

  session: null,
  activeMode: 'master',
  isPlaying: false,
  playSource: null,
  playStartCtxTime: 0,
  playOffsetSec: 0,
  rafId: null,
};

function setStatus(text, kind = 'ready') {
  ui.statusText.textContent = text;
  ui.statusDot.className = 'status-indicator';
  if (kind === 'busy') ui.statusDot.classList.add('busy');
  if (kind === 'recording') ui.statusDot.classList.add('recording');
}

function showHwWarning(msg) {
  ui.hwWarning.classList.toggle('hidden', !msg);
  ui.hwWarningText.textContent = msg || '';
}

function ensureAudioContext() {
  if (!state.audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new AudioCtx({ sampleRate: 48000 });
  }
  if (state.audioCtx.state === 'suspended') state.audioCtx.resume();
  ui.srBadge.textContent = `${state.audioCtx.sampleRate / 1000} kHz · Float32`;
  return state.audioCtx;
}

function populateSelectors() {
  // 40 Rhythm kits grouped by family
  const kitFamilies = new Map();
  for (const k of RHYTHM_KITS_40) {
    if (!kitFamilies.has(k.family)) kitFamilies.set(k.family, []);
    kitFamilies.get(k.family).push(k);
  }
  ui.selStyle.innerHTML = '';
  for (const [fam, list] of kitFamilies.entries()) {
    const grp = document.createElement('optgroup');
    grp.label = `${fam} (${list.length})`;
    for (const st of list) {
      const opt = document.createElement('option');
      opt.value = st.id;
      opt.textContent = `${st.nameAr} — ${st.defaultBpm} BPM`;
      grp.appendChild(opt);
    }
    ui.selStyle.appendChild(grp);
  }
  ui.selStyle.value = 'samri';

  // 56 Maqamat grouped by family
  const mFamilies = new Map();
  for (const m of MAQAM_CATALOG) {
    if (!mFamilies.has(m.family)) mFamilies.set(m.family, []);
    mFamilies.get(m.family).push(m);
  }
  ui.selMaqam.innerHTML = '<option value="auto">كشف تلقائي ذكي (56 مقاماً × 240 خانة)</option>';
  for (const [fam, list] of mFamilies.entries()) {
    const grp = document.createElement('optgroup');
    grp.label = `عائلة ${fam} (${list.length})`;
    for (const m of list) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = `${m.nameAr} (${m.region})`;
      grp.appendChild(opt);
    }
    ui.selMaqam.appendChild(grp);
  }
}

function updateLiveMeter(rms) {
  const db = linToDb(rms, -60);
  const pct = clamp(((db + 55) / 55) * 100, 0, 100);
  ui.liveMeterFill.style.width = `${pct}%`;
  ui.liveMeterDb.textContent = db <= -59 ? '-∞ dB' : `${db.toFixed(1)} dB`;
}

function createStereoAudioBuffer(ctx, left, right, sr) {
  const buf = ctx.createBuffer(2, left.length, sr);
  buf.copyToChannel(left, 0);
  buf.copyToChannel(right, 1);
  return buf;
}

async function runProductionPipeline({ rawMicPcm, refBeat, sampleRate, reportedLatencyMs = 0, label = '' }) {
  const pipelineStart = performance.now();
  setStatus(`جاري المعالجة (${label})...`, 'busy');
  await new Promise((r) => setTimeout(r, 16));

  const enableBleed = ui.chkBleed.checked;
  const overrideMaqam = ui.selMaqam.value;
  const retuneStrength = Number(ui.rngRetune.value) / 100;
  const archMode = ui.selArchPath.value;

  // Zero-Wait 200ms Streaming Simulation + Clock Drift telemetry
  const streamSess = simulateZeroWaitStream(rawMicPcm, refBeat.mono, sampleRate, 200);

  // 1) Bleed Cancellation (GCC-PHAT + FDKF + DTD + bounded -14 dB gate)
  const bleedRes = cancelReferenceBleed({
    micPcm: rawMicPcm,
    refMono: refBeat.mono,
    sampleRate,
    beatPositions: refBeat.beatGrid.beatPositions,
    reportedLatencyMs,
    enableCanceller: enableBleed,
    maxGateDb: -14.0,
  });

  // 2) Pitch Tracking & 56-Maqam 240-bin KDE (score_vec + T_cad)
  const tF0 = performance.now();
  const pitchData = extractF0Yin(bleedRes.cleanPcm, sampleRate, 70, 900);
  const f0Ms = performance.now() - tF0;

  const maqamRes = classifyMaqam240(pitchData, overrideMaqam);

  // Viterbi Ajnas Modulation Tracking across song segments
  const modTrack = trackAjnasModulations({
    pitchData,
    tonicCents: maqamRes.detected.exactTonicCents,
    globalMaqamId: maqamRes.detected.maqam.id,
  });

  // 3) 'Urab-Safe Pitch Shift (TD-PSOLA preserving formants)
  const shiftInfo = computeUrabSafeShiftCurve(pitchData, maqamRes.detected.scaleCentsRing, {
    retuneStrength,
    deadzoneCents: 8.0,
    velThreshCPerS: 950.0,
  });

  const shiftAudio = applyUrabSafePitchShift(bleedRes.cleanPcm, pitchData, shiftInfo.shiftSemitones, sampleRate);

  // 4) Full 8-Instrument Eastern Ensemble + Ah'at + Path 5-a / 5-b
  const arrangement = buildMicrotonalArrangement({
    beatGrid: refBeat.beatGrid,
    refBpm: refBeat.bpm,
    maqamId: maqamRes.detected.maqam.id,
    tonicCents: maqamRes.detected.exactTonicCents,
    pitchData,
    totalSamples: rawMicPcm.length,
    sampleRate,
    styleId: refBeat.style.id,
    hasAhat: Boolean(refBeat.style.hasAhat),
    mode: archMode,
  });

  // 5) 148-Param Parametric Mix & Closed-Loop EBU R128 Master
  const mixRes = mixAndMasterSession({
    vocalPcm: shiftAudio.correctedPcm,
    arrangement,
    refBeat,
    minF0Hz: maqamRes.minF0,
    sampleRate,
  });

  const totalMs = performance.now() - pipelineStart;
  const streamReport = streamSess.flushTailReport(totalMs, rawMicPcm.length / sampleRate);

  // Raw comparison mix
  const rawMixL = new Float32Array(rawMicPcm.length);
  const rawMixR = new Float32Array(rawMicPcm.length);
  for (let i = 0; i < rawMicPcm.length; i++) {
    rawMixL[i] = clamp(rawMicPcm[i] * 0.85 + refBeat.stereo.L[i] * 0.55, -1, 1);
    rawMixR[i] = clamp(rawMicPcm[i] * 0.85 + refBeat.stereo.R[i] * 0.55, -1, 1);
  }

  const ctx = ensureAudioContext();
  state.session = {
    sampleRate,
    durationSec: rawMicPcm.length / sampleRate,
    totalMs,
    archMode,
    streamReport,
    modTrack,
    timings: {
      bleedMs: bleedRes.elapsedMs,
      f0Ms,
      maqamMs: maqamRes.elapsedMs,
      pitchShiftMs: shiftAudio.elapsedMs,
      arrangeMs: arrangement.elapsedMs,
      mixMasterMs: mixRes.elapsedMs,
    },
    rawMicPcm,
    bleedRes,
    pitchData,
    maqamRes,
    shiftInfo,
    arrangement,
    mixRes,
    refBeat,
    buffers: {
      master: createStereoAudioBuffer(ctx, mixRes.masterL, mixRes.masterR, sampleRate),
      raw: createStereoAudioBuffer(ctx, rawMixL, rawMixR, sampleRate),
      vocal: createStereoAudioBuffer(ctx, mixRes.vocalProcessed, mixRes.vocalProcessed, sampleRate),
      arrangement: createStereoAudioBuffer(ctx, arrangement.stems.melodicBus.L, arrangement.stems.melodicBus.R, sampleRate),
      beat: createStereoAudioBuffer(ctx, refBeat.stereo.L, refBeat.stereo.R, sampleRate),
    },
  };

  renderSessionUI();
  setStatus(`جاهز (${archMode === '5b' ? '5-ب الهجين' : '5-أ القياسي'}) — ${(totalMs / 1000).toFixed(2)} ث`, 'ready');
}

function renderSessionUI() {
  const s = state.session;
  if (!s) return;

  ['btnPlay', 'btnStopPlay', 'btnExpMaster', 'btnExpVocal', 'btnExpArr', 'btnExpScala', 'btnExpJson'].forEach(
    (id) => (ui[id].disabled = false)
  );
  ui.abButtons.forEach((b) => (b.disabled = false));

  ui.mTotalMs.textContent = `${s.totalMs.toFixed(0)} ms (نموذج: ${s.archMode === '5b' ? '2.93s' : '1.48s'})`;
  ui.mMaqam.textContent = `${s.maqamRes.detected.maqam.nameAr} · ${s.maqamRes.detected.tonicNote.pitchClass}`;
  ui.mBleed.textContent = s.bleedRes.gcc.bleedDetected
    ? `ERLE ${s.bleedRes.erleDb.toFixed(1)} dB · DTD ${s.bleedRes.dtdHoldPct.toFixed(0)}%`
    : `سماعات عازلة · RTL ${s.bleedRes.gcc.lagMs.toFixed(1)} ms`;
  ui.mUrab.textContent = `${s.shiftInfo.protectedPct.toFixed(1)}% محمية`;
  ui.mLufs.textContent = `${s.mixRes.telemetry.finalLufs.toFixed(1)} LUFS · ${s.mixRes.telemetry.truePeakDb.toFixed(2)} dBTP`;

  ui.syncDetail.textContent =
    `${s.streamReport.chunksProcessed} حزمة 200ms · بث ${s.streamReport.preProcessedPct.toFixed(1)}% · ` +
    `Drift ${s.streamReport.driftPpm.toFixed(1)} ppm · ` +
    (s.bleedRes.gcc.bleedDetected
      ? `GCC-PHAT ${s.bleedRes.gcc.lagMs.toFixed(2)} ms (PSR ${s.bleedRes.gcc.psr.toFixed(1)})`
      : 'Headphone Fallback');

  ui.tonicDetail.textContent = `${s.maqamRes.detected.tonicNote.label} · بيدال آمن ${s.arrangement.safeIntervalCents.toFixed(0)}c`;
  ui.pitchErrDetail.textContent = `انحراف: ${s.shiftInfo.meanErrBeforeCents.toFixed(1)}c ← ${s.shiftInfo.meanErrAfterCents.toFixed(1)}c`;
  ui.lufsLoopNote.textContent = `Pre ${s.mixRes.telemetry.preLufs.toFixed(1)} → Trim ${s.mixRes.telemetry.closedLoopTrimDb >= 0 ? '+' : ''}${s.mixRes.telemetry.closedLoopTrimDb.toFixed(2)} dB`;

  // Instrument badges
  ui.instBadges.innerHTML = s.arrangement.activeInstruments
    .map((id) => `<span class="cand-chip top">${INST_LABELS_AR[id] || id}</span>`)
    .join('');

  // Top candidates
  ui.candidateList.innerHTML = s.maqamRes.topCandidates
    .map((c, idx) => `<span class="cand-chip${idx === 0 ? ' top' : ''}">${c.maqam.nameAr} (${c.score.toFixed(2)})</span>`)
    .join('');

  // Viterbi Modulation spans
  ui.modSpans.innerHTML = s.modTrack.spans
    .map((sp) => `<span class="cand-chip">${sp.nameAr} ${sp.startSec.toFixed(1)}–${sp.endSec.toFixed(1)}s</span>`)
    .join('');

  const rows = [
    ['1. البث المتدفق 200ms + GCC-PHAT + FDKF + DTD', `${s.timings.bleedMs.toFixed(1)} ms`],
    ['2. تتبع النغمة YIN + 56 مقاماً (score_vec)', `${(s.timings.f0Ms + s.timings.maqamMs).toFixed(1)} ms`],
    ['3. تصحيح ربع التون الحافظ للعُرَب (TD-PSOLA)', `${s.timings.pitchShiftMs.toFixed(1)} ms`],
    [`4. التوزيع (8 آلات / ${s.arrangement.lazzmaCount} لوازم / ${s.archMode})`, `${s.timings.arrangeMs.toFixed(1)} ms`],
    ['5. المكساج (148 معامل) + EBU R128 المغلق', `${s.timings.mixMasterMs.toFixed(1)} ms`],
    ['انتقالات Viterbi للأجناس / انحراف الساعة', `${s.modTrack.modulationCount} تحول · ${s.streamReport.driftPpm.toFixed(1)} ppm`],
    ['تردد القطع السفلي / الديلاي المقفول بالـ BPM', `${s.mixRes.params.vocal.hpfHz.toFixed(0)} Hz · ${s.mixRes.params.vocal.delayTimeMs.toFixed(0)} ms`],
    ['الضغط FET + Opto / تهذيب الصفير العربي', `-${s.mixRes.telemetry.fetAvgGrDb.toFixed(1)} / -${s.mixRes.telemetry.optoAvgGrDb.toFixed(1)} / ${s.mixRes.telemetry.deEssPeakCutDb.toFixed(1)} dB`],
  ];
  ui.pipelineBreakdown.innerHTML = rows
    .map(([k, v]) => `<div class="bd-row"><span>${k}</span><span class="mono">${v}</span></div>`)
    .join('');

  redrawCanvases(0);
  updateTimeReadout(0);
}

function redrawBenchCharts() {
  drawComparisonChart(ui.cvBenchCompare);
  drawLatencyWaterfall(ui.cvBenchWaterfall);
  drawTetComparisonChart(ui.cvBenchTet);
}

function redrawCanvases(playheadFrac = 0) {
  const s = state.session;
  if (!s) {
    drawWaveformSync(ui.cvWaveform, {});
    drawMaqamWheel(ui.cvMaqam, null);
    drawPitchTrajectory(ui.cvPitch, null, null);
    drawUnmaskMeters(ui.cvUnmask, []);
    redrawBenchCharts();
    return;
  }
  drawWaveformSync(ui.cvWaveform, {
    rawPcm: s.rawMicPcm,
    cleanPcm: s.bleedRes.cleanPcm,
    dumPositions: s.refBeat.beatGrid.dumPositions,
    totalSamples: s.rawMicPcm.length,
    playheadFrac,
  });
  drawMaqamWheel(ui.cvMaqam, s.maqamRes);
  drawPitchTrajectory(ui.cvPitch, s.pitchData, s.shiftInfo);
  drawUnmaskMeters(ui.cvUnmask, s.mixRes.telemetry.unmaskBands);
  redrawBenchCharts();
}

function formatTime(sec) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
}

function updateTimeReadout(cur) {
  const dur = state.session ? state.session.durationSec : 0;
  ui.timeReadout.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
}

function stopPlayback() {
  if (state.playSource) {
    try { state.playSource.onended = null; state.playSource.stop(); } catch (_) {}
    state.playSource = null;
  }
  if (state.rafId) { cancelAnimationFrame(state.rafId); state.rafId = null; }
  state.isPlaying = false;
  ui.btnPlay.textContent = 'تشغيل';
}

function startPlayback(offsetSec = 0) {
  if (!state.session) return;
  const ctx = ensureAudioContext();
  stopPlayback();
  const buf = state.session.buffers[state.activeMode] || state.session.buffers.master;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  const clampedOff = clamp(offsetSec, 0, Math.max(0, buf.duration - 0.05));
  state.playOffsetSec = clampedOff;
  state.playStartCtxTime = ctx.currentTime;
  state.playSource = src;
  state.isPlaying = true;
  ui.btnPlay.textContent = 'إيقاف مؤقت';

  src.onended = () => {
    if (state.playSource === src) {
      stopPlayback();
      state.playOffsetSec = 0;
      redrawCanvases(0);
      updateTimeReadout(0);
    }
  };
  src.start(0, clampedOff);

  const tick = () => {
    if (!state.isPlaying) return;
    const elapsed = state.playOffsetSec + (ctx.currentTime - state.playStartCtxTime);
    updateTimeReadout(elapsed);
    drawWaveformSync(ui.cvWaveform, {
      rawPcm: state.session.rawMicPcm,
      cleanPcm: state.session.bleedRes.cleanPcm,
      dumPositions: state.session.refBeat.beatGrid.dumPositions,
      totalSamples: state.session.rawMicPcm.length,
      playheadFrac: clamp(elapsed / buf.duration, 0, 1),
    });
    state.rafId = requestAnimationFrame(tick);
  };
  state.rafId = requestAnimationFrame(tick);
}

async function handleDemo() {
  stopPlayback();
  showHwWarning('');
  const ctx = ensureAudioContext();
  const styleId = ui.selStyle.value;
  const bpm = Number(ui.rngBpm.value);
  const demoMaqam = ui.selDemoMaqam.value;
  const sr = ctx.sampleRate;
  const durationSec = Math.max(10, (16.5 * 60) / bpm);

  const refBeat = renderReferenceBeat({ styleId, bpm, durationSec, sampleRate: sr });
  const demo = generateDemoVocalTake({
    refBeat,
    maqamId: demoMaqam,
    tonicNoteOffsetCents: demoMaqam === 'rast' ? 0 : 200,
    driftCents: 26,
    addBleed: true,
    bleedLevel: 0.30,
    bleedLagMs: 46,
    roomNoiseLevel: 0.008,
  });

  await runProductionPipeline({ rawMicPcm: demo.micPcm, refBeat, sampleRate: sr, label: `تجربة ${demoMaqam}` });
  startPlayback(0);
}

async function startLiveRecording() {
  stopPlayback();
  showHwWarning('');
  const ctx = ensureAudioContext();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, sampleRate: { ideal: 48000 } },
    });
    state.recStream = stream;
    const settings = stream.getAudioTracks()[0].getSettings?.() || {};
    const warnings = [];
    if (settings.sampleRate && settings.sampleRate <= 16000) {
      warnings.push(`تردد المايكروفون الحالي ${settings.sampleRate} Hz (غالباً سماعة Bluetooth بوضع HFP). استخدم مايكروفون الجهاز أو سماعة سلكية لجودة 48 kHz.`);
    }
    if (settings.echoCancellation === true || settings.autoGainControl === true) {
      warnings.push('فرض نظام التشغيل تفعيل AEC/AGC؛ قد يتأثر ديناميك المدود.');
    }
    if (warnings.length) showHwWarning(warnings.join(' · '));

    await ctx.audioWorklet.addModule('./worklet/capture-processor.js');
    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, 'raw-capture-processor', { processorOptions: { chunkSamples: Math.round(ctx.sampleRate * 0.2) } });

    state.workletNode = worklet;
    state.micChunks = [];
    state.recStartSampleRate = ctx.sampleRate;
    state.reportedLatencyMs = ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000;

    worklet.port.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'meter') updateLiveMeter(m.rms);
      else if (m.type === 'chunk' || m.type === 'tail') {
        state.micChunks.push(new Float32Array(m.pcm));
        updateLiveMeter(m.rms);
      } else if (m.type === 'stopped') finalizeRecording();
    };

    source.connect(worklet);
    const zeroGain = ctx.createGain();
    zeroGain.gain.value = 0;
    worklet.connect(zeroGain);
    zeroGain.connect(ctx.destination);

    const bpm = Number(ui.rngBpm.value);
    const countIn = generateCountInBuffer(ctx.sampleRate, bpm);
    const cSrc = ctx.createBufferSource();
    cSrc.buffer = createStereoAudioBuffer(ctx, countIn.mono, countIn.mono, ctx.sampleRate);
    cSrc.connect(ctx.destination);

    ui.countInBar.classList.remove('hidden');
    ui.countInText.textContent = 'عدّ تنازلي (4 نقرات) — استعد للغناء';
    const beatDots = [...document.querySelectorAll('.b-dot')];
    beatDots.forEach((d) => d.classList.remove('active'));
    for (let b = 0; b < 4; b++) {
      setTimeout(() => beatDots.forEach((d, idx) => d.classList.toggle('active', idx <= b)), b * (60 / bpm) * 1000);
    }

    state.isRecording = true;
    ui.btnRecord.textContent = 'إيقاف التسجيل وإنتاج الأغنية';
    ui.btnRecord.classList.add('recording');
    setStatus('عدّ تنازلي ثم تسجيل مباشر...', 'recording');

    const refBeat = renderReferenceBeat({ styleId: ui.selStyle.value, bpm, durationSec: 32, sampleRate: ctx.sampleRate });
    const bSrc = ctx.createBufferSource();
    bSrc.buffer = createStereoAudioBuffer(ctx, refBeat.stereo.L, refBeat.stereo.R, ctx.sampleRate);
    bSrc.connect(ctx.destination);
    state.recBeatSource = bSrc;

    const now = ctx.currentTime + 0.05;
    cSrc.start(now);
    const beatStart = now + countIn.totalSamples / ctx.sampleRate;
    bSrc.start(beatStart);

    state.captureStartTimer = setTimeout(() => {
      if (!state.isRecording) return;
      ui.countInBar.classList.add('hidden');
      setStatus('جارٍ التسجيل وبث حزم 200ms خام...', 'recording');
      worklet.port.postMessage({ type: 'start', chunkSamples: Math.round(ctx.sampleRate * 0.2) });
    }, Math.max(0, (beatStart - ctx.currentTime) * 1000));
  } catch (err) {
    setStatus('تعذر فتح المايكروفون', 'ready');
    showHwWarning(`تعذر الوصول للمايكروفون (${err.message || err}). يمكنك استخدام «تجربة فورية» أو «رفع تسجيل».`);
  }
}

function stopLiveRecording() {
  if (!state.isRecording) return;
  state.isRecording = false;
  clearTimeout(state.captureStartTimer);
  ui.countInBar.classList.add('hidden');
  ui.btnRecord.textContent = 'تسجيل حي بالمايكروفون';
  ui.btnRecord.classList.remove('recording');
  if (state.recBeatSource) { try { state.recBeatSource.stop(); } catch (_) {} state.recBeatSource = null; }
  if (state.workletNode) state.workletNode.port.postMessage({ type: 'stop' });
}

async function finalizeRecording() {
  if (state.recStream) { state.recStream.getTracks().forEach((t) => t.stop()); state.recStream = null; }
  const totalLen = state.micChunks.reduce((acc, c) => acc + c.length, 0);
  if (totalLen < state.recStartSampleRate * 0.6) {
    setStatus('التسجيل قصير جداً — حاول 3 ثوانٍ على الأقل', 'ready');
    return;
  }
  const micPcm = new Float32Array(totalLen);
  let off = 0;
  for (const c of state.micChunks) { micPcm.set(c, off); off += c.length; }
  const refBeat = renderReferenceBeat({
    styleId: ui.selStyle.value,
    bpm: Number(ui.rngBpm.value),
    durationSec: totalLen / state.recStartSampleRate,
    sampleRate: state.recStartSampleRate,
  });
  await runProductionPipeline({ rawMicPcm: micPcm, refBeat, sampleRate: state.recStartSampleRate, reportedLatencyMs: state.reportedLatencyMs, label: 'تسجيل حي' });
  startPlayback(0);
}

async function handleFileUpload(file) {
  if (!file) return;
  stopPlayback();
  const ctx = ensureAudioContext();
  setStatus('جاري قراءة الملف الصوتي...', 'busy');
  try {
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    const len = Math.round(Math.min(decoded.duration, 45) * decoded.sampleRate);
    const mono = new Float32Array(len);
    const ch0 = decoded.getChannelData(0);
    const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
    for (let i = 0; i < len; i++) mono[i] = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
    const refBeat = renderReferenceBeat({
      styleId: ui.selStyle.value,
      bpm: Number(ui.rngBpm.value),
      durationSec: len / decoded.sampleRate,
      sampleRate: decoded.sampleRate,
    });
    await runProductionPipeline({ rawMicPcm: mono, refBeat, sampleRate: decoded.sampleRate, label: file.name });
    startPlayback(0);
  } catch (err) {
    setStatus('فشل فك ترميز الملف', 'ready');
    showHwWarning(`لم نتمكن من قراءة الملف الصوتي: ${err.message || err}`);
  }
}

function bindEvents() {
  ui.selStyle.addEventListener('change', () => {
    const st = RHYTHM_STYLES[ui.selStyle.value];
    if (st) { ui.rngBpm.value = String(st.defaultBpm); ui.bpmVal.textContent = `${st.defaultBpm} BPM`; }
  });
  ui.rngBpm.addEventListener('input', () => (ui.bpmVal.textContent = `${ui.rngBpm.value} BPM`));
  ui.rngRetune.addEventListener('input', () => (ui.retuneVal.textContent = `${ui.rngRetune.value}%`));
  ui.btnDemo.addEventListener('click', handleDemo);
  ui.btnRecord.addEventListener('click', () => (state.isRecording ? stopLiveRecording() : startLiveRecording()));
  ui.fileUpload.addEventListener('change', (e) => { handleFileUpload(e.target.files?.[0]); e.target.value = ''; });

  ui.btnPlay.addEventListener('click', () => {
    if (state.isPlaying) {
      const cur = state.playOffsetSec + (ensureAudioContext().currentTime - state.playStartCtxTime);
      stopPlayback();
      state.playOffsetSec = cur;
    } else startPlayback(state.playOffsetSec);
  });
  ui.btnStopPlay.addEventListener('click', () => { stopPlayback(); state.playOffsetSec = 0; redrawCanvases(0); updateTimeReadout(0); });

  ui.abButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.abButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeMode = btn.dataset.mode;
      if (state.isPlaying && state.session) {
        startPlayback(state.playOffsetSec + (ensureAudioContext().currentTime - state.playStartCtxTime));
      }
    });
  });

  ui.btnExpMaster.addEventListener('click', () => state.session && triggerDownload(encodeWav24Stereo(state.session.mixRes.masterL, state.session.mixRes.masterR, state.session.sampleRate), `maqamflow_${state.session.maqamRes.detected.maqam.id}_master_24bit.wav`));
  ui.btnExpVocal.addEventListener('click', () => state.session && triggerDownload(encodeWav24Stereo(state.session.mixRes.vocalProcessed, state.session.mixRes.vocalProcessed, state.session.sampleRate), 'maqamflow_vocal_processed_24bit.wav'));
  ui.btnExpArr.addEventListener('click', () => state.session && triggerDownload(encodeWav24Stereo(state.session.arrangement.stems.melodicBus.L, state.session.arrangement.stems.melodicBus.R, state.session.sampleRate), 'maqamflow_arrangement_8inst_24bit.wav'));
  ui.btnExpScala.addEventListener('click', () => state.session && triggerDownload(new Blob([state.session.arrangement.scalaText], { type: 'text/plain;charset=utf-8' }), `maqamflow_${state.session.maqamRes.detected.maqam.id}.scl`));
  ui.btnExpJson.addEventListener('click', () => {
    const s = state.session; if (!s) return;
    triggerDownload(
      new Blob([JSON.stringify({
        archMode: s.archMode,
        maqam: s.maqamRes.detected.maqam.id,
        tonicCentsVsC3: s.maqamRes.detected.exactTonicCents,
        modulations: s.modTrack.spans,
        activeInstruments: s.arrangement.activeInstruments,
        streaming: s.streamReport,
        safePedalIntervalCents: s.arrangement.safeIntervalCents,
        bleed: { mode: s.bleedRes.gcc.mode, lagMs: s.bleedRes.gcc.lagMs, erleDb: s.bleedRes.erleDb, dtdHoldPct: s.bleedRes.dtdHoldPct },
        pitch: { errBefore: s.shiftInfo.meanErrBeforeCents, errAfter: s.shiftInfo.meanErrAfterCents, urabPct: s.shiftInfo.protectedPct },
        loudness: s.mixRes.telemetry,
        params148: Array.from(s.mixRes.params.vector148),
      }, null, 2)], { type: 'application/json' }),
      'maqamflow_full_session_148params.json'
    );
  });

  window.addEventListener('resize', () => redrawCanvases(0));
}

populateSelectors();
bindEvents();
redrawCanvases(0);
