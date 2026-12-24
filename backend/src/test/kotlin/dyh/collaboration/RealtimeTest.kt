package dyh.collaboration

import dyh.support.TEST_ORIGIN
import dyh.support.TestDb
import dyh.support.TestMember
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.projectWithDoc
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import io.ktor.client.*
import io.ktor.client.plugins.websocket.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import io.ktor.websocket.*
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import org.postgresql.PGConnection
import org.slf4j.LoggerFactory
import java.sql.DriverManager
import java.time.Clock
import java.util.UUID
import kotlin.test.*

class RealtimeTest {
    private val config = CollaborationConfig(InvitationKeys("test", mapOf("test" to ByteArray(32)))) { _, _ ->
        error("Realtime must not call the email verifier")
    }

    @BeforeEach
    fun clean() = TestDb.reset()

    @Test
    fun ticketConsumedOnceAndMembershipRecheckedBeforeReady() = testApplication {
        configureApiTestApp(collaborationConfig = config)
        val owner = TestUser.create("owner")
        val editor = TestUser.create("editor")
        val project = client.projectWithDoc(owner).pid
        TestMember.insert(project, editor.id, "editor")
        val ws = createClient { install(WebSockets) }
        val ownerTicket = client.obtainTicket(project, owner)

        val wrongOrigin = client.get(REALTIME_PATH) {
            header(HttpHeaders.Origin, "http://untrusted.example")
            header(HttpHeaders.SecWebSocketProtocol, REALTIME_PROTOCOL)
        }
        assertEquals(HttpStatusCode.Forbidden, wrongOrigin.status)
        assertStandardError(wrongOrigin.bodyAsText(), "ORIGIN_FORBIDDEN")
        val noProtocol = client.get(REALTIME_PATH) {
            header(HttpHeaders.Origin, TEST_ORIGIN)
        }
        assertEquals(HttpStatusCode.BadRequest, noProtocol.status)
        assertEquals("subprotocol", assertStandardError(noProtocol.bodyAsText(), "INVALID_INPUT")["detail"]?.jsonObject?.text("path"))

        val codes = coroutineScope {
            val contenders = List(2) {
                async {
                    ws.connect().useSocket { socket ->
                        socket.auth(ownerTicket)
                        val first = withTimeout(5000) { socket.incoming.receiveCatching().getOrNull() }
                        if (first == null) {
                            withTimeout(5000) { socket.closeReason.await()?.code?.toInt() }
                        } else {
                            assertEquals(setOf("type", "projectId", "role", "expiresAt"), decode(first).keys)
                            assertEquals("ready", decode(first).text("type"))
                            assertEquals(project.toString(), decode(first).text("projectId"))
                            assertEquals("owner", decode(first).text("role"))
                            101
                        }
                    }
                }
            }
            contenders.map { it.await() }
        }
        assertEquals(setOf(101, 1008), codes.toSet())

        repeat(4) { client.obtainTicket(project, owner) }
        val limited = client.call(HttpMethod.Post, ticketPath(project), owner)
        assertEquals(HttpStatusCode.TooManyRequests, limited.status)
        assertEquals("30", limited.headers[HttpHeaders.RetryAfter])
        assertStandardError(limited.bodyAsText(), "COLLAB_LIMIT")

        val editorTicket = client.obtainTicket(project, editor)
        dbConnection().use { connection ->
            connection.createStatement().use {
                it.executeUpdate("DELETE FROM project_members WHERE project_id='$project' AND user_id='${editor.id}'")
            }
        }
        ws.connect().useSocket { socket ->
            socket.auth(editorTicket)
            assertNull(withTimeout(5000) { socket.incoming.receiveCatching().getOrNull() })
            assertEquals(4404, withTimeout(5000) { socket.closeReason.await()?.code?.toInt() })
        }
        val denied = client.call(HttpMethod.Post, ticketPath(project), editor)
        assertEquals(HttpStatusCode.NotFound, denied.status)
        assertStandardError(denied.bodyAsText(), "NOT_FOUND")
    }

