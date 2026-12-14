# TPL-0 · 명세 검토 및 화면 시안 확정 결과

- **일시:** 2026-12-14
- **역할:** 시니어 (Gemini)
- **기준 커밋:** `origin/main` (`d16e9a9`, `step/MCP-2-docs` 머지 반영)
- **산출물:**
  - [TPL_템플릿_AI_통합_구현명세.md](../명세/TPL_템플릿_AI_통합_구현명세.md) (확정안 v1.1)
  - [TPL_시안.html](../시안/TPL_시안.html) (화면 1~4 전부 후보 A 확정, 차선 없음)
  - [DESIGN.md](../../DESIGN.md) (`TPL 템플릿·AI 통합 화면 배치` 절 추가)
  - [진행_TPL.md](../진행_TPL.md) (표준 단계 표 정비)
  - [상용_서비스_계획.md](../../계획/상용_서비스_계획.md), [인수인계_메모.md](../인수인계_메모.md) (현행화)

## 1. 명세 전제(P1~P7) 실제 소스 대조 결과

| 전제 | 대조 파일·라인 | 검증 결과 및 보강 사항 |
| --- | --- | --- |
| P1 | `frontend/src/App.tsx:1223-1265, 1502, 1687-1697, 1831-1933, 2510-2529` | `leave()`/`enter()`/`navSeq`/`inert`/`data-canvas-keys`/드롭 차단 실재 확인. **보강:** `home` 불리언(L1502)을 `templates` 추가 시 `nonEditor` 경계로 일괄 분리하도록 명세에 명시 |
| P2 | `frontend/src/App.tsx:41, 940-987`, `frontend/src/store/session.ts:537-554, 2172-2290` | `DEVICE_FILES` 분기 및 `addImportedDocument` 비파괴 추가 경로 실재 확인. **보강:** TPL E2E는 `?deviceFiles=1` 명시 |
| P3~P5 | `frontend/src/import/read.ts`, `spec.ts`, `store/parts.ts`, `export/download.ts`, `App.tsx:1464-1496` | 기존 단일/표준 HTML, 파츠 리프, 현재 프레임 스냅샷 내보내기 계약 일치 확인 |
| P6 | `frontend/src/store/session.ts:1034-1060`, `backend/src/main/kotlin/dyh/mcp/McpTools.kt:84-135` | `historyTarget()`의 `dirty`·`serverRevision`과 MCP 4단계 읽기 도구(`list_projects` → `list_design_files` → `get_design_file` → `read_frame`) 1:1 일치 확인 |
| P7 | `frontend/src/styles/tokens.css:1-21`, `DESIGN.md` | `modern` 룩 토큰·곡률(`3/6/9/9999px`)·굵기(`400/500`)·순백 배경 금지 규칙 확인 및 시안 HTML 적용 |

## 2. 사용자 시안·정책 확정 내용

- **화면 시안 4개 (전부 후보 A 채택, 차선 없음, 이유: 사용자 결정):**
  1. **좌측 사이드바·전환:** 탐색·홈 224px(1150대 192px) 고정 + 편집기 44px 접힘 레일·캔버스 위 덮개 펼침.
  2. **탐색·상세·후보 적재:** 3열 16:9 카드 그리드 + 카드 우측 상단 체크(`+`/`✓`) 분리 + 본문 전환 상세(복귀 시 위치·스크롤·초점 복원).
  3. **AI 조립·규칙/출력:** 조립 진입 시에만 3분할 전개(1150대 우측 토글), AI 규칙 단독 사용 허용.
  4. **AI 구현 요청:** 기존 `내보내기` 옆 보조 버튼 → 모달(≤560px, 파일/MCP 전환). **사용자 보강 반영:** `목표·범위 입력`에 **AI에게 보내는 구현 명령**임을 설명하는 라벨과 안내 문구 추가.
- **정책 선택 (명세 §8):**
  - `P-1` 복사·파일 + 기존 MCP 읽기, `P-2` 탭 메모리 + 명시적 JSON, `P-3` 데스크톱(1150px+) 유지, `P-4` 검수된 자체 카탈로그 + 제한 슬롯 조립 확정.
  - **`P-5` 미지정·미설명 항목 3단계 동작 방식 확정:**
    1. 적재해 둔 템플릿·부품·규칙 준수를 1순위로 둔다.
    2. 템플릿에 지정되지 않았고 설명도 없는 내용은 시안 작업 방식에서 AI 임의 보완(`partial_fit` · `proposedAdditions`)으로 구분해 사용자 확인을 받고, 시안 방식을 쓰지 않는 사용자에게는 생성되는 AI 규칙·요청에서 임의 보완 사실을 결과에 명시하도록 지시한다.
    3. 확인한 사용자가 그대로 채택하거나 후보 추가·편집기 수정으로 마무리한다. (스키마 손상·오래된 요청·기획 고정 위반·잠긴 규칙 위반·원시 스크립트 주입은 차단 유지.)

## 3. 검증 및 미실행 범위

- **실행한 검증:**
  - `P1~P7` 실제 소스 파일 열람 대조 완료.
  - [TPL_시안.html](../시안/TPL_시안.html) 브라우저 열기(`Start-Process`) 및 사용자 확인·채택 반영 완료.
  - `git diff --check` (문서 전용 변경, 공백/인코딩 이상 없음 확인 예정).
- **미실행 범위:** 백엔드/프론트엔드 제품 코드 변경 없음(금지 범위 준수) → `npm run build` / `npm test` / `npm run test:e2e` / `./gradlew test` 미실행(문서 전용 PR).

## 4. PR 및 CI 상태

- PR: [#57](https://github.com/choise-hun/drawyourhtml/pull/57) (`docs/tpl-spec-mockup` → `main`)
- CI 확인: 최신 커밋 push 후 `gh pr checks 57 --watch`로 검증.
