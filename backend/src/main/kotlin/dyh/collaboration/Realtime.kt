package dyh.collaboration

import dyh.api.ApiException
import dyh.api.UnauthorizedException
import dyh.auth.AuthContext
import dyh.db.DatabaseConfig
import dyh.db.DatabaseFactory
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.ProjectMembersTable
import dyh.workspace.Role
import dyh.workspace.projectNotFound
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.selectAll
import org.postgresql.PGConnection
import org.slf4j.Logger
import java.security.MessageDigest
import java.security.SecureRandom
import java.sql.DriverManager
import java.sql.SQLException
import java.time.Clock
import java.time.Instant
import java.util.Base64
import java.util.Properties
import java.util.UUID

internal const val REALTIME_PATH = "/api/v1/realtime"
internal const val REALTIME_PROTOCOL = "dyh.collaboration.v1"
internal const val TICKET_TTL_SECONDS = 30L

internal class RealtimeTicketLimit :
    ApiException(HttpStatusCode.TooManyRequests, "COLLAB_LIMIT", "잠시 뒤 다시 시도해 주세요.")

@Serializable
internal data class RealtimeTicket(val ticket: String, val expiresAt: String)

internal data class Admission(val user: UUID, val project: UUID, val expires: Instant, val joinedAt: Instant, val generation: Long)
private data class UnusedTicket(val admission: Admission, val expires: Instant)

internal data class Membership(val role: Role, val joinedAt: Instant)

internal class RealtimeSession(val admission: Admission) {
    val wake = Channel<Unit>(Channel.CONFLATED)
    val stop = CompletableDeferred<Short>()
    // Accessed with the registry lock. Each signal kind needs only its latest state.
    var invalidated = false
}

internal class Realtime(private val db: Database, val clock: Clock) {
    private val random = SecureRandom()
    private val encoding = Base64.getUrlEncoder().withoutPadding()
    private val tickets = mutableMapOf<String, UnusedTicket>()
    private val sessions = mutableSetOf<RealtimeSession>()
    private var pending = 0
    private var generation = 0L

    @Volatile
    var listening = false
        private set

    private fun hash(ticket: String): String =
        encoding.encodeToString(MessageDigest.getInstance("SHA-256").digest(ticket.toByteArray(Charsets.US_ASCII)))

    private fun prune(now: Instant) {
        tickets.values.removeIf { !it.expires.isAfter(now) }
    }

    suspend fun issue(project: UUID, auth: AuthContext): RealtimeTicket {
        val membership = try {
            members(project)[auth.userId] ?: throw projectNotFound()
        } catch (_: SQLException) {
            throw collaborationUnavailable()
        }
        return issueForMember(project, auth, membership)
    }

    @Synchronized
    private fun issueForMember(project: UUID, auth: AuthContext, membership: Membership): RealtimeTicket {
        if (!listening) throw collaborationUnavailable()
        val now = clock.instant()
        val jwtExpires = auth.jwtExpiresAtEpochSecond ?: throw UnauthorizedException("인증 만료를 확인할 수 없습니다.")
        if (jwtExpires <= now.epochSecond) throw UnauthorizedException("만료된 인증 토큰입니다.")
        val maxEnd = now.plusSeconds(300)
        val end = if (jwtExpires <= maxEnd.epochSecond) Instant.ofEpochSecond(jwtExpires) else maxEnd
        prune(now)
        if (tickets.size >= 512 || tickets.values.count { it.admission.user == auth.userId } >= 4) {
            throw RealtimeTicketLimit()
        }
        val expires = minOf(now.plusSeconds(TICKET_TTL_SECONDS), end)
        val raw = encoding.encodeToString(ByteArray(32).also(random::nextBytes))
        tickets[hash(raw)] = UnusedTicket(Admission(auth.userId, project, end, membership.joinedAt, generation), expires)
        return RealtimeTicket(raw, expires.toString())
    }

    @Synchronized
    fun consume(raw: String): Admission? {
        val now = clock.instant()
        prune(now)
        return tickets.remove(hash(raw))?.admission
    }

