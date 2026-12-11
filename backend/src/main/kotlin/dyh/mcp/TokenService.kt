package dyh.mcp

import dyh.api.ApiException
import dyh.api.Conflict
import dyh.api.ServiceUnavailableException
import dyh.api.UnauthorizedException
import dyh.auth.PatTokens
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.PersonalAccessTokensTable
import dyh.db.UsersTable
import dyh.workspace.iso
import dyh.workspace.nowMicros
import dyh.workspace.ts
import io.ktor.http.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.vendors.ForUpdateOption
import java.time.Clock
import java.time.OffsetDateTime
import java.util.UUID

@Serializable
data class TokenDto(val id: String, val name: String, val tokenHint: String, val createdAt: String, val lastUsedAt: String?)

@Serializable
data class TokensResponse(val tokens: List<TokenDto>)

/** T1 응답. `token` 원문은 이 응답에서만 보인다(F5-1 C10) */
@Serializable
data class CreatedTokenDto(val id: String, val name: String, val tokenHint: String, val createdAt: String, val token: String)

class RateLimited : ApiException(HttpStatusCode.TooManyRequests, "RATE_LIMITED", "잠시 뒤 다시 시도해 주세요.")

/**
 * MCP 계정 토큰(F6-2 명세 §3.2 T1~T3). 셋업 티켓·프로젝트 연결은 MCP-2에서 없앴다. 원문은 저장·로그·에러 detail에 남기지 않는다.
 * 모든 DB 작업은 `dbQuery` 한 번이고 그 안에서 외부 I/O가 없다(불변식 6). 소유자 id는 호출자가 인증 맥락에서 넘긴다(불변식 7).
 */
class TokenService(
    private val db: Database?,
    private val clock: Clock = Clock.systemUTC()
) {
    companion object {
        const val MAX_ACTIVE = 10
    }

    private fun database(): Database = db ?: throw ServiceUnavailableException()

    /** 같은 사용자의 동시 발급이 상한을 함께 넘지 않게 사용자 행을 잡고 활성 개수를 센다. 넘으면 409 */
    private fun lockAndCheckLimit(userId: UUID) {
        UsersTable.select(UsersTable.id).where { UsersTable.id eq userId }
            .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate())
            .singleOrNull() ?: throw UnauthorizedException()
        val t = PersonalAccessTokensTable
        val active = t.selectAll().where { (t.userId eq userId) and t.revokedAt.isNull() }.count()
        if (active >= MAX_ACTIVE) {
            throw Conflict("TOKEN_LIMIT", "토큰은 ${MAX_ACTIVE}개까지 만들 수 있습니다.", buildJsonObject { put("limit", MAX_ACTIVE) })
        }
    }

    private fun insertToken(userId: UUID, name: String, now: OffsetDateTime): CreatedTokenDto {
        val tokenId = UUID.randomUUID()
        val (raw, hash) = PatTokens.generate()
        val hint = raw.substring(PatTokens.PREFIX.length, PatTokens.PREFIX.length + 4)
        val t = PersonalAccessTokensTable
        t.insert {
            it[t.id] = tokenId
            it[t.userId] = userId
            it[t.name] = name
            it[tokenHash] = hash
            it[tokenHint] = hint
            it[scope] = PatTokens.ACCOUNT_SCOPE
            it[createdAt] = now
        }
        return CreatedTokenDto(tokenId.toString(), name, hint, iso(now), raw)
    }

    /** T1 */
    suspend fun create(userId: UUID, name: String): CreatedTokenDto = dbQuery(database()) {
        lockAndCheckLimit(userId)
        insertToken(userId, name, ts(clock.nowMicros()))
    }

    /** T2: 폐기 제외, 최신순 */
    suspend fun list(userId: UUID): List<TokenDto> = dbQuery(database()) {
        val t = PersonalAccessTokensTable
        t.selectAll().where { (t.userId eq userId) and (t.scope eq PatTokens.ACCOUNT_SCOPE) and t.revokedAt.isNull() }
            .orderBy(t.createdAt to SortOrder.DESC, t.id to SortOrder.ASC)
            .map {
                TokenDto(
                    id = it[t.id].toString(),
                    name = it[t.name],
                    tokenHint = it[t.tokenHint],
                    createdAt = iso(it[t.createdAt]),
                    lastUsedAt = it[t.lastUsedAt]?.let(::iso)
                )
            }
    }

    /** T3: 멱등. 남의 토큰·없는 토큰·이미 폐기 모두 무변경으로 끝난다(존재를 알리지 않음) */
    suspend fun revoke(userId: UUID, tokenId: UUID) = dbQuery(database()) {
        val t = PersonalAccessTokensTable
        val now = ts(clock.nowMicros())
        t.update({ (t.id eq tokenId) and (t.userId eq userId) and t.revokedAt.isNull() }) { it[revokedAt] = now }
        Unit
    }
}
