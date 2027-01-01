import { AmbientLight, DirectionalLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';
import type { VRM } from '@pixiv/three-vrm';
import { applyPose } from './apply-pose.ts';
import type { Avatar, BoneName, Pose } from './apply-pose.ts';
import { modelProblems } from './model-check.ts';

/**
 * 모델 파일을 읽고, 이 앱에서 쓸 수 없으면 이유를 담은 오류를 던진다.
 * 없으면 표정이 빠진 모델이 정상처럼 화면에 뜬 채 입만 움직이지 않는다.
 */
export async function loadModel(url: string): Promise<VRM> {
  const loader = new GLTFLoader().register(parser => new VRMLoaderPlugin(parser));
  const vrm: VRM | undefined = (await loader.loadAsync(url)).userData.vrm;
  if (!vrm) throw new Error('VRM 모델이 아닙니다.');
  const problems = modelProblems(vrm.expressionManager);
  if (problems.length) throw new Error(['이 모델은 쓸 수 없습니다.', ...problems].join('\n- '));
  return vrm;
}

/** three-vrm 모델을 applyPose가 쓰는 모양으로 감싼다. 아직 자세를 넣지 않은 모델이어야 뼈의 높이를 바르게 잰다. */
export function toAvatar(vrm: VRM): Avatar {
  vrm.scene.updateMatrixWorld(true);
  const height = (name: BoneName) => vrm.humanoid.getRawBoneNode(name)?.getWorldPosition(new Vector3()).y;
  const headHeight = height('head')!;
  const heightToHead = (name: BoneName) => headHeight - (height(name) ?? headHeight); // 없는 뼈는 0
  return {
    leverM: heightToHead('spine') + heightToHead('chest'),
    bone: name => vrm.humanoid.getNormalizedBoneNode(name),
    setExpression: (name, weight) => vrm.expressionManager?.setValue(name, weight),
    update: deltaSec => vrm.update(deltaSec),
  };
}

/**
 * 얼굴과 가슴이 보이도록 정면에 카메라를 둔다. 모델마다 키가 달라 머리뼈의 실제 높이에서 계산한다.
 * 없으면 모델을 바꿀 때마다 카메라 위치를 손으로 고쳐야 한다.
 */
function placeCamera(camera: PerspectiveCamera, vrm: VRM): void {
  vrm.scene.updateMatrixWorld(true);
  const head = vrm.humanoid.getRawBoneNode('head')!.getWorldPosition(new Vector3());
  const visibleHeight = head.y * 0.5;
  const distance = visibleHeight / 2 / Math.tan(camera.fov / 2 * Math.PI / 180);
  camera.position.set(head.x, head.y, head.z + distance);
}

/** 모델을 불러와 canvas에 그릴 준비를 한다. draw를 부를 때마다 한 장을 그린다. */
export async function createViewer(canvas: HTMLCanvasElement, modelUrl: string) {
  const vrm = await loadModel(modelUrl);
  const avatar = toAvatar(vrm);
  const scene = new Scene();
  const light = new DirectionalLight(0xffffff, Math.PI);
  light.position.set(1, 1, 1);
  scene.add(vrm.scene, light, new AmbientLight(0xffffff, 0.5));

  const camera = new PerspectiveCamera(25, 1, 0.1, 20);
  placeCamera(camera, vrm);
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setClearColor(0xe8ecf0);

  return {
    /** 그릴 크기를 화면 크기에 맞춘다. 없으면 창 크기를 바꿀 때 얼굴이 찌그러진다. */
    resize(width: number, height: number, pixelRatio = 1): void {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    /** 자세를 모델에 넣고 바로 그린다. 그린 뒤에 넣으면 입이 한 장 늦게 움직인다. */
    draw(pose: Pose, deltaSec: number): void {
      applyPose(avatar, pose, deltaSec);
      renderer.render(scene, camera);
    },
  };
}
