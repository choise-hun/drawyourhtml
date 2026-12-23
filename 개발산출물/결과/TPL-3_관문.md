# TPL-3 관문 — 조건부 통과

- **리뷰:** Claude Opus 5.6, TPL-3를 구현하지 않은 새 세션 · 2026-12-23 KST · Windows 11, Chromium
- **구현 모델:** 사용자 설명은 Claude Opus 5.5. 일반 커밋의 `Co-Authored-By`는 Gemini(주니어 게시)라서 커밋 기록만으로는 구현 모델을 확인할 수 없다. 같은 회사 모델의 리뷰이므로 하네스 §5.1의 세 조건(새 세션·7항목 재실행·변이 3곳 이상)과 협업 설명서 §4.4-4 반증 리뷰를 적용했다.
- **대상:** PR #67 `2146863` · #68 `fe38796` · #69 `05f20dc`(`main`, 셋 다 MERGED 확인)

**판정 근거:** S1 0건. S2 5건(`DEF-065`~`069`)은 로컬에서 수정했다. S3 1건(`DEF-070`)은 기록했다. V12 실제 외부 AI 왕복과 사용자 화면 판정이 미검증이라 "통과"가 아니라 "조건부 통과"다. 수정은 4단계에서 `fix/tpl3-gate` 브랜치에 커밋했고 전체 회귀가 통과했다(§8).

**사용자 결정(2026-12-23, `DEF-067`):** 설정 파일 읽기 한도를 1MiB에서 2MiB로 올렸다. 가장 큰 정상 입력(4바이트 글자 8,000자 × 내 규칙 50개·팩 11개 + 내 테마 20개 + 화면 후보 전부)이 2,012,693바이트로 한도 2,097,152 안에서 다시 읽힌다. 여유는 약 84KB라서 **팩을 3개 이상 늘리거나 개수·글자 수 한도를 올리면 다시 재야 한다**(`templates-custom.test.js`의 DEF-067 검사가 실패로 알려 준다).

## 1. 결함과 수정

