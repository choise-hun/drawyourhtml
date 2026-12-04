package dyh.mcp

import dyh.api.ApiException
import dyh.api.Conflict
import dyh.api.ServiceUnavailableException
import dyh.api.UnauthorizedException
import dyh.auth.PatTokens
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.PersonalAccessTokensTable
import dyh.db.SetupTicketsTable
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
import org.jetbrains.exposed.sql.SqlExpressionBuilder.less
import org.jetbrains.exposed.sql.statements.StatementType
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.vendors.ForUpdateOption
import java.security.SecureRandom
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.ArrayDeque
import java.util.Base64
import java.util.UUID

@Serializable
data class TokenDto(val id: String, val name: String, val tokenHint: String, val createdAt: String, val lastUsedAt: String?)

@Serializable
data class TokensResponse(val tokens: List<TokenDto>)

/** T1 응답. `token` 원문은 이 응답에서만 보인다(F5-1 C10) */
@Serializable
data class CreatedTokenDto(val id: String, val name: String, val tokenHint: String, val createdAt: String, val token: String)

@Serializable
data class TicketDto(val ticket: String, val expiresAt: String, val mcpUrl: String, val skillUrl: String)

@Serializable
data class RedeemDto(val token: String, val tokenId: String, val name: String, val mcpUrl: String)

class RateLimited : ApiException(HttpStatusCode.TooManyRequests, "RATE_LIMITED", "잠시 뒤 다시 시도해 주세요.")

/**
 * MCP 토큰·셋업 티켓(F6-2 명세 §3.2 T1~T5, E4·D9). 원문은 저장·로그·에러 detail에 남기지 않는다.
 * 모든 DB 작업은 `dbQuery` 한 번이고 그 안에서 외부 I/O가 없다(불변식 6). 소유자 id는 호출자가 인증 맥락에서 넘긴다(불변식 7).
 */
class TokenService(
    private val db: Database?,
    private val clock: Clock = Clock.systemUTC()
) {
    companion object {
        const val MAX_ACTIVE = 10
        const val TICKET_PREFIX = "dyh_tkt_"
        val TICKET_TTL: Duration = Duration.ofMinutes(5)
        const val TICKETS_PER_MINUTE = 10
        private val TICKET_BODY = Regex("^[A-Za-z0-9_-]{43}$")
        const val INVALID_TICKET_MESSAGE = "연결 티켓이 만료됐거나 이미 쓰였습니다."
        private val CLEANUP_AFTER: Duration = Duration.ofDays(1)
        private val random = SecureRandom()
        private val encoder = Base64.getUrlEncoder().withoutPadding()

        fun isWellFormedTicket(raw: String): Boolean =
            raw.length == TICKET_PREFIX.length + 43 && raw.startsWith(TICKET_PREFIX) &&
                TICKET_BODY.matches(raw.substring(TICKET_PREFIX.length))
    }

    /** 사용자별 최근 1분 티켓 발급 시각(단일 인스턴스 F5-1 C2 — 메모리 카운터) */
    private val issued = HashMap<UUID, ArrayDeque<Instant>>()

    private fun database(): Database = db ?: throw ServiceUnavailableException()

    private fun hint(raw: String) = raw.substring(PatTokens.PREFIX.length, PatTokens.PREFIX.length + 4)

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

    private fun insertToken(userId: UUID, name: String): CreatedTokenDto {
        val (raw, hash) = PatTokens.generate()
        val id = UUID.randomUUID()
        val now = ts(clock.nowMicros())
        PersonalAccessTokensTable.insert {
            it[PersonalAccessTokensTable.id] = id
            it[PersonalAccessTokensTable.userId] = userId
            it[PersonalAccessTokensTable.name] = name
            it[tokenHash] = hash
            it[tokenHint] = hint(raw)
            it[scope] = "mcp"
            it[createdAt] = now
        }
        return CreatedTokenDto(id.toString(), name, hint(raw), iso(now), raw)
    }

    /** T1 */
    suspend fun create(userId: UUID, name: String): CreatedTokenDto = dbQuery(database()) {
        lockAndCheckLimit(userId)
        insertToken(userId, name)
    }

    /** T2: 폐기 제외, 최신순 */
    suspend fun list(userId: UUID): List<TokenDto> = dbQuery(database()) {
        val t = PersonalAccessTokensTable
        t.selectAll().where { (t.userId eq userId) and t.revokedAt.isNull() }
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

    /** T4: 5분·1회 티켓. 사용자당 1분 [TICKETS_PER_MINUTE]개 초과는 429. 만료 1일 지난 같은 사용자 행은 여기서 지운다 */
    suspend fun issueTicket(userId: UUID): Pair<String, String> {
        val nowInstant = clock.nowMicros()
        synchronized(issued) {
            val q = issued.getOrPut(userId) { ArrayDeque() }
            val cutoff = nowInstant.minus(Duration.ofMinutes(1))
            while (q.isNotEmpty() && !q.peekFirst().isAfter(cutoff)) q.pollFirst()
            if (q.size >= TICKETS_PER_MINUTE) throw RateLimited()
            q.addLast(nowInstant)
        }
        val bytes = ByteArray(32).also { random.nextBytes(it) }
        val raw = TICKET_PREFIX + encoder.encodeToString(bytes)
        val hash = PatTokens.hash(raw)
        val expires = ts(nowInstant.plus(TICKET_TTL))
        dbQuery(database()) {
            val s = SetupTicketsTable
            val old = ts(nowInstant.minus(CLEANUP_AFTER))
            s.deleteWhere { (s.userId eq userId) and (s.expiresAt less old) }
            s.insert {
                it[ticketHash] = hash
                it[s.userId] = userId
                it[createdAt] = ts(nowInstant)
                it[expiresAt] = expires
            }
        }
        return raw to iso(expires)
    }

    /**
     * T5: 티켓을 조건부 UPDATE 한 문장으로 소비하고(병렬 교환 중 정확히 하나만 성공) 같은 트랜잭션에서 PAT를 만든다.
     * 없음·만료·재사용·형식 틀림은 모두 같은 401. 토큰 상한 409면 롤백되어 티켓은 소비되지 않는다
     */
    suspend fun redeem(ticket: String, clientName: String): CreatedTokenDto {
        if (!isWellFormedTicket(ticket)) throw UnauthorizedException(INVALID_TICKET_MESSAGE, code = "INVALID_TICKET")
        val hash = PatTokens.hash(ticket)
        val now = ts(clock.nowMicros())
        return dbQuery(database()) {
            val sql = """
                UPDATE setup_tickets SET used_at = CAST(? AS timestamptz)
                WHERE ticket_hash = ? AND used_at IS NULL AND expires_at > CAST(? AS timestamptz)
                RETURNING user_id
            """.trimIndent()
            val userId = TransactionManager.current().exec(
                sql,
                listOf(TextColumnType() to now.toString(), BinaryColumnType(32) to hash, TextColumnType() to now.toString()),
                StatementType.SELECT
            ) { rs -> if (rs.next()) rs.getObject(1) as UUID else null }
                ?: throw UnauthorizedException(INVALID_TICKET_MESSAGE, code = "INVALID_TICKET")
            lockAndCheckLimit(userId)
            insertToken(userId, clientName)
        }
    }
}
