# Avatar Kit · Control Core

Node.js 24에서 설치 없이 `node --test`로 Mock T1–T6와 라이선스 검사 테스트를 실행한다. DOM, GPU, 모델, 음성 서비스는 필요 없다.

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

이 계산의 시험은 CPU 신호까지만 본다. 계산한 값이 화면에 나타나는지는 아래 "아바타 화면"에서 확인한다.

## 아바타 화면

`src/avatar/`에서 아래 순서로 읽는다.

| 파일 | 하는 일 | 없으면 |
| --- | --- | --- |
| `model-file.ts` | 설정에 적힌 모델 하나만 앱에 넣는다 | 모델을 바꿀 때마다 화면 코드를 고쳐야 한다 |
| `model-check.ts` | 말하는 입을 보여 줄 수 없는 모델을 거절한다 | 입이 움직이지 않는 이유를 알 수 없다 |
| `lean.ts` | 머리를 옮기라는 신호를 몸의 기울기로 바꾼다 | 머리만 옮겨져 목이 늘어난다 |
| `apply-pose.ts` | 자세와 표정을 모델에 넣고 마지막에 한 번 갱신한다 | 입이 한 장 늦게 움직이거나 지난 표정이 남는다 |
| `viewer.ts` | 모델을 불러와 그린다 | 화면에 아무것도 나오지 않는다 |

