/**
 * MaqamFlow Studio — Main Application Controller
 * Connects AudioWorklet raw capture, hardware constraint auditing (AEC/NS/AGC + Bluetooth 16kHz trap),
 * real-time Khaleeji reference playback, full Zero-Touch DSP pipeline, instant A/B switching,
 * DPR-aware studio visualizers, and lossless 24-bit WAV / .scl / .json export.
 */

import { RHYTHM_STYLES, renderReferenceBeat, generateCountInBuffer } from './dsp/reference-beats.js';
import { cancelReferenceBleed } from './dsp/bleed-canceller.js';
import {
  MAQAM_CATALOG,
  extractF0Yin,
  classifyMaqam240,
  computeUrabSafeShiftCurve,
  applyUrabSafePitchShift,
} from './dsp/maqam-pitch.js';
import { buildMicrotonalArrangement } from './dsp/arrangement.js';
import { mixAndMasterSession } from './dsp/mixer-master.js';
import { encodeWav24Stereo, triggerDownload } from './dsp/wav-encoder.js';
import { generateDemoVocalTake } from './synth-demo.js';
import {
  drawWaveformSync,
  drawMaqamWheel,
  drawPitchTrajectory,
  drawUnmaskMeters,
} from './visualizers.js';
import { linToDb, clamp } from './dsp/fft.js';

const el = (id) => document.getElementById(id);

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
  pipelineBreakdown: el('pipelineBreakdown'),
  cvWaveform: el('cvWaveform'),
  cvMaqam: el('cvMaqam'),
  cvPitch: el('cvPitch'),
  cvUnmask: el('cvUnmask'),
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

  session: null, // Complete processed artifacts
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
  if (!msg) {
    ui.hwWarning.classList.add('hidden');
    ui.hwWarningText.textContent = '';
    return;
  }
  ui.hwWarning.classList.remove('hidden');
  ui.hwWarningText.textContent = msg;
}

function ensureAudioContext() {
  if (!state.audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new AudioCtx({ sampleRate: 48000 });
  }
  if (state.audioCtx.state === 'suspended') {
    state.audioCtx.resume();
  }
  ui.srBadge.textContent = `${state.audioCtx.sampleRate / 1000} kHz · Float32`;
  return state.audioCtx;
}

