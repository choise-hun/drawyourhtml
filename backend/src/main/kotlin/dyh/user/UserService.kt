package dyh.user

import dyh.api.ServiceUnavailableException
import dyh.api.UnauthorizedException
import dyh.auth.AuthContext
import dyh.auth.AuthKind
import dyh.auth.AuthenticatedUser
import dyh.auth.PatTokens
import dyh.db.AgentConnectionsTable as Connections
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.PersonalAccessTokensTable
import dyh.db.UsersTable
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.JoinType
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.greater
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.lessEq
import org.jetbrains.exposed.sql.and
import org.jetbrains.exposed.sql.insertIgnore
import org.jetbrains.exposed.sql.or
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.update
import java.time.Clock
import java.time.Duration
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.util.UUID

/**
 * 사용자 행 보장(JWT)과 PAT 검증. 두 경로 모두 `dbQuery` 한 번이고, 그 안에서 외부 I/O를 하지 않는다(불변식 6).
 */
class UserService(
    private val db: Database?,
    private val clock: Clock = Clock.systemUTC()
) {
    companion object {
        const val INVALID_PAT_MESSAGE = "유효하지 않은 개인 액세스 토큰입니다."
        private val LAST_USED_INTERVAL: Duration = Duration.ofSeconds(60)
    }

    private fun database(): Database = db ?: throw ServiceUnavailableException()

    /**
     * JWT 첫 요청이면 `users` 행을 만들고(동시 첫 요청은 `ON CONFLICT DO NOTHING` 후 다시 읽기),
     * 이메일이 바뀌었을 때만 갱신한다. `display_name`은 첫 생성 때만 정한다.
     */
    suspend fun ensureUser(u: AuthenticatedUser): AuthContext = dbQuery(database()) { ensureUserInTransaction(u) }

    internal fun ensureUserInTransaction(u: AuthenticatedUser): AuthContext {
        val existing = selectUser(u.id)
        val (email, displayName) = if (existing == null) {
            UsersTable.insertIgnore {
                it[id] = u.id
                it[email] = u.email
                it[displayName] = u.displayNameHint
            }
            selectUser(u.id) ?: error("users 행 생성 후 조회 실패")
        } else if (u.email.isNotEmpty() && u.email != existing.first) {
            UsersTable.update({ UsersTable.id eq u.id }) { it[email] = u.email }
            u.email to existing.second
        } else {
            existing
        }
        return AuthContext(userId = u.id, email = email, displayName = displayName, kind = AuthKind.JWT)
    }

    /** PAT 검증. 형식 오류·미존재·폐기·만료는 모두 같은 401(C11). 사용 기록은 60초 간격으로만 쓴다(C12) */
    suspend fun verifyPat(raw: String, project: Boolean = false): AuthContext {
        val valid = if (project) PatTokens.isWellFormedProject(raw) else PatTokens.isWellFormed(raw)
        if (!valid) throw UnauthorizedException(INVALID_PAT_MESSAGE)
        val scope = if (project) PatTokens.PROJECT_SCOPE else PatTokens.ACCOUNT_SCOPE
        val hash = PatTokens.hash(raw)
        val now = clock.instant()
        val nowTs = OffsetDateTime.ofInstant(now, ZoneOffset.UTC)

        return dbQuery(database()) {
            val t = PersonalAccessTokensTable
            val row = t.join(UsersTable, JoinType.INNER, t.userId, UsersTable.id)
                .select(t.id, t.userId, UsersTable.email, UsersTable.displayName)
                .where {
                    (t.tokenHash eq hash) and (t.scope eq scope) and t.revokedAt.isNull() and
                        (t.expiresAt.isNull() or (t.expiresAt greater nowTs))
                }
                .singleOrNull()
                ?: throw UnauthorizedException(INVALID_PAT_MESSAGE)

            // 읽고 나서 쓰면 동시 요청이 모두 통과한다. 조건을 UPDATE의 WHERE에 넣어 DB가 원자적으로 판정한다
            val tokenId = row[t.id]
            if (project && Connections.select(Connections.id).where {
                    (Connections.userId eq row[t.userId]) and (Connections.tokenId eq tokenId) and
                        Connections.revokedAt.isNull()
                }.empty()
            ) throw UnauthorizedException(INVALID_PAT_MESSAGE)

            val cutoff = nowTs.minus(LAST_USED_INTERVAL)
            t.update({ (t.id eq tokenId) and (t.lastUsedAt.isNull() or (t.lastUsedAt lessEq cutoff)) }) {
                it[lastUsedAt] = nowTs
            }
            AuthContext(
                userId = row[t.userId],
                email = row[UsersTable.email],
                displayName = row[UsersTable.displayName],
                kind = AuthKind.PAT,
                tokenId = tokenId,
                isProjectPat = project
            )
        }
    }

    private fun selectUser(id: UUID): Pair<String, String>? =
        UsersTable.selectAll().where { UsersTable.id eq id }
            .singleOrNull()
            ?.let { it[UsersTable.email] to it[UsersTable.displayName] }
}
