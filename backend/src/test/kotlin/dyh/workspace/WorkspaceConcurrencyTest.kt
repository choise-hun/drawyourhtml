package dyh.workspace

import dyh.support.TestDb
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.createProject
import dyh.support.Ws.projectWithDoc
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import java.sql.Connection
import java.sql.DriverManager
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals

class WorkspaceConcurrencyTest {
    @BeforeEach
    fun clean() = TestDb.reset()

    @Test
    fun documentReadDuringReplacement() = testApplication {
        configureApiTestApp()
        val owner = TestUser.create("소유자")
        val (projectId, oldDocumentId) = client.projectWithDoc(owner)
        val newDocumentId = UUID.randomUUID()

        val response = coroutineScope {
            lockConnection().use { writer ->
                writer.execute("SELECT id FROM projects WHERE id = '$projectId' FOR NO KEY UPDATE")
                writer.execute("LOCK TABLE frames IN ACCESS EXCLUSIVE MODE")
                val read = async { client.call(HttpMethod.Get, "/api/v1/projects/$projectId/document", owner) }
                awaitLockWaiters(1)

                // 조회가 대기하는 동안 같은 트랜잭션에서 옛 documentId의 프레임을 새 문서로 교체한다.
                writer.execute("""
                    INSERT INTO documents (project_id, id, file_key, title, kind, spec_version, variants_json, revision,
                                           created_at, updated_at, updated_by, source)
                    SELECT project_id, '$newDocumentId', 'legacy-$newDocumentId', title, kind, spec_version, variants_json,
                           1, created_at, updated_at, updated_by, source
                    FROM documents WHERE project_id = '$projectId' AND id = '$oldDocumentId'
                """.trimIndent())
                writer.execute("UPDATE frames SET document_id = '$newDocumentId', label = 'new' WHERE project_id = '$projectId'")
                writer.execute("UPDATE projects SET document_id = '$newDocumentId' WHERE id = '$projectId'")
                writer.commit()
                read.await()
            }
        }

        assertEquals(HttpStatusCode.OK, response.status, response.bodyAsText())
        val document = Ws.body(response.bodyAsText())
        val documentId = UUID.fromString(document.getValue("documentId").jsonPrimitive.content)
        val expectedLabels = mapOf(oldDocumentId to listOf("default"), newDocumentId to listOf("new"))
        val labels = document.getValue("frames").jsonArray.map { it.jsonObject.getValue("label").jsonPrimitive.content }
        assertEquals(expectedLabels.getValue(documentId), labels, "documentId=$documentId")
    }

    @Test
    fun distinctPartCreatesAtLimit() = testApplication {
        configureApiTestApp()
        val owner = TestUser.create("소유자")
        val (projectId, _, thumbnailHash) = client.projectWithDoc(owner)
        val body = buildJsonObject {
            put("name", "카드")
            put("sourceKind", "html")
            put("thumbnailAsset", Ws.ref(thumbnailHash))
            put("width", 120)
            put("height", 48)
            put("nodes", JsonArray(listOf(Ws.leaf("n1"))))
        }
        val base = "/api/v1/projects/$projectId/parts"
        val seedId = UUID.randomUUID()
        val seed = client.call(HttpMethod.Put, "$base/$seedId", owner, body)
        assertEquals(HttpStatusCode.Created, seed.status, seed.bodyAsText())

        val responses = coroutineScope {
            lockConnection().use { gate ->
                gate.execute("""
                    INSERT INTO project_parts
                        (id, project_id, name, source_kind, thumbnail_sha256, width, height, nodes, nodes_bytes, created_at)
                    SELECT gen_random_uuid(), project_id, name, source_kind, thumbnail_sha256,
                           width, height, nodes, nodes_bytes, created_at
                    FROM project_parts CROSS JOIN generate_series(1, 198)
                    WHERE id = '$seedId'
                """.trimIndent())
                gate.commit()
                // SHARE는 count를 허용하고 INSERT는 막는다. 수정 후에는 한 요청만 INSERT에 닿는다.
                gate.execute("LOCK TABLE project_parts IN SHARE MODE")
                val first = async { client.call(HttpMethod.Put, "$base/${UUID.randomUUID()}", owner, body) }
                val second = async { client.call(HttpMethod.Put, "$base/${UUID.randomUUID()}", owner, body) }
                awaitLockWaiters(2)
                gate.commit()
                listOf(first.await(), second.await())
            }
        }

        val (created, rejected) = responses.sortedBy { it.status.value }
        assertEquals(HttpStatusCode.Created, created.status, created.bodyAsText())
        assertEquals(HttpStatusCode.Conflict, rejected.status, rejected.bodyAsText())
        val error = assertStandardError(rejected.bodyAsText(), "PART_LIMIT")
        assertEquals(200, error.getValue("detail").jsonObject.getValue("limit").jsonPrimitive.int)
        assertEquals(200L, Ws.count("SELECT count(*) FROM project_parts WHERE project_id = '$projectId'"))
    }

    @Test
    fun sameProjectCreatesAtLimit() = testApplication {
        configureApiTestApp()
        val owner = TestUser.create("소유자")
        repeat(9) { client.createProject(owner) }
        val projectId = UUID.randomUUID()
        fun body(name: String) = buildJsonObject {
            put("id", projectId.toString())
            put("name", name)
        }

        val responses = coroutineScope {
            lockConnection().use { gate ->
                gate.execute("SELECT id FROM users WHERE id = '${owner.id}' FOR NO KEY UPDATE")
                val first = async { client.call(HttpMethod.Post, "/api/v1/projects", owner, body("이름 1")) }
                val second = async { client.call(HttpMethod.Post, "/api/v1/projects", owner, body("이름 2")) }
                awaitLockWaiters(2)
                gate.commit()
                listOf(first.await(), second.await())
            }
        }

        val (replay, created) = responses.sortedBy { it.status.value }
        assertEquals(HttpStatusCode.Created, created.status, created.bodyAsText())
        assertEquals(HttpStatusCode.OK, replay.status, replay.bodyAsText())
        assertEquals(Ws.body(created.bodyAsText()), Ws.body(replay.bodyAsText()))
        assertEquals(10L, Ws.count("SELECT count(*) FROM project_members WHERE user_id = '${owner.id}' AND role = 'owner'"))
    }

    private fun lockConnection(): Connection {
        val config = TestDb.config
        return DriverManager.getConnection(config.jdbcUrl, config.username, config.password).apply {
            schema = "dyh"
            autoCommit = false
        }
    }

    private fun Connection.execute(sql: String) {
        createStatement().use { it.execute(sql) }
    }

    // 별도 연결에서 잠금 대기 진입을 관측하므로 요청 간 타이밍을 추측하지 않는다.
    private suspend fun awaitLockWaiters(count: Long) = withTimeout(10_000) {
        while (Ws.count("""
            SELECT count(*) FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND cardinality(pg_blocking_pids(pid)) > 0
        """.trimIndent()) != count) {
            delay(20)
        }
    }
}
