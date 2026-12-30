// GLB는 3D 모델을 파일 하나에 담는 형식이고, .vrm 파일도 GLB다.
// 앞 12바이트가 머리말이고, 그 뒤에 "길이, 종류, 내용"으로 된 덩어리(청크)가 이어진다.
// 규칙: glTF 2.0 Specification "Binary glTF Layout"
const MAGIC = 0x46546C67;      // 파일 맨 앞의 글자 "glTF"
const JSON_CHUNK = 0x4E4F534A; // 글자 "JSON"
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

interface Chunk { type: number; data: Uint8Array; }

/** 파일이 "glTF"로 시작하는지 본다. 없으면 확장자를 바꾼 모델을 알아보지 못한다. */
export function isGlb(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && viewOf(bytes).getUint32(0, true) === MAGIC;
}

/**
 * GLB에서 모델 설명(JSON)을 꺼낸다. 형식이 어긋나면 이유를 담은 오류를 던진다.
 * 없으면 파일 안에 적힌 라이선스를 읽을 수 없어 파일 이름을 믿어야 한다.
 */
export function readGltf(bytes: Uint8Array): unknown {
  checkHeader(bytes);
  const [first, ...rest] = splitChunks(bytes);
  // JSON이 두 개면 우리가 읽은 라이선스와 다른 프로그램이 읽는 라이선스가 다를 수 있다.
  if (first?.type !== JSON_CHUNK || rest.some(chunk => chunk.type === JSON_CHUNK)) {
    throw new Error('JSON 청크가 맨 앞에 하나만 있어야 함');
  }
  return parseJson(first.data);
}

/** 머리말의 표시, 버전, 전체 길이를 확인한다. 없으면 내려받다 끊긴 파일도 정상으로 읽는다. */
function checkHeader(bytes: Uint8Array): void {
  if (bytes.length < HEADER_BYTES) throw new Error('GLB 헤더보다 짧음');
  if (!isGlb(bytes)) throw new Error('GLB가 아님');
  const view = viewOf(bytes);
  if (view.getUint32(4, true) !== 2) throw new Error('GLB 버전이 2가 아님');
  if (view.getUint32(8, true) !== bytes.length) throw new Error('적힌 길이와 실제 길이가 다름');
}

/** 머리말 뒤를 덩어리로 나눈다. 적힌 길이가 파일을 넘으면 멈춘다. 없으면 엉뚱한 위치를 내용으로 읽는다. */
function splitChunks(bytes: Uint8Array): Chunk[] {
  const view = viewOf(bytes);
  const chunks: Chunk[] = [];
  let offset = HEADER_BYTES;
  while (offset < bytes.length) {
    const start = offset + CHUNK_HEADER_BYTES;
    if (start > bytes.length) throw new Error('청크 머리말이 잘림');
    const length = view.getUint32(offset, true);
    if (length % 4 !== 0 || start + length > bytes.length) throw new Error('청크 길이가 잘못됨');
    chunks.push({ type: view.getUint32(offset + 4, true), data: bytes.subarray(start, start + length) });
    offset = start + length;
  }
  return chunks;
}

/** 바이트를 글자로, 글자를 값으로 바꾼다. 깨진 글자는 비슷한 글자로 바꾸지 않고 거절한다. */
function parseJson(data: Uint8Array): unknown {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new Error('JSON 청크가 UTF-8이 아님');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('JSON 청크의 내용을 읽을 수 없음');
  }
}

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
