package dyh.workspace

import dyh.support.*
import dyh.support.Ws.call
import dyh.support.Ws.createProject
import dyh.support.Ws.putAsset
import dyh.support.Ws.putDocument
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.TextContent
import io.ktor.server.testing.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.*
import org.flywaydb.core.Flyway
import org.flywaydb.core.api.FlywayException
import java.sql.DriverManager
import java.util.UUID
import kotlin.test.*

class DesignFilesApiTest {
    @Test
    fun `V4 rows survive V5 and orphan frames stop migration atomically`() {
        val config = TestDb.config
        val schema = "v4_" + UUID.randomUUID().toString().replace("-", "")
        fun flyway(version: String) = Flyway.configure().dataSource(config.jdbcUrl, config.username, config.password)
            .schemas(schema).target(version).load()
        flyway("4").migrate()
        DriverManager.getConnection(config.jdbcUrl, config.username, config.password).use { conn ->
            conn.createStatement().use { sql ->
                sql.execute("SET search_path TO $schema")
                fun rows(query: String) = sql.executeQuery(query).use { rs ->
                    buildList { while (rs.next()) add(rs.getString(1)) }
                }
                val did = UUID.randomUUID()
                val pids = List(2) { UUID.randomUUID() }
                for (pid in pids) {
                    sql.execute("""INSERT INTO projects(id,name,document_id,document_kind,document_source,document_updated_at)
                        VALUES ('$pid','시안','$did','single','user',now())""")
                    val asset = Ws.png(pid.toString())
                    val hash = Ws.hex(asset)
                    fun hex(bytes: ByteArray) = java.util.HexFormat.of().formatHex(bytes)
                    fun content(text: String) = FrameContent.gzip(FrameContent.encode(Ws.content(hash, listOf(Ws.leaf("n1", text)))))
                    val current = content("저장된 본문")
                    val previous = content("이전 본문")
                    sql.execute("""INSERT INTO project_assets(project_id,sha256,mime,size_bytes,bytes)
                        VALUES ('$pid','$hash','image/png',${asset.size},decode('${hex(asset)}','hex'))""")
                    sql.execute("""INSERT INTO frames(project_id,document_id,variant_id,state_id,position,kind,content,content_bytes,revision,updated_at,source)
                        VALUES ('$pid','$did','single','default',0,'screen',decode('${hex(current)}','hex'),${current.size},8,now(),'user')""")
                    sql.execute("""INSERT INTO frame_history(project_id,document_id,variant_id,state_id,content,content_bytes,revision,created_at,source)
                        VALUES ('$pid','$did','single','default',decode('${hex(previous)}','hex'),${previous.size},7,now(),'ai')""")
                }
                fun snapshot() = listOf("frames", "frame_history", "project_assets").map { table ->
                    rows("SELECT row_to_json(r)::text FROM (SELECT * FROM $table ORDER BY project_id) r")
                }
                val before = snapshot()
                sql.execute("UPDATE projects SET document_id = null WHERE id = '${pids.first()}'")
                assertFailsWith<FlywayException> { flyway("5").migrate() }
                assertEquals(listOf("true"), rows("SELECT (to_regclass('$schema.documents') IS NULL)::text"))
                assertEquals(before, snapshot())
                sql.execute("UPDATE projects SET document_id = '$did' WHERE id = '${pids.first()}'")
                flyway("5").migrate()
                assertEquals(before, snapshot())
                assertEquals(List(2) { "legacy-$did|시안|1" }, rows("SELECT file_key || '|' || title || '|' || revision FROM documents"))
            }
        }
    }

