# TPL-2b 결과 — 기획·초안 요청·응답 검증

- **대상:** 브랜치 `step/TPL-2b`, 커밋 `642e3d4` (`feat` `20f1ad6` · `test` `fede03f` · `docs` `0e010ba` · `fix` `642e3d4` + 마감 `docs`), PR [#64](https://github.com/choise-hun/drawyourhtml/pull/64)
- **환경:** PC win, Windows, Node v26.8.1(로컬) / v22(CI 기준), Docker 미사용(프론트엔드·단위/E2E)
- **수행:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감, 2026-12-17

## 1. 바꾼 파일

| 경로 | 변경 | 줄 수 |
| --- | --- | --- |
| `frontend/src/templates/brief.ts` | 신규(요청 생성 `dyh.brief/v1`·차단·엄격한 JSON 파서·`validateChoice`·`lockFor`·`freshRequest`) | 505 |
| `frontend/src/templates/ChoiceDialog.tsx` | 신규(`AI 요청` 모달: 단계·입력·폭·차단·복사·붙여넣기·결과·탭 메모리 유지) | 231 |
| `frontend/src/templates/Gallery.tsx` | 수정(탭 메모리 `brief`·`ChoiceDialog` 열기·전환 시 초기화) | 513 |
| `frontend/src/templates/SelectionPanel.tsx` | 수정(선택함 제목 줄 `AI 요청` 버튼·`기획/초안 응답 통과` 표시) | 135 |
| `frontend/src/styles/templates.css` | 수정(`AI 요청` 모달·폭 라디오·차단 목록·결과 카드 스타일) | 842 |
| `test/templates-brief.test.js` | 신규(단위 12건: 요청 생성·차단·정상/partial/no_fit·형식 오류·STALE·OUTSIDE_SET·SLOT/REQUIRED·RULE_CONFLICT·초안 잠금·대안) | 275 |
| `test/e2e/templates-brief.spec.js` | 신규(E2E 8건: 복사·차단·통과·실패 유지·partial/no_fit·STALE·폭 무효·초안 잠금·Esc 초점·빈 선택함) | 203 |
| `test/e2e/layout/templates-brief.spec.js` | 신규(배치 3건: 1150·1280·1413 대화상자 범위·버튼 정렬·차단·실패 결과) | 55 |
| `개발산출물/명세/화면계약_TPL_선택함.md` | 수정(§7 AI 요청 계약·상호작용·배치 약속 추가) | 76 |
| `개발산출물/진행_TPL.md` | 수정(§1 단계 표·§3-7 인계 및 마감 기록·§4 다음 지시) | 345+ |
| `개발산출물/인수인계_메모.md` | 수정(최신 상태·다음에 할 일) | 98 |

## 2. 확인 명령과 출력

### 4단계 주니어 타깃 재검증 (리뷰 지적 반영 `642e3d4` 기준)

```text
$ git diff --check
(출력 없음)

$ npx tsc --noEmit
(오류 0)

$ npm run build
✓ 269 modules transformed.
✓ built in 282ms

$ node --test test/templates-brief.test.js
ℹ tests 12
ℹ suites 0
ℹ pass 12
ℹ fail 0

$ PW_PORT=3232 npx playwright test templates-brief layout/templates-brief --reporter=list
  11 passed (8.6s)
```

### 시니어 선행 검증 (`진행_TPL.md` §3-7)

- `PW_PORT=3224 npx playwright test templates- layout/templates workspace-nav home-tabs`: 95 통과(기존 84 + 신규 11).
- `node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-selection.test.js test/templates-brief.test.js`: 30 통과.
- 변이 검사(단위 10종·E2E 2종): 모두 실패로 잡음 후 원상 복구.
- **미실행:** 전체 회귀 미실행 — 최소 step으로 중간 step 끝(`TPL-2c` 4단계)에서 일괄 실행 예정. 전체 `npm test`·`npm run test:e2e`, 계정 A→B 직접 교체(가짜 인증이 로그아웃 경로만 — `GalleryMemory` 초기화는 `TPL-2a` V7 E2E가 커버), mac·Safari, 다크 모드(Q9), 실제 외부 AI 응답 왕복, 다른 모델의 적대적 리뷰, 사용자의 `AI 요청` 화면 판정.

## 3. 스크린샷 검토·시안 대조 (화면 step)

- **자가 채점 금지:** 시안 대조와 화면 판정은 사용자 확인 대상.
- 시안 캡처: [TPL 확정 시안](../시안/TPL_시안.html) / 구현 캡처: 배치 E2E(`test/e2e/layout/templates-brief.spec.js`) 3건 1150·1280·1413 통과.

### 3-1. 시안 대조표 (`다름`이 있고 사용자 미승인이면 Step 미완료)

| 요소 | 시안 | 구현 | 같음/다름·사유 |
| --- | --- | --- | --- |
| `AI 요청` 진입·창 | 3분할 우측 출력 칸의 `기획 요청 복사`·`응답 붙여넣기` 두 버튼 | 선택함 제목 줄 오른쪽 `AI 요청` 버튼 → 모달 한 창에서 복사·붙여넣기 | 다름 — 2b는 3분할 틀 전 단계라 한 창에 묶음. `TPL-2c`에서 3분할 우측 출력 칸으로 이동 가능(사용자 확인 대상) |

### 3-2. 4폭 스크린샷 Q1~Q13

- 배치 E2E(`layout/templates-brief.spec.js`, 1150·1280·1413) 3건 통과(대화상자 `min(640px, 100vw-32px)` 범위·버튼 정렬·차단·실패 결과). 390/768은 진입 안내 폭. Q9 다크 모드 미실행.

### 3-3. 운영 확인

- 운영 미확인 (배포 전 PR 단계).

## 4. 리뷰·CI

| 지적(링크) | 판단(반영/미반영/이미 해소/범위 밖) | 근거·검증 |
| --- | --- | --- |
| `chatgpt-codex-connector[bot]` P2 — 폭 변경 시 이전 폭 기획 잠금 유지 ([r4957287124](https://github.com/choise-hun/drawyourhtml/pull/64#discussion_r4957287124)) | **반영** | `lockFor`에 선택 인자 `width` 추가(`plan.width === width` 일치 시만 잠금), `ChoiceDialog.tsx` 호출부 반영, 단위(`templates-brief.test.js`)·E2E(`templates-brief.spec.js`) 회귀 테스트 추가 후 `642e3d4`에서 통과 |
| `chatgpt-codex-connector[bot]` P2 — 필수·기본 부품 없는 선택적 슬롯의 조합 차단 ([r4957287127](https://github.com/choise-hun/drawyourhtml/pull/64#discussion_r4957287127)) | **반영** | `brief.ts` `comboIssue`가 `(slot.required \|\| slot.defaultRef)`인 슬롯만 허용 부품 존재 검사하도록 수정(`validateChoice` 405행과 일치), 단위 테스트 추가 후 `642e3d4`에서 통과 |

- **최신 코드 head CI:** [Run 49976656700](https://github.com/choise-hun/drawyourhtml/actions/runs/49976656700) (`642e3d4`, 체크 20개: CI ok·Detect code changes·Test Node 22·E2E 16개 통과, Kotlin test skip)
- **적대적 리뷰:** 해당 없음 (`TPL-2c` 완료 후 TPL-2 관문에서 진행 예정)

## 5. 명세와 달라진 점

- 시안의 `기획 요청 복사`·`응답 붙여넣기` 두 버튼 대신 선택함 제목 줄 오른쪽 `AI 요청` 버튼 → 모달 한 창으로 구현했다(`TPL-2c`에서 3분할로 확장 예정).
- "필수 UX 세트"를 카탈로그의 `requires` 닫힘으로 해석했다(카탈로그에 별도 UX 세트 필드가 없으므로 기존 `requires` 데이터를 그대로 따름, 사용자 확인 대상).
- 배치 spec을 구현 뒤에 작성해 `spec 실패 확인 → 구현` 순서를 지키지 못했으나, 변이 검사로 단언 실패를 확인했다.

## 6. 다음 step에 넘길 것

- **선행 조건:** PR [#64](https://github.com/choise-hun/drawyourhtml/pull/64) 사용자 머지 및 `main` 안전 동기화.
- **다음 작업 (`TPL-2c` 시니어 직접 구현):** 조립 3분할(좌 계층 요약·중 프리뷰·우 출력)·`compose.ts`·프리뷰·편집기로 가져오기 연결(V9 통과). `TPL-2c` 주니어 4단계에서 TPL-2 중간 step 전체 회귀를 일괄 실행한다.
- **사용자 화면 판정 유지 항목:** 실제 외부 MCP 전달, `AI 구현 요청` 버튼 위치(`DEF-059`), 선택함 한 열 배치, `AI 요청` 창 형태, "필수 UX 세트" 해석.
