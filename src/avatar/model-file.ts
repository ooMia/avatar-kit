import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles, LOCAL_CONFIG } from '../licenses/build.ts';

/** 쓸 모델을 적는 유일한 곳. 값은 assets/부터의 경로이고, 아직 없으면 null이다. assets/local/에 같은 이름의 설정이 있으면 그것을 쓴다. */
const CONFIG = 'avatar.config.json';

/** 화면 코드가 import하는 이름. 실제 파일은 없고 modelFile이 내용을 만들어 준다. */
export const MODEL_MODULE = 'virtual:avatar-model';

/**
 * 설정에 적힌 모델 하나만 앱에 넣고 그 주소를 화면 코드에 넘기는 Vite 플러그인.
 * 없으면 모델을 바꿀 때마다 화면 코드를 고쳐야 하고, assets/의 다른 모델까지 앱에 들어갈 수 있다.
 */
export function modelFile(root: string) {
  return {
    name: 'avatar-model-file',
    resolveId: (id: string) => (id === MODEL_MODULE ? id : undefined),
    load(id: string): string | undefined {
      if (id !== MODEL_MODULE) return undefined;
      const local = join(root, 'assets', LOCAL_CONFIG);
      const { model } = JSON.parse(readFileSync(existsSync(local) ? local : join(root, CONFIG), 'utf8'));
      if (model === null) return 'export default null;';
      // assets/의 실제 파일 목록과 맞춰 본다. 오타를 바로 알려 주고, 라이선스 검사를 받지 않는 폴더도 막는다.
      if (!listFiles(join(root, 'assets')).includes(model)) throw new Error(`${CONFIG}의 model "${model}"이 assets/에 없습니다.`);
      return `export { default } from ${JSON.stringify(`/assets/${model}?url`)};`;
    },
  };
}
