# EDIT-5 · 가져온 박스와 로컬 편집
2026-12-30 사용자 실사용 제보와 구현·적대적 리뷰·커밋·push·PR 명시 승인. main 5740950 기준. 머지·배포 제외.

## 배치 약속과 검수
- 기존 ElementMenu.tsx:41 선택 우클릭 크기 조정 다음에 로컬 AI 편집. 기존 크기 창과 동일한 중앙 대화상자와 입력 열 정렬. 390·768 차단, 1150·1280 메뉴·창 확인. 취소·Esc 무변경, 실패 시 입력 유지, 중복 실행 금지. AI 표시 요청은 표시 영역과 겹치는 시안에 적용.
- read.ts:350의 자식 순회에서 빈 면·자식 포함 카드도 원본 순서로 보존. body·프레임·오버레이 막 제외. 그룹 전체 이동·더블클릭 개별 선택·저장·undo·배경 픽셀 검증. 기존 저장본 자동 덮어쓰기 금지.
- 브라우저에서 127.0.0.1의 OpenAI 호환 chat completions로 명시 실행. 선택 기하와 요청만 전달. 허용 명령 전체 검증 후 한 번만 반영. 이탈·취소·권한 및 대상 변경 시 폐기.

## 구현·검증
- frontend/src/import/read.ts에서 시안 전용 박스 분리와 배경 중복 제거. model.ts, store/session.ts, render-worker/convert.ts에서 미개봉 프레임과 워커도 groupId와 이름을 함께 저장. 기존 파츠 경로 유지. test/e2e/editor.spec.js, frames-import.spec.js 골든 135개에 box 13개 추가.
- frontend/src/App.tsx 계정 전환 시 메뉴 폐기. ElementMenu.tsx 기존 크기 창 양식 재사용, 대상 수·편집 요청·모델 이름·포트·취소·바로 적용·진행 및 오류 안내. canvas/editor.ts 선택·표시 해석과 권한·세대 가드·이력. canvas/localEdit.ts 로컬 요청·응답 검증·편집 연산. 선택/표시의 이동·크기·간격·색·곡률·묶기/풀기 지원. 계획·요구사항·EDIT 명세·인수인계 갱신.
- test/e2e/layout/local-edit.spec.js Red 5개 중 2개만 추출, 메뉴 없음. Green 10/10. 박스 배경 픽셀·이동·개별 선택·저장 후 복구·명령 거부·취소·되돌리기·영역 요청·4폭. 저장은 saved까지 기다리고, 고정 표시에서 이동 뒤 같은 대상을 반복 편집하는 검사는 표시 안에 남는 간격 50px로 확인.
- npm run build, node render-worker/build.mjs 성공. node render-worker/render.cjs로 box와 text의 동일 그룹 ID·이름 확인. 임시 llama-server(기존 Swift-Qwen4 GGUF, offline, 127.0.0.1)와 Chromium에서 합성 화면의 한국어 20px 이동 → dx 20 / dy 0 및 실제 좌표 일치. 종료 후 서버 중지. 실사용 파일·운영망 미사용.
- 적대적 리뷰 DEF-076~078 수정. 배경색 제거·명령 범위·보드 경계·취소 가드를 각각 실제 제거해 실패 확인 후 복구. 음수 폭은 후단 검사로 차단되어 범위 변이를 못 잡았고 0.5px로 보강해 재실패 확인. 원격 verify 빌드·Node 144/144. PR CI·리뷰는 결과 문서에 기록한다.
- [PR #89](https://github.com/choise-hun/drawyourhtml/pull/89) 첫 리뷰 2건. 두 반례 모두 Red 확인 → 수정 → npx playwright test local-edit.spec frames-import.spec editor.spec 48/48, 프런트·워커 빌드 성공.
- 3f2ddce 수정 후 Chromium 416/416, 원격 verify 144/144, 빌드·워커·실모델 재통과. CI 성공, 리뷰 두 건 해결, pr-wait 0. [결과](../결과/EDIT-5/결과.md) 참고. 사용자 머지 대기, 배포 제외.
