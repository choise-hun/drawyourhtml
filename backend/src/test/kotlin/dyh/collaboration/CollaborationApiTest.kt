package dyh.collaboration

import dyh.support.TestDb
import dyh.support.TestJwt
import dyh.support.TestMember
import dyh.support.TestPat
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.projectWithDoc
import dyh.support.Ws.putAsset
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import java.sql.DriverManager
import java.time.Duration
import java.util.UUID
import org.junit.jupiter.api.BeforeEach
import kotlin.test.*

class CollaborationApiTest {
    private val keys = InvitationKeys("test", mapOf("test" to ByteArray(32) { it.toByte() }))

    @BeforeEach
    fun clean() = TestDb.reset()

    @Test
    fun permissionIsolationAndAssetWriteAfterDowngrade() = testApplication {
        configureApiTestApp(collaborationConfig = CollaborationConfig(keys) { _, _ -> error("Unexpected verification") })
        val owner = TestUser.create("owner")
        val outsider = TestUser.create("outsider")
        val editor = TestUser.create("editor")
        val setup = client.projectWithDoc(owner)
        val project = setup.pid
        val path = "/api/v1/projects/$project"
        TestMember.insert(project, editor.id, "editor")
        val request = invitation(UUID.randomUUID())
        client.call(HttpMethod.Post, "$path/invitations", owner, request).expect(HttpStatusCode.Created)

        val denied = client.call(HttpMethod.Post, "$path/invitations", outsider, JsonObject(emptyMap()))
        val body = denied.expect(HttpStatusCode.NotFound)
        assertStandardError(body, "NOT_FOUND")
        for (id in listOf("bad-id", UUID.randomUUID().toString())) {
            assertEquals(body, client.call(HttpMethod.Get, "/api/v1/projects/$id/sharing", outsider).expect(HttpStatusCode.NotFound))
        }
        client.call(HttpMethod.Get, "$path/sharing", null).expect(HttpStatusCode.Unauthorized)
        client.get("$path/sharing") { bearerAuth(TestPat.insert(owner.id)) }.expect(HttpStatusCode.Unauthorized)
        val forbidden = client.call(HttpMethod.Post, "$path/invitations", editor, JsonObject(emptyMap()))
        assertStandardError(forbidden.expect(HttpStatusCode.Forbidden), "OWNER_ONLY")
        val sharing = Ws.body(client.call(HttpMethod.Get, "$path/sharing", editor).expect(HttpStatusCode.OK))
        assertEquals(JsonArray(emptyList()), sharing.getValue("invites"))
        val members = sharing.getValue("members").jsonArray
        assertEquals(owner.id.toString(), members.first().jsonObject.text("userId"))
        assertTrue(members.all { it.jsonObject.keys == setOf("userId", "displayName", "role", "version") })

        val before = Ws.snapshot(project)
        val rejected = coroutineScope {
            val config = TestDb.config
            DriverManager.getConnection(config.jdbcUrl, config.username, config.password).use { gate ->
                gate.schema = "dyh"
                gate.autoCommit = false
                gate.createStatement().use { stmt ->
                    stmt.execute("SELECT id FROM projects WHERE id='$project' FOR NO KEY UPDATE")
                    stmt.execute("UPDATE project_members SET role='viewer', version=gen_random_uuid() WHERE project_id='$project' AND user_id='${editor.id}'")
                }
                val holder = gate.unwrap(org.postgresql.PGConnection::class.java).backendPID
                val upload = async { client.putAsset(editor, project, Ws.png("denied")) }
                withTimeout(5000) {
                    while (!upload.isCompleted &&
                        Ws.count("SELECT count(*) FROM pg_stat_activity WHERE $holder=ANY(pg_blocking_pids(pid)) AND query ILIKE '%projects%FOR NO KEY UPDATE%'") == 0L
                    ) {
                        delay(20)
                    }
                }
                gate.commit()
                upload
            }.await()
        }
        assertStandardError(rejected.expect(HttpStatusCode.Forbidden), "READ_ONLY")
        assertEquals(before, Ws.snapshot(project))
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_invitations"))
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_invitation_mail"))
    }

