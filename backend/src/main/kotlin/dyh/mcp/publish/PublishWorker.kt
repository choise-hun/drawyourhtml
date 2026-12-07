package dyh.mcp.publish

import dyh.api.ApiException
import dyh.api.ServiceUnavailableException
import dyh.db.DatabaseFactory
import dyh.parseAllowedOrigins
import dyh.workspace.Fields
import dyh.workspace.WorkspaceService
import dyh.workspace.rule
import io.ktor.http.HttpStatusCode
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import kotlinx.serialization.json.*

private fun unavailable() = ServiceUnavailableException("렌더 서비스를 사용할 수 없습니다.", "RENDER_UNAVAILABLE")

internal class ContainerRenderer(private val image: String, private val profile: File) {
    suspend fun render(job: Lease, active: suspend () -> Boolean): JsonObject =
        withContext(Dispatchers.IO) {
            val name = "dyh-render-" + UUID.randomUUID()
            val proc =
                ProcessBuilder(
                        "docker",
                        "run",
                        "--rm",
                        "--name",
                        name,
                        "--label",
                        "dyh.publish.operation=${job.operation}",
                        "-i",
                        "--read-only",
                        "--network",
                        "none",
                        "--cap-drop",
                        "ALL",
                        "--user",
                        "pwuser",
                        "--security-opt",
                        "no-new-privileges",
                        "--security-opt",
                        "seccomp=" + profile.absolutePath,
                        "--tmpfs",
                        "/tmp:rw,nosuid,nodev,size=256m",
                        "--pids-limit",
                        "128",
                        "--memory",
                        "768m",
                        "--cpus",
                        "2",
                        image,
                    )
                    .redirectError(ProcessBuilder.Redirect.DISCARD)
                    .start()
            try {
                val result =
                    withTimeoutOrNull(55_000) {
                        coroutineScope {
                            val read = async {
                                proc.inputStream.use { stream ->
                                    val bytes = stream.readNBytes(64 * 1024 * 1024 + 1)
                                    if (bytes.size > 64 * 1024 * 1024) throw unavailable()
                                    bytes
                                }
                            }
                            val input = async {
                                proc.outputStream.bufferedWriter().use { writer ->
                                    writer.write(
                                        JsonObject(
                                                job.payload.filterKeys {
                                                    it == "html" || it == "viewportWidth"
                                                }
                                            )
                                            .toString()
                                    )
                                }
                            }
                            try {
                                while (!proc.waitFor(150, TimeUnit.MILLISECONDS)) {
                                    ensureActive()
                                    if (!active()) throw LostLease()
                                }
                                input.await()
                                if (proc.exitValue() == 2) rule("html", "HTML 시안 규격을 확인하세요")
                                if (proc.exitValue() != 0) throw unavailable()
                                Json.parseToJsonElement(read.await().decodeToString()).jsonObject
                            } finally {
                                if (proc.isAlive) stopContainer(name, proc)
                            }
                        }
                    }
                result
                    ?: throw ApiException(
                        HttpStatusCode.GatewayTimeout,
                        "RENDER_TIMEOUT",
                        "렌더 시간이 초과됐습니다.",
                    )
            } finally {
                stopContainer(name, proc)
            }
        }

    private fun stopContainer(name: String, proc: Process) {
        val stop =
            ProcessBuilder("docker", "rm", "-f", name)
                .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start()
        if (!stop.waitFor(5, TimeUnit.SECONDS)) stop.destroyForcibly()
        if (proc.isAlive) proc.destroyForcibly()
    }
}

internal class PublishProcessor(
    private val queue: PublishQueue,
    private val writer: PublishWriter,
    private val render: ContainerRenderer,
) {
    suspend fun once(): Boolean {
        val job = queue.acquire() ?: return false
        try {
            if (!queue.active(job)) return true
            val raw = render.render(job) { queue.active(job) }
            val did =
                if (Fields.str(job.payload, "intent") == "create") UUID.randomUUID()
                else Fields.uuid(job.payload, "documentId")
            writer.commit(job, RenderOutput(raw, did, job.payload))
        } catch (e: CancellationException) {
            throw e
        } catch (_: LostLease) {
            return true
        } catch (e: Exception) {
            if ((e is java.io.IOException || e is ServiceUnavailableException) && job.attempt == 1)
                return true
            try {
                queue.fail(job, e as? ApiException ?: unavailable())
            } catch (_: LostLease) {
                return true
            }
        }
        return true
    }
}

fun main() = runBlocking {
    val (pool, db) =
        DatabaseFactory.init(
            // This processor runs one job at a time and releases each transaction before rendering.
            checkNotNull(DatabaseFactory.fromEnvOrNull())
                .copy(maximumPoolSize = 1, runMigrations = false)
        )
    pool.use {
        val ws = WorkspaceService(db)
        val origin =
            System.getenv("PUBLISH_APP_ORIGIN")?.takeIf {
                it in parseAllowedOrigins(System.getenv("ALLOWED_ORIGINS"))
            }
        val queue = PublishQueue(db, ws, origin)
        queue.appOrigin()
        val image = System.getenv("PUBLISH_RENDER_IMAGE") ?: "dyh-render:f9-2"
        val profile = File(System.getenv("PUBLISH_SECCOMP_PROFILE") ?: "render-worker/seccomp.json")
        require(profile.isFile)
        val processor =
            PublishProcessor(queue, PublishWriter(db, ws, queue), ContainerRenderer(image, profile))
        while (isActive) if (!processor.once()) delay(250)
    }
}
