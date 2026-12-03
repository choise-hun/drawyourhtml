// fabric 7.4 `fabric/extensions` 묶음은 fabric의 개발 의존성 `westures`까지 정적으로 가져와
// 번들이 깨진다(Rolldown: failed to resolve import "westures"). 맞춤선 모듈 파일만 직접 연다.
// 타입은 같은 이름의 `aligning.d.mts`가 공식 선언(`fabric/extensions`)에서 가져온다.
export { AligningGuidelines } from '../../../node_modules/fabric/dist-extensions/aligning_guidelines/index.mjs';
