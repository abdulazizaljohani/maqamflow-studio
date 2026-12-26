/**
 * MaqamFlow Studio — Lossless 24-bit Stereo WAV Encoder, Scala (.scl) & Params JSON exporters
 */

import { clamp } from './fft.js';

export function encodeWav24Stereo(left, right, sampleRate = 48000) {
  const numFrames = left.length;
  const numChannels = 2;
  const bytesPerSample = 3; // 24-bit PCM
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 24, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.round(clamp(left[i], -1, 1) * 8388607);
    const r = Math.round(clamp(right[i], -1, 1) * 8388607);
    view.setUint8(offset++, l & 0xff);
    view.setUint8(offset++, (l >> 8) & 0xff);
    view.setUint8(offset++, (l >> 16) & 0xff);
    view.setUint8(offset++, r & 0xff);
    view.setUint8(offset++, (r >> 8) & 0xff);
    view.setUint8(offset++, (r >> 16) & 0xff);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 500);
}
