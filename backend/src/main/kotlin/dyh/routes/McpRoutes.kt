package dyh.routes

import dyh.api.ServiceUnavailableException
import dyh.api.receiveBytesLimited
import dyh.api.receiveJsonLimited
import dyh.api.withinDepth
import dyh.auth.AuthPlugin
import dyh.auth.SupabaseJwtVerifier
import dyh.auth.requireAuth
import dyh.mcp.McpHttpResult
import dyh.mcp.McpServer
import dyh.mcp.McpText
import dyh.mcp.ProjectConnectionsResponse
import dyh.mcp.ProjectRedeemDto
import dyh.mcp.ProjectTicketDto
import dyh.mcp.TicketDto
import dyh.mcp.TokenService
import dyh.mcp.TokensResponse
import dyh.mcp.RedeemDto
import dyh.user.UserService
import dyh.workspace.Fields
import dyh.workspace.rule
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.plugins.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.UUID

/** `/mcp` 본문 상한(F6-2 §3.3): 쓰기 본문 + JSON-RPC 틀. 프레임 W4 상한과 같다 */
private const val MCP_BODY_LIMIT: Long = 8L * 1024 * 1024
private const val JSON_BODY_LIMIT: Long = 64L * 1024
private const val MAX_NAME = 60
private const val MAX_JSON_DEPTH = 64
private const val PROJECT_MCP_UNAVAILABLE = "SERVICE_UNAVAILABLE"
private val UUID_RE = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

/** 요청이 들어온 공개 주소(Cloud Run은 X-Forwarded-Proto로 https). 셋업 프롬프트·SKILL.md에 적을 주소 */
private fun ApplicationCall.publicBase(): String {
    val o = request.origin
    val defaultPort = (o.scheme == "https" && o.serverPort == 443) || (o.scheme == "http" && o.serverPort == 80)
    return o.scheme + "://" + o.serverHost + (if (defaultPort) "" else ":" + o.serverPort)
}

private fun ApplicationCall.noStore() = response.headers.append(HttpHeaders.CacheControl, "no-store")

/** 토큰 이름·클라이언트 이름: 1~60자(앞뒤 공백 제거) */
private fun nameField(o: kotlinx.serialization.json.JsonObject, key: String): String {
    val v = Fields.str(o, key).trim()
    val n = v.codePointCount(0, v.length)
    if (n < 1 || n > MAX_NAME) rule(key, "1~${MAX_NAME}자여야 합니다")
    return v
}

private fun JsonObject.requireStringFields(vararg fields: String) {
    if (keys.any { it !in fields }) rule("body", "허용되지 않는 필드가 있습니다")
    for (field in fields) {
        if ((this[field] as? JsonPrimitive)?.isString != true) rule(field, "문자열이어야 합니다")
    }
}

/**
 * F6-3 AI 연동(F6-2 명세 §3.2·§3.3·§3.5).
 * - `/api/v1/mcp/tokens`·`setup-tickets`(T1~T4): JWT 전용 — PAT가 토큰을 만들지 못하게(`acceptPat=false`).
 * - `/api/v1/mcp/setup-tickets/redeem`(T5): 인증 없음, 티켓이 자격. 본문(티켓)은 로그에 남기지 않는다(CallLogging은 요청 줄만).
 * - `POST /mcp`: PAT 전용(`patOnly`) — `source=ai`는 이 인증 종류에서만 생긴다. 소유자 id는 PAT 검증 결과에서만(불변식 7).
 * - `GET /SKILL.md`: 인증 없음, 자원 파일의 `{{BASE_URL}}`만 요청 주소로 바꾼다(티켓·토큰은 자리표시자).
 */
