package dyh.mcp.publish

import dyh.db.first

import dyh.api.ApiException
import dyh.api.Conflict
import dyh.api.ServiceUnavailableException
import dyh.mcp.TokenService
import dyh.support.TestDb
import dyh.support.TestUser
import dyh.support.Ws
import dyh.workspace.*
import java.util.Base64
import java.util.UUID
import kotlin.test.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.transactions.transaction
import org.junit.jupiter.api.BeforeEach

class PublishQueueTest {
    private val db
        get() = TestDb.database

    private val ws by lazy { WorkspaceService(db) }
    private val queue
        get() = PublishQueue(db, ws, "https://test.invalid")

    private val tokens by lazy { TokenService(db) }
    private lateinit var user: UUID
    private lateinit var token: UUID

    @BeforeEach
    fun setup() = runBlocking {
        TestDb.reset()
        user = TestUser.create("publisher").id
        val ticket = tokens.issueNewProjectTicket(user, "첫 시안")
        token = UUID.fromString(tokens.redeemProject(ticket.ticket, "SDK").token.id)
    }

    private suspend fun call(tool: String, args: JsonObject) = queue.call(user, token, tool, args)

    private fun input(key: String, id: UUID = UUID.randomUUID()) = buildJsonObject {
        put("operationId", id.toString())
        put("intent", "create")
        put("html", "<p>hello</p>")
        put("fileKey", key)
        put("title", key)
    }

    private fun id(args: JsonObject) = JsonObject(args.filterKeys { it == "operationId" })

    private suspend fun submit(key: String): Lease {
        call("publish_design", input(key))
        return assertNotNull(queue.acquire())
    }

    private fun prepared(lease: Lease): RenderOutput {
        val bytes = Ws.png("shared")
        val hash = AssetService.sha256Hex(bytes)
        val raw = buildJsonObject {
            put("kind", "single")
            put("specVersion", JsonNull)
            putJsonArray("variants") {}
            putJsonArray("warnings") {}
            putJsonArray("assets") {
                addJsonObject {
                    put("sha256", hash)
                    put("mime", "image/png")
                    put("data", Base64.getEncoder().encodeToString(bytes))
                }
            }
            putJsonArray("frames") {
                addJsonObject {
                    put("variantId", "single")
                    put("stateId", "default")
                    put("kind", "screen")
                    put("label", "")
                    put("baseStateId", JsonNull)
                    putJsonArray("actions") {}
                    put("content", Ws.content(hash))
                }
            }
        }
        return RenderOutput(raw, UUID.randomUUID(), lease.payload)
    }

    private suspend fun commit(job: Lease) = PublishWriter(db, ws, queue).commit(job, prepared(job))

    private fun count(table: String) = Ws.count("SELECT count(*) FROM $table")

    private fun sql(query: String) =
        transaction(db) {
            exec(query)
            Unit
        }

    @Test
    fun `a requested spec cannot provision a project from a single render`() = runBlocking {
        val expected = "expectedKind" to JsonPrimitive("spec")
        val request = JsonObject(input("comparison") + expected)
        assertEquals("queued", Fields.str(call("publish_design", request), "status"))
        val job = assertNotNull(queue.acquire())
        assertEquals("spec", Fields.str(job.payload, "expectedKind"))

        val error = assertFailsWith<ApiException> { commit(job) }
        queue.fail(job, error)
        val status = call("get_publish_status", id(request))
        val failure = status.getValue("error").jsonObject
        assertEquals("failed", Fields.str(status, "status"))
        assertEquals("INVALID_INPUT", Fields.str(failure, "code"))
        assertEquals("html", Fields.str(failure.getValue("detail").jsonObject, "path"))
        assertEquals(JsonNull, status["openUrl"])
        assertEquals(0L, count("projects"))
        assertEquals(0L, count("documents"))
        assertEquals(0L, count("project_assets"))
        assertEquals(status, call("publish_design", request))

        val corrected = JsonObject(input("comparison") + ("expectedKind" to JsonPrimitive("single")))
        call("publish_design", corrected)
        commit(assertNotNull(queue.acquire()))
        assertEquals("succeeded", Fields.str(call("get_publish_status", id(corrected)), "status"))
        assertEquals(1L, count("documents"))
    }

