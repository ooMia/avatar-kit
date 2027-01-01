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

export interface BoneParams {
  weight: number;      // 머리 움직임 중 이 관절이 나눠 맡는 비율
  stiffness: number;   // 목표로 당기는 세기. 클수록 빨리 따라간다
  damping: number;     // 멈추려는 세기. 클수록 덜 흔들린다
  // 축별 한계다. 총 회전각 한계가 아니므로 대각선 합성각은 더 크다(neck 0.26+0.26 → 약 0.367 rad).
  limitRad: number;
}

export interface ControlCoreParams {
  gain: number;        // 진폭 증폭 (시작값 3.5)
  attackSec: number;   // ±π 전 구간 상승에 쓰는 창 (시작값 0.2s)
  maxDtSec: number;    // dt 상한 (시작값 1/30). 4 × fixedDt보다 크게 두면 못 쓴 시간이 쌓인다
  bones: Record<ChainBone, BoneParams>;
}

export const DEFAULT_PARAMS: ControlCoreParams = {
  gain: 3.5, attackSec: 0.2, maxDtSec: 1 / 30,
  bones: {
    // 머리 30°에 목 15°와 가슴 9°가 더해져 얼굴은 한 방향으로 54°까지 돈다. 저장소 주인이 기괴하다고 본 그림은 64°였다(#4).
    head:       { weight: 0.70, stiffness: 260, damping: 26, limitRad: Math.PI / 6 },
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
const clampMove = (meters: number) => clamp(finite(meters), 0.1);
const trio = (): Trio => [AXIS(), AXIS(), AXIS()];
export const fixedDt = 1 / 120;
const MAX_SUBSTEPS = 4; // 한 프레임에 계산할 최대 횟수
type Vector = [number, number, number];

/** 모든 관절이 정면을 보고 멈춰 있는 시작 상태를 만든다. 없으면 첫 프레임에 이어 계산할 이전 자세가 없다. */
export function createState(): ControlState {
  return {
    axes: { head: trio(), neck: trio(), upperChest: trio() },
    remainderSec: 0, lastTimestampMs: null,
  };
}

/**
 * [pitch, yaw, roll] 각도를 3D 엔진이 쓰는 쿼터니언 [x, y, z, w]로 바꾼다.
 * 로컬 Y(yaw) → X(pitch) → Z(roll) 순서로 돌린 결과다. 식은 표준 변환 공식이며 직접 튜닝할 값은 없다.
 * 순서나 부호가 틀리면 고개를 숙인 채 돌릴 때 엉뚱한 쪽으로 기운다.
 */
export function quaternionYXZ(rotation: Vector): [number, number, number, number] {
  const [halfX, halfY, halfZ] = rotation.map(angle => finite(angle) / 2);
  const cx = Math.cos(halfX), cy = Math.cos(halfY), cz = Math.cos(halfZ);
  const sx = Math.sin(halfX), sy = Math.sin(halfY), sz = Math.sin(halfZ);
  return [
    sx*cy*cz + cx*sy*sz,
    cx*sy*cz - sx*cy*sz,
    cx*cy*sz - sx*sy*cz,
    cx*cy*cz + sx*sy*sz,
  ];
}

/**
 * 표정 값을 0~1로 정리하고, 무음에 가까운 모음은 0으로 만든다. 감정 태그는 감정 값만 채우고 입은 건드리지 않는다.
 * 없으면 말이 끝나도 입이 조금 벌어져 있거나, 범위를 벗어난 값이 그대로 모델에 전달된다.
 */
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

/** 이미 처리한 시각이거나 과거 시각, 숫자가 아닌 시각의 프레임은 받지 않는다. 없으면 늦게 온 옛 자세로 되돌아간다. */
function isNewFrame(lastTimestampMs: number | null, timestampMs: number): boolean {
  if (!Number.isFinite(timestampMs)) return false;
  return lastTimestampMs === null || timestampMs > lastTimestampMs;
}

/**
 * 지난 시간을 1/120초짜리 계산 몇 번으로 나눌지 정한다. 화면 주사율이 달라도 같은 움직임이 나오게 한다.
 * 1/120초가 안 되는 나머지는 다음 프레임으로 넘기고, 탭 전환처럼 긴 공백은 maxDtSec까지만 반영한다.
 */
function splitTime(carriedSec: number, dtRawSec: number, maxDtSec: number) {
  const dt = Math.max(0, Math.min(finite(dtRawSec), maxDtSec));
  const total = carriedSec + dt;
  // 나머지가 1/120초에 아주 가까우면 반올림 때문에 5회가 될 수 있어 횟수도 제한한다.
  const substeps = Math.min(MAX_SUBSTEPS, Math.floor(total / fixedDt));
  return { substeps, remainderSec: total - substeps * fixedDt };
}

/** 목표가 한 번에 튀지 않도록, 1/120초 동안 maxChange까지만 최종 목표 쪽으로 옮긴다. */
function moveToward(current: number, goal: number, maxChange: number): number {
  return current + clamp(goal - current, maxChange);
}

/** 관절 하나의 한 축을 1/120초만큼 움직인다. 목표에 용수철로 매달려 있고, 감쇠가 흔들림을 줄인다. 없으면 목표 각도로 순간 이동한다. */
function springSubstep(axis: AxisState, goal: number, maxTargetChange: number, bone: BoneParams): AxisState {
  const target = moveToward(axis.target, goal, maxTargetChange);
  const pull = bone.stiffness * (target - axis.value); // 목표에서 멀수록 세게 당긴다
  const brake = bone.damping * axis.velocity;          // 빠를수록 세게 멈춘다
  const velocity = axis.velocity + (pull - brake) * fixedDt;
  const value = clamp(axis.value + velocity * fixedDt, bone.limitRad);

  // 한계에 닿았다면 바깥으로 가던 중이므로 그 속도를 버린다. 안쪽으로 움직였다면 이미 한계에서 떨어져 있다.
  const reachedLimit = Math.abs(value) === bone.limitRad;
  return { target, value, velocity: reachedLimit ? 0 : velocity };
}

/** 입력 각도 하나를 이 관절이 맡을 목표 각도로 바꾸고, 정해진 횟수만큼 따라가게 한다. 없으면 목과 가슴이 한계보다 꺾일 수 있다. */
function moveAxis(axis: AxisState, inputRad: number, substeps: number, bone: BoneParams, p: ControlCoreParams): AxisState {
  const goal = clamp(finite(inputRad) * p.gain * bone.weight, bone.limitRad);
  const maxTargetChange = 2 * Math.PI * fixedDt / p.attackSec;
  let moved = axis;
  for (let n = 0; n < substeps; n++) moved = springSubstep(moved, goal, maxTargetChange, bone);
  return moved;
}

/**
 * 입력 프레임 하나로 머리·목·가슴의 다음 자세를 계산한다. 받지 않을 프레임이면 null이다.
 * prev는 바꾸지 않는다. 반환된 state를 다음 호출의 prev로 넘긴다.
 */
export function stepControlCore(
  prev: ControlState, frame: AvatarControlFrame, dtRawSec: number, p = DEFAULT_PARAMS,
) {
  if (!isNewFrame(prev.lastTimestampMs, frame.timestampMs)) return null;

  const { substeps, remainderSec } = splitTime(prev.remainderSec, dtRawSec, p.maxDtSec);
  const { pitch, yaw, roll, x, y, z } = frame.headPose;

  const moveBone = (bone: ChainBone): Trio => {
    const [pitchAxis, yawAxis, rollAxis] = prev.axes[bone];
    return [
      moveAxis(pitchAxis, pitch, substeps, p.bones[bone], p),
      moveAxis(yawAxis, yaw, substeps, p.bones[bone], p),
      moveAxis(rollAxis, roll, substeps, p.bones[bone], p),
    ];
  };
  const axes = { head: moveBone('head'), neck: moveBone('neck'), upperChest: moveBone('upperChest') };
  const state: ControlState = { axes, remainderSec, lastTimestampMs: frame.timestampMs };

  const anglesOf = ([pitchAxis, yawAxis, rollAxis]: Trio): Vector => [pitchAxis.value, yawAxis.value, rollAxis.value];
  const rotation = { head: anglesOf(axes.head), neck: anglesOf(axes.neck), upperChest: anglesOf(axes.upperChest) };
  const translation: Vector = [clampMove(x), clampMove(y), clampMove(z)];
  return { state, rotation, translation };
}
