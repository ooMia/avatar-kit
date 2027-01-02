# AVT-02 베이스 모델 검사

[이슈 #23](https://github.com/ooMia/avatar-kit/issues/23) · 2027-01-02 · **공개 배포 보류**

제작자가 VRoid Studio 2.3.0에서 내보낸 `oomia-bust-v1.vrm`은 14,269,708바이트다.
SHA-256은 `5e925a2ac5c9428d9059dc08f2a2ded7a4ef7d263585e6ef05bb2d6e4f9917c7`이다.

## 사용 조건

제작자는 직접 만든 소재와 별도 조항 없는 기본 소재만 사용했다고 확인했다.
[VRoid Studio 지침](https://vroid.com/en/studio/guidelines)(2027-01-02 조회)은 이 경우 상업 이용과 다른 소프트웨어에서의 편집을 허용한다.
기본 메시와 프리셋의 저작권은 pixiv에 남으며 CC0가 아니다.

현재 파일은 [VRM 1.0](https://vrm.dev/licenses/1.0/) 조건으로 제작자만 사용 가능하고
상업 이용은 개인 비영리로 제한한다. 출처 표시가 필요하고 수정과 재배포는 금지한다.
별도 라이선스 주소는 없다. 제3자에게 편집이나 재배포를 허용하려면 제작자가 권한을 정해 다시 내보내고 새 파일을 검사해야 한다.

원본과 작업 이미지는 저장소 루트의 Git 제외 폴더 `avatar-kit-local/`에 보관한다.
`src/licenses/build.ts`는 등록한 파일의 실물과 해시를 검사하고 미등록 파일도 거절한다.
따라서 배포용 `assets/licenses.manifest.json`과 기본 모델 선택은 유지한다.
제한된 모델을 그대로 `MODELS`에 지정하면 `check:view`의 임시 배포 빌드가 거절되는 것이 정상이다.

## S3 로컬 검사

`readGltf`로 확인한 VRMC_vrm 1.0 모델에 head, neck, chest, upperChest가 있다.
MToon 재질은 15개, SpringBone 스프링은 25개다. neutral과 다섯 모음이 있고
14개 프리셋 모두 overrideMouth가 none이다. `modelProblems` 결과는 빈 목록이다.

Windows, Chrome 144, SwiftShader에서 기존 `createViewer`에 로컬 파일을 전달했다.
`tools/app/check-view.js`의 픽셀 비교를 512 × 512로 실행했다.
각 모음을 1로 켰을 때 기본 화면과 RGB 절대차 합이 12를 넘는 픽셀 수를 세었다.

| 신호 | aa | ih | ou | ee | oh |
| --- | ---: | ---: | ---: | ---: | ---: |
| 켰을 때 | 610 | 90 | 84 | 205 | 544 |
| 0으로 복귀 | 0 | 0 | 0 | 0 | 0 |

정면에서 두 눈과 안경테가 보이고 팔은 T자다. 머리만 90도 돌린 화면에서 안경 다리와 옆머리가 보인다.
이 자세는 측면 확인용이다. 실제 음성은 #5, 필요시 자세와 외형 보정은 #6, 최종 외형 승인은 #23에 남긴다.