    @Test
    fun `P2 concurrent first commits replay limits and single binding`() = runBlocking {
        val a = input("a")
        val b = input("b")
        coroutineScope { (1..6).map { async { call("publish_design", a) } }.awaitAll() }
        assertEquals(1L, count("agent_publish_jobs"))
        val defaults =
            JsonObject(a.toList().reversed().toMap() + ("viewportWidth" to JsonPrimitive(1440)))
        assertEquals("queued", Fields.str(call("publish_design", defaults), "status"))
        call("publish_design", b)
        assertEquals(
            "RATE_LIMITED",
            assertFailsWith<ApiException> { call("publish_design", input("c")) }.code,
        )
        val jobs = listOf(assertNotNull(queue.acquire()), assertNotNull(queue.acquire()))
        val start = CompletableDeferred<Unit>()
        coroutineScope {
            val writers =
                jobs.map {
                    async(Dispatchers.Default) {
                        start.await()
                        commit(it)
                    }
                }
            start.complete(Unit)
            writers.awaitAll()
        }
        assertEquals(1L, count("projects"))
        assertEquals(2L, count("documents"))
        assertEquals(1L, count("project_assets"))
        val succeeded = call("get_publish_status", id(a))
        assertEquals("succeeded", Fields.str(succeeded, "status"))
        assertEquals(succeeded, call("cancel_publish", id(a)))
        assertEquals(succeeded, call("publish_design", a))
        val conflict = JsonObject(a + ("title" to JsonPrimitive("변경")))
        assertEquals(
            "OPERATION_CONFLICT",
            assertFailsWith<Conflict> { call("publish_design", conflict) }.code,
        )
        val duplicate = submit("a")
        val error = assertFailsWith<Conflict> { commit(duplicate) }
        assertEquals("FILE_KEY_EXISTS", error.code)
        queue.fail(duplicate, error)
        assertEquals(0L, count("agent_publish_assets"))
        assertEquals(1L, count("project_assets"))
        assertEquals(
            0L,
            Ws.count("SELECT count(*) FROM agent_publish_jobs WHERE payload IS NOT NULL"),
        )
    }

    @Test
    fun `P2 stale generations cancelled attempts expiry and restart`() = runBlocking {
        val old = submit("old")
        fun expire() =
            sql(
                "UPDATE agent_publish_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE state='rendering'"
            )
        expire()
        val next = assertNotNull(queue.acquire())
        assertEquals(old.operation, next.operation)
        assertEquals(2, next.attempt)
        assertFailsWith<LostLease> { commit(old) }
        expire()
        assertNull(queue.acquire())
        val failure = call("get_publish_status", id(old.payload))
        assertEquals("RENDER_UNAVAILABLE", Fields.str(failure.getValue("error").jsonObject, "code"))
        assertFailsWith<LostLease> { commit(next) }
        val cancelled = submit("cancel")
        assertEquals(
            "cancelled",
            Fields.str(call("cancel_publish", id(cancelled.payload)), "status"),
        )
        assertFailsWith<LostLease> { commit(cancelled) }
        val queued = input("queued")
        call("publish_design", queued)
        call("cancel_publish", id(queued))
        assertNull(queue.acquire())
        sql("UPDATE agent_publish_jobs SET terminal_at=clock_timestamp()-interval '7 days'")
        queue.acquire()
        for (tool in listOf("publish_design", "cancel_publish", "get_publish_status")) {
            assertEquals(
                "OPERATION_RESULT_EXPIRED",
                assertFailsWith<Conflict> {
                        call(tool, if (tool == "publish_design") queued else id(queued))
                    }
                    .code,
            )
        }
        assertEquals(3L, count("agent_publish_jobs"))
        assertEquals(
            0L,
            Ws.count(
                "SELECT count(*) FROM agent_publish_jobs WHERE result IS NOT NULL OR payload IS NOT NULL"
            ),
        )
        assertEquals(0L, count("projects"))
        assertEquals(0L, count("agent_publish_assets"))
    }

