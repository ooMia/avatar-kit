# PR 정책 실험 · 2026-12-30 UTC

대상 커밋 d33f179410fb61f599755e20775e5b0264cfadfc, Node 24.22.3, npm 11.19.1. 로컬 단발 실험으로 일부 실행 시간이 겹쳤다. CI 예측값으로 쓰지 않는다.

빈 임시 디렉터리 두 곳에 대상 package.json, src/control-core.ts, test/control.test.js만 복사한다. 원본 저장소에서 실행하지 않는다.

1. 첫 복사본에서 experiment.py를 실행한다. 임시 소스와 테스트를 바꾸고 상위 디렉터리에 TAP을 쓴다. mut0은 blink, mut1은 모음 임계, mut2는 시각 비교다.
2. 두 번째 복사본에 stryker.config.json을 넣고 npm install -D --save-exact @stryker-mutator/core@10.3.0 --ignore-scripts --no-audit --no-fund 이후 node_modules/.bin/stryker run을 두 번 실행한다. run1 6.390초, run2 3.367초. 신규 캐시 설치 18.525초.
3. 같은 명령에 --mutate src/control-core.ts --incrementalFile reports/full.json을 붙인다. full 38.023초. 115행 조건을 false로 치환한 별도 실험에서 최초 Infinity 시각을 수락했다.
4. 원래 범위 설정과 reports/stryker-incremental.json을 유지하고 test/control.test.js 62행의 .0001 표본 제거, 154행 ou:1e-4를 ou:0으로 교체한다. 기본 실행 cached 3.110초 후 --force 실행 4.868초. 로그는 요약이며 TSV는 JSON의 위치·연산자·상태를 추출했다.
