# AK-2 서버 인증 검증기 전환

2026-12-28 · 기준 main `9ff1f0f` · 구현 `aac7dcc` · [AUTH-kit 명세 §4·§7·§9](https://github.com/choise-hun/auth-kit/blob/7efffa9/AK_구현명세.md)

## 구현과 전체 변경 검토

- `backend/build.gradle.kts`와 `backend/gradle/verification-metadata.xml`에서 authkit 그룹을 GitHub Release로 한정하고 0.1.0과 SHA-256을 고정했다. 다른 의존성 버전은 유지했다.
- `auth/SupabaseJwtVerifier.kt` 사본 438줄을 삭제했다. `auth/AuthPlugin.kt`에서 kit의 parseBearer로 한 번 해석하고 JWT만 verifyToken으로 검증한다. 두 호출의 InvalidTokenException만 원래 문구의 UnauthorizedException으로 바꾼다. 그 외 예외와 취소는 그대로 전파한다.
- Main, CollaborationRoutes, CollaborationService, InvitationMailMain, McpRoutes, MeRoutes, WorkspaceRoutes, UserService, AuthApiTest, ApiTestSupport는 import만 바꿨다. PAT 분기·사용자 저장·초대 발급자·WebSocket 만료 전달·DB·환경변수·Supabase·로그인 저장 키는 유지한다. 화면 변경은 없다.
- 원본과 v0.1.0의 인증 거절 문구 24개가 모두 일치한다. client_id 제한은 설정하지 않았다. J9에 따라 첫 키 조회 중 필요한 요청은 결과를 기다린다. 별도 앱 수준 동시 키 조회 시험은 하지 않았다.

## 자동 검증

- V5 통과. Mac에서 `~/Documents/RemoteBuild/project drawyourhtml backend` 실행, Linux Gradle build 종료 0. 격리 DB를 쓰는 백엔드 17개 스위트 92건 통과, 실패·오류·건너뜀 0. T1~T17(T6·T7 한 시험) 포함. T4·T4b·T5 인증 거절, PAT, CORS, JWKS 캐시, 협업·소유권 회귀를 포함한다.
- 배포 ZIP 안의 auth-kit-jvm-0.1.0.jar 한 개가 Release SHA256SUMS와 일치했다. 앱 jar에 이전 검증기·JWKS 클래스가 없다.
- `~/Documents/RemoteBuild/project drawyourhtml verify`는 첫 실행이 빌드 잠금으로 종료 1, 단독 재실행 종료 0. 프런트 빌드 성공, Node 141건 통과.
- Playwright 공식 이미지 v1.65.2-noble에서 `npm run test:e2e` 실행. 첫 입력은 변경 없는 main의 웹·시험 파일만 추려 루트 local-design-example.html을 누락했다. 320건 통과, local-design.spec.js 1건 ENOENT. 구현 커밋 전체를 담은 새 컨테이너에서 해당 시험 1건과 design-files-cloud.spec.js 3건 통과. 합산 321건 통과이며 한 번에 전부 통과한 결과는 아니다. 실제 외부 인증·렌더 워커는 미검증이다.

## 운영 확인

PR 머지 및 별도 승인 후 배포가 필요하다. 배포 후 V7(health, 무토큰·위조 토큰 401, CORS, 재시작·인증 오류 로그)과 실제 로그인은 아직 미검증이다.
