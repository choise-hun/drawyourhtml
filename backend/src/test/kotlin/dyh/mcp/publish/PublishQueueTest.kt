package dyh.mcp.publish

import dyh.db.first

import dyh.api.ApiException
import dyh.api.Conflict
import dyh.api.ServiceUnavailableException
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

    private lateinit var user: UUID

    @BeforeEach
    fun setup() = runBlocking {
        TestDb.reset()
        user = TestUser.create("publisher").id
    }

    private suspend fun call(tool: String, args: JsonObject, by: UUID = user) = queue.call(by, tool, args)

    /** 대상 기본값 = 새 프로젝트 `projectName`. [project]를 주면 기존 프로젝트 `projectId` */
    private fun input(key: String, id: UUID = UUID.randomUUID(), project: UUID? = null) = buildJsonObject {
        put("operationId", id.toString())
        put("intent", "create")
        put("html", "<p>hello</p>")
        put("fileKey", key)
        put("title", key)
        if (project != null) put("projectId", project.toString()) else put("projectName", "첫 시안")
    }

    private fun id(args: JsonObject) = JsonObject(args.filterKeys { it == "operationId" })

    private suspend fun submit(key: String, project: UUID? = null): Lease {
        call("publish_design", input(key, project = project))
        return assertNotNull(queue.acquire())
    }

    private fun ownedProjects(of: UUID = user) =
        Ws.count("SELECT count(*) FROM project_members WHERE user_id='$of' AND role='owner'")

    private suspend fun existing(name: String = "기존"): UUID =
        UUID.randomUUID().also { ws.createProject(user, ProjectCreateRequest(it, name)) }

    private fun prepared(lease: Lease, documentId: UUID = UUID.randomUUID()): RenderOutput {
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
        return RenderOutput(raw, documentId, lease.payload)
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
    fun `P2 B13 concurrent commits into one existing project replay and per-user limit`() = runBlocking {
        val pid = existing()
        val a = input("a", project = pid)
        val b = input("b", project = pid)
        coroutineScope { (1..6).map { async { call("publish_design", a) } }.awaitAll() }
        assertEquals(1L, count("agent_publish_jobs"))
        val defaults =
            JsonObject(a.toList().reversed().toMap() + ("viewportWidth" to JsonPrimitive(1440)))
        assertEquals("queued", Fields.str(call("publish_design", defaults), "status"))
        call("publish_design", b)
        assertEquals(
            "RATE_LIMITED",
            assertFailsWith<ApiException> { call("publish_design", input("c", project = pid)) }.code,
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
        val duplicate = submit("a", pid)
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
    fun `B14 forced frame insertion failure rolls back the new project and a retry creates exactly one`() =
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
            } finally {
                sql("DROP FUNCTION fail_publish_frame() CASCADE")
            }
            // 실패한 쓰기와 함께 새 프로젝트도 롤백 — 빈 프로젝트가 남지 않는다
            assertEquals(0L, ownedProjects())
            assertEquals(1L, count("projects"))
            assertEquals(0L, count("documents"))
            assertEquals(0L, count("frames"))
            assertEquals(1L, count("project_assets"))
            assertContentEquals(bytes, AssetService(db).get(other, pid, hash).second)

            // 작업자 재시도(리스 만료 → 다음 attempt)는 프로젝트를 정확히 하나 만든다
            sql("UPDATE agent_publish_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE state='rendering'")
            val retry = assertNotNull(queue.acquire())
            assertEquals(job.operation, retry.operation)
            assertEquals(2, retry.attempt)
            commit(retry)
            val done = call("get_publish_status", id(job.payload))
            assertEquals("succeeded", Fields.str(done, "status"))
            assertEquals(1L, ownedProjects())
            val owned = transaction(db) { first("SELECT project_id::text FROM project_members WHERE user_id=?", user) { it.getString(1) } }
            assertEquals(Fields.str(done, "projectId"), owned)
            assertEquals(0L, count("agent_publish_assets"))
            assertEquals(done, call("publish_design", input("rollback", job.operation)))
            assertEquals(1L, ownedProjects())
        }

    @Test
    fun `P2 B11 permission loss and deletion before commit`() = runBlocking {
        val first = submit("first")
        commit(first)
        val pid = UUID.fromString(Fields.str(call("get_publish_status", id(first.payload)), "projectId"))
        val denied = submit("denied", pid)
        sql("UPDATE project_members SET role='viewer' WHERE project_id='$pid' AND user_id='$user'")
        val readOnly = assertFailsWith<ApiException> { commit(denied) }
        assertEquals("READ_ONLY", readOnly.code)
        queue.fail(denied, readOnly)
        assertEquals("failed", Fields.str(call("get_publish_status", id(denied.payload)), "status"))
        // B11: viewer는 접수 단계에서 403
        assertEquals("READ_ONLY", assertFailsWith<ApiException> { call("publish_design", input("viewer", project = pid)) }.code)
        sql("UPDATE project_members SET role='owner' WHERE project_id='$pid' AND user_id='$user'")
        val deleted = submit("deleted", pid)
        ws.deleteProject(user, pid)
        val missing = assertFailsWith<ApiException> { commit(deleted) }
        assertEquals("NOT_FOUND", missing.code)
        queue.fail(deleted, missing)
        assertEquals(0L, count("projects"))
        assertEquals(0L, count("agent_publish_assets"))
    }

    @Test
    fun `B8 B9 projectName create publishes into exactly one new project and replays by operationId`() = runBlocking {
        val request = input("hello")
        assertEquals("queued", Fields.str(call("publish_design", request), "status"))
        commit(assertNotNull(queue.acquire()))
        val done = call("get_publish_status", id(request))
        assertEquals("succeeded", Fields.str(done, "status"))
        val pid = UUID.fromString(Fields.str(done, "projectId"))
        val did = UUID.fromString(Fields.str(done, "documentId"))
        assertEquals(1L, ownedProjects())
        assertEquals(1L, count("documents"))
        assertEquals("첫 시안", ws.getProject(user, pid).name)
        assertEquals(did.toString(), ws.getDesignFile(user, pid, did).file.documentId)
        assertEquals("https://test.invalid/?projectId=$pid&documentId=$did", Fields.str(done, "openUrl"))

        // B9: 같은 operationId·같은 본문은 저장 결과, 다른 본문은 409. 프로젝트 수 변화 없음
        assertEquals(done, call("publish_design", request))
        assertEquals(
            "OPERATION_CONFLICT",
            assertFailsWith<Conflict> { call("publish_design", JsonObject(request + ("projectName" to JsonPrimitive("다른 이름")))) }.code,
        )
        assertNull(queue.acquire())
        assertEquals(1L, ownedProjects())

        // 같은 이름이어도 새 operationId면 새 프로젝트(이름은 유일 키가 아님)
        call("publish_design", input("hello"))
        commit(assertNotNull(queue.acquire()))
        assertEquals(2L, ownedProjects())
    }

    @Test
    fun `B10 B12 target validation and per-user operation isolation`() = runBlocking {
        val pid = existing()
        fun path(e: ApiException) = e.detail?.get("path")?.jsonPrimitive?.content
        val both = JsonObject(input("x", project = pid) + ("projectName" to JsonPrimitive("둘 다")))
        val neither = JsonObject(input("x") - "projectName")
        val revise = buildJsonObject {
            put("operationId", UUID.randomUUID().toString())
            put("intent", "revise")
            put("html", "<p>x</p>")
            put("projectName", "새")
            put("documentId", UUID.randomUUID().toString())
            put("baseDocumentRevision", 1)
            putJsonArray("frames") { addJsonObject { put("variantId", "single"); put("stateId", "default") } }
        }
        val blank = JsonObject(input("x") + ("projectName" to JsonPrimitive("   ")))
        for ((args, expected) in listOf(both to "projectId", neither to "projectId", revise to "projectName", blank to "projectName")) {
            val e = assertFailsWith<ApiException> { call("publish_design", args) }
            assertEquals("INVALID_INPUT", e.code, args.toString())
            assertEquals(expected, path(e), args.toString())
        }
        assertEquals(0L, count("agent_publish_jobs"))

        // 비멤버 프로젝트는 없는 프로젝트와 같은 404
        val stranger = TestUser.create("stranger").id
        assertEquals("NOT_FOUND", assertFailsWith<ApiException> { call("publish_design", input("x", project = pid), stranger) }.code)
        assertEquals("NOT_FOUND", assertFailsWith<ApiException> { call("publish_design", input("x", project = UUID.randomUUID())) }.code)

        // B12: 다른 사용자는 같은 operationId 작업을 보거나 취소할 수 없고, 같은 id로 자기 작업을 따로 접수한다
        val mine = input("mine", project = pid)
        call("publish_design", mine)
        for (tool in listOf("get_publish_status", "cancel_publish")) {
            assertEquals("NOT_FOUND", assertFailsWith<ApiException> { call(tool, id(mine), stranger) }.code)
        }
        val theirs = JsonObject(mine - "projectId" + ("projectName" to JsonPrimitive("남의 것")))
        assertEquals("queued", Fields.str(call("publish_design", theirs, stranger), "status"))
        assertEquals(2L, count("agent_publish_jobs"))
        assertEquals("queued", Fields.str(call("get_publish_status", id(mine)), "status"))
    }

    @Test
    fun `EDIT3 AI 표시가 있는 프레임은 재게시로 지울 수 없다`() = runBlocking {
        val pid = existing()
        val made = submit("marked", pid)
        val did = UUID.randomUUID()
        PublishWriter(db, ws, queue).commit(made, prepared(made, did))
        fun content() = Json.parseToJsonElement(FrameContent.gunzip(Ws.frameContentGz(pid, did))).jsonObject
        val sample = Json.parseToJsonElement(checkNotNull(javaClass.getResource("/edit-annotations.json")).readText()).jsonObject
        suspend fun save(base: Long, annotations: JsonElement) {
            val next = JsonObject(content() + ("annotations" to annotations))
            ws.saveFrame(user, pid, did, FrameKey("single", "default"), FramePutRequest(base, UUID.randomUUID(), next),
                FrameContent.gzip(next.toString()), FrameContent.validateFrame(next, "content"), documentAccess = true)
        }
        suspend fun revise(): Lease {
            call("publish_design", buildJsonObject {
                put("operationId", UUID.randomUUID().toString())
                put("intent", "revise")
                put("html", "<p>again</p>")
                put("projectId", pid.toString())
                put("documentId", did.toString())
                put("baseDocumentRevision", ws.getDesignFile(user, pid, did).file.documentRevision)
                putJsonArray("frames") { addJsonObject { put("variantId", "single"); put("stateId", "default") } }
            })
            return assertNotNull(queue.acquire())
        }
        save(1, sample.getValue("annotations"))
        val before = content()
        val job = revise()
        val e = assertFailsWith<ApiException> { PublishWriter(db, ws, queue).commit(job, prepared(job, did)) }
        assertEquals("content.annotations", e.detail?.get("path")?.jsonPrimitive?.content)
        assertEquals(before, content())
        queue.fail(job, e)
        // 표시를 모두 지운 뒤에는 다시 게시할 수 있다
        save(2, JsonArray(emptyList()))
        val again = revise()
        PublishWriter(db, ws, queue).commit(again, prepared(again, did))
        assertEquals(4L, Ws.frameRevision(pid, did))
    }

    @Test
    fun `P2 final commit serializes both orders against cancellation deletion and downgrade`() =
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
                listOf("cancel", "delete", "demote")) {
                setup()
                val base = submit("base")
                commit(base)
                val pid = UUID.fromString(Fields.str(call("get_publish_status", id(base.payload)), "projectId"))
                val job = submit("race", pid)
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

    @Test
    fun `B13 concurrent distinct publish_design calls enforce per-user active limit of 2`() =
        runBlocking {
            val start = CompletableDeferred<Unit>()
            val results =
                coroutineScope {
                    (1..6)
                        .map { idx ->
                            async(Dispatchers.IO) {
                                start.await()
                                runCatching {
                                    call("publish_design", input("concurrent-$idx"))
                                }
                            }
                        }
                        .also { start.complete(Unit) }
                        .awaitAll()
                }
            val succeeded = results.count { it.isSuccess }
            val rateLimited =
                results.count { (it.exceptionOrNull() as? ApiException)?.code == "RATE_LIMITED" }
            assertEquals(2, succeeded, "expected exactly 2 queued jobs, results=$results")
            assertEquals(4, rateLimited, "expected 4 RATE_LIMITED rejections, results=$results")
            assertEquals(
                2L,
                Ws.count("SELECT count(*) FROM agent_publish_jobs WHERE payload IS NOT NULL"),
            )
        }
}
