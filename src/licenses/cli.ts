// 사용법: 저장소 맨 위에서 node --run licenses
import { buildNotices } from './build.ts';

const problems = buildNotices(process.cwd());
for (const problem of problems) console.error(`- ${problem}`);
if (problems.length) {
  console.error(`에셋 라이선스 문제 ${problems.length}개. 고지 파일을 만들지 않았습니다.`);
  process.exitCode = 1;
}