    @Test
    fun databaseSignalRequiresRealRevisionCommitAndListenerLossRequiresFreshTicket() = testApplication {
        configureApiTestApp(collaborationConfig = config)
        val owner = TestUser.create("owner")
        val project = client.projectWithDoc(owner).pid
        val other = client.projectWithDoc(owner).pid
        val ws = createClient { install(WebSockets) }
        val ticket = client.obtainTicket(project, owner)
        val ticketBeforeDisconnect = client.obtainTicket(project, owner)
        ws.connect().useSocket { socket ->
            socket.auth(ticket)
            assertEquals("ready", socket.next().text("type"))
            assertEquals(listOf(owner.id.toString()), socket.next().getValue("onlineUserIds").jsonArray.map { it.jsonPrimitive.content })
            dbConnection().use { probe ->
                val pg = probe.unwrap(PGConnection::class.java)
                probe.createStatement().use { it.execute("LISTEN dyh_collaboration_v1") }

                dbConnection().use { writer ->
                    writer.autoCommit = false
                    writer.createStatement().use { stmt ->
                        stmt.executeUpdate("UPDATE frames SET revision=revision+1 WHERE project_id='$project'")
                        writer.rollback()
                        stmt.executeUpdate("UPDATE frames SET revision=revision WHERE project_id='$project'")
                        // One positive signal in the same connection is the barrier for the earlier negative cases.
                        stmt.executeUpdate("UPDATE frames SET revision=revision+1 WHERE project_id='$other'")
                        writer.commit()
                    }
                }
                assertEquals(listOf(other.toString()), pg.getNotifications(5000).orEmpty().map { it.parameter })
                dbConnection().use { writer ->
                    writer.createStatement().use {
                        assertEquals(1, it.executeUpdate("UPDATE frames SET revision=revision+1 WHERE project_id='$project'"))
                    }
                }
                assertEquals(listOf(project.toString()), pg.getNotifications(5000).orEmpty().map { it.parameter })
                assertEquals(buildJsonObject {
                    put("type", "invalidate")
                    put("projectId", project.toString())
                }, socket.next())
                dbConnection().use { admin ->
                    admin.createStatement().use { stmt ->
                        stmt.executeQuery("""
                            SELECT pg_terminate_backend(pid) FROM pg_stat_activity
                            WHERE datname=current_database()
                              AND pid<>${pg.backendPID} AND query='LISTEN dyh_collaboration_v1'
                        """.trimIndent()).use { rows ->
                            assertTrue(rows.next())
                            assertTrue(rows.getBoolean(1))
                            assertFalse(rows.next())
                        }
                    }
                }
                assertNull(withTimeout(5000) { socket.incoming.receiveCatching().getOrNull() })
                assertEquals(1013, withTimeout(5000) { socket.closeReason.await()?.code?.toInt() })
            }
        }
        val freshTicket = client.obtainTicket(project, owner)
        ws.connect().useSocket { socket ->
            socket.auth(ticketBeforeDisconnect)
            assertNull(withTimeout(5000) { socket.incoming.receiveCatching().getOrNull() })
            assertEquals(1008, withTimeout(5000) { socket.closeReason.await()?.code?.toInt() })
        }
        ws.connect().useSocket { socket ->
            socket.auth(freshTicket)
            assertEquals("ready", socket.next().text("type"))
        }
    }

    @Test
    fun listenerQueriesPeriodicallySoPoolerNeverSeesIdleConnection() = runBlocking {
        val job = Realtime(TestDb.database, Clock.systemUTC())
            .listen(this, TestDb.config, LoggerFactory.getLogger("test"), heartbeatMillis = 100)
        try {
            dbConnection().use { admin ->
                fun listeners() = admin.createStatement().use { stmt ->
                    stmt.executeQuery("""
                        SELECT pid, query_start::text FROM pg_stat_activity
                        WHERE datname=current_database() AND query='LISTEN dyh_collaboration_v1'
                    """.trimIndent()).use { rows -> buildMap { while (rows.next()) put(rows.getInt(1), rows.getString(2)) } }
                }
                withTimeout(8000) {
                    while (listeners().isEmpty()) delay(20)
                    val first = listeners()
                    // Same backend, newer query: the connection survived and was used again.
                    while (listeners().none { (pid, start) -> pid in first && first[pid] != start }) delay(50)
                }
            }
        } finally {
            job.cancelAndJoin()
        }
    }

