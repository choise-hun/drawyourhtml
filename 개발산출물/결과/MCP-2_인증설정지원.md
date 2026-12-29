# MCP-2 인증 설정 지원 검증

[PR #80](https://github.com/choise-hun/drawyourhtml/pull/80) · `docs/mcp-setup-assist` → `main` · 2026-12-29

- `aec59ba`에서 미등록·401 대응과 사용자 직접 입력 원칙을 추가했다. `9055e57`에서 Codex 표, Cursor·Antigravity JSON 키 검색과 Claude Code·Antigravity 명령 입력 포커스를 구분했다. 클라이언트 실행 코드나 인증 API는 바뀌지 않았다.
- 별도 worktree의 backend에서 JDK 21과 격리 PostgreSQL로 `bash gradlew test --tests 'dyh.mcp.McpApiTest.*B15*'`를 수행했다. 수정 전 각각 401, ⌘F 누락으로 실패했다. 각 변경 후 `bash gradlew assemble test --tests 'dyh.mcp.McpApiTest'` 10건 통과, JAR의 mcp/SKILL.md와 원문이 일치했다.
- `bash ~/config/bin/pr-wait.sh 80` 종료 0. [9055e57 CI](https://github.com/choise-hun/drawyourhtml/actions/runs/52480043813) 20개 실패 0, 미해결 스레드 0. 자동 리뷰는 aec59ba에서 지적 0건이며 9055e57 별도 리뷰는 확인되지 않았다.
- 실계정 발급·파일 편집, 네 클라이언트의 실제 키 입력·포커스, 운영 배포와 인증 재조회는 미실행이다.
