# MCP 연결·게시 장애 보완

- 목표·입력: 2026-12-07 사용자 요청과 첨부 장애 사례 T-1~T-5를 기준으로 배포용 스킬과 MCP 서버를 보완한다.
- 착수 기준: `main` `211ee3a`. 기존 미추적 `.firebase/`를 보존한다. 승인 범위는 로컬 코드·문서 수정과 검증이다.
- 완료 조건: 클라이언트 구별과 재개 절차, 정적 시안 예시와 게시 확인을 스킬에 명시한다. 기대한 문서 종류와 렌더 결과가 다르면 게시를 차단하고 기존 요청의 호환성을 검증한다.
- 반영: `SKILL.md`에 Antigravity IDE 사용자 설정, 도구 미로드 분기, 티켓 교환 제한, 정적 A/B/C 예시, 게시 상태와 파일 구조 검증을 추가했다. 공식 Antigravity MCP 문서의 `serverUrl` 예시와 서버의 무상태 핸드셰이크를 근거로 삼았다.
- 반영: `publish_design`의 도구 설명·입력 스키마 및 워커에 선택 필드 `expectedKind`를 반영했다. 종류가 불일치하면 `RenderOutput`에서 거절하므로 프로젝트를 만들거나 자산·문서를 저장하기 전에 종료된다.
- 검증: 수정 전 신규 회귀 테스트는 기존 입력 정규화가 새 필드를 거절해 실패했다. 수정 후 `backend\gradlew.bat test --tests 'dyh.mcp.*' --no-daemon --console=plain` 및 `backend\gradlew.bat test --no-daemon --console=plain` 통과. 전체 87건 중 MCP 27건이며 실패·건너뜀은 0건이다.
- 검증: 격리 Chromium 렌더에서 스킬 예시는 `spec/1`과 네 프레임, 경고 0건으로 변환됐다. 스크립트 상태 전환을 포함한 일반 HTML은 `single`과 경고로 변환됐다. Windows PowerShell 예시는 로컬 모의 티켓 교환에서 요청 1건, 정상 JSON, 출력 없음으로 확인했다. 스킬 검증기와 `git diff --check`도 통과했다.
- 종료: 로컬 수정과 검증 완료. 실제 Antigravity/Gemini Hydrogen 세션 및 운영 환경 적용 검증은 미실행이다. 운영 확인에는 최신 API와 게시 워커가 함께 반영된 환경이 필요하다.
