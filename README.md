# Avatar Kit · Control Core

Node.js 24에서 설치 없이 `node --test`로 Mock T1–T6를 실행한다. DOM, GPU, 모델, 음성 서비스는 필요 없다.

1. `src/control-core.ts`의 `createState()`로 시작한다. 각 입력에서 `stepControlCore(state, frame, dtSec)`를 호출한다. 단조 증가하지 않는 timestampMs 또는 유한하지 않은 시각이면 null을 반환하므로 그 프레임 전체를 버린다.
2. 반환된 state를 다음 호출로 전달한다. dt는 초 단위로 0부터 1/30까지 제한하며 비유한 값은 0이다. 1/120초 단위로 최대 네 번 적분하고 잔여 시간을 보존한다.
3. 각 rotation은 로컬 [pitch, yaw, roll] 라디안이다. 본 적용 직전에 quaternionYXZ로 변환해 기본 자세에 오른쪽부터 곱한다. 이전 결과에 누적하지 않는다. translation은 축당 ±0.10m이다.
4. 수락한 프레임의 outputExpressions(frame)을 즉시 사용한다. 명시적 감정 가중치를 우선하고 태그만 있으면 1로 둔다. 1e-4 이하 모음만 무음으로 처리한다.

검증 범위는 CPU 신호까지다. 실제 모델의 입 닫힘과 발화 지연은 후속 단계에서 확인한다.
