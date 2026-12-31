export type Quaternion = [number, number, number, number]; // [x, y, z, w]

/** 허리뼈와 가슴뼈가 각각 기울 수 있는 한계. 0.08rad ≈ 4.6도이고, 두 뼈를 더하면 약 9도다. */
export const MAX_LEAN_RAD = 0.08;

/**
 * 머리를 옆(x)과 앞뒤(z)로 옮기라는 신호(m)를 허리뼈와 가슴뼈 하나가 기울 회전으로 바꾼다.
 * 없으면 머리뼈를 직접 옮겨야 하고, 그만큼 목이 고무줄처럼 늘어난다.
 * leverM은 두 뼈에서 머리까지의 높이를 더한 값이다. 거리 ÷ leverM이 필요한 각도다.
 * 작은 신호는 거의 그대로 따르고, 클수록 한계에 부드럽게 다가간다(tanh). 한계에서 뚝 멈추면 벽에 부딪힌 것처럼 보인다.
 * 위아래(y)는 목을 늘려야만 갈 수 있어 받지 않는다.
 */
export function leanRotation([x, , z]: [number, number, number], leverM: number): Quaternion {
  const distance = Math.hypot(x, z);
  if (!(distance > 0)) return [0, 0, 0, 1];
  const half = MAX_LEAN_RAD * Math.tanh(distance / leverM / MAX_LEAN_RAD) / 2;
  const sin = Math.sin(half) / distance;
  return [z * sin, 0, -x * sin, Math.cos(half)];
}

/** 두 회전을 이어 붙인다. b를 먼저 돌리고 a를 돌린 것과 같다. */
export function multiply([ax, ay, az, aw]: Quaternion, [bx, by, bz, bw]: Quaternion): Quaternion {
  return [
    aw*bx + ax*bw + ay*bz - az*by,
    aw*by - ax*bz + ay*bw + az*bx,
    aw*bz + ax*by - ay*bx + az*bw,
    aw*bw - ax*bx - ay*by - az*bz,
  ];
}

/** 같은 회전을 거꾸로 돌린다. */
export const inverse = ([x, y, z, w]: Quaternion): Quaternion => [-x, -y, -z, w];
