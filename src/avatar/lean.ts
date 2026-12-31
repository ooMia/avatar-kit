export type Quaternion = [number, number, number, number]; // [x, y, z, w]

export const MAX_LEAN_RAD = 0.08;

export function leanRotation([x, , z]: [number, number, number], leverM: number): Quaternion {
  return [0, 0, 0, 1];
}
