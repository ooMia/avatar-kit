/** 화면 코드가 import하는 이름. 실제 파일은 없고 modelFile이 내용을 만들어 준다. */
export const MODEL_MODULE = 'virtual:avatar-model';

export function modelFile(root: string) {
  return {
    name: 'avatar-model-file',
    resolveId: (id: string) => (id === MODEL_MODULE ? id : undefined),
    load(id: string): string | undefined {
      if (id !== MODEL_MODULE) return undefined;
      return 'export default null;';
    },
  };
}
