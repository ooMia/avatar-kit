/** 입력 소스 구분자 — Mock / WebAudio / ONNX / LLM Tag 모두 같은 프레임을 낸다. */
export type ControlSource = 'mock' | 'webaudio' | 'onnx' | 'llm-tag';

/** VRM 1.0 프리셋 표정 중 의미(감정) 채널이 쓰는 값. */
export type EmotionTag = 'neutral' | 'happy' | 'angry' | 'sad' | 'relaxed' | 'surprised';

/** 6채널 머리 포즈: 회전 3축(rad) + 이동 3축(m). 증폭·스프링 전 원시값. 축·부호·순서는 5절 회전 규약. */
export interface HeadPose6 {
  pitch: number; yaw: number; roll: number; // rad
  x: number; y: number; z: number;           // m
}

/** 5모음 립싱크 가중치(0..1) — 오디오 채널이 소유한다. */
export interface VowelWeights {
  aa: number; ih: number; ou: number; ee: number; oh: number;
}

export interface ExpressionWeights {
  vowels: VowelWeights;
  blink: number;                                // 0..1
  emotion: Partial<Record<EmotionTag, number>>; // VRM 1.0 프리셋 표정 가중치 0..1
}

/** 모든 입력 소스가 내는 표준 제어 프레임. */
export interface AvatarControlFrame {
  timestampMs: number;     // 단조 증가(performance.now() 또는 AudioContext 시계)
  headPose: HeadPose6;     // 6채널
  expressions: ExpressionWeights;
  emotionTag?: EmotionTag; // 의미 채널(LLM 태그) — 입 모양을 직접 건드리지 않는다
  source: ControlSource;
}
export type ChainBone = 'head' | 'neck' | 'upperChest';

export interface ControlCoreParams {
  gain: number;        // 진폭 증폭 (시작값 3.5)
  attackSec: number;   // ±π 전 구간 상승에 쓰는 창 (시작값 0.2s)
  maxDtSec: number;    // dt 상한 (시작값 1/30)
  // limitRad는 축별 한계다. 총 회전각 한계가 아니므로 대각선 합성각은 더 크다(neck 0.26+0.26 → 약 0.367 rad).
  bones: Record<ChainBone, { weight: number; stiffness: number; damping: number; limitRad: number }>;
}

export const DEFAULT_PARAMS: ControlCoreParams = {
  gain: 3.5, attackSec: 0.2, maxDtSec: 1 / 30,
  bones: {
    head:       { weight: 0.70, stiffness: 260, damping: 26, limitRad: Math.PI },
    neck:       { weight: 0.22, stiffness:  90, damping: 14, limitRad: 0.26 },
    upperChest: { weight: 0.08, stiffness:  45, damping: 10, limitRad: 0.16 },
  },
};

export interface AxisState { target: number; value: number; velocity: number; }
export type Trio = [AxisState, AxisState, AxisState]; // [pitch, yaw, roll]
export interface ControlState { remainderSec: number; axes: Record<ChainBone, Trio>; lastTimestampMs: number | null; }

/** rotation[bone] = [pitch(X), yaw(Y), roll(Z)] 의 합성 순서. 렌더러는 이 상수로만 쿼터니언을 만든다. */
export const EULER_ORDER = 'YXZ' as const;

const AXIS = () => ({ target: 0, value: 0, velocity: 0 });
const finite = (v: number) => (Number.isFinite(v) ? v : 0);
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
const bones: ChainBone[] = ['head', 'neck', 'upperChest'];
const trio = (): Trio => [AXIS(), AXIS(), AXIS()];
export const fixedDt = 1 / 120;
type Vector = [number, number, number];

export function createState(): ControlState {
  return {
    axes: { head: trio(), neck: trio(), upperChest: trio() },
    remainderSec: 0, lastTimestampMs: null,
  };
}

// Local qY * qX * qZ, returned as [x, y, z, w].
export function quaternionYXZ(rotation: Vector): [number, number, number, number] {
  const [x, y, z] = rotation.map(v => finite(v) / 2);
  const [a, b, c] = [x, y, z].map(Math.cos);
  const [i, j, k] = [x, y, z].map(Math.sin);
  return [i*b*c + a*j*k, a*j*c - i*b*k, a*b*k - i*j*c, a*b*c + i*j*k];
}

export function outputExpressions({ expressions, emotionTag }: AvatarControlFrame) {
  const result = structuredClone(expressions);
  const weight = (v: number) => Math.max(0, Math.min(1, finite(v)));
  for (const key of Object.keys(result.vowels) as (keyof VowelWeights)[]) {
    const value = weight(result.vowels[key]);
    result.vowels[key] = value <= 1e-4 ? 0 : value;
  }
  result.blink = weight(result.blink);
  // 정규화 전에 채워야 값이 undefined인 키도 0이 아니라 태그 기본값 1이 된다.
  if (emotionTag) result.emotion[emotionTag] ??= 1;
  for (const key of Object.keys(result.emotion) as EmotionTag[]) {
    result.emotion[key] = weight(result.emotion[key] ?? 0);
  }
  return result;
}

export function stepControlCore(
  prev: ControlState, frame: AvatarControlFrame, dtRawSec: number, p = DEFAULT_PARAMS,
) {
  const { timestampMs, headPose: pose } = frame;
  if (!Number.isFinite(timestampMs) ||
      (prev.lastTimestampMs !== null && timestampMs <= prev.lastTimestampMs)) return null;

  const state = structuredClone(prev);
  state.lastTimestampMs = timestampMs;
  const dt = Math.max(0, Math.min(finite(dtRawSec), finite(p.maxDtSec), 4 * fixedDt));
  state.remainderSec += dt;
  const steps = Math.min(4, Math.floor(state.remainderSec / fixedDt));
  state.remainderSec -= steps * fixedDt;

  const raw = [pose.pitch, pose.yaw, pose.roll].map(finite);
  const slew = 2 * Math.PI * fixedDt / Math.max(finite(p.attackSec), 1e-3);
  const rotation = {} as Record<ChainBone, Vector>;
  for (const bone of bones) {
    const cfg = p.bones[bone];
    const axes = state.axes[bone];
    const limit = Math.max(0, finite(cfg.limitRad));
    axes.forEach((s, axis) => {
      const goal = clamp(raw[axis] * finite(p.gain) * finite(cfg.weight), limit);
      for (let n = 0; n < steps; n++) {
        s.target += clamp(goal - s.target, slew);
        const accel = finite(cfg.stiffness) * (s.target - s.value) - finite(cfg.damping) * s.velocity;
        s.velocity = finite(s.velocity + accel * fixedDt);
        s.value = clamp(s.value + s.velocity * fixedDt, limit);
        if (Math.abs(s.value) === limit && s.value * s.velocity > 0) s.velocity = 0;
      }
    });
    rotation[bone] = axes.map(s => s.value) as Vector;
  }
  const translation = [pose.x, pose.y, pose.z].map(v => clamp(finite(v), 0.1)) as Vector;
  return { state, rotation, translation };
}