    @Synchronized
    fun beginAuth(): Boolean {
        if (!listening || pending >= 32) return false
        pending++
        return true
    }

    @Synchronized
    fun endAuth() {
        pending--
    }

    @Synchronized
    fun register(session: RealtimeSession): Boolean {
        if (!listening || session.admission.generation != generation || sessions.size >= 200) return false
        if (sessions.count { it.admission.user == session.admission.user } >= 4) return false
        sessions.add(session)
        signal(session.admission.project, false)
        return true
    }

    @Synchronized
    fun unregister(session: RealtimeSession) {
        if (sessions.remove(session)) signal(session.admission.project, false)
        session.wake.close()
    }

    @Synchronized
    fun takeInvalidation(session: RealtimeSession): Boolean =
        session.invalidated.also { session.invalidated = false }

    @Synchronized
    fun online(project: UUID, current: Map<UUID, Membership>): List<String> {
        val now = clock.instant()
        return sessions.asSequence().filter {
            val admission = it.admission
            admission.project == project && !it.stop.isCompleted && admission.expires.isAfter(now) &&
                current[admission.user]?.joinedAt == admission.joinedAt
        }.map { it.admission.user.toString() }.distinct().sorted().toList()
    }

    private fun signal(project: UUID, invalidate: Boolean) {
        for (session in sessions) {
            if (session.admission.project != project) continue
            if (invalidate) session.invalidated = true
            session.wake.trySend(Unit)
        }
    }

    @Synchronized
    private fun notifyProjects(projects: Set<UUID>) {
        for (project in projects) signal(project, true)
        prune(clock.instant())
    }

    @Synchronized
    private fun listenerState(connected: Boolean) {
        listening = connected
        for (session in sessions) {
            if (connected) signal(session.admission.project, true)
            else session.stop.complete(1013)
        }
        if (!connected) {
            generation++
            tickets.clear()
        }
    }

    suspend fun members(project: UUID): Map<UUID, Membership> = dbQuery(db) {
        val t = ProjectMembersTable
        t.selectAll().where { t.projectId eq project }.associate {
            it[t.userId] to Membership(Role.fromDb(it[t.role]), it[t.createdAt].toInstant())
        }
    }

    fun listen(
        scope: CoroutineScope, dbConfig: DatabaseConfig, log: Logger, heartbeatMillis: Long = 20_000,
    ) = scope.launch(Dispatchers.IO) {
        val properties = Properties().apply {
            setProperty("user", dbConfig.username)
            setProperty("password", dbConfig.password)
            setProperty("connectTimeout", "5")
            setProperty("socketTimeout", "5")
        }
        while (isActive) {
            try {
                // LISTEN is session-scoped. The independent connection stays in autocommit.
                DriverManager.getConnection(dbConfig.jdbcUrl, properties).use { connection ->
                    fun subscribe() = connection.createStatement().use { it.execute("LISTEN dyh_collaboration_v1") }
                    subscribe()
                    var lastQuery = System.nanoTime()
                    val pg = connection.unwrap(PGConnection::class.java)
                    listenerState(true)
                    while (isActive) {
                        // Supabase pooler sends ParameterStatus after 60 idle seconds. pgjdbc drops the
                        // connection when it reads that inside getNotifications, so never stay idle that long.
                        // Repeating LISTEN is a no-op and keeps notifications that arrive during the query.
                        if (System.nanoTime() - lastQuery >= heartbeatMillis * 1_000_000) {
                            subscribe()
                            lastQuery = System.nanoTime()
                        }
                        val first = pg.getNotifications(250).orEmpty()
                        if (first.isNotEmpty()) delay(250)
                        val projects = (first.asSequence() + pg.getNotifications().orEmpty().asSequence())
                            .mapNotNullTo(mutableSetOf()) { collaborationUuid(it.parameter) }
                        notifyProjects(projects)
                    }
                }
            } catch (_: SQLException) {
                log.warn("Collaboration database listener disconnected")
            } finally {
                listenerState(false)
            }
            delay(1000)
        }
    }
}
