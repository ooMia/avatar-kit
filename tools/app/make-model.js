// 화면 시험에 쓰는 단순한 VRM 1.0 모델을 만든다. 상자로 된 몸과 얼굴 하나뿐이고, 남의 에셋이 들어 있지 않다.
// 형식: https://github.com/vrm-c/vrm-specification/blob/94e82dd346fa6cf0337c4421728640e5252dd38e/specification/VRMC_vrm-1.0/README.md (조회 2026-12-31)

/**
 * 뼈의 위치(m). 부모, 부모에서 떨어진 거리 순서다. 이름은 VRM 1.0의 뼈 이름이다.
 * chest, upperChest, neck은 없어도 되는 뼈이고 나머지는 모두 있어야 한다.
 */
const BONES = {
  hips: [null, [0, 0.9, 0]], spine: ['hips', [0, 0.1, 0]], chest: ['spine', [0, 0.08, 0]], upperChest: ['chest', [0, 0.07, 0]],
  neck: ['upperChest', [0, 0.2, 0]], head: ['neck', [0, 0.1, 0]],
  leftUpperArm: ['upperChest', [0.2, 0.15, 0]], leftLowerArm: ['leftUpperArm', [0.25, 0, 0]], leftHand: ['leftLowerArm', [0.25, 0, 0]],
  rightUpperArm: ['upperChest', [-0.2, 0.15, 0]], rightLowerArm: ['rightUpperArm', [-0.25, 0, 0]], rightHand: ['rightLowerArm', [-0.25, 0, 0]],
  leftUpperLeg: ['hips', [0.1, 0, 0]], leftLowerLeg: ['leftUpperLeg', [0, -0.4, 0]], leftFoot: ['leftLowerLeg', [0, -0.4, 0]],
  rightUpperLeg: ['hips', [-0.1, 0, 0]], rightLowerLeg: ['rightUpperLeg', [0, -0.4, 0]], rightFoot: ['rightLowerLeg', [0, -0.4, 0]],
};

const QUARTER = Math.SQRT1_2;
/** 사각형 하나. x, y는 가운데, w, h는 크기다. */
const quad = (x, y, z, w, h) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [x + sx * w / 2, y + sy * h / 2, z]);
const QUAD_FACES = [0, 1, 2, 0, 2, 3];

/** 가운데가 (0, y, 0)인 상자. */
function box(y, w, h, d) {
  const points = [-1, 1].flatMap(z => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [sx * w / 2, y + sy * h / 2, z * d / 2]));
  const faces = [4, 5, 6, 4, 6, 7, 1, 0, 3, 1, 3, 2, 0, 4, 7, 0, 7, 3, 5, 1, 2, 5, 2, 6, 7, 6, 2, 7, 2, 3, 0, 1, 5, 0, 5, 4];
  return { points, faces };
}

/** 다문 입과, 표정마다 달라지는 입 모양. 표정을 끄면 다문 입으로 돌아온다. */
const MOUTH = [0, 0.05, 0.101, 0.06, 0.008];
const MOUTH_SHAPES = {
  aa: [0, 0.04, 0.101, 0.06, 0.05], ih: [0, 0.05, 0.101, 0.09, 0.02], ou: [0, 0.05, 0.101, 0.025, 0.025],
  ee: [0, 0.05, 0.101, 0.08, 0.035], oh: [0, 0.045, 0.101, 0.04, 0.05], happy: [0, 0.065, 0.101, 0.08, 0.008],
};

/**
 * 모델 파일의 내용(GLB)을 만든다.
 * leaveOut은 뺄 뼈나 표정의 이름, overrideMouth는 표정마다 적을 입 가림 설정이다. meta는 바꿀 이용 조건이다.
 */