fun Route.registerMcpRoutes(
    jwtVerifier: SupabaseJwtVerifier?,
    userService: UserService?,
    tokens: TokenService?,
    mcp: McpServer?,
    allowedOrigins: List<String>
) {
    fun tokenSvc() = tokens ?: throw ServiceUnavailableException()
    fun projectTokenSvc() = tokens ?: throw ServiceUnavailableException(code = PROJECT_MCP_UNAVAILABLE)

    fun Route.installProjectJwt() {
        install(AuthPlugin) {
            this.jwtVerifier = jwtVerifier
            this.userService = userService
            unavailableCode = PROJECT_MCP_UNAVAILABLE
        }
    }

    route("/api/v1/mcp") {
        route("tokens") {
            install(AuthPlugin) {
                this.jwtVerifier = jwtVerifier
                this.userService = userService
                acceptPat = false
            }
            // T1
            post {
                val auth = call.requireAuth()
                val name = nameField(call.receiveJsonLimited(JSON_BODY_LIMIT), "name")
                val created = tokenSvc().create(auth.userId, name)
                call.noStore()
                call.respond(HttpStatusCode.Created, created)
            }
            // T2
            get {
                val auth = call.requireAuth()
                call.noStore()
                call.respond(TokensResponse(tokenSvc().list(auth.userId)))
            }
            // T3: 형식이 틀린 id도 204(존재를 알리지 않는다)
            delete("{id}") {
                val auth = call.requireAuth()
                call.parameters["id"]?.takeIf { UUID_RE.matches(it) }?.let { tokenSvc().revoke(auth.userId, UUID.fromString(it)) }
                call.noStore()
                call.respond(HttpStatusCode.NoContent)
            }
        }
        route("setup-tickets") {
            // T4 — 인증 플러그인은 이 메서드 노드에만(T5 형제 경로에는 걸리지 않게)
            method(HttpMethod.Post) {
                install(AuthPlugin) {
                    this.jwtVerifier = jwtVerifier
                    this.userService = userService
                    acceptPat = false
                }
                handle {
                    val auth = call.requireAuth()
                    call.receiveJsonLimited(JSON_BODY_LIMIT)
                    val (ticket, expiresAt) = tokenSvc().issueTicket(auth.userId)
                    val base = call.publicBase()
                    call.noStore()
                    call.respond(HttpStatusCode.Created, TicketDto(ticket, expiresAt, "$base/mcp", "$base/SKILL.md"))
                }
            }
            // T5
            post("redeem") {
                val o = call.receiveJsonLimited(JSON_BODY_LIMIT)
                val ticket = Fields.str(o, "ticket")
                val isProject = ticket.startsWith(TokenService.PROJECT_TICKET_PREFIX)
                if (isProject) o.requireStringFields("ticket", "clientName")
                val clientName = nameField(o, "clientName")
                val mcpUrl = call.publicBase() + "/mcp"
                if (isProject) {
                    val (created, connectionId) = projectTokenSvc().redeemProject(ticket, clientName)
                    call.noStore()
                    call.respond(HttpStatusCode.Created, ProjectRedeemDto(
                        created.token, created.id, created.name, mcpUrl, connectionId.toString()
                    ))
                } else {
                    val created = tokenSvc().redeem(ticket, clientName)
                    call.noStore()
                    call.respond(HttpStatusCode.Created, RedeemDto(created.token, created.id, created.name, mcpUrl))
                }
            }
        }
        route("project-setup-tickets") {
            installProjectJwt()
            post {
                val auth = call.requireAuth()
                val input = call.receiveJsonLimited(JSON_BODY_LIMIT)
                val (ticket, expiresAt, connectionId) = when (Fields.str(input, "mode")) {
                    "existing" -> {
                        input.requireStringFields("mode", "projectId")
                        val id = Fields.uuidOrNull(Fields.str(input, "projectId")) ?: rule("projectId", "UUID여야 합니다")
                        projectTokenSvc().issueProjectTicket(auth.userId, id)
                    }
                    "new" -> {
                        input.requireStringFields("mode", "projectName")
                        val name = dyh.workspace.Requests.name(Fields.str(input, "projectName"), "projectName")
                        projectTokenSvc().issueNewProjectTicket(auth.userId, name)
                    }
                    else -> rule("mode", "existing 또는 new여야 합니다")
                }
                val base = call.publicBase()
                call.noStore()
                call.respond(HttpStatusCode.Created, ProjectTicketDto(
                    ticket, expiresAt, "$base/mcp", "$base/SKILL.md", connectionId.toString()
                ))
            }
            get("{connectionId}") {
                val auth = call.requireAuth()
                val id = call.parameters["connectionId"]?.let(Fields::uuidOrNull)
                    ?: rule("connectionId", "UUID여야 합니다")
                val status = projectTokenSvc().projectTicketStatus(auth.userId, id)
                call.noStore()
                call.respond(status)
            }
        }
        route("project-connections") {
            installProjectJwt()
            get {
                val auth = call.requireAuth()
                val connections = projectTokenSvc().listProjectConnections(auth.userId)
                call.noStore()
                call.respond(ProjectConnectionsResponse(connections))
            }
        }
    }

    route("/mcp") {
        install(AuthPlugin) {
            this.jwtVerifier = jwtVerifier
            this.userService = userService
            patOnly = true
            acceptProjectPat = true
        }
        post {
            val auth = call.requireAuth()
            val server = mcp ?: throw ServiceUnavailableException()
            // DNS 재바인딩 방어(2026-07-28 전송 절): Origin이 있으면 허용 출처여야 한다. CLI 클라이언트는 보내지 않는다
            val origin = call.request.headers[HttpHeaders.Origin]?.trimEnd('/')
            if (origin != null && origin !in allowedOrigins) {
                call.respondText(server.forbidden().toString(), ContentType.Application.Json, HttpStatusCode.Forbidden)
                return@post
            }
            val bytes = call.receiveBytesLimited(MCP_BODY_LIMIT)
            val result: McpHttpResult = if (!withinDepth(bytes, MAX_JSON_DEPTH)) McpHttpResult(HttpStatusCode.BadRequest, server.parseError()) else server.handle(call.request.headers, bytes, auth)
            call.noStore()
            val body = result.body
            if (body == null) call.respond(result.status)
            else call.respondText(body.toString(), ContentType.Application.Json, result.status)
        }
        // 무상태: GET 스트림·세션 삭제 없음
        get { call.respond(HttpStatusCode.MethodNotAllowed) }
        delete { call.respond(HttpStatusCode.MethodNotAllowed) }
    }

    get("/SKILL.md") {
        val text = McpText.file("SKILL.md").replace("{{BASE_URL}}", call.publicBase())
        call.response.headers.append(HttpHeaders.CacheControl, "no-cache")
        call.respondText(text, ContentType.parse("text/markdown; charset=utf-8"))
    }
}
