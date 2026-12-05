package dyh.mcp

import dyh.api.ApiException
import dyh.api.Conflict
import dyh.api.NotFoundException
import dyh.api.ServiceUnavailableException
import dyh.api.UnauthorizedException
import dyh.auth.PatTokens
import dyh.db.AgentConnectionsTable as Connections
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.PersonalAccessTokensTable
import dyh.db.SetupTicketsTable
import dyh.db.UsersTable
import dyh.workspace.iso
import dyh.workspace.lockProject
import dyh.workspace.nowMicros
import dyh.workspace.projectNotFound
import dyh.workspace.requireWriter
import dyh.workspace.ts
import io.ktor.http.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.greater
import org.jetbrains.exposed.sql.SqlExpressionBuilder.less
import org.jetbrains.exposed.sql.statements.StatementType
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.vendors.ForUpdateOption
import java.security.SecureRandom
import java.sql.ResultSet
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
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

@Serializable
data class ProjectTicketDto(
    val ticket: String, val expiresAt: String, val mcpUrl: String, val skillUrl: String, val connectionId: String
)

@Serializable
data class ProjectRedeemDto(val token: String, val tokenId: String, val name: String, val mcpUrl: String, val connectionId: String)

@Serializable
data class ProjectConnection(
    val connectionId: String,
    val tokenId: String,
    val name: String,
    val state: String,
    val projectId: String?,
    val projectName: String?,
    val role: String?,
    val createdAt: String,
    val boundAt: String?,
    val connectedAt: String?,
    val lastUsedAt: String?
)

@Serializable
data class ProjectTicketStatus(
    val connectionId: String, val state: String, val expiresAt: String?, val connection: ProjectConnection?
)

@Serializable
data class ProjectConnectionsResponse(val connections: List<ProjectConnection>)

