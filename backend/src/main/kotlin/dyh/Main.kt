// 패턴 참고: doloop ce8fc6b src/main/kotlin/<doloop 패키지>/Main.kt — main·PORT, 설정 경고, XForwardedHeaders,
// CORS, 커밋된 응답 finish, ContentNegotiation, StatusPages(C8로 재작성), 보안 헤더, 최상위 catch-all 404
package dyh

import authkit.SupabaseAuthConfig
import authkit.SupabaseJwtVerifier
import dyh.api.ApiException
import dyh.api.NotFoundException
import dyh.api.respondApiError
import dyh.collaboration.CollaborationConfig
import dyh.collaboration.CollaborationService
import dyh.collaboration.Realtime
import dyh.collaboration.installRealtimeHandshake
import dyh.collaboration.registerCollaborationRoutes
import dyh.collaboration.registerRealtimeSocket
import dyh.db.DatabaseConfig
import dyh.db.DatabaseFactory
import dyh.mcp.McpServer
import dyh.mcp.McpTools
import dyh.mcp.TokenService
import dyh.routes.registerMcpRoutes
import dyh.routes.registerMeRoutes
import dyh.routes.registerWorkspaceRoutes
import dyh.user.UserService
import dyh.workspace.AssetService
import dyh.workspace.PartService
import dyh.workspace.Plan
import dyh.workspace.PlanLimits
import dyh.workspace.WorkspaceService
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.plugins.calllogging.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.plugins.cors.routing.*
import io.ktor.server.plugins.forwardedheaders.*
import io.ktor.server.plugins.statuspages.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.websocket.*
import io.ktor.websocket.ChannelOverflow
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import org.jetbrains.exposed.sql.Database
import org.slf4j.event.Level
import java.net.URI
import java.time.Clock

fun main() {
    val port = System.getenv("PORT")?.toIntOrNull() ?: 8080
    val host = System.getenv("HOST")?.takeIf { it.isNotBlank() } ?: "0.0.0.0"
    embeddedServer(Netty, port = port, host = host, module = Application::module).start(wait = true)
}

/** `ALLOWED_ORIGINS`(쉼표 구분). 기본 출처는 없다(C17) */
fun parseAllowedOrigins(raw: String?): List<String> =
    raw.orEmpty().split(',').map { it.trim().trimEnd('/') }.filter { it.isNotEmpty() }