export function makeModel({ leaveOut = [], overrideMouth = {}, meta = {} } = {}) {
  const chunks = [], accessors = [], bufferViews = [], nodes = [], meshes = [];
  const addData = (array, type, extra) => {
    const bytes = Buffer.from(array.buffer);
    bufferViews.push({ buffer: 0, byteOffset: Buffer.concat(chunks).length, byteLength: bytes.length });
    chunks.push(bytes, Buffer.alloc((4 - bytes.length % 4) % 4));
    accessors.push({ bufferView: bufferViews.length - 1, count: array.length / (type === 'VEC3' ? 3 : 1), type, ...extra });
    return accessors.length - 1;
  };
  const addPoints = points => {
    const axis = i => points.map(point => point[i]);
    const range = pick => [0, 1, 2].map(i => Math.fround(pick(...axis(i))));
    return addData(new Float32Array(points.flat()), 'VEC3', { componentType: 5126, min: range(Math.min), max: range(Math.max) });
  };
  /** 색 하나로 칠한 모양을 뼈에 붙인다. shapes는 표정으로 바뀌는 모양이다. */
  const attach = (bone, material, { points, faces }, shapes = []) => {
    const targets = shapes.map(shape => ({ POSITION: addPoints(shape.map((point, i) => point.map((v, k) => v - points[i][k]))) }));
    const primitive = { attributes: { POSITION: addPoints(points) }, indices: addData(new Uint16Array(faces), 'SCALAR', { componentType: 5123 }), material };
    meshes.push({ primitives: [targets.length ? { ...primitive, targets } : primitive] });
    // 목뼈만 돌아가 있으므로, 목에 붙는 모양은 거꾸로 돌려 세운다.
    nodes.push({ mesh: meshes.length - 1, ...(bone === 'neck' && { rotation: [0, 0, -QUARTER, QUARTER] }) });
    (nodes[boneNode[bone]].children ??= []).push(nodes.length - 1);
    return nodes.length - 1;
  };

  const used = Object.keys(BONES).filter(name => !leaveOut.includes(name));
  const boneNode = Object.fromEntries(used.map((name, i) => [name, i]));
  for (const name of used) {
    let [parent, offset] = BONES[name];
    while (parent && !used.includes(parent)) { // 빠진 뼈는 건너뛰고 그 위의 뼈에 잇는다.
      offset = offset.map((v, i) => v + BONES[parent][1][i]);
      parent = BONES[parent][0];
    }
    const [x, y, z] = offset;
    // 실제 모델처럼 목뼈를 90도 돌려 둔다. 원본 뼈를 그대로 돌리면 엉뚱한 쪽으로 가는 것을 잡는다.
    if (name === 'neck') nodes.push({ name, translation: offset, rotation: [0, 0, QUARTER, QUARTER] });
    else if (parent === 'neck') nodes.push({ name, translation: [y, -x, z], rotation: [0, 0, -QUARTER, QUARTER] });
    else nodes.push({ name, translation: offset });
    if (parent) (nodes[boneNode[parent]].children ??= []).push(boneNode[name]);
  }

  const [SKIN, DARK, CLOTH, BASE] = [0, 1, 2, 3];
  attach('spine', BASE, box(0.02, 0.24, 0.2, 0.16));
  if (used.includes('upperChest')) attach('upperChest', CLOTH, box(0.08, 0.32, 0.18, 0.18));
  if (used.includes('neck')) attach('neck', DARK, box(0.03, 0.08, 0.1, 0.08));
  attach('head', SKIN, box(0.1, 0.18, 0.2, 0.2));
  const eyes = height => [...quad(-0.04, 0.12, 0.101, 0.03, height), ...quad(0.04, 0.12, 0.101, 0.03, height)];
  const eyeNode = attach('head', DARK, { points: eyes(0.03), faces: [...QUAD_FACES, ...QUAD_FACES.map(i => i + 4)] }, [eyes(0.002)]);
  const mouthNode = attach('head', DARK, { points: quad(...MOUTH), faces: QUAD_FACES }, Object.values(MOUTH_SHAPES).map(shape => quad(...shape)));

  const bind = (node, index) => ({ morphTargetBinds: [{ node, index, weight: 1 }] });
  const preset = Object.fromEntries([...Object.keys(MOUTH_SHAPES).map((name, i) => [name, bind(mouthNode, i)]), ['blink', bind(eyeNode, 0)]]
    .filter(([name]) => !leaveOut.includes(name))
    .map(([name, expression]) => [name, { ...expression, overrideMouth: overrideMouth[name] ?? 'none' }]));

  const color = (...rgb) => ({ pbrMetallicRoughness: { baseColorFactor: [...rgb, 1] }, extensions: { KHR_materials_unlit: {} } });
  return packGlb({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes, meshes, accessors, bufferViews,
    materials: [color(1, 0.6, 0.4), color(0.05, 0.02, 0.02), color(0.05, 0.1, 0.6), color(0.05, 0.4, 0.1)],
    extensionsUsed: ['VRMC_vrm', 'KHR_materials_unlit'],
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: {
          name: 'Test Box', authors: ['avatar-kit'], licenseUrl: 'https://vrm.dev/licenses/1.0/',
          avatarPermission: 'everyone', commercialUsage: 'corporation', creditNotation: 'unnecessary',
          allowRedistribution: true, modification: 'allowModificationRedistribution',
          ...meta,
        },
        humanoid: { humanBones: Object.fromEntries(used.map(name => [name, { node: boneNode[name] }])) },
        expressions: { preset },
      },
    },
  }, Buffer.concat(chunks));
}

/** 설명(JSON)과 데이터를 GLB 파일 하나로 묶는다. */
function packGlb(json, data) {
  const pad = (bytes, fill) => Buffer.concat([bytes, Buffer.alloc((4 - bytes.length % 4) % 4, fill)]);
  const text = pad(Buffer.from(JSON.stringify({ ...json, buffers: [{ byteLength: data.length }] })), ' ');
  const chunk = (kind, bytes) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(bytes.length, 0);
    head.write(kind, 4, 'latin1');
    return Buffer.concat([head, bytes]);
  };
  const body = Buffer.concat([chunk('JSON', text), chunk('BIN\0', data)]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}