function populateSelectors() {
  ui.selStyle.innerHTML = '';
  for (const st of Object.values(RHYTHM_STYLES)) {
    const opt = document.createElement('option');
    opt.value = st.id;
    opt.textContent = `${st.nameAr} — ${st.defaultBpm} BPM`;
    ui.selStyle.appendChild(opt);
  }
  ui.selStyle.value = 'samri';

  ui.selMaqam.innerHTML = '<option value="auto">كشف تلقائي ذكي (240 خانة)</option>';
  for (const m of MAQAM_CATALOG) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.nameAr} (${m.nameEn})`;
    ui.selMaqam.appendChild(opt);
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

/**
 * Core End-to-End Zero-Touch Production Pipeline.
 * Runs cleanly on demo takes, live AudioWorklet mic takes, or uploaded audio files.
 */
async function runProductionPipeline({ rawMicPcm, refBeat, sampleRate, reportedLatencyMs = 0, label = '' }) {
  const pipelineStart = performance.now();
  setStatus(`جاري المعالجة (${label})...`, 'busy');
  await new Promise((r) => setTimeout(r, 16)); // let UI paint busy state

  const enableBleed = ui.chkBleed.checked;
  const overrideMaqam = ui.selMaqam.value;
  const retuneStrength = Number(ui.rngRetune.value) / 100;

  // 1) Bleed Cancellation (GCC-PHAT + FDKF with Double-Talk Detector + bounded residual gate)
  const bleedRes = cancelReferenceBleed({
    micPcm: rawMicPcm,
    refMono: refBeat.mono,
    sampleRate,
    beatPositions: refBeat.beatGrid.beatPositions,
    reportedLatencyMs,
    enableCanceller: enableBleed,
    maxGateDb: -14.0,
  });

  // 2) Pitch Tracking (YIN/CMND) & 240-bin Maqam KDE Classification (FIX #1)
  const tF0 = performance.now();
  const pitchData = extractF0Yin(bleedRes.cleanPcm, sampleRate, 70, 900);
  const f0Ms = performance.now() - tF0;

  const maqamRes = classifyMaqam240(pitchData, overrideMaqam);

  // 3) 'Urab-Safe Flex-Tune Curve & TD-PSOLA Formant-Preserving Shift
  const shiftInfo = computeUrabSafeShiftCurve(pitchData, maqamRes.detected.scaleCentsRing, {
    retuneStrength,
    deadzoneCents: 8.0,
    velThreshCPerS: 950.0,
  });

  const shiftAudio = applyUrabSafePitchShift(
    bleedRes.cleanPcm,
    pitchData,
    shiftInfo.shiftSemitones,
    sampleRate
  );

  // 4) Microtonal Heterophonic & Call-and-Response Arrangement (FIX #4 verified interval)
  const arrangement = buildMicrotonalArrangement({
    beatGrid: refBeat.beatGrid,
    refBpm: refBeat.bpm,
    maqamId: maqamRes.detected.maqam.id,
    tonicCents: maqamRes.detected.exactTonicCents,
    pitchData,
    totalSamples: rawMicPcm.length,
    sampleRate,
    styleId: refBeat.style.id,
  });

  // 5) 148-Param Parametric Mixer & Closed-Loop Two-Pass EBU R128 Master (FIX #5)
  const mixRes = mixAndMasterSession({
    vocalPcm: shiftAudio.correctedPcm,
    arrangement,
    refBeat,
    minF0Hz: maqamRes.minF0,
    sampleRate,
  });

  // Build Raw comparison buffer (raw mic + unmixed beat)
  const rawMixL = new Float32Array(rawMicPcm.length);
  const rawMixR = new Float32Array(rawMicPcm.length);
  for (let i = 0; i < rawMicPcm.length; i++) {
    rawMixL[i] = clamp(rawMicPcm[i] * 0.85 + refBeat.stereo.L[i] * 0.55, -1, 1);
    rawMixR[i] = clamp(rawMicPcm[i] * 0.85 + refBeat.stereo.R[i] * 0.55, -1, 1);
  }

  const totalMs = performance.now() - pipelineStart;
  const ctx = ensureAudioContext();

  state.session = {
    sampleRate,
    durationSec: rawMicPcm.length / sampleRate,
    totalMs,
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
  setStatus(`جاهز — أُنتج العمل خلال ${(totalMs / 1000).toFixed(2)} ثانية`, 'ready');
}

function renderSessionUI() {
  const s = state.session;
  if (!s) return;

  // Enable transport & exports
  ui.btnPlay.disabled = false;
  ui.btnStopPlay.disabled = false;
  ui.abButtons.forEach((b) => (b.disabled = false));
  ui.btnExpMaster.disabled = false;
  ui.btnExpVocal.disabled = false;
  ui.btnExpArr.disabled = false;
  ui.btnExpScala.disabled = false;
  ui.btnExpJson.disabled = false;

  // Metrics strip
  ui.mTotalMs.textContent = `${s.totalMs.toFixed(0)} ms`;
  ui.mMaqam.textContent = `${s.maqamRes.detected.maqam.nameAr} · ${s.maqamRes.detected.tonicNote.pitchClass}`;
  ui.mBleed.textContent = s.bleedRes.gcc.bleedDetected
    ? `ERLE ${s.bleedRes.erleDb.toFixed(1)} dB · DTD ${s.bleedRes.dtdHoldPct.toFixed(0)}%`
    : `سماعات عازلة · RTL ${s.bleedRes.gcc.lagMs.toFixed(1)} ms`;
  ui.mUrab.textContent = `${s.shiftInfo.protectedPct.toFixed(1)}% محمية`;
  ui.mLufs.textContent = `${s.mixRes.telemetry.finalLufs.toFixed(1)} LUFS · ${s.mixRes.telemetry.truePeakDb.toFixed(2)} dBTP`;

  // Sub-headers
  ui.syncDetail.textContent = s.bleedRes.gcc.bleedDetected
    ? `GCC-PHAT Locked · ${s.bleedRes.gcc.lagMs.toFixed(2)} ms (${s.bleedRes.gcc.lagSamples.toFixed(2)} samples) · PSR ${s.bleedRes.gcc.psr.toFixed(1)}`
    : `Headphone Onset Fallback · Offset ${s.bleedRes.gcc.lagMs.toFixed(1)} ms`;

  ui.tonicDetail.textContent = `${s.maqamRes.detected.tonicNote.label} · مسافة البيدال الآمنة ${s.arrangement.safeIntervalCents.toFixed(0)}c`;
  ui.pitchErrDetail.textContent = `انحراف النغمة: ${s.shiftInfo.meanErrBeforeCents.toFixed(1)}c ← ${s.shiftInfo.meanErrAfterCents.toFixed(1)}c`;
  ui.lufsLoopNote.textContent = `Pre ${s.mixRes.telemetry.preLufs.toFixed(1)} → Trim ${s.mixRes.telemetry.closedLoopTrimDb >= 0 ? '+' : ''}${s.mixRes.telemetry.closedLoopTrimDb.toFixed(2)} dB`;

  // Top maqam candidates
  ui.candidateList.innerHTML = '';
  s.maqamRes.topCandidates.forEach((c, idx) => {
    const chip = document.createElement('span');
    chip.className = `cand-chip${idx === 0 ? ' top' : ''}`;
    chip.textContent = `${c.maqam.nameAr} (${c.score.toFixed(2)})`;
    ui.candidateList.appendChild(chip);
  });

  // Breakdown rows
  const rows = [
    ['1. القفل الطوري وعزل التسرب (GCC-PHAT + FDKF + DTD)', `${s.timings.bleedMs.toFixed(1)} ms`],
    ['2. تتبع التردد الأساسي (YIN/CMND 10ms hop)', `${s.timings.f0Ms.toFixed(1)} ms`],
    ['3. تصنيف المقام 240 خانة (score_vec parabolic)', `${s.timings.maqamMs.toFixed(1)} ms`],
    ['4. تصحيح النغمة الحافظ للعُرَب (TD-PSOLA)', `${s.timings.pitchShiftMs.toFixed(1)} ms`],
    [`5. التوزيع الهيتروفوني (${s.arrangement.lazzmaCount} لوازم قانون/ناي)`, `${s.timings.arrangeMs.toFixed(1)} ms`],
    ['6. المكساج (148 معامل) + EBU R128 المغلق', `${s.timings.mixMasterMs.toFixed(1)} ms`],
    ['تردد القطع السفلي / الديلاي المقفول بالـ BPM', `${s.mixRes.params.vocal.hpfHz.toFixed(0)} Hz · ${s.mixRes.params.vocal.delayTimeMs.toFixed(0)} ms`],
    ['الضغط التتابعي FET + Opto / تهذيب الصفير', `-${s.mixRes.telemetry.fetAvgGrDb.toFixed(1)} / -${s.mixRes.telemetry.optoAvgGrDb.toFixed(1)} / ${s.mixRes.telemetry.deEssPeakCutDb.toFixed(1)} dB`],
  ];
  ui.pipelineBreakdown.innerHTML = rows
    .map(([k, v]) => `<div class="bd-row"><span>${k}</span><span class="mono">${v}</span></div>`)
    .join('');

  redrawCanvases(0);
  updateTimeReadout(0);
}

function redrawCanvases(playheadFrac = 0) {
  const s = state.session;
  if (!s) {
    drawWaveformSync(ui.cvWaveform, {});
    drawMaqamWheel(ui.cvMaqam, null);
    drawPitchTrajectory(ui.cvPitch, null, null);
    drawUnmaskMeters(ui.cvUnmask, []);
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
    try {
      state.playSource.onended = null;
      state.playSource.stop();
    } catch (_) {}
    state.playSource = null;
  }
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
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
    const frac = clamp(elapsed / buf.duration, 0, 1);
    updateTimeReadout(elapsed);
    redrawCanvases(frac);
    state.rafId = requestAnimationFrame(tick);
  };
  state.rafId = requestAnimationFrame(tick);
}

// ---------- Instant Demo Workflow ----------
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
    tonicNoteOffsetCents: demoMaqam === 'hijaz' ? 200 : demoMaqam === 'rast' ? 0 : 200,
    driftCents: 26,
    addBleed: true,
    bleedLevel: 0.30,
    bleedLagMs: 46,
    roomNoiseLevel: 0.008,
  });

  await runProductionPipeline({
    rawMicPcm: demo.micPcm,
    refBeat,
    sampleRate: sr,
    reportedLatencyMs: 0,
    label: `تجربة ${demoMaqam}`,
  });

  startPlayback(0);
}

// ---------- Live Microphone AudioWorklet Recording ----------
async function startLiveRecording() {
  stopPlayback();
  showHwWarning('');
  const ctx = ensureAudioContext();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
        sampleRate: { ideal: 48000 },
      },
    });
    state.recStream = stream;

    const track = stream.getAudioTracks()[0];
    const settings = track.getSettings ? track.getSettings() : {};
    const warnings = [];
    if (settings.sampleRate && settings.sampleRate <= 16000) {
      warnings.push(`تردد المايكروفون الحالي ${settings.sampleRate} Hz (غالباً سماعة Bluetooth بوضع HFP). استخدم مايكروفون الهاتف أو سماعة سلكية لجودة 48 kHz.`);
    }
    if (settings.echoCancellation === true || settings.autoGainControl === true) {
      warnings.push('فرض نظام التشغيل أو المتصفح تفعيل إلغاء الصدى/الكسب التلقائي (AEC/AGC)؛ قد يتأثر ديناميك المدود قليلاً.');
    }
    if (warnings.length) showHwWarning(warnings.join(' · '));

    await ctx.audioWorklet.addModule('./worklet/capture-processor.js');
    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, 'raw-capture-processor', {
      processorOptions: { chunkSamples: Math.round(ctx.sampleRate * 0.2) },
    });

    state.workletNode = worklet;
    state.micChunks = [];
    state.recStartSampleRate = ctx.sampleRate;
    state.reportedLatencyMs = ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000;

    worklet.port.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'meter') {
        updateLiveMeter(m.rms);
      } else if (m.type === 'chunk' || m.type === 'tail') {
        state.micChunks.push(new Float32Array(m.pcm));
        updateLiveMeter(m.rms);
      } else if (m.type === 'stopped') {
        finalizeRecording();
      }
    };

    source.connect(worklet);
    // Keep graph alive silently (no mic monitoring feedback!)
    const zeroGain = ctx.createGain();
    zeroGain.gain.value = 0;
    worklet.connect(zeroGain);
    zeroGain.connect(ctx.destination);

    // 4-Beat Count-In
    const bpm = Number(ui.rngBpm.value);
    const styleId = ui.selStyle.value;
    const countIn = generateCountInBuffer(ctx.sampleRate, bpm);
    const cBuf = createStereoAudioBuffer(ctx, countIn.mono, countIn.mono, ctx.sampleRate);
    const cSrc = ctx.createBufferSource();
    cSrc.buffer = cBuf;
    cSrc.connect(ctx.destination);

    ui.countInBar.classList.remove('hidden');
    ui.countInText.textContent = 'عدّ تنازلي (4 نقرات) — استعد للغناء مع الإيقاع';
    const beatDots = [...document.querySelectorAll('.b-dot')];
    beatDots.forEach((d) => d.classList.remove('active'));

    const beatMs = (60 / bpm) * 1000;
    for (let b = 0; b < 4; b++) {
      setTimeout(() => {
        beatDots.forEach((d, idx) => d.classList.toggle('active', idx <= b));
      }, b * beatMs);
    }

    state.isRecording = true;
    ui.btnRecord.textContent = 'إيقاف التسجيل وإنتاج الأغنية';
    ui.btnRecord.classList.add('recording');
    setStatus('عدّ تنازلي ثم تسجيل مباشر...', 'recording');

    // Prepare max 30s reference beat playback
    const refBeat = renderReferenceBeat({ styleId, bpm, durationSec: 32, sampleRate: ctx.sampleRate });
    state.activeRecBeat = refBeat;
    const bBuf = createStereoAudioBuffer(ctx, refBeat.stereo.L, refBeat.stereo.R, ctx.sampleRate);
    const bSrc = ctx.createBufferSource();
    bSrc.buffer = bBuf;
    bSrc.connect(ctx.destination);
    state.recBeatSource = bSrc;

    const now = ctx.currentTime + 0.05;
    cSrc.start(now);
    const beatStart = now + countIn.totalSamples / ctx.sampleRate;
    bSrc.start(beatStart);

    // Start capturing right as beat begins
    const delayMs = Math.max(0, (beatStart - ctx.currentTime) * 1000);
    state.captureStartTimer = setTimeout(() => {
      if (!state.isRecording) return;
      ui.countInBar.classList.add('hidden');
      setStatus('جارٍ التسجيل وبث حزم 200ms خام...', 'recording');
      worklet.port.postMessage({ type: 'start', chunkSamples: Math.round(ctx.sampleRate * 0.2) });
    }, delayMs);
  } catch (err) {
    setStatus('تعذر فتح المايكروفون', 'ready');
    showHwWarning(`تعذر الوصول للمايكروفون (${err.message || err}). يمكنك استخدام «تجربة فورية» أو «رفع تسجيل صوتي».`);
  }
}

function stopLiveRecording() {
  if (!state.isRecording) return;
  state.isRecording = false;
  clearTimeout(state.captureStartTimer);
  ui.countInBar.classList.add('hidden');
  ui.btnRecord.textContent = 'تسجيل حي بالمايكروفون';
  ui.btnRecord.classList.remove('recording');

  if (state.recBeatSource) {
    try { state.recBeatSource.stop(); } catch (_) {}
    state.recBeatSource = null;
  }
  if (state.workletNode) {
    state.workletNode.port.postMessage({ type: 'stop' });
  }
}

async function finalizeRecording() {
  if (state.recStream) {
    state.recStream.getTracks().forEach((t) => t.stop());
    state.recStream = null;
  }
  const totalLen = state.micChunks.reduce((acc, c) => acc + c.length, 0);
  if (totalLen < state.recStartSampleRate * 0.6) {
    setStatus('التسجيل قصير جداً — حاول لمدة 3 ثوانٍ على الأقل', 'ready');
    return;
  }
  const micPcm = new Float32Array(totalLen);
  let off = 0;
  for (const c of state.micChunks) {
    micPcm.set(c, off);
    off += c.length;
  }

  // Trim reference beat to exact recorded take length
  const sr = state.recStartSampleRate;
  const durSec = totalLen / sr;
  const refBeat = renderReferenceBeat({
    styleId: ui.selStyle.value,
    bpm: Number(ui.rngBpm.value),
    durationSec: durSec,
    sampleRate: sr,
  });

  await runProductionPipeline({
    rawMicPcm: micPcm,
    refBeat,
    sampleRate: sr,
    reportedLatencyMs: state.reportedLatencyMs,
    label: 'تسجيل حي',
  });
  startPlayback(0);
}

// ---------- File Upload ----------
async function handleFileUpload(file) {
  if (!file) return;
  stopPlayback();
  const ctx = ensureAudioContext();
  setStatus('جاري قراءة الملف الصوتي...', 'busy');
  try {
    const ab = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab);
    const maxSec = Math.min(decoded.duration, 45);
    const len = Math.round(maxSec * decoded.sampleRate);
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

    await runProductionPipeline({
      rawMicPcm: mono,
      refBeat,
      sampleRate: decoded.sampleRate,
      reportedLatencyMs: 0,
      label: file.name,
    });
    startPlayback(0);
  } catch (err) {
    setStatus('فشل فك ترميز الملف', 'ready');
    showHwWarning(`لم نتمكن من قراءة الملف الصوتي: ${err.message || err}`);
  }
}

// ---------- Event Listeners ----------
function bindEvents() {
  ui.selStyle.addEventListener('change', () => {
    const st = RHYTHM_STYLES[ui.selStyle.value];
    if (st) {
      ui.rngBpm.value = String(st.defaultBpm);
      ui.bpmVal.textContent = `${st.defaultBpm} BPM`;
    }
  });

  ui.rngBpm.addEventListener('input', () => {
    ui.bpmVal.textContent = `${ui.rngBpm.value} BPM`;
  });

  ui.rngRetune.addEventListener('input', () => {
    ui.retuneVal.textContent = `${ui.rngRetune.value}%`;
  });

  ui.btnDemo.addEventListener('click', handleDemo);

  ui.btnRecord.addEventListener('click', () => {
    if (state.isRecording) stopLiveRecording();
    else startLiveRecording();
  });

  ui.fileUpload.addEventListener('change', (e) => {
    handleFileUpload(e.target.files?.[0]);
    e.target.value = '';
  });

  ui.btnPlay.addEventListener('click', () => {
    if (state.isPlaying) {
      const ctx = ensureAudioContext();
      const cur = state.playOffsetSec + (ctx.currentTime - state.playStartCtxTime);
      stopPlayback();
      state.playOffsetSec = cur;
    } else {
      startPlayback(state.playOffsetSec);
    }
  });

  ui.btnStopPlay.addEventListener('click', () => {
    stopPlayback();
    state.playOffsetSec = 0;
    redrawCanvases(0);
    updateTimeReadout(0);
  });

  ui.abButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.abButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeMode = btn.dataset.mode;
      if (state.isPlaying && state.session) {
        const ctx = ensureAudioContext();
        const pos = state.playOffsetSec + (ctx.currentTime - state.playStartCtxTime);
        startPlayback(pos);
      }
    });
  });

  // Exports
  ui.btnExpMaster.addEventListener('click', () => {
    const s = state.session;
    if (!s) return;
    triggerDownload(
      encodeWav24Stereo(s.mixRes.masterL, s.mixRes.masterR, s.sampleRate),
      `maqamflow_${s.maqamRes.detected.maqam.id}_master_24bit.wav`
    );
  });
  ui.btnExpVocal.addEventListener('click', () => {
    const s = state.session;
    if (!s) return;
    triggerDownload(
      encodeWav24Stereo(s.mixRes.vocalProcessed, s.mixRes.vocalProcessed, s.sampleRate),
      `maqamflow_vocal_processed_24bit.wav`
    );
  });
  ui.btnExpArr.addEventListener('click', () => {
    const s = state.session;
    if (!s) return;
    triggerDownload(
      encodeWav24Stereo(s.arrangement.stems.melodicBus.L, s.arrangement.stems.melodicBus.R, s.sampleRate),
      `maqamflow_arrangement_24bit.wav`
    );
  });
  ui.btnExpScala.addEventListener('click', () => {
    const s = state.session;
    if (!s) return;
    triggerDownload(
      new Blob([s.arrangement.scalaText], { type: 'text/plain;charset=utf-8' }),
      `maqamflow_${s.maqamRes.detected.maqam.id}.scl`
    );
  });
  ui.btnExpJson.addEventListener('click', () => {
    const s = state.session;
    if (!s) return;
    const payload = {
      maqam: s.maqamRes.detected.maqam.id,
      tonicCentsVsC3: s.maqamRes.detected.exactTonicCents,
      safePedalIntervalCents: s.arrangement.safeIntervalCents,
      bleed: {
        mode: s.bleedRes.gcc.mode,
        lagMs: s.bleedRes.gcc.lagMs,
        erleDb: s.bleedRes.erleDb,
        dtdHoldPct: s.bleedRes.dtdHoldPct,
      },
      pitch: {
        meanErrBeforeCents: s.shiftInfo.meanErrBeforeCents,
        meanErrAfterCents: s.shiftInfo.meanErrAfterCents,
        urabProtectedPct: s.shiftInfo.protectedPct,
      },
      loudness: s.mixRes.telemetry,
      params148: Array.from(s.mixRes.params.vector148),
      structured: s.mixRes.params,
    };
    triggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `maqamflow_mix_148params.json`
    );
  });

  window.addEventListener('resize', () => redrawCanvases(0));
}

// Init
populateSelectors();
bindEvents();
redrawCanvases(0);