    @Test
    fun `parallel create replay and independent files across legacy replacement and project boundaries`() = testApplication {
        TestDb.reset()
        configureApiTestApp()
        val owner = TestUser.create("owner")
        val other = TestUser.create("other")
        val pid = client.createProject(owner)
        val foreign = client.createProject(other)
        val bytes = Ws.png("f8")
        val content = Ws.content(Ws.hex(bytes))
        assertEquals(HttpStatusCode.Created, client.putAsset(owner, pid, bytes).status)
        val root = "/api/v1/projects/$pid/documents"
        fun create(id: UUID, key: String) = buildJsonObject {
            Ws.singleDoc(id, null, content).filterKeys { it != "expectedDocumentId" }.forEach { (k,v) -> put(k,v) }
            put("fileKey", key)
            put("title", " 같은 이름 ")
            put("operationId", UUID.randomUUID().toString())
        }
        suspend fun send(method: HttpMethod, path: String, body: JsonObject? = null, user: TestUser = owner, version: String = "2") =
            client.request(path) {
                this.method = method
                header(HttpHeaders.Authorization, user.bearer)
                header("X-DYH-Documents", version)
                if (body != null) setBody(TextContent(body.toString(), ContentType.Application.Json))
            }
        suspend fun HttpResponse.json(expected: HttpStatusCode = HttpStatusCode.OK): JsonObject {
            val text = bodyAsText()
            assertEquals(expected, status, text)
            return Ws.body(text)
        }
        suspend fun race(first: JsonObject, second: JsonObject): List<HttpResponse> = coroutineScope {
            val start = CompletableDeferred<Unit>()
            val ready = List(2) { CompletableDeferred<Unit>() }
            val calls = listOf(first, second).mapIndexed { i, body -> async {
                ready[i].complete(Unit)
                start.await()
                send(HttpMethod.Post, root, body)
            } }
            ready.awaitAll()
            start.complete(Unit)
            calls.awaitAll()
        }

        val a = UUID.randomUUID()
        val first = create(a, "alpha")
        val replies = race(first, first)
        assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Created), replies.map { it.status }.toSet())
        val original = replies.first().json(replies.first().status)
        assertEquals(original, replies.last().json(replies.last().status))
        val collisions = race(create(UUID.randomUUID(), "beta"), create(UUID.randomUUID(), "beta"))
        val beta = collisions.single { it.status == HttpStatusCode.Created }.json(HttpStatusCode.Created)
        val b = UUID.fromString(beta.getValue("file").jsonObject.getValue("documentId").jsonPrimitive.content)
        assertStandardError(collisions.single { it.status == HttpStatusCode.Conflict }.bodyAsText(), "FILE_KEY_EXISTS")
        val changed = JsonObject(first + ("title" to JsonPrimitive("다른 제목")))
        assertStandardError(send(HttpMethod.Post, root, changed).json(HttpStatusCode.Conflict).toString(), "OPERATION_CONFLICT")
        val aPath = Ws.framePath(pid, a)
        val bPath = Ws.framePath(pid, b)
        val aContent = Ws.content(Ws.hex(bytes), listOf(Ws.leaf("n1", "A")))
        val bContent = Ws.content(Ws.hex(bytes), listOf(Ws.leaf("n1", "B")))
        val save = Ws.saveBody(1, UUID.randomUUID(), aContent)
        send(HttpMethod.Put, aPath, save).json()
        send(HttpMethod.Put, aPath, save).json()
        fun revision(detail: JsonObject) = detail.getValue("file").jsonObject.getValue("documentRevision").jsonPrimitive.long
        assertEquals(1L, revision(send(HttpMethod.Get, "$root/$b").json()))
        send(HttpMethod.Put, bPath, Ws.saveBody(1, UUID.randomUUID(), bContent)).json()
        val third = UUID.randomUUID()
        client.putDocument(owner, pid, Ws.singleDoc(third, a, content)).json()
        assertStandardError(client.call(HttpMethod.Get, aPath, owner).json(HttpStatusCode.Conflict).toString(), "DOCUMENT_REPLACED")
        assertEquals(aContent, send(HttpMethod.Get, aPath).json()["content"])
        assertEquals(bContent, send(HttpMethod.Get, bPath).json()["content"])
        assertEquals(content, send(HttpMethod.Get, "$aPath/history/1").json()["content"])
        assertEquals(2L, revision(send(HttpMethod.Get, "$root/$a").json()))
        assertEquals(original, send(HttpMethod.Post, root, first).json())
        val rename = buildJsonObject {
            put("operationId", UUID.randomUUID().toString())
            put("baseDocumentRevision", 2)
            put("title", "새 이름")
        }
        val renamed = send(HttpMethod.Patch, "$root/$b", rename).json()
        assertEquals(3L, revision(renamed))
        assertEquals(renamed, send(HttpMethod.Patch, "$root/$b", rename).json())
        assertEquals(2L, revision(send(HttpMethod.Get, "$root/$a").json()))
        val page = send(HttpMethod.Get, "$root?limit=1").json()
        val cursor = page.getValue("nextCursor").jsonPrimitive.content
        val tail = send(HttpMethod.Get, "$root?cursor=$cursor").json()
        assertEquals(setOf(a,b,third).map(UUID::toString).toSet(),
            (page.getValue("documents").jsonArray + tail.getValue("documents").jsonArray).map {
                it.jsonObject.getValue("documentId").jsonPrimitive.content
            }.toSet())
        send(HttpMethod.Get, "/api/v1/projects/$foreign/documents?cursor=$cursor", user = other).json(HttpStatusCode.BadRequest)
        val missing = send(HttpMethod.Get, Ws.framePath(foreign, a), user = other).json(HttpStatusCode.NotFound)
        assertEquals(missing, send(HttpMethod.Get, aPath, user = other).json(HttpStatusCode.NotFound))
        assertEquals(missing, send(HttpMethod.Put, aPath, save, other).json(HttpStatusCode.NotFound))
        assertEquals(missing, send(HttpMethod.Post, root, first, other).json(HttpStatusCode.NotFound))
        assertStandardError(send(HttpMethod.Get, bPath, version = "1").json(HttpStatusCode.BadRequest).toString(), "INVALID_INPUT")
        val viewer = TestUser.create("viewer")
        TestMember.insert(pid, viewer.id, "viewer")
        assertStandardError(send(HttpMethod.Post, root, first, viewer).json(HttpStatusCode.Forbidden).toString(), "READ_ONLY")
        send(HttpMethod.Post, root, JsonObject(first - "specVersion")).json(HttpStatusCode.BadRequest)
        send(HttpMethod.Post, root, JsonObject(first + ("extra" to JsonNull))).json(HttpStatusCode.BadRequest)
        val restore = buildJsonObject {
            put("baseRevision", 2)
            put("saveId", UUID.randomUUID().toString())
        }
        send(HttpMethod.Post, "$aPath/history/1/restore", restore).json()
        send(HttpMethod.Post, "$aPath/history/1/restore", restore).json()
        assertEquals(content, send(HttpMethod.Get, aPath).json()["content"])
        assertEquals(3L, revision(send(HttpMethod.Get, "$root/$a").json()))
        assertEquals(listOf(2L, 1L), send(HttpMethod.Get, "$aPath/history").json().getValue("items").jsonArray.map {
            it.jsonObject.getValue("revision").jsonPrimitive.long
        })
        assertEquals(bContent, send(HttpMethod.Get, bPath).json()["content"])
        assertEquals(HttpStatusCode.Created, client.putAsset(other, foreign, bytes).status)
        send(HttpMethod.Post, "/api/v1/projects/$foreign/documents", first, other).json(HttpStatusCode.Created)
        assertEquals(1L, send(HttpMethod.Get, Ws.framePath(foreign, a), user = other).json().getValue("revision").jsonPrimitive.long)
        assertEquals(3L, Ws.count("SELECT count(*) FROM frames WHERE project_id = '$pid'"))
        assertEquals(3L, Ws.count("SELECT count(*) FROM document_operations WHERE project_id = '$pid'"))
    }
}
