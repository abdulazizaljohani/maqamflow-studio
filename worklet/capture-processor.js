/**
 * MaqamFlow Studio — Client Edge AudioWorklet Raw Capture Processor
 * Captures 48 kHz mono Float32 PCM chunks every 200 ms stamped with exact sampleIndex.
 * Zero-copy ArrayBuffer transfer to main thread / streaming worker.
 */
class RawCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.chunkSamples = opts.chunkSamples || Math.round(sampleRate * 0.2); // 200 ms packets
    this.isCapturing = false;
    this.sampleCursor = 0;
    this.buffer = new Float32Array(this.chunkSamples);
    this.writeOffset = 0;
    this.clipCount = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'start') {
        this.isCapturing = true;
        this.sampleCursor = 0;
        this.writeOffset = 0;
        this.clipCount = 0;
        this.chunkSamples = msg.chunkSamples || this.chunkSamples;
        this.buffer = new Float32Array(this.chunkSamples);
      } else if (msg.type === 'stop') {
        if (this.isCapturing && this.writeOffset > 0) {
          this._flushPartial(true);
        } else {
          this.port.postMessage({ type: 'stopped', totalSamples: this.sampleCursor });
        }
        this.isCapturing = false;
      }
    };
  }

  _flushPartial(isFinal = false) {
    const out = this.buffer.slice(0, this.writeOffset);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < out.length; i++) {
      const s = out[i];
      sumSq += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      if (a >= 0.995) this.clipCount++;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, out.length));
    const startSample = this.sampleCursor;
    this.sampleCursor += out.length;
    this.writeOffset = 0;

    this.port.postMessage(
      {
        type: isFinal ? 'tail' : 'chunk',
        sampleIndex: startSample,
        sampleRate,
        rms,
        peak,
        clipCount: this.clipCount,
        pcm: out.buffer,
      },
      [out.buffer]
    );
    if (isFinal) {
      this.port.postMessage({ type: 'stopped', totalSamples: this.sampleCursor });
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];

    // Always emit lightweight live meter even when idle (monitoring)
    let blockSumSq = 0;
    let blockPeak = 0;
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i];
      blockSumSq += v * v;
      const a = Math.abs(v);
      if (a > blockPeak) blockPeak = a;
    }
    const blockRms = Math.sqrt(blockSumSq / Math.max(1, ch.length));

    if ((this._meterTick = ((this._meterTick || 0) + 1) % 6) === 0) {
      this.port.postMessage({
        type: 'meter',
        rms: blockRms,
        peak: blockPeak,
        sampleCursor: this.sampleCursor + this.writeOffset,
      });
    }

    if (!this.isCapturing) return true;

    let readOffset = 0;
    while (readOffset < ch.length) {
      const space = this.chunkSamples - this.writeOffset;
      const toCopy = Math.min(space, ch.length - readOffset);
      this.buffer.set(ch.subarray(readOffset, readOffset + toCopy), this.writeOffset);
      this.writeOffset += toCopy;
      readOffset += toCopy;
      if (this.writeOffset >= this.chunkSamples) {
        this._flushPartial(false);
        this.buffer = new Float32Array(this.chunkSamples);
      }
    }
    return true;
  }
}

registerProcessor('raw-capture-processor', RawCaptureProcessor);