    @Test
    fun `P2 forced frame insertion failure rolls back first binding and preserves existing shared bytes`() =
        runBlocking {
            val other = TestUser.create("other").id
            val pid = UUID.randomUUID()
            ws.createProject(other, ProjectCreateRequest(pid, "기존"))
            val bytes = Ws.png("shared")
            val hash = AssetService.sha256Hex(bytes)
            AssetService(db).put(other, pid, hash, "image/png", bytes)
            val job = submit("rollback")
            sql(
                """CREATE FUNCTION fail_publish_frame() RETURNS trigger LANGUAGE plpgsql AS
            'BEGIN RAISE EXCEPTION ''fixture failure''; END'"""
            )
            try {
                sql(
                    "CREATE TRIGGER fail_publish BEFORE INSERT ON frames FOR EACH ROW EXECUTE FUNCTION fail_publish_frame()"
                )
                assertFailsWith<java.sql.SQLException> { commit(job) }
                queue.fail(job, ServiceUnavailableException(code = "RENDER_UNAVAILABLE"))
            } finally {
                sql("DROP FUNCTION fail_publish_frame() CASCADE")
            }
            assertEquals(1L, count("projects"))
            assertEquals(0L, count("documents"))
            assertEquals(0L, count("frames"))
            assertEquals(0L, count("agent_publish_assets"))
            assertEquals(1L, count("project_assets"))
            assertContentEquals(bytes, AssetService(db).get(other, pid, hash).second)
            assertEquals("unprovisioned", ws.projectConnectionContext(user, token).state)
        }

    @Test
    fun `P2 permission loss deletion and revocation before commit`() = runBlocking {
        val first = submit("first")
        commit(first)
        val pid = assertNotNull(ws.projectConnectionContext(user, token).projectId)
        val denied = submit("denied")
        sql("UPDATE project_members SET role='viewer' WHERE project_id='$pid' AND user_id='$user'")
        val readOnly = assertFailsWith<ApiException> { commit(denied) }
        assertEquals("READ_ONLY", readOnly.code)
        queue.fail(denied, readOnly)
        assertEquals("failed", Fields.str(call("get_publish_status", id(denied.payload)), "status"))
        sql("UPDATE project_members SET role='owner' WHERE project_id='$pid' AND user_id='$user'")
        val deleted = submit("deleted")
        ws.deleteProject(user, pid)
        val missing = assertFailsWith<ApiException> { commit(deleted) }
        assertEquals("NOT_FOUND", missing.code)
        queue.fail(deleted, missing)
        assertEquals("unavailable", ws.projectConnectionContext(user, token).state)
        val ticket = tokens.issueNewProjectTicket(user, "다른 준비 연결")
        token = UUID.fromString(tokens.redeemProject(ticket.ticket, "SDK").token.id)
        val revoked = submit("revoked")
        tokens.revoke(user, token)
        val unauthorized = assertFailsWith<ApiException> { commit(revoked) }
        assertEquals("UNAUTHORIZED", unauthorized.code)
        queue.fail(revoked, unauthorized)
        assertEquals(0L, count("projects"))
        assertEquals(0L, count("agent_publish_assets"))
    }