data class IssuedProjectTicket(val ticket: String, val expiresAt: String, val connectionId: UUID)
data class RedeemedProjectTicket(val token: CreatedTokenDto, val connectionId: UUID)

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
        const val PROJECT_TICKET_PREFIX = "dyh_ptkt_"
        val TICKET_TTL: Duration = Duration.ofMinutes(5)
        const val TICKETS_PER_MINUTE = 10
        private val TICKET_BODY = Regex("^[A-Za-z0-9_-]{43}$")
        const val INVALID_TICKET_MESSAGE = "연결 티켓이 만료됐거나 이미 쓰였습니다."
        private val CLEANUP_AFTER: Duration = Duration.ofDays(1)
        private val random = SecureRandom()
        private val encoder = Base64.getUrlEncoder().withoutPadding()

        fun isWellFormedTicket(raw: String): Boolean = isWellFormedTicket(raw, TICKET_PREFIX)

        private fun isWellFormedTicket(raw: String, prefix: String): Boolean =
            raw.length == prefix.length + 43 && raw.startsWith(prefix) &&
                TICKET_BODY.matches(raw.substring(prefix.length))

        private fun invalidTicket() = UnauthorizedException(INVALID_TICKET_MESSAGE, code = "INVALID_TICKET")
    }

    /** 사용자별 최근 1분 티켓 발급 시각(단일 인스턴스 F5-1 C2 — 메모리 카운터) */
    private val issued = HashMap<UUID, ArrayDeque<Instant>>()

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

    private fun insertToken(
        userId: UUID, name: String, now: OffsetDateTime, tokenId: UUID = UUID.randomUUID(), project: Boolean = false
    ): CreatedTokenDto {
        val (raw, hash) = if (project) PatTokens.generateProject() else PatTokens.generate()
        val prefix = if (project) PatTokens.PROJECT_PREFIX else PatTokens.PREFIX
        val hint = raw.substring(prefix.length, prefix.length + 4)
        val t = PersonalAccessTokensTable
        t.insert {
            it[t.id] = tokenId
            it[t.userId] = userId
            it[t.name] = name
            it[tokenHash] = hash
            it[tokenHint] = hint
            it[scope] = if (project) PatTokens.PROJECT_SCOPE else PatTokens.ACCOUNT_SCOPE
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
        val connectionId = Connections.select(Connections.id)
            .where { (Connections.tokenId eq tokenId) and (Connections.userId eq userId) }
            .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate())
            .singleOrNull()?.get(Connections.id)
        val now = ts(clock.nowMicros())
        if (connectionId != null) {
            Connections.update({ (Connections.id eq connectionId) and Connections.revokedAt.isNull() }) {
                it[revokedAt] = now
            }
        }
        t.update({ (t.id eq tokenId) and (t.userId eq userId) and t.revokedAt.isNull() }) { it[revokedAt] = now }
        Unit
    }

    /** T4: 5분·1회 티켓. 사용자당 1분 [TICKETS_PER_MINUTE]개 초과는 429. 만료 1일 지난 같은 사용자 행은 여기서 지운다 */
    suspend fun issueTicket(userId: UUID): Pair<String, String> = dbQuery(database()) {
        insertTicket(userId, TICKET_PREFIX)
    }

    suspend fun issueProjectTicket(userId: UUID, projectId: UUID): IssuedProjectTicket = dbQuery(database()) {
        lockProject(projectId)
        requireWriter(projectId, userId)
        val connectionId = UUID.randomUUID()
        val (ticket, expiresAt) = insertTicket(userId, PROJECT_TICKET_PREFIX, connectionId, projectId)
        IssuedProjectTicket(ticket, expiresAt, connectionId)
    }

    suspend fun issueNewProjectTicket(userId: UUID, name: String): IssuedProjectTicket = dbQuery(database()) {
        val connectionId = UUID.randomUUID()
        val (ticket, expiresAt) = insertTicket(userId, PROJECT_TICKET_PREFIX, connectionId, proposedName = name)
        IssuedProjectTicket(ticket, expiresAt, connectionId)
    }

    private fun insertTicket(
        userId: UUID, prefix: String, connectionId: UUID? = null, projectId: UUID? = null, proposedName: String? = null
    ): Pair<String, String> {
        val nowInstant = synchronized(issued) {
            val now = clock.nowMicros()
            val q = issued.getOrPut(userId) { ArrayDeque() }
            val cutoff = now.minus(Duration.ofMinutes(1))
            while (q.isNotEmpty() && !q.peekFirst().isAfter(cutoff)) q.pollFirst()
            if (q.size >= TICKETS_PER_MINUTE) throw RateLimited()
            q.addLast(now)
            now
        }
        val bytes = ByteArray(32).also { random.nextBytes(it) }
        val raw = prefix + encoder.encodeToString(bytes)
        val hash = PatTokens.hash(raw)
        val expires = ts(nowInstant.plus(TICKET_TTL))
        val s = SetupTicketsTable
        val old = ts(nowInstant.minus(CLEANUP_AFTER))
        s.deleteWhere { (s.userId eq userId) and (s.expiresAt less old) }
        s.insert {
            it[ticketHash] = hash
            it[s.userId] = userId
            it[createdAt] = ts(nowInstant)
            it[expiresAt] = expires
            it[s.connectionId] = connectionId
            it[s.projectId] = projectId
            it[s.proposedName] = proposedName
            it[s.projectMode] = when { proposedName != null -> "new"; projectId != null -> "existing"; else -> null }
        }
        return raw to iso(expires)
    }

    /**
     * T5: 티켓을 조건부 UPDATE 한 문장으로 소비하고(병렬 교환 중 정확히 하나만 성공) 같은 트랜잭션에서 PAT를 만든다.
     * 없음·만료·재사용·형식 틀림은 모두 같은 401. 토큰 상한 409면 롤백되어 티켓은 소비되지 않는다
     */
    suspend fun redeem(ticket: String, clientName: String): CreatedTokenDto {
        if (!isWellFormedTicket(ticket)) throw invalidTicket()
        val hash = PatTokens.hash(ticket)
        val now = ts(clock.nowMicros())
        return dbQuery(database()) {
            val sql = """
                UPDATE setup_tickets SET used_at = CAST(? AS timestamptz)
                WHERE ticket_hash = ? AND connection_id IS NULL AND used_at IS NULL AND expires_at > CAST(? AS timestamptz)
                RETURNING user_id
            """.trimIndent()
            val userId = TransactionManager.current().exec(
                sql,
                listOf(TextColumnType() to now.toString(), BinaryColumnType(32) to hash, TextColumnType() to now.toString()),
                StatementType.SELECT
            ) { rs -> if (rs.next()) rs.getObject(1) as UUID else null }
                ?: throw invalidTicket()
            lockAndCheckLimit(userId)
            insertToken(userId, clientName, ts(clock.nowMicros()))
        }
    }

    suspend fun redeemProject(ticket: String, clientName: String): RedeemedProjectTicket {
        if (!isWellFormedTicket(ticket, PROJECT_TICKET_PREFIX)) throw invalidTicket()
        val hash = PatTokens.hash(ticket)
        val s = SetupTicketsTable
        return dbQuery(database()) {
            fun validTicket(at: OffsetDateTime) =
                (s.ticketHash eq hash) and s.usedAt.isNull() and (s.expiresAt greater at)

            val candidate = s.selectAll()
                .where { validTicket(ts(clock.nowMicros())) }.singleOrNull() ?: throw invalidTicket()
            val connectionId = candidate[s.connectionId] ?: throw invalidTicket()
            val projectId = candidate[s.projectId]
            val mode = candidate[s.projectMode] ?: throw invalidTicket()
            val userId = candidate[s.userId]
            if (mode == "existing") lockProject(projectId ?: throw projectNotFound())
            // 프로젝트 잠금을 기다리는 동안 같은 티켓이 소비되거나 만료될 수 있다.
            if (s.select(s.ticketHash).where { validTicket(ts(clock.nowMicros())) }.empty()) throw invalidTicket()
            if (projectId != null) requireWriter(projectId, userId)
            lockAndCheckLimit(userId)
            val now = ts(clock.nowMicros())
            if (s.update({ validTicket(now) }) { it[usedAt] = now } != 1) throw invalidTicket()

            val tokenId = UUID.randomUUID()
            val token = insertToken(userId, clientName, now, tokenId, project = true)
            Connections.insert {
                it[id] = connectionId
                it[Connections.userId] = userId
                it[Connections.tokenId] = tokenId
                it[Connections.mode] = mode
                it[proposedName] = candidate[s.proposedName]
                it[createdAt] = now
                it[Connections.projectId] = projectId
                it[boundAt] = now.takeIf { projectId != null }
            }
            RedeemedProjectTicket(token, connectionId)
        }
    }

    suspend fun projectTicketStatus(userId: UUID, connectionId: UUID): ProjectTicketStatus = dbQuery(database()) {
        // 두 행과 현재 멤버십을 한 스냅샷에서 읽는다. 티켓 정리 후에도 연결로 조회할 수 있다.
        val sql = """
            WITH ticket AS (
                SELECT connection_id, project_id, project_mode, user_id, expires_at, used_at
                FROM setup_tickets WHERE connection_id = ? AND user_id = ?
            ), connection AS (
                SELECT * FROM agent_connections WHERE id = ? AND user_id = ?
            )
            SELECT c.id, c.token_id, c.created_at, c.proposed_project_name, c.mode, c.bound_at, c.connected_at, s.expires_at, s.project_mode, m.role,
                   p.id AS project_id, p.name AS project_name, t.name, t.last_used_at,
                   (c.revoked_at IS NOT NULL OR t.revoked_at IS NOT NULL
                    OR (s.used_at IS NOT NULL AND c.id IS NULL)) AS revoked
            FROM ticket s FULL JOIN connection c ON s.connection_id = c.id
            LEFT JOIN personal_access_tokens t ON (t.user_id, t.id) = (c.user_id, c.token_id)
            LEFT JOIN projects p ON p.id = CASE WHEN c.id IS NULL THEN s.project_id ELSE c.project_id END
            LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = COALESCE(c.user_id, s.user_id)
        """.trimIndent()
        val args = listOf(connectionId, userId, connectionId, userId).map { UUIDColumnType() to it }
        exec(sql, args, StatementType.SELECT) { rs ->
            if (!rs.next()) throw NotFoundException()
            val expiresAt = rs.getObject("expires_at", OffsetDateTime::class.java)
            val bound = rs.getObject("id") != null
            val revoked = rs.getBoolean("revoked")
            val connection = if (bound && !revoked) rs.projectConnection() else null
            val role = rs.getString("role")
            val proposed = connection?.state == "unprovisioned" || (!bound && rs.getString("project_mode") == "new")
            val state = when {
                revoked -> "revoked"
                (role == null && !proposed) || (!bound && role == "viewer") -> "unavailable"
                connection?.connectedAt != null -> "connected"
                bound -> "awaiting_client"
                expiresAt != null && clock.nowMicros().isBefore(expiresAt.toInstant()) -> "pending"
                else -> "expired"
            }
            ProjectTicketStatus(connectionId.toString(), state, expiresAt?.let(::iso), connection)
        } ?: throw NotFoundException()
    }

    suspend fun listProjectConnections(userId: UUID): List<ProjectConnection> = dbQuery(database()) {
        val sql = """
            SELECT c.id, c.token_id, c.created_at, c.proposed_project_name, c.mode, c.bound_at, c.connected_at, m.role,
                   p.id AS project_id, p.name AS project_name, t.name, t.last_used_at
            FROM agent_connections c
            JOIN personal_access_tokens t ON (t.user_id, t.id) = (c.user_id, c.token_id)
            LEFT JOIN projects p ON p.id = c.project_id
            LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = c.user_id
            WHERE c.user_id = ? AND c.revoked_at IS NULL AND t.revoked_at IS NULL
            ORDER BY c.created_at DESC, c.id ASC
        """.trimIndent()
        checkNotNull(exec(sql, listOf(UUIDColumnType() to userId), StatementType.SELECT) { rs ->
            buildList { while (rs.next()) add(rs.projectConnection()) }
        })
    }

    private fun ResultSet.projectConnection(): ProjectConnection {
        val available = getString("role") != null
        val unprovisioned = getString("mode") == "new" && getObject("bound_at") == null
        return ProjectConnection(
            connectionId = getString("id"),
            tokenId = getString("token_id"),
            name = getString("name"),
            state = when { available -> "bound"; unprovisioned -> "unprovisioned"; else -> "unavailable" },
            projectId = if (available) getString("project_id") else null,
            projectName = when { available -> getString("project_name"); unprovisioned -> getString("proposed_project_name"); else -> null },
            role = getString("role"),
            createdAt = iso(getObject("created_at", OffsetDateTime::class.java)),
            boundAt = getObject("bound_at", OffsetDateTime::class.java)?.let(::iso),
            connectedAt = getObject("connected_at", OffsetDateTime::class.java)?.let(::iso),
            lastUsedAt = getObject("last_used_at", OffsetDateTime::class.java)?.let(::iso)
        )
    }
}
