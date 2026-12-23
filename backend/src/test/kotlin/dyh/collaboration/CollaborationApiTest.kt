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
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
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

    @Test
    fun inputValidationConflictsLimitsAndOwnerImmutability() = testApplication {
        configureApiTestApp(collaborationConfig = CollaborationConfig(keys) { _, _ -> error("Unexpected verification") })
        val owner = TestUser.create("owner")
        val (project) = client.projectWithDoc(owner)
        val (otherProject) = client.projectWithDoc(owner)
        val path = "/api/v1/projects/$project"

        // A02: 415, 413, 400 INVALID_INPUT(path) and zero side effects
        val wrongType = client.post("$path/invitations") {
            bearerAuth(TestJwt.token(owner.id))
            contentType(ContentType.Text.Plain)
            setBody("not json")
        }
        assertStandardError(wrongType.expect(HttpStatusCode.UnsupportedMediaType), "UNSUPPORTED_MEDIA_TYPE")

        val oversized = client.post("$path/invitations") {
            bearerAuth(TestJwt.token(owner.id))
            contentType(ContentType.Application.Json)
            setBody("""{"invitationId":"${UUID.randomUUID()}","email":"${"a".repeat(4200)}@example.com","role":"viewer"}""")
        }
        assertStandardError(oversized.expect(HttpStatusCode.PayloadTooLarge), "PAYLOAD_TOO_LARGE")

        val extraField = client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
            put("invitationId", UUID.randomUUID().toString())
            put("email", "ok@example.com")
            put("role", "viewer")
            put("extra", "nope")
        })
        assertEquals("extra", assertStandardError(extraField.expect(HttpStatusCode.BadRequest), "INVALID_INPUT")["detail"]?.jsonObject?.text("path"))

        val badEmail = client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
            put("invitationId", UUID.randomUUID().toString())
            put("email", "bad@@example.com")
            put("role", "viewer")
        })
        assertEquals("email", assertStandardError(badEmail.expect(HttpStatusCode.BadRequest), "INVALID_INPUT")["detail"]?.jsonObject?.text("path"))

        val ownerRole = client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
            put("invitationId", UUID.randomUUID().toString())
            put("email", "ok@example.com")
            put("role", "owner")
        })
        assertEquals("role", assertStandardError(ownerRole.expect(HttpStatusCode.BadRequest), "INVALID_INPUT")["detail"]?.jsonObject?.text("path"))

        val badId = client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
            put("invitationId", "not-a-uuid")
            put("email", "ok@example.com")
            put("role", "viewer")
        })
        assertEquals("invitationId", assertStandardError(badId.expect(HttpStatusCode.BadRequest), "INVALID_INPUT")["detail"]?.jsonObject?.text("path"))
        assertEquals(0L, Ws.count("SELECT count(*) FROM project_invitations"))

        // A05: OWNER_IMMUTABLE and MEMBER_NOT_FOUND
        val ownerMember = Ws.body(client.call(HttpMethod.Get, "$path/sharing", owner).expect(HttpStatusCode.OK))
            .getValue("members").jsonArray.single().jsonObject
        val ownerVersion = checkNotNull(ownerMember.text("version"))
        assertStandardError(
            client.call(HttpMethod.Patch, "$path/members/${owner.id}", owner, buildJsonObject {
                put("role", "viewer")
                put("expectedVersion", ownerVersion)
            }).expect(HttpStatusCode.Conflict),
            "OWNER_IMMUTABLE",
        )
        assertStandardError(
            client.call(HttpMethod.Delete, "$path/members/${owner.id}?expectedVersion=$ownerVersion", owner)
                .expect(HttpStatusCode.Conflict),
            "OWNER_IMMUTABLE",
        )
        assertStandardError(
            client.call(HttpMethod.Patch, "$path/members/${UUID.randomUUID()}", owner, buildJsonObject {
                put("role", "viewer")
                put("expectedVersion", UUID.randomUUID().toString())
            }).expect(HttpStatusCode.NotFound),
            "MEMBER_NOT_FOUND",
        )

        // A03: REQUEST_ID_CONFLICT (same project/diff input & other project), INVITE_PENDING, INVITE_CLOSED, daily limit 429
        val id1 = UUID.randomUUID()
        client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
            put("invitationId", id1.toString())
            put("email", "one@example.com")
            put("role", "viewer")
        }).expect(HttpStatusCode.Created)
        assertStandardError(
            client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
                put("invitationId", id1.toString())
                put("email", "one@example.com")
                put("role", "editor")
            }).expect(HttpStatusCode.Conflict),
            "REQUEST_ID_CONFLICT",
        )
        assertStandardError(
            client.call(HttpMethod.Post, "/api/v1/projects/$otherProject/invitations", owner, buildJsonObject {
                put("invitationId", id1.toString())
                put("email", "one@example.com")
                put("role", "viewer")
            }).expect(HttpStatusCode.Conflict),
            "REQUEST_ID_CONFLICT",
        )
        assertStandardError(
            client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
                put("invitationId", UUID.randomUUID().toString())
                put("email", "ONE@example.com")
                put("role", "editor")
            }).expect(HttpStatusCode.Conflict),
            "INVITE_PENDING",
        )
        client.call(HttpMethod.Delete, "$path/invitations/$id1", owner).expect(HttpStatusCode.NoContent)
        assertStandardError(
            client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
                put("invitationId", id1.toString())
                put("email", "one@example.com")
                put("role", "viewer")
            }).expect(HttpStatusCode.Conflict),
            "INVITE_CLOSED",
        )

        // Issue remaining 19 invitations to hit daily 20 limit across projects
        repeat(19) { idx ->
            client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
                put("invitationId", UUID.randomUUID().toString())
                put("email", "user$idx@example.com")
                put("role", "viewer")
            }).expect(HttpStatusCode.Created)
        }
        val limited = client.call(HttpMethod.Post, "/api/v1/projects/$otherProject/invitations", owner, buildJsonObject {
            put("invitationId", UUID.randomUUID().toString())
            put("email", "overlimit@example.com")
            put("role", "viewer")
        })
        assertStandardError(limited.expect(HttpStatusCode.TooManyRequests), "COLLAB_LIMIT")
        assertNotNull(limited.headers[HttpHeaders.RetryAfter]?.toLongOrNull())
    }

    @Test
    fun invitationMailWorkerRetryFailureLeaseRecoveryAndExpiry() = testApplication {
        configureApiTestApp(collaborationConfig = CollaborationConfig(keys) { _, _ -> error("Unexpected verification") })
        val owner = TestUser.create("owner")
        val (project) = client.projectWithDoc(owner)
        val path = "/api/v1/projects/$project"

        var now = TestJwt.TEST_CLOCK.instant()
        val mutableClock = object : Clock() {
            override fun getZone() = ZoneOffset.UTC
            override fun withZone(zone: java.time.ZoneId?) = this
            override fun instant(): Instant = now
        }

        // 1) RETRY 5 times -> failed
        val retryId = UUID.randomUUID()
        client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
            put("invitationId", retryId.toString())
            put("email", "retry@example.com")
            put("role", "viewer")
        }).expect(HttpStatusCode.Created)
        var attempts = 0
        val retryWorker = InvitationMailWorker(
            TestDb.database, keys, "https://app.example.com",
            object : InvitationMailSender {
                override val idempotencyWindow = Duration.ofHours(24)
                override suspend fun send(mail: InvitationMail): InvitationMailResult {
                    assertEquals(retryId, mail.invitationId)
                    attempts++
                    return InvitationMailResult.RETRY
                }
            },
            mutableClock,
        )
        val stepSeconds = listOf(0L, 11L, 61L, 301L, 1801L)
        for ((idx, advance) in stepSeconds.withIndex()) {
            now = now.plusSeconds(advance)
            retryWorker.runBatch()
            assertEquals(idx + 1, attempts)
            val expectedStatus = if (idx < 4) "queued" else "failed"
            assertEquals(
                1L,
                Ws.count("SELECT count(*) FROM project_invitation_mail WHERE invitation_id='$retryId' AND status='$expectedStatus' AND attempt_count=${idx + 1}"),
            )
        }

        // 2) Expired lease recovery -> reclaimed and sent
        val recoverId = UUID.randomUUID()
        client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
            put("invitationId", recoverId.toString())
            put("email", "recover@example.com")
            put("role", "viewer")
        }).expect(HttpStatusCode.Created)
        DriverManager.getConnection(TestDb.config.jdbcUrl, TestDb.config.username, TestDb.config.password).use { conn ->
            conn.schema = "dyh"
            conn.prepareStatement(
                "UPDATE project_invitation_mail SET status='sending', attempt_count=1, lease_id=?, lease_until=?, first_attempt_at=? WHERE invitation_id=?",
            ).use { stmt ->
                stmt.setObject(1, UUID.randomUUID())
                stmt.setObject(2, java.time.OffsetDateTime.ofInstant(now.minusSeconds(1), ZoneOffset.UTC))
                stmt.setObject(3, java.time.OffsetDateTime.ofInstant(now.minusSeconds(31), ZoneOffset.UTC))
                stmt.setObject(4, recoverId)
                assertEquals(1, stmt.executeUpdate())
            }
        }
        val sentIds = mutableListOf<UUID>()
        val okWorker = InvitationMailWorker(
            TestDb.database, keys, "https://app.example.com",
            object : InvitationMailSender {
                override val idempotencyWindow = Duration.ofHours(24)
                override suspend fun send(mail: InvitationMail): InvitationMailResult {
                    sentIds.add(mail.invitationId)
                    return InvitationMailResult.SENT
                }
            },
            mutableClock,
        )
        okWorker.runBatch()
        assertEquals(listOf(recoverId), sentIds)
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_invitation_mail WHERE invitation_id='$recoverId' AND status='sent' AND attempt_count=2"))

        // 3) Expired invitation -> cancelled without sending
        val expiredId = UUID.randomUUID()
        client.call(HttpMethod.Post, "$path/invitations", owner, buildJsonObject {
            put("invitationId", expiredId.toString())
            put("email", "expired@example.com")
            put("role", "viewer")
        }).expect(HttpStatusCode.Created)
        now = now.plus(Duration.ofDays(8))
        okWorker.runBatch()
        assertEquals(listOf(recoverId), sentIds)
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_invitation_mail WHERE invitation_id='$expiredId' AND status='cancelled'"))
        now = now.plus(Duration.ofDays(30))
        okWorker.runBatch()
        assertEquals(0L, Ws.count("SELECT count(*) FROM project_invitations WHERE id='$expiredId'"))
        assertEquals(0L, Ws.count("SELECT count(*) FROM project_invitation_mail WHERE invitation_id='$expiredId'"))
        assertEquals(listOf(recoverId), sentIds)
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