    @Test
    fun `P2 final commit serializes both orders against cancellation revocation deletion and downgrade`() =
        runBlocking {
            val config = TestDb.config
            suspend fun waitForDatabaseLock(fragment: String) =
                withTimeout(8000) {
                    while (
                        Ws.count(
                            """SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
                AND wait_event_type='Lock' AND cardinality(pg_blocking_pids(pid))>0 AND query ILIKE '%$fragment%'"""
                        ) == 0L
                    ) delay(10)
                }
            for (commitFirst in listOf(false, true)) for (action in
                listOf("cancel", "revoke", "delete", "demote")) {
                setup()
                commit(submit("base"))
                val pid = assertNotNull(ws.projectConnectionContext(user, token).projectId)
                val job = submit("race")
                val gateKey = 92002
                java.sql.DriverManager.getConnection(
                        config.jdbcUrl,
                        config.username,
                        config.password,
                    )
                    .use { gate ->
                        gate.autoCommit = false
                        gate.createStatement().use { stmt ->
                            if (commitFirst) {
                                sql(
                                    """CREATE FUNCTION gate_publish() RETURNS trigger LANGUAGE plpgsql AS
                            'BEGIN PERFORM pg_advisory_xact_lock($gateKey); RETURN NEW; END'"""
                                )
                                sql(
                                    "CREATE TRIGGER gate_frame AFTER INSERT ON frames FOR EACH ROW EXECUTE FUNCTION gate_publish()"
                                )
                                stmt.execute("SELECT pg_advisory_xact_lock($gateKey)")
                            } else
                                stmt.execute(
                                    "SELECT id FROM dyh.projects WHERE id='$pid' FOR UPDATE"
                                )
                            try {
                                coroutineScope {
                                    val write =
                                        async(Dispatchers.IO) {
                                            try {
                                                commit(job)
                                                "succeeded"
                                            } catch (_: LostLease) {
                                                "cancelled"
                                            } catch (e: ApiException) {
                                                queue.fail(job, e)
                                                e.code
                                            }
                                        }
                                    waitForDatabaseLock(
                                        if (commitFirst) "insert into%frames"
                                        else "projects%FOR NO KEY UPDATE"
                                    )
                                    val second =
                                        async(Dispatchers.IO) {
                                            when (action) {
                                                "cancel" -> call("cancel_publish", id(job.payload))
                                                "revoke" -> tokens.revoke(user, token)
                                                "delete" ->
                                                    if (commitFirst) ws.deleteProject(user, pid)
                                                    else
                                                        stmt.execute(
                                                            "DELETE FROM dyh.projects WHERE id='$pid'"
                                                        )
                                                else ->
                                                    if (commitFirst)
                                                        sql(
                                                            "UPDATE project_members SET role='viewer' WHERE project_id='$pid'"
                                                        )
                                                    else
                                                        stmt.execute(
                                                            "UPDATE dyh.project_members SET role='viewer' WHERE project_id='$pid'"
                                                        )
                                            }
                                        }
                                    if (commitFirst) {
                                        val fragment =
                                            when (action) {
                                                "cancel" -> "agent_publish_jobs%FOR UPDATE"
                                                "revoke" -> "agent_connections%FOR NO KEY UPDATE"
                                                "delete" -> "projects%FOR NO KEY UPDATE"
                                                else -> "update project_members"
                                            }
                                        waitForDatabaseLock(fragment)
                                    } else second.await()
                                    gate.commit()
                                    second.await()
                                    val expected =
                                        if (commitFirst) "succeeded"
                                        else
                                            when (action) {
                                                "cancel" -> "cancelled"
                                                "revoke" -> "UNAUTHORIZED"
                                                "delete" -> "NOT_FOUND"
                                                else -> "READ_ONLY"
                                            }
                                    assertEquals(
                                        expected,
                                        write.await(),
                                        "$action commitFirst=$commitFirst",
                                    )
                                    val persisted =
                                        transaction(db) {
                                            first(
                                                "SELECT state FROM agent_publish_jobs WHERE operation_id=?",
                                                job.operation,
                                            ) {
                                                it.getString(1)
                                            }
                                        }
                                    assertEquals(
                                        if (expected in setOf("succeeded", "cancelled")) expected
                                        else "failed",
                                        persisted,
                                    )
                                }
                            } finally {
                                gate.rollback()
                                if (commitFirst) sql("DROP FUNCTION gate_publish() CASCADE")
                            }
                        }
                    }
                assertEquals(0L, count("agent_publish_assets"))
            }
        }
}
