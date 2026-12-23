package dyh.collaboration

import dyh.auth.SupabaseAuthConfig
import dyh.db.DatabaseFactory
import dyh.parseAllowedOrigins
import kotlinx.coroutines.delay
import kotlinx.coroutines.future.await
import kotlinx.coroutines.isActive
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import kotlin.time.TimeSource

internal class ResendInvitationSender(
    private val apiKey: String,
    private val from: String,
    private val post: suspend (HttpRequest) -> Int,
) : InvitationMailSender {
    override val idempotencyWindow = Duration.ofHours(24)

    init {
        require(apiKey.isNotBlank() && apiKey.all { it.code in 33..126 })
        require(normalizeEmail(from) != null && from == from.trim())
    }

    override suspend fun send(mail: InvitationMail): InvitationMailResult {
        val body = buildJsonObject {
            put("from", from)
            putJsonArray("to") { add(kotlinx.serialization.json.JsonPrimitive(mail.email)) }
            put("subject", "drawyourhtml 프로젝트 초대")
            put("text", "초대받은 이메일로 로그인한 뒤 초대를 수락해 주세요.\n\n${mail.link}")
        }
        val request = HttpRequest.newBuilder(URI.create("https://api.resend.com/emails"))
            .timeout(Duration.ofSeconds(10))
            .header("Authorization", "Bearer $apiKey")
            .header("Content-Type", "application/json")
            .header("Idempotency-Key", mail.invitationId.toString())
            .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
            .build()
        return try {
            when (post(request)) {
                in 200..299 -> InvitationMailResult.SENT
                // 409: 같은 멱등 키의 앞선 요청이 아직 처리 중. 재시도 횟수는 워커가 제한한다.
                408, 409, 429, in 500..599 -> InvitationMailResult.RETRY
                else -> InvitationMailResult.FAILED
            }
        } catch (_: IOException) {
            InvitationMailResult.RETRY
        }
    }
}

/** Dedicated container process. Never start a second batch while the previous one runs. */
fun main() = runBlocking {
    val env = System.getenv()
    val origin = env.getValue("COLLAB_PUBLIC_ORIGIN")
    require(origin in parseAllowedOrigins(env["ALLOWED_ORIGINS"]))
    val config = checkNotNull(CollaborationConfig.fromEnvOrNull(SupabaseAuthConfig.fromEnvOrNull()?.issuer))
    val dbConfig = checkNotNull(DatabaseFactory.fromEnvOrNull()).copy(maximumPoolSize = 1, runMigrations = false)
    HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build().use { client ->
        val sender = ResendInvitationSender(env.getValue("COLLAB_MAIL_API_KEY"), env.getValue("COLLAB_MAIL_FROM")) {
            client.sendAsync(it, HttpResponse.BodyHandlers.discarding()).await().statusCode()
        }
        val (pool, db) = DatabaseFactory.init(dbConfig)
        pool.use {
            val worker = InvitationMailWorker(db, config.keys, origin, sender)
            while (isActive) {
                val start = TimeSource.Monotonic.markNow()
                worker.runBatch()
                delay(60_000L - start.elapsedNow().inWholeMilliseconds)
            }
        }
    }
}
