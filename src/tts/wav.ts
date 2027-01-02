/** 완성된 WAV에서 실제 PCM 구간을 찾는다. Windows 음성은 fmt가 18바이트여서 고정 44바이트를 빼면 길이가 틀린다. */
export function readWav(audio: ArrayBuffer) {
  const bytes = Buffer.from(audio);
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE'
      || bytes.readUInt32LE(4) + 8 !== bytes.length) throw new Error('invalid WAV');

  let sampleRate = 0;
  let stride = 0;
  for (let pos = 12; pos + 8 <= bytes.length;) {
    const name = bytes.toString('latin1', pos, pos + 4);
    const size = bytes.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (start + size > bytes.length) break;
    if (name === 'fmt ') {
      if (size < 16 || bytes.readUInt16LE(start) !== 1 || bytes.readUInt16LE(start + 14) !== 16) break;
      sampleRate = bytes.readUInt32LE(start + 4);
      stride = 2 * bytes.readUInt16LE(start + 2);
      if (!stride || !sampleRate || stride !== bytes.readUInt16LE(start + 12)
          || stride * sampleRate !== bytes.readUInt32LE(start + 8)) break;
    }
    if (name === 'data' && size && size % stride === 0) {
      return { audio, sampleRate, durationSec: size / stride / sampleRate };
    }
    pos = start + size + size % 2;
  }
  throw new Error('expected PCM16');
}

/** 상업 모드의 성공 경로만 재현하는 2초 시험음이다. 실제 목소리나 외부 음원을 쓰지 않는다. */
export function fixtureTone(): Buffer {
  const rate = 24000;
  const size = 2 * rate * 2;
  const bytes = Buffer.alloc(44 + size);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + size, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(size, 40);
  for (let i = 0; i < size / 2; i++) bytes.writeInt16LE(Math.round(4000 * Math.sin(2 * Math.PI * 200 * i / rate)), 44 + i * 2);
  return bytes;
}