    @Test
    fun protocolErrorsRejectBinaryMalformedAndUnexpectedFrames() = testApplication {
        configureApiTestApp(collaborationConfig = config)
        val owner = TestUser.create("owner")
        val project = client.projectWithDoc(owner).pid
        val ws = createClient { install(WebSockets) }
        // Wait for listener readiness
        val validTicket = client.obtainTicket(project, owner)

        // Binary frame before auth -> 1003
        ws.connect().useSocket { socket ->
            socket.send(Frame.Binary(true, byteArrayOf(1, 2, 3)))
            assertNull(withTimeout(5000) { socket.incoming.receiveCatching().getOrNull() })
            assertEquals(1003, withTimeout(5000) { socket.closeReason.await()?.code?.toInt() })
        }

        // Malformed auth JSON -> 1008
        ws.connect().useSocket { socket ->
            socket.send(Frame.Text("""{"type":"auth","ticket":"bad","extra":1}"""))
            assertNull(withTimeout(5000) { socket.incoming.receiveCatching().getOrNull() })
            assertEquals(1008, withTimeout(5000) { socket.closeReason.await()?.code?.toInt() })
        }

        // Unexpected client message after ready -> 1008
        ws.connect().useSocket { socket ->
            socket.auth(validTicket)
            assertEquals("ready", socket.next().text("type"))
            socket.send(Frame.Text("""{"type":"auth","ticket":"$validTicket"}"""))
            while (withTimeout(5000) { socket.incoming.receiveCatching().getOrNull() } != null) {
                // drain initial presence if queued before close
            }
            assertEquals(1008, withTimeout(5000) { socket.closeReason.await()?.code?.toInt() })
        }
    }

    private fun dbConnection() = TestDb.config.let {
        DriverManager.getConnection(it.jdbcUrl, it.username, it.password).apply { schema = "dyh" }
    }

    private fun ticketPath(project: UUID) = "/api/v1/projects/$project/realtime-ticket"

    private suspend fun HttpClient.obtainTicket(project: UUID, user: TestUser): String = withTimeout(8000) {
        var response = call(HttpMethod.Post, ticketPath(project), user)
        while (response.status == HttpStatusCode.ServiceUnavailable) {
            delay(20)
            response = call(HttpMethod.Post, ticketPath(project), user)
        }
        assertEquals(HttpStatusCode.Created, response.status, response.bodyAsText())
        assertEquals("no-store", response.headers[HttpHeaders.CacheControl])
        val body = Ws.body(response.bodyAsText())
        assertEquals(setOf("ticket", "expiresAt"), body.keys)
        assertNotNull(body.text("ticket"))
    }

    private suspend fun HttpClient.connect() = webSocketSession {
        url("ws://localhost$REALTIME_PATH")
        header(HttpHeaders.Origin, TEST_ORIGIN)
        header(HttpHeaders.SecWebSocketProtocol, REALTIME_PROTOCOL)
    }

    private suspend fun <T> DefaultClientWebSocketSession.useSocket(block: suspend (DefaultClientWebSocketSession) -> T): T {
        try {
            return block(this)
        } finally {
            close()
        }
    }

    private suspend fun DefaultClientWebSocketSession.auth(ticket: String) {
        send(Frame.Text(buildJsonObject { put("type", "auth"); put("ticket", ticket) }.toString()))
    }

    private fun decode(frame: Frame): JsonObject = Ws.body(assertIs<Frame.Text>(frame).readText())
    private suspend fun DefaultClientWebSocketSession.next() = withTimeout(5000) { decode(incoming.receive()) }
}
