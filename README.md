# Avatar Kit · Control Core

Node.js 24에서 설치 없이 `node --test`로 Mock T1–T6를 실행한다. DOM, GPU, 모델, 음성 서비스는 필요 없다.

1. `src/control-core.ts`의 `createState()`로 시작한다. 각 입력에서 `stepControlCore(state, frame, dtSec)`를 호출한다. 단조 증가하지 않는 timestampMs 또는 유한하지 않은 시각이면 null을 반환하므로 그 프레임 전체를 버린다.
2. 반환된 state를 다음 호출로 전달한다. dt는 초 단위로 0부터 1/30까지 제한하며 비유한 값은 0이다. 1/120초 단위로 최대 네 번 적분하고 잔여 시간을 보존한다.
3. 각 rotation은 로컬 [pitch, yaw, roll] 라디안이다. 본 적용 직전에 quaternionYXZ로 변환해 기본 자세에 오른쪽부터 곱한다. 이전 결과에 누적하지 않는다. translation은 축당 ±0.10m이다.
4. 수락한 프레임의 outputExpressions(frame)을 즉시 사용한다. 명시적 감정 가중치를 우선하고 태그만 있으면 1로 둔다. 1e-4 이하 모음만 무음으로 처리한다.

## 한 프레임에 일어나는 일

목이 용수철로 목표 각도에 매달려 있다고 생각하면 된다. 입력은 자세가 아니라 용수철의 목표를 옮긴다. `src/control-core.ts`에서 아래 순서로 읽는다.

| 함수 | 하는 일 | 없으면 |
| --- | --- | --- |
| `isNewFrame` | 이미 지난 시각의 프레임을 버린다 | 늦게 온 옛 자세로 되돌아간다 |
| `splitTime` | 지난 시간을 1/120초 단위로 나눈다 | 화면 주사율에 따라 움직임이 달라진다 |
| `moveAxis` | 입력을 관절 몫으로 나누고 한계 안의 목표로 바꾼다 | 목과 가슴이 꺾일 수 있다 |
| `moveToward` | 목표가 옮겨 가는 속도를 제한한다 | 크게 돌릴 때 머리가 튄다 |
| `springSubstep` | 용수철과 감쇠로 목표를 따라간다 | 기계처럼 즉시 멈추거나 계속 흔들린다 |

검증 범위는 CPU 신호까지다. 실제 모델의 입 닫힘과 발화 지연은 후속 단계에서 확인한다.

## PR 검사

테스트가 통과하는지뿐 아니라, 코드가 망가졌을 때 테스트가 실패하는지도 확인한다. 결정한 이유는 [이슈 #9](https://github.com/ooMia/avatar-kit/issues/9)에 있다.

| 검사 | 하는 일 | 결과 |
| --- | --- | --- |
| 핵심 계약 | `tools/verify/contracts.json`에 적힌 코드를 하나씩 망가뜨린다 | 테스트가 놓치면 실패 |
| 바뀐 줄 | 이번에 바뀐 `src/` 줄을 하나씩 지운다 | 놓치거나 끝나지 않으면 경고 |
| 새 테스트 | 이전 `src/`에서 새 테스트를 다시 실행한다 | 실패한 적이 없으면 경고 |
| StrykerJS | `src/`나 StrykerJS 설정이 바뀐 PR에서 연산자와 조건을 자동으로 바꾼다 | 살아남으면 경고 |

앞의 세 가지는 설치 없이 `node --run verify`로 실행한다. 커밋된 내용만 검사하며, 다른 커밋과 비교하려면 `node --run verify -- main HEAD`처럼 적는다. 코드를 고쳐 계약의 `find`가 맞지 않게 되면 검사가 실패하므로 `contracts.json`도 함께 고친다.

계약을 그만둘 때는 목록에서 지우지 말고 `"retired": "이유"`를 적는다. 이유 없이 사라지면 검사가 실패한다. `todo`나 `skip` 테스트는 실패해도 CI를 막지 못하므로 계약을 지키는 테스트로 세지 않는다.

바뀐 줄 검사의 `오류`는 줄을 지우자 코드가 실행되지 않았다는 뜻이다. 테스트가 틀린 값을 알아챘다는 증거가 아니다.

StrykerJS는 `tools/mutation/`에서 `pnpm install --frozen-lockfile`을 한 뒤, 저장소 맨 위에서 `./tools/mutation/node_modules/.bin/stryker run tools/mutation/stryker.json`으로 실행한다.
