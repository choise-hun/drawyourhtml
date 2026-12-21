# TPL-3c 결과 — 내 규칙·내 테마·DESIGN.md 탭·통합 내보내기(ZIP)

- **대상:** 브랜치 `step/TPL-3c`(기준 `fe38796` = PR #68 머지 `main`)
- **마감 종류:** 중간 step `TPL-3` 끝 (전체 회귀 1회 포함)
- **환경:** PC win, Windows, Node v26.8.1(로컬) / v22(CI), Docker 미사용(DB·백엔드·API·MCP 변경 없음)
- **수행:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감, 2026-12-21

## 1. 바꾼 파일

| 경로 | 변경 | 줄 수 |
| --- | --- | --- |
| `frontend/src/templates/userThemes.ts` | 신규(내 테마 복사·검증·적용) | 77 |
| `frontend/src/templates/package.ts` | 신규(명세 §5.2-3 고정 경로 무압축 ZIP 생성) | 177 |
| `frontend/src/templates/FileViews.tsx` | 신규(공통 파일 탭·복사 뷰) | 87 |
| `frontend/src/templates/CustomRuleDialog.tsx` | 신규(내 규칙 추가·수정·삭제 모달) | 118 |
| `frontend/src/templates/ThemeEditor.tsx` | 신규(내 테마 복사·편집·삭제 UI) | 232 |
| `frontend/src/templates/ExportPanel.tsx` | 신규(통합 내보내기 3칸 패널) | 95 |
| `frontend/src/templates/catalog.ts` | 수정(내 테마 지원 목록 연동) | 7(변경 합) |
| `frontend/src/templates/rules.ts` | 수정(내 규칙 반영·출력) | 44(변경 합) |
| `frontend/src/templates/compile.ts` | 수정(내 규칙 구역·`DESIGN.md` 연동) | 31(변경 합) |
| `frontend/src/templates/config.ts` | 수정(`builder-config.json` `custom` rule/preset 저장·복원) | 69(변경 합) |
| `frontend/src/templates/Gallery.tsx` | 수정(계정별 탭 메모리·내보내기 화면 연결) | 79(변경 합) |
| `frontend/src/templates/RulesPanel.tsx` | 수정(내 규칙 UI·공통 `FileViews` 재사용) | 140(변경 합) |
| `frontend/src/templates/SelectionPanel.tsx` | 수정(내 테마 편집·`DESIGN.md` 탭 연결) | 111(변경 합) |
| `frontend/src/styles/templates.css` | 수정(내 규칙 모달·테마 편집·통합 내보내기 스타일) | 247(추가) |
| `test/templates-custom.test.js` | 신규(단위 10건: 내 규칙·내 테마·설정 왕복·ZIP) | 253 |
| `test/e2e/templates-export.spec.js` | 신규(E2E 6건: V10~V11·ZIP·`DESIGN.md` 탭) | 258 |
| `test/e2e/layout/templates-export.spec.js` | 신규(배치 3건: 1150·1280·1413) | 94 |
| `test/templates-config.test.js` | 수정(거부 문구 계약 변경 반영) | 4(변경 합) |
| `test/e2e/templates-output.spec.js` | 수정(거부 문구 계약 변경 반영) | 2(변경 합) |
| `개발산출물/시안/TPL-3c_시안.html` | 신규(확정 시안) | 327 |
| `개발산출물/명세/화면계약_TPL_AI규칙.md`·`화면계약_TPL_선택함.md`·`진행_TPL.md`·`인수인계_메모.md` | 문서 갱신 | — |

- `UX1-1_HTML_게시_트러블슈팅.md` 삭제 표시는 작업 전부터 있던 상태로 커밋에서 제외했다.

## 2. 확인 명령과 출력 (전체 회귀 1회)

```text
$ git diff --check
(출력 없음)

$ npm run build
> drawyourhtml@1.0.0 build
> tsc --noEmit && vite build frontend
✓ 282 modules transformed.
✓ built in 380ms
(!) Some chunks are larger than 500 kB after minification. (기존 청크 경고)

$ npm test
> node --test test/*.test.js
ℹ tests 136
ℹ suites 0
ℹ pass 136
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 455.147

$ $env:PW_PORT='3475'; npm run test:e2e
Running 317 tests using 8 workers
  317 passed (1.5m)
```

- **미확인·미실행 범위:**
  - **V12 실제 외부 AI 왕복(미확인)** — 모의 응답으로 대체 판정하지 않음.
  - mac·Safari 실기, 390·768 화면(기존 진입 안내), 앱 다크 모드(Q9), 계정 A→B 직접 교체(로그아웃 경로만 확인), 화면 읽기 프로그램 확인, 다른 모델의 적대적 리뷰(TPL-3 관문), 사용자 최종 화면 판정.
- 시니어 변이 4종 및 로컬 dev 서버(1413) 조작·ZIP 해제 확인은 [진행_TPL](../진행_TPL.md) §3-12에 기록(이번 4단계에서 재실행하지 않음).

## 3. 스크린샷 검토·시안 대조

- 시안 확정(2026-12-21): 내 규칙 = **B 창(모달)**, 테마 고치기 = **A 왼쪽 테마 아래**, 통합 내보내기 = **A 3칸**.
- 1150·1280·1413 배치 E2E(`layout/templates-export.spec.js`) 포함 전체 E2E 317/317 통과. 최종 화면 판정은 사용자 몫이다.

## 4. 리뷰·CI

- PR: [#69](https://github.com/choise-hun/drawyourhtml/pull/69) (`base: main`, 초기 head `1ffc111` 체크 20/20 통과)

| 지적(링크) | 판단 | 근거·검증 |
| --- | --- | --- |
| Codex P2 [config.ts:49](https://github.com/choise-hun/drawyourhtml/pull/69#discussion_r4998745341) 내 규칙 50개×한글 8,000자 내보내기가 `CONFIG_MAX`(1MiB) 초과 | 범위 밖(계약 결정 필요) | 명세 §5.2-5가 `1MiB 이하 JSON`을, 화면계약 §9가 `50개·본문 8,000자`를 각각 고정. `CONFIG_MAX` 상향 또는 내 규칙 총 바이트 상한 추가 중 시니어/사용자 결정 필요(`TPL-3` 관문/후속) |
| Codex P2 [config.ts:237](https://github.com/choise-hun/drawyourhtml/pull/69#discussion_r4998745348) 내 규칙 순서만 바뀐 설정 가져오기가 변경 없음으로 표시 | 반영 | `ownDiff`에서 공통 항목 순서 비교(`순서 바뀜`) 추가. `test/templates-custom.test.js` 회귀 테스트 추가 |
| Codex P2 [RulesPanel.tsx:93](https://github.com/choise-hun/drawyourhtml/pull/69#discussion_r4998745353) 내 규칙·내 테마 ID 교차 충돌 가능 | 반영 | `RulesPanel.tsx`의 `nextUserId` 호출과 `Gallery.tsx`→`copyTheme`에 양쪽 ID 목록을 함께 전달. `test/templates-custom.test.js` 회귀 테스트 추가 |

- 수정 커밋 push 후 최신 head CI·리뷰는 `pr-wait.sh 69` 재확인 결과를 최종 보고에 기재.

## 5. 명세와 달라진 점 및 알려진 한계

- DB·백엔드·API·MCP 변경 없음(`V10~V12`는 명세 §7의 검증 시나리오 ID).
- 설정의 `selection`(통과한 AI 조합)은 계속 `null`(`null`이 아니면 읽기 거부) — 저장·복원은 후속 범위 밖.
- `custom` 잘못된 항목의 거부 이유 문구가 `사용자 규칙은 아직` → `내 규칙이 올바르지 않아요`로 바뀜(거부 자체는 유지).
- 디자인 조립 출력 칸은 2c부터 전역 `aside` 여백 때문에 다른 칸보다 16px 아래에서 시작한다(이번에 더한 탭도 동일).
- 50번째 내 규칙을 저장하면 `+ 규칙 추가` 버튼이 사라져 초점이 돌아갈 곳이 없다.
- 기본값(AI): 출력 탭 기본은 `요청`, 삭제는 한 번 더 확인, 내 테마는 `고치기`만(내 테마의 재복사 버튼 없음), 다른 테마를 고르면 편집 칸 닫힘, `prompt-templates.md`는 고른 단계(없으면 전부).

## 6. 다음 step에 넘길 것

- `TPL-3` 중간 step 끝(전체 회귀 317/317 통과). PR 머지 후 필요 시 `TPL-3` 관문 적대적 리뷰(Codex 등 다른 회사 모델) 및 V12 실제 외부 AI 왕복·사용자 화면 판정 진행.