| ID | 수정 전 관측 | 수정 | 재현 테스트 |
| --- | --- | --- | --- |
| DEF-065 S2 | `짧게 쓰기`가 예시 줄 다음 줄에 쓴 필수 조건, 예시뿐인 내 규칙, `예,`로 시작하는 문장을 출력에서 지움 | `compile.ts:36,41~45`. 줄바꿈도 문장 끝으로 보고, 전부 예시면 본문을 그대로 둠 | `templates-compile.test.js:220` |
| DEF-066 S2 | 설정으로 가져온 큰 번호 id 뒤에 만든 새 규칙이 기존 규칙을 덮거나(2^53) 조용히 버려짐(1e+24) | `userThemes.ts:22~28`. 1e9를 넘는 번호는 세지 않고, 겹치면 다음 번호를 씀 | `templates-custom.test.js:298` |
| DEF-067 S2 | 허용된 입력으로 저장한 설정이 1MiB를 넘어 다시 읽히지 않는데 알림이 없음(PR #69 Codex P2의 이월 항목) | `config.ts:57~60`, `RulesPanel.tsx:251`, `ExportPanel.tsx:83`. 읽기 한도를 2MiB로 올리고, 그래도 넘으면 저장·내보내기 전에 알림. 저장은 막지 않음 | `templates-custom.test.js:313`, `templates-export.spec.js:281` |
| DEF-068 S2 | 후보 순서만 다른 설정이 "지금 설정과 같아요"로 나와 적용할 수 없음. 첫 화면 후보가 기본 미리보기라 결과가 다름 | `config.ts:228~231`. `디자인 후보: 순서 바뀜` 표시 | `templates-custom.test.js:337` |
| DEF-069 S2 | 규칙·테마 id 교차 회피(PR #69 수정)는 함수 단위로만 검사했고, 화면이 상대 목록을 넘기는지 보는 테스트가 없음 | 제품 코드 변경 없음. 화면 조작 검사 추가 | `templates-export.spec.js:305`(변이 E7·E8로 확인) |
| DEF-070 S3 | 아래 §4 | 진행·인수인계의 낡은 상태는 이번에 고침. 나머지는 기록 | — |

새 단위 테스트 4건은 수정 전 4건 실패, 수정 후 통과했다. `DEF-067` E2E도 수정 전 빌드에서 알림이 없어 실패했다.

## 2. 하네스 §5 직접 검증

1. **계약.** 일반 커밋 17개를 `git show --stat`으로 대조했다. `5fb1ef2..05f20dc`에 `backend/`·마이그레이션·`package.json`·`App.tsx` 변경은 없다. 파일 목록·설정 필드·ZIP 구성을 명세 §5.2와 화면계약 §7·§9에 대조했다. 실제 ZIP은 Python `testzip`에서 손상이 없었고 파일 11개의 본문이 화면과 같았다. `43aa5f8`은 기능·테스트·진행 문서가 한 커밋이라 `H-GIT-02`와 다르다.
2. **경합·원자성.** 복사 역순 완료, 복사 중 본문 변경, 파일 읽기 역순, 낡은 가져오기 확인 적용을 E2E와 변이 E1~E4로 확인했다. 읽기 실패 때 현재 설정이 유지된다. 서버 트랜잭션은 해당 없음(변경 없음).
3. **격리.** 일회성 검사에서 A의 복사와 파일 읽기를 붙잡은 채 로그아웃하고, 완료시킨 뒤 B로 로그인했다. A의 규칙·테마·결과가 보이지 않았다(1/1). 토큰·역할 API 검사는 해당 없음(변경 없음).
4. **스키마.** 해당 없음(DB 변경 없음). 대신 `dyh.builder/v1`의 오염 키·잠긴 팩·모르는 필드 거부를 확인했다.
5. **테스트 무결성.** TPL-3 테스트에 `only`·`skip`·고정 대기가 없다. 변이는 §3.
6. **문서.** 계획·명세·화면계약·진행·`git log`를 대조했다. 어긋난 곳은 `DEF-070`.
7. **불변식.** 1 `design_rules` 통과, 2 위 2·3번, 3 `layout/templates-*` 통과, 4 `templates/`에 `dangerouslySetInnerHTML`·`eval` 없음, 5 시안 대조. 6~8은 서버 변경이 없어 해당 없음. V10·V11은 E2E로 확인, **V12는 미검증**.

**CI 대조:** `6e7c734`·`a6f35b1`·`1ffc111`·`2ef923f`는 각 20개(성공 19·건너뜀 1), 머지 커밋 `05f20dc`는 21/21 성공. `090ec01`에는 체크가 없고 다음 head `2ef923f`가 그 코드를 검증했다.

## 3. 변이와 반증 리뷰

별도 worktree에서 **수정본 기준으로** 한 번에 하나씩 바꿨다. 9개 파일 18곳이며, 매번 원문 바이트로 되돌렸고 마지막 `git diff --exit-code -- frontend`는 0이었다. 가드 경로는 `frontend/src/templates/`, 단언 경로는 `test/`(`.spec.js`는 `test/e2e/`) 기준이다.

| 변이 | 지운 가드 | 실패한 단언 |
| --- | --- | --- |
| U1 단계 충돌 | `rules.ts:194` | `templates-rules.test.js:138`, `templates-compile.test.js:70` |
| U2 팩 배제 | `rules.ts:180` | `templates-rules.test.js:161` |
| U3 Local 상한이 다른 모델로 번짐 | `rules.ts:215` | `templates-rules.test.js:84`, `templates-compile.test.js:77` |
| U4 오염 키 | `config.ts:128` | `templates-config.test.js:167` |
| U5 잠긴 팩 | `config.ts:177` | `templates-config.test.js:183` |
| U6 내 테마 값 변경 시 rev | `config.ts:215` | `templates-custom.test.js:159` |
| U7 id 겹침 건너뛰기 | `userThemes.ts:27` | **처음에는 살아남음** → 단언 추가 뒤 `templates-custom.test.js:307` |
| U8 큰 번호 제외 | `userThemes.ts:26` | 단언 실패가 아니라 무한 반복으로 8초 시간 초과 |
| U9 예시뿐인 본문 보존 | `compile.ts:44` | `templates-compile.test.js:229` |
| U10 막힌 이유 전달 | `package.ts:138` | `templates-custom.test.js:233` |
| E1 복사 순번 | `FileViews.tsx:64` | `templates-output.spec.js:211` |
| E2 복사 중 본문 변경 | `FileViews.tsx:64` | `templates-output.spec.js:232` |
| E3 파일 읽기 순번 | `RulesPanel.tsx:130` | `templates-output.spec.js:408` |
| E4 낡은 가져오기 확인 | `RulesPanel.tsx:71` | `templates-output.spec.js:315` |
| E5 막힌 패키지 다운로드 | `ExportPanel.tsx:62` | `templates-export.spec.js:232` |
| E6 내 테마 수정 시 rev | `Gallery.tsx:311` | `templates-export.spec.js:164` |
| E7 규칙 id가 테마 id를 피함 | `RulesPanel.tsx:95` | `templates-export.spec.js:329`(이번에 추가) |
| E8 테마 id가 규칙 id를 피함 | `Gallery.tsx:301` | `templates-export.spec.js:329`(이번에 추가) |

화면 변이의 첫 실행은 서버가 죽어 접속이 거부된 것이라 무효로 하고, 새로 빌드해 다시 돌렸다.

## 4. DEF-070 기록 항목

- 진행 표·§4와 인수인계의 "TPL-3c PR 진행 중", TPL-3c 결과의 `136/136`(리뷰 수정 커밋 전 수치, `05f20dc` 실측은 137).
- 통합 내보내기에 진한 버튼이 둘이다(`패키지 다운로드`·`선택 파일 복사`). 화면계약 §9-2는 "강한 버튼 하나"다. 사용자 화면 판정 때 함께 정한다.
- 카탈로그에서 사라진 후보가 담긴 설정은 저장되지만 다시 읽을 때 거부된다.
- `ftp://`·`data:`·`//host`는 규칙 본문의 주소 검사를 지나간다. 글자로만 쓰여 실행되지는 않는다.
- 팩의 `requires`는 모델별 적용을 보지 않는다. 지금 카탈로그에는 `requires`·`excludes`가 없어 드러나지 않는다.
- 이미 알려진 한계: 디자인 조립 출력 칸이 16px 아래에서 시작, 50번째 내 규칙 저장 뒤 초점이 갈 곳 없음.

## 5. 실행 근거

| 대상 | 명령·범위 | 결과 |
| --- | --- | --- |
| 수정 전 `05f20dc` | `npm run build`, `node --test test/*.test.js` | 성공, 137/137 |
| 수정 전 `05f20dc` | TPL-3 E2E·배치(worker 2) | 31 통과·2 실패(`worker exited code=134`). 여유 메모리 약 1GB여서 메모리 부족으로 추정. 다시 돌려 6/6 통과 |
| 최종 | `tsc --noEmit`, `vite build frontend`(출력만 임시 폴더) | 성공 |
| 최종 | `node --test test/*.test.js` | 141/141 |
| 최종 | (한도 상향 전) E2E `templates-*` 10개, `layout/templates-*`, `workspace-nav`, `home-tabs`, `layout/f7` — 8조각 병렬 | 145/145 (11+15+17+17+23+13+24+25) |
| 한도 상향 전 | 용량 알림이 보이는 상태의 `checkLayout` 1150·1280·1413(일회성) | 3/3 |
| 최종 | `git diff --check` | 출력 없음 |
| 2MiB 상향 뒤 | `tsc --noEmit`, `vite build frontend`, `node --test test/*.test.js` | 성공, 141/141 |
| 2MiB 상향 뒤 | `templates-export`·`templates-output`·`layout/templates-export`·`layout/templates-rules` | 26/26 (11+15) |

**직접 조작:** 테스트 모드가 아닌 `vite` dev 서버(1280)에서 테마 복사·수정 → 내 규칙 추가 → 짧게 쓰기 → 복사 → ZIP → 뒤로·앞으로를 눌렀다. 복사 본문 일치, 필수 문장 유지, 콘솔 오류 0.

**캡처 검토:** 1150·1280·1413에서 칸 시작선·간격·줄바꿈을 보았고 알림이 잘리지 않았다.

## 6. 미검증·미실행

- **V12 실제 외부 AI 왕복:** 미검증. 모의 응답으로 대신하지 않았다.
- **사용자 화면 판정:** 미검증. 근거 없음.
- 390·768 화면 직접 보기, 앱 다크 모드, mac·Safari, 화면 읽기 프로그램, 운영·배포.

**후속(2026-12-23, `fix/tpl3-verdict`):** V12 두 여정을 실제 외부 AI로 왕복했고([V12 결과](TPL-3_V12/결과.md)), `DEF-070` 중 진한 버튼 2개는 사용자 결정으로 해결했다. 위 §6의 두 줄은 관문 시점 기록이다. 그 밖의 사용자 화면 판정 항목은 남아 있다.

## 7. 4단계에 넘길 것

- 커밋 대상: `frontend/src/templates/` 5개, `test/` 5개, 이 파일과 진행·인수인계·화면계약·구현명세(§5.2-5 한도). `결과/MCP-2_관문.md` 보충 기록은 별도 `docs` 커밋으로 포함한다.
- **커밋하지 않을 것:** `UX1-1_HTML_게시_트러블슈팅.md` 삭제 표시(사용자 변경).
- 하네스 `DEF-065`~`070`은 `~/config/drawyourhtml/team_docs/하네스_엔지니어링_규칙.md`(링크 원본)에 등록했다. 이 저장소에는 나타나지 않고 `~/config`에 미커밋으로 남아 있다.

## 8. 4단계 마감 (2026-12-23, win)

- **수행:** Claude Sonnet 5.6. 시작 멘트의 담당은 Gemini였고 실제 수행 모델만 다르다. 브랜치 `fix/tpl3-gate`(기준 `05f20dc`).
- **커밋:** `DEF-065` `6628e24` · `DEF-066` `1ec3c96` · `DEF-067` `bf169fc` · `DEF-068` `44932cd` · `DEF-069` `0a7673b`, 뒤에 `docs` 커밋 2개. 중간 커밋 하나하나는 따로 실행하지 않았고 마지막 내용으로 검증했다.

| 명령 | 결과 |
| --- | --- |
| `git diff --check` | 출력 없음 |
| `npm run build` | 성공(기존 500kB 청크 경고) |
| `npm test` | 141/141 |
| `PW_PORT=3215 PW_WORKERS=2 npm run test:e2e` | **319/319 (3.3분)**, 재실행 없음. 여유 메모리 약 1.1GB라 worker를 2로 낮춤 |

- PR 번호·CI·리뷰 결과는 §9.

## 9. PR·CI·리뷰

- PR [#70](https://github.com/choise-hun/drawyourhtml/pull/70) (`fix/tpl3-gate` → `main`).
- head `67fe0d8`: 체크 20개(SKIPPED 1, SUCCESS 19), 실패 0.
- 리뷰: `chatgpt-codex-connector[bot]` 완료, 지적 0건. 미해결 스레드·리뷰 본문 없음.
- 머지는 사용자.

## 10. 후속 4단계 — V12 기록·DEF-070 버튼 (2026-12-23, win)

- **수행:** Claude Opus 5.6, 브랜치 `fix/tpl3-verdict`(기준 `e137190`). 코드는 인계받은 그대로 커밋했다.

| 명령 | 결과 |
| --- | --- |
| `npm run build` | 성공 |
| `npm test` | 141/141 |
| `npm run test:e2e` | 319/319 (1.6분), 재실행 없음 |
| `git diff --check` | 출력 없음 |

- **직접 조작:** `vite` dev 서버에서 통합 내보내기의 `선택 파일 복사`·`이 파일 저장`을 눌렀다. 클립보드와 저장된 `CLAUDE.md`가 화면 본문과 같고 콘솔 오류 0. 1150·1413 캡처에서 강한 버튼은 `패키지 다운로드` 하나다.
- **V12 기록 대조:** 결과 문서의 좌표·수정 내역이 응답 원문과 같다. 외부 AI에 다시 보내지는 않았다.
- **미실행:** 390·768 화면, 앱 다크 모드, mac·Safari, 화면 읽기 프로그램, 운영·배포. `DEF-070`의 나머지 항목(§4)은 그대로다.
- **PR [#71](https://github.com/choise-hun/drawyourhtml/pull/71)** (`fix/tpl3-verdict` → `main`), head `62ad590`: 체크 20개(SKIPPED 1, SUCCESS 19), 실패 0.
- **리뷰: 미실행.** `chatgpt-codex-connector[bot]`이 사용량 한도로 실패했다. 상태 표식은 `has_any_findings: true`지만 게시된 지적·스레드·리뷰 본문은 없다. 지적 0건으로 보지 않는다.
- 머지는 사용자.
