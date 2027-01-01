import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles } from '../licenses/build.ts';

/** 쓸 모델을 적는 곳. 값은 assets/부터의 경로이고, 아직 없으면 null이다. */
const CONFIG = 'avatar.config.json';

/** 내 컴퓨터에 둔 모델을 쓸 때만 만드는 설정과 모델 폴더. 둘 다 .gitignore에 있어 저장소에 올라가지 않는다. */
const LOCAL_CONFIG = 'avatar.config.local.json';
const LOCAL_DIR = 'local-models';

/** 화면 코드가 import하는 이름. 실제 파일은 없고 modelFile이 내용을 만들어 준다. */
export const MODEL_MODULE = 'virtual:avatar-model';

/**
 * 설정에 적힌 모델 하나만 앱에 넣고 그 주소를 화면 코드에 넘기는 Vite 플러그인.
 * 없으면 모델을 바꿀 때마다 화면 코드를 고쳐야 하고, assets/의 다른 모델까지 앱에 들어갈 수 있다.
 */
export function modelFile(root: string) {
  let localModel: string | null = null;
  return {
    name: 'avatar-model-file',
    config(_config: unknown, env: { command: string; isPreview?: boolean }): void {
      // 개발 서버만 내 컴퓨터의 모델을 쓴다. 빌드에서도 읽으면 라이선스를 검사하지 않은 모델이 배포된다.
      if (env.command === 'serve' && !env.isPreview) localModel = findLocalModel(root);
    },
    resolveId: (id: string) => (id === MODEL_MODULE ? id : undefined),
    load(id: string): string | undefined {
      if (id !== MODEL_MODULE) return undefined;
      // 개발 서버는 저장소 폴더의 파일을 그대로 내주므로 주소만 넘긴다.
      if (localModel !== null) return `export default ${JSON.stringify(`/${LOCAL_DIR}/${encodeURIComponent(localModel)}`)};`;
      const model = readModelName(root, CONFIG);
      if (model === null) return 'export default null;';
      // assets/의 실제 파일 목록과 맞춰 본다. 오타를 바로 알려 주고, 라이선스 검사를 받지 않는 폴더도 막는다.
      if (!listFiles(join(root, 'assets')).includes(model)) throw new Error(`${CONFIG}의 model "${model}"이 assets/에 없습니다.`);
      return `export { default } from ${JSON.stringify(`/assets/${model}?url`)};`;
    },
  };
}

/**
 * 내 컴퓨터용 설정이 있으면 거기 적힌 모델의 이름을 돌려준다. 설정이 없으면 null이다.
 * 파일이 없으면 멈춘다. 없는 파일을 달라고 하면 개발 서버가 오류 대신 웹 페이지를 보내, 무엇이 잘못됐는지 알 수 없다.
 */
function findLocalModel(root: string): string | null {
  if (!existsSync(join(root, LOCAL_CONFIG))) return null;
  const model = readModelName(root, LOCAL_CONFIG);
  const dir = join(root, LOCAL_DIR);
  if (!existsSync(dir) || !listFiles(dir).includes(model!)) throw new Error(`${LOCAL_CONFIG}의 model "${model}"이 ${LOCAL_DIR}/에 없습니다.`);
  return model;
}

/** 설정 파일에서 model 값을 읽는다. 읽을 수 없으면 어느 파일인지 알려 준다. */
function readModelName(root: string, file: string): string | null {
  try {
    return JSON.parse(readFileSync(join(root, file), 'utf8')).model;
  } catch (error) {
    throw new Error(`${file}을 읽을 수 없습니다. ${(error as Error).message}`);
  }
}