fun Application.module(
    dbConfig: DatabaseConfig? = DatabaseFactory.fromEnvOrNull(),
    authConfig: SupabaseAuthConfig? = SupabaseAuthConfig.fromEnvOrNull(),
    allowedOrigins: List<String> = parseAllowedOrigins(System.getenv("ALLOWED_ORIGINS")),
    appEnv: String = System.getenv("APP_ENV") ?: "development",
    clock: Clock = Clock.systemUTC(),
    planLimits: (Plan) -> PlanLimits = PlanLimits::of,
    collaborationConfig: CollaborationConfig? = CollaborationConfig.fromEnvOrNull(authConfig?.issuer)
) {
    // C16: 운영에서 필수 설정이 빠진 리비전은 기동 자체를 실패시켜 트래픽을 받지 않게 한다
    val missing = buildList {
        if (authConfig == null) add("SUPABASE_URL")
        if (dbConfig == null) add("DATABASE_URL")
        if (allowedOrigins.isEmpty()) add("ALLOWED_ORIGINS")
    }
    if (appEnv == "production") {
        check(missing.isEmpty()) { "운영 환경 필수 설정이 없습니다: ${missing.joinToString()}" }
    } else if (missing.isNotEmpty()) {
        environment.log.warn("설정이 없습니다(${missing.joinToString()}). 해당 기능은 503 SERVER_MISCONFIGURED로 응답합니다.")
    }

    val db: Database? = if (dbConfig != null) {
        val (dataSource, database) = DatabaseFactory.init(dbConfig)
        monitor.subscribe(ApplicationStopped) {
            runCatching { dataSource.close() }
        }
        database
    } else {
        null
    }

    val jwtVerifier: SupabaseJwtVerifier? = authConfig?.let {
        SupabaseJwtVerifier(it.copy(directLoginOnly = true))
    }
    val userService: UserService? = db?.let { UserService(it, clock) }
    val workspaceService: WorkspaceService? = db?.let { WorkspaceService(it, clock, planLimits) }
    val assetService: AssetService? = db?.let { AssetService(it, clock, planLimits) }
    val collaboration = if (db != null && userService != null && collaborationConfig != null) {
        CollaborationService(db, collaborationConfig, userService, clock)
    } else null
    val realtime = if (db != null && dbConfig != null && collaboration != null) {
        Realtime(db, clock).also { it.listen(this, dbConfig, environment.log) }
    } else null
    install(WebSockets) {
        pingPeriodMillis = 25000
        timeoutMillis = 10000
        maxFrameSize = 1024
        channels {
            incoming = bounded(capacity = 8, onOverflow = ChannelOverflow.CLOSE)
            outgoing = bounded(capacity = 8, onOverflow = ChannelOverflow.SUSPEND)
        }
    }
    val partService: PartService? = db?.let { PartService(it, clock, planLimits) }
    val tokenService: TokenService? = db?.let { TokenService(it, clock) }
    val publishOrigin = System.getenv("PUBLISH_APP_ORIGIN")?.takeIf { it in allowedOrigins }
    val queue = db?.let { dyh.mcp.publish.PublishQueue(it, checkNotNull(workspaceService), publishOrigin) }
    val mcpServer: McpServer? = db?.let { McpServer(McpTools(workspaceService, assetService, clock, queue)) }

    // Cloud Run은 TLS를 끝내고 http로 넘긴다. X-Forwarded-Proto로 https를 알아야 CORS가 같은 출처를 알아본다.
    // 호스트·클라이언트 IP 헤더는 위조될 수 있어 믿지 않는다
    install(XForwardedHeaders) {
        hostHeaders.clear()
        forHeaders.clear()
        portHeaders.clear()
        httpsFlagHeaders.clear()
    }

    // C17: 쿠키 없이 Bearer만 쓰므로 allowCredentials는 끈다(기본값 false)
    install(CORS) {
        allowMethod(HttpMethod.Options)
        allowMethod(HttpMethod.Get)
        allowMethod(HttpMethod.Post)
        allowMethod(HttpMethod.Put)
        allowMethod(HttpMethod.Patch)
        allowMethod(HttpMethod.Delete)
        allowMethod(HttpMethod.Head)

        allowHeader(HttpHeaders.Authorization)
        allowHeader(HttpHeaders.ContentType)
        allowHeader("X-DYH-Documents")
        allowHeader(HttpHeaders.Accept)

        for (origin in allowedOrigins) {
            runCatching {
                val uri = URI(origin)
                val scheme = uri.scheme?.lowercase() ?: return@runCatching
                val host = uri.host ?: return@runCatching
                val hostWithPort = if (uri.port != -1) "$host:${uri.port}" else host
                allowHost(hostWithPort, schemes = listOf(scheme))
            }
        }
    }

    // CORS는 Validators 단계에서 거부할 때 403을 보내기만 하고 파이프라인을 끝내지 않는다.
    // 그대로 두면 라우트가 돌아 이미 보낸 응답에 헤더를 붙이다 ERROR가 난다(FX-1).
    // Validators는 internal이라 다음 단계 Call에 routing보다 먼저 건다
    intercept(ApplicationCallPipeline.Call) {
        if (call.response.isCommitted) finish()
    }

    // 요청 줄·상태만 남긴다(헤더·본문·토큰은 기록하지 않는다)
    install(CallLogging) {
        level = Level.INFO
    }
    installRealtimeHandshake(realtime, allowedOrigins)

    install(ContentNegotiation) {
        json(
            Json {
                encodeDefaults = true
                explicitNulls = true
                ignoreUnknownKeys = true
            }
        )
    }

    // C8: 모든 에러는 respondApiError 하나로 `{ "error": { code, message, detail } }` 모양을 만든다
    install(StatusPages) {
        exception<ApiException> { call, cause ->
            call.respondApiError(
                status = cause.status,
                code = cause.code,
                message = cause.message,
                detail = cause.detail
            )
        }
        exception<BadRequestException> { call, _ ->
            // 원인 문자열(역직렬화 오류 내용)은 노출하지 않는다
            call.respondApiError(
                status = HttpStatusCode.BadRequest,
                code = "INVALID_INPUT",
                message = "요청 형식이 올바르지 않습니다."
            )
        }
        // CORS 거부처럼 플러그인이 직접 만든 빈 403도 같은 규격으로 다시 쓴다
        status(HttpStatusCode.Forbidden) { call, _ ->
            call.respondApiError(
                status = HttpStatusCode.Forbidden,
                code = "FORBIDDEN",
                message = "허용되지 않은 요청입니다."
            )
        }
        exception<Throwable> { call, cause ->
            if (cause is CancellationException) throw cause
            call.application.environment.log.error("Unhandled server error", cause)
            call.respondApiError(
                status = HttpStatusCode.InternalServerError,
                code = "INTERNAL_ERROR",
                message = "서버 내부 오류가 발생했습니다."
            )
        }
    }

    intercept(ApplicationCallPipeline.Plugins) {
        call.response.headers.append("X-Content-Type-Options", "nosniff")
        call.response.headers.append("X-Frame-Options", "DENY")
    }

    routing {
        // C18: Cloud Run 예약 경로(z로 끝나는 /healthz 등)를 피한다. 인증·DB 없음
        get("/health") {
            call.respond(mapOf("status" to "ok"))
        }

        registerMeRoutes(jwtVerifier, userService)
        registerCollaborationRoutes(jwtVerifier, userService, collaboration, realtime)
        registerRealtimeSocket(realtime, allowedOrigins)
        registerWorkspaceRoutes(jwtVerifier, userService, workspaceService, assetService, partService)
        registerMcpRoutes(jwtVerifier, userService, tokenService, mcpServer, allowedOrigins)

        // 미존재 경로는 인증보다 먼저 404(토큰 유무 무관). 인증 플러그인은 각 라우트 그룹 안에만 설치한다
        route("{...}") {
            handle {
                throw NotFoundException("존재하지 않는 API 경로입니다.")
            }
        }
    }
}