쓸 모델은 `avatar.config.json`의 `model`에만 적는다. 값은 `assets/`부터의 경로이고, 지금은 모델이 없어 `null`이다. 모델 파일을 넣는 방법은 [에셋을 추가하는 방법](#에셋을-추가하는-방법)과 같다.

- 다섯 가지 입 모양(`aa`, `ih`, `ou`, `ee`, `oh`)이 모두 있어야 한다. 감정 표정은 없어도 되지만, 있으면 `overrideMouth`가 `none`이어야 한다. 아니면 모델을 띄우지 않고 화면에 이유를 적는다.
- `chest`, `upperChest`, 목뼈는 VRM 1.0에서 없어도 되는 뼈다. 없으면 그 회전만 건너뛴다.
- 머리뼈는 직접 옮기지 않는다. 머리만 옮기면 목이 늘어나 얼굴과 떨어져 보인다. 옆과 앞뒤 이동(`translation`의 x, z)은 허리와 가슴을 기울여 따르고, 얼굴은 반대로 돌려 향하던 쪽을 지킨다.
- 작은 이동은 거의 그대로 따르고, 클수록 두 뼈가 각각 0.08rad(약 4.6도)에 부드럽게 다가간다. 키 1.5m 안팎의 모델에서 2cm 신호는 1.9cm, 5cm는 3.9cm, 10cm는 5.1cm가 된다.
- 위아래 이동(y)은 지원하지 않는다. 목을 늘려야만 갈 수 있기 때문이다.

### 내 컴퓨터에 둔 모델 쓰기

모델 파일은 저장소에 올리지 않는다. `assets/local/` 폴더를 만들어 아래 세 파일을 넣는다. git은 이 폴더와 모든 `.vrm` 파일을 무시한다.

| 파일 | 내용 |
| --- | --- |
| `model.vrm` | 모델. 이름은 자유롭다 |
| `avatar.config.json` | `{ "model": "local/model.vrm" }`. 저장소의 설정 대신 쓴다 |
| `licenses.manifest.json` | 모델의 라이선스 기록. [아래](#에셋을-추가하는-방법)와 같은 모양이고 `file`은 `local/model.vrm`이다 |

라이선스 검사는 저장소의 에셋과 똑같이 한다. 이 상태로 만든 `dist/`에는 모델이 들어가므로, 공개하기 전에 모델의 약관을 다시 확인한다.

### 음성에 맞춰 입 움직이기

화면에서 음성 파일을 고르고 "재생"을 누른다. `src/audio/mouth-curve.ts`가 재생 전에 음성 전체의 소리 크기를 재서 0.01초마다 입을 얼마나 벌릴지 정하고, `speaker.ts`가 재생하면서 지금 시각의 값을 찾아 준다.

- 지금은 소리 크기로 `aa`(아) 하나만 움직인다. 모음을 구별하지 않는다.
- 소리가 끝나면 0.2초 안에 입이 기본 상태로 돌아온다. 입을 닫는 데 0.1초를 쓰고 나머지는 여유다.
- 가장 큰 소리에서 `aa`는 0.7이다. 1은 소리치는 것처럼 크게 벌린 입이다.

"직접 움직여 보기"를 펼치면 막대로 고개와 몸을 움직이고 표정을 바꿔 볼 수 있다.

`node --run check:view`는 진짜 Chrome에 모델을 그리고, 신호를 넣었을 때 픽셀이 바뀌었다가 0에서 돌아오는지 본다. 코드로 만든 상자 모양 모델을 쓰므로 모델 파일이 없어도 된다. Chrome이 다른 곳에 있으면 `CHROME_PATH`에 적는다. 저장소에 없는 모델도 `MODELS=/경로/a.vrm node --run check:view`로 확인할 수 있다. GPU 없이 그리므로 실제 GPU의 화면이나 속도를 증명하지 않는다.

## 에셋 라이선스 검사

`node --run licenses`는 `assets/`를 검사하고, 문제가 없으면 `public/licenses/`에 `NOTICE.txt`(사람용 고지)와 `credits.json`(앱의 크레딧 화면용)을 만든다. 문제가 하나라도 있으면 이유를 모두 보여 주고 종료 코드 1로 끝나며, 지난번에 만든 두 파일도 지운다. 두 파일은 매번 다시 만들므로 커밋하지 않는다.

`src/licenses/`에서 아래 순서로 읽는다.

| 파일 | 하는 일 | 없으면 |
| --- | --- | --- |
| `build.ts` | 전체 순서. 파일과 매니페스트를 서로 맞춰 본다 | 목록에 없는 파일이나 바뀐 파일을 놓친다 |
| `manifest.ts` | 본체와 부품마다 적힌 출처와 허락 범위를 본다 | "모름"인 에셋이 허락받은 것처럼 섞인다 |
| `glb.ts` | 모델 파일에서 설명(JSON)을 꺼낸다 | 파일 이름을 믿어야 한다 |
| `vrm.ts` | 모델 안에 적힌 라이선스를 매니페스트와 맞춰 본다 | 잘못 옮겨 적은 허락을 그대로 믿는다 |
| `built-app.ts` | 완성된 앱에 기록 없는 파일이 있는지 본다 | `assets/` 밖에 둔 에셋이 앱에 들어간다 |
| `notice.ts` | 공개할 칸만 골라 고지를 만든다 | 저작자가 빠지거나 비공개 칸이 공개된다 |

### 에셋을 추가하는 방법

1. 약관을 읽고 파일을 `assets/`에 넣는다.
2. `assets/licenses.manifest.json`의 목록에 항목을 더한다. 전체 모양은 [시험용 기록](test/fixtures/assets.json)에서 볼 수 있다.
3. `node --run licenses`를 실행하고 알려 주는 이유를 고친다. `sha256`은 틀리면 실제 값을 알려 준다. 라이선스를 다시 확인한 뒤에 옮겨 적는다.

| 칸 | 적는 값 |
| --- | --- |
| `asset_id`, `file`, `sha256` | 이름, `assets/`부터의 경로, 파일 해시. 부품은 `name`만 적는다 |
| `source_url` 또는 `source_tool` | 받은 곳이나 만든 도구 |
| `license`, `license_url` | 라이선스 이름과 웹 주소. CC는 `CC-BY-4.0`처럼 [SPDX v3.29.0](https://github.com/spdx/license-list-data/blob/v3.29.0/json/licenses.json)의 CC BY 계열 또는 CC0-1.0 이름과 판본·지역이 일치하는 creativecommons.org 주소(기본 주소, deed 또는 legalcode 번역 포함)로 적는다. `credit_required`가 `true`면 `credit` 안에 적는다. VRM 모델의 주소는 `https://vrm.dev/licenses/1.0/`이다 |
| `commercial_use` | `"allow"`만 통과한다 |
| `modification`, `redistribution` | `"allow"`나 `"disallow"`. 모르면 통과하지 못한다 |
| `modifications` | 우리가 바꾼 내용의 목록. 바꾸지 않았으면 `[]`. 고지에도 나간다 |
| `credit_required` | `true`면 `credit`, `false`면 `license_evidence_ref`(확인 기록의 번호)가 필요하다 |
| `third_party_parts` | 부품 목록. 없으면 `[]` |
| `other_license` | 모델에 `otherLicenseUrl`이 있을 때 `{ "url", "checked_on", "restrictions" }`. `restrictions`는 약관이 금지한 일의 목록이고 없으면 `[]` |

`license_evidence_ref`는 고지에 나가지 않지만 매니페스트에는 남는다. 영수증이나 실명이 아니라 번호만 적는다.

### 이 검사가 알 수 없는 것

- 사람이 약관을 정말 읽었는지. 기록이 있는지만 본다.
- 앱이 `restrictions`에 적힌 금지 사항을 지키는지. 사람이 읽고 판단한다.
- 매니페스트의 `redistribution`이 `"disallow"`인 에셋을 웹에 공개해도 되는지. 공개하면 방문자가 파일을 내려받게 되므로 배포 전에 사람이 판단한다.
- VRM 1.0 모델의 성인·폭력·정치·종교 표현 허용 여부. 읽지 않는다.
- 코드 안에 글자로 심은 에셋(`data:` 주소, `?inline`)과 인터넷 주소에서 바로 불러오는 에셋. 에셋은 `assets/`에 파일로 둔다.
- CC가 아닌 라이선스가 상업 이용이나 수정을 금지하는지. CC는 이름의 `NC`, `ND`, `BY`를 기록과 맞춰 본다. 이름과 주소 어디에도 CC라는 표시가 없으면 알 수 없다.
- 주소가 실제로 열리는지. 웹 주소 모양인지만 본다.
- 직접 만든 모델인지. `avatarPermission`이 `onlyAuthor`이면 본인이 만들었어도 거절한다.

## 앱 빌드

앱은 [Vite](https://vite.dev/)로 만든다. 앱이 하는 일은 [아바타 화면](#아바타-화면)에 있다.

| 명령 | 하는 일 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 락파일에 적힌 버전 그대로 설치한다 |
| `node --run dev` | 개발 서버를 연다 |
| `node --run build` | `dist/`에 앱을 만든다 |
| `node --run check:app` | 진짜 Vite로 아래 규칙이 지켜지는지 확인한다 |
| `node --run check:view` | 진짜 Chrome에서 모델이 신호대로 움직이는지 확인한다 |

개발 서버와 빌드는 시작하기 전에 `node --run licenses`와 같은 검사를 스스로 실행한다(`src/licenses/vite-gate.ts`). 문제가 있으면 이유를 보여 주고 종료 코드 1로 끝난다. 빌드는 지난번에 만든 `dist/`도 먼저 지우므로, 실패한 뒤 옛 앱을 배포하는 일이 없다. 검사를 `package.json`의 명령이 아니라 Vite 설정에 넣어서 `vite build`를 바로 실행해도 걸린다.

개발 서버를 켜 둔 채 `assets/`를 바꾸면 다시 검사하지 않는다. 서버를 다시 켜거나 빌드할 때 검사한다. 켜 둔 채 다시 빌드하는 `vite build --watch`는 같은 이유로 거절한다.

빌드는 끝난 뒤 `dist/`도 확인한다. Vite가 만든 코드와 고지가 아닌 파일은 내용이 매니페스트에 기록된 에셋과 같아야 하고, 아니면 `dist/`를 지우고 실패한다. `src/`에 둔 이미지를 화면에서 불러온 경우가 여기서 걸린다. 이미지 이름을 `hat.js`로 바꿔도 걸린다. 개발 서버는 이 확인을 하지 않는다. 빌드 정보(`--manifest`)와 소스맵도 기록 없는 파일이라 실패한다. 필요해지면 그때 허용할지 정한다. 작은 파일도 코드에 심지 않고 파일로 남기며, 결과는 항상 `dist/`에 만든다.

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