    @Test
    fun invitationAcceptanceRevocationAndStaleMembershipVersion() = testApplication {
        val verified = CompletableDeferred<Unit>()
        val resume = CompletableDeferred<Unit>()
        val recipient = TestUser(UUID.randomUUID(), "recipient")
        val imitator = TestUser.create("imitator")
        var blockLookup = true
        configureApiTestApp(collaborationConfig = CollaborationConfig(keys) { user, authorization ->
            assertTrue(authorization.startsWith("Bearer "))
            when (user) {
                recipient.id -> {
                    if (blockLookup) {
                        verified.complete(Unit)
                        resume.await()
                    }
                    "a.b+alias@example.com"
                }
                else -> "other@example.com"
            }
        })
        val owner = TestUser.create("owner")
        val (project) = client.projectWithDoc(owner)
        val path = "/api/v1/projects/$project"
        suspend fun issue(id: UUID, status: HttpStatusCode) =
            client.call(HttpMethod.Post, "$path/invitations", owner, invitation(id)).expect(status)
        suspend fun accept(token: String, user: TestUser = recipient) = client.call(
            HttpMethod.Post, "/api/v1/invitations/accept", user, buildJsonObject { put("token", token) },
        )
        suspend fun member(): JsonObject {
            val response = client.call(HttpMethod.Get, "$path/sharing", owner).expect(HttpStatusCode.OK)
            return Ws.body(response).getValue("members").jsonArray.map { it.jsonObject }
                .single { it.text("userId") == recipient.id.toString() }
        }

        val first = UUID.randomUUID()
        val created = issue(first, HttpStatusCode.Created)
        assertEquals("a.b+alias@example.com", Ws.body(created).getValue("invite").jsonObject.text("email"))
        assertEquals(created, issue(first, HttpStatusCode.OK))
        assertEquals(0L, Ws.count("SELECT count(*) FROM users WHERE id='${recipient.id}'"))
        val sent = mutableListOf<InvitationMail>()
        val sender = object : InvitationMailSender {
            override val idempotencyWindow = Duration.ofHours(24)
            override suspend fun send(mail: InvitationMail): InvitationMailResult {
                sent.add(mail)
                return InvitationMailResult.SENT
            }
        }
        val worker = InvitationMailWorker(TestDb.database, keys, "https://app.example.com", sender, TestJwt.TEST_CLOCK)
        worker.runBatch()
        worker.runBatch()
        val mail = sent.single()
        assertEquals(first, mail.invitationId)
        assertEquals("a.b+alias@example.com", mail.email)
        assertTrue(mail.link.startsWith("https://app.example.com/#invite="))
        val token = mail.link.substringAfter("#invite=")
        val wrongAddress = accept(token, imitator).expect(HttpStatusCode.NotFound)
        assertStandardError(wrongAddress, "INVITE_NOT_FOUND")

        coroutineScope {
            val accepting = async { accept(token) }
            withTimeout(5000) { verified.await() }
            client.call(HttpMethod.Delete, "$path/invitations/$first", owner).expect(HttpStatusCode.NoContent)
            resume.complete(Unit)
            assertEquals(wrongAddress, accepting.await().expect(HttpStatusCode.NotFound))
        }
        assertEquals(0L, Ws.count("SELECT count(*) FROM project_members WHERE user_id='${recipient.id}'"))
        assertEquals(0L, Ws.count("SELECT count(*) FROM users WHERE id='${recipient.id}'"))
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_invitations WHERE id='$first' AND revoked_at IS NOT NULL AND accepted_at IS NULL"))
        blockLookup = false

        val second = UUID.randomUUID()
        issue(second, HttpStatusCode.Created)
        val nextToken = checkNotNull(keys.token(second, keys.currentId))
        val accepted = accept(nextToken).expect(HttpStatusCode.OK)
        assertEquals("editor", Ws.body(accepted).text("role"))
        assertEquals(accepted, accept(nextToken).expect(HttpStatusCode.OK))
        val revokeAccepted = client.call(HttpMethod.Delete, "$path/invitations/$second", owner)
        assertStandardError(revokeAccepted.expect(HttpStatusCode.Conflict), "INVITE_ACCEPTED")
        val oldVersion = checkNotNull(member().text("version"))
        val roleChange = client.call(HttpMethod.Patch, "$path/members/${recipient.id}", owner, buildJsonObject {
            put("role", "viewer")
            put("expectedVersion", oldVersion)
        })
        assertEquals("viewer", Ws.body(roleChange.expect(HttpStatusCode.OK)).getValue("member").jsonObject.text("role"))
        assertStandardError(
            client.call(HttpMethod.Delete, "$path/members/${recipient.id}?expectedVersion=$oldVersion", owner)
                .expect(HttpStatusCode.Conflict),
            "ROLE_CHANGED",
        )
        assertEquals("viewer", Ws.body(accept(nextToken).expect(HttpStatusCode.OK)).text("role"))
        val version = checkNotNull(member().text("version"))
        val removal = "$path/members/${recipient.id}?expectedVersion=$version"
        client.call(HttpMethod.Delete, removal, owner).expect(HttpStatusCode.NoContent)
        client.call(HttpMethod.Delete, removal, owner).expect(HttpStatusCode.NoContent)
        assertEquals(wrongAddress, accept(nextToken).expect(HttpStatusCode.NotFound))
        assertEquals(0L, Ws.count("SELECT count(*) FROM project_members WHERE user_id='${recipient.id}'"))
        worker.runBatch()
        assertEquals(listOf(first), sent.map { it.invitationId })
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_invitation_mail WHERE invitation_id='$second' AND status='cancelled'"))
    }

    private fun invitation(id: UUID) = buildJsonObject {
        put("invitationId", id.toString())
        put("email", " A.B+Alias@Example.COM ")
        put("role", "editor")
    }

    private suspend fun HttpResponse.expect(expected: HttpStatusCode): String {
        val body = bodyAsText()
        assertEquals(expected, status, body)
        assertEquals(listOf("no-store"), headers.getAll(HttpHeaders.CacheControl), body)
        return body
    }
}
