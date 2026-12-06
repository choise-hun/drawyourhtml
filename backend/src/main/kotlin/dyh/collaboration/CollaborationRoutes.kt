package dyh.collaboration

import dyh.api.ApiException
import dyh.api.InvalidInputException
import dyh.api.PayloadTooLarge
import dyh.api.receiveJsonLimited
import dyh.auth.AuthPlugin
import dyh.auth.SupabaseJwtVerifier
import dyh.auth.requireAuth
import dyh.user.UserService
import dyh.workspace.Role
import dyh.workspace.projectNotFound
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

@Serializable private data class InviteResponse(val invite: Invite)
@Serializable private data class MemberResponse(val member: Member)

private fun invalid(path: String): Nothing =
    throw InvalidInputException("입력을 확인해 주세요.", detail = buildJsonObject { put("path", path) })

private fun uuid(value: String?, path: String): UUID = collaborationUuid(value) ?: invalid(path)

private fun JsonObject.role(): Role = when (text("role")) {
    "editor" -> Role.EDITOR
    "viewer" -> Role.VIEWER
    else -> invalid("role")
}

private suspend fun ApplicationCall.body(vararg fields: String): JsonObject {
    val type = runCatching { request.contentType().withoutParameters() }.getOrNull()
    if (type != ContentType.Application.Json) {
        throw ApiException(HttpStatusCode.UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "JSON 본문이 필요해요.")
    }
    val body = try {
        receiveJsonLimited(4096)
    } catch (_: PayloadTooLarge) {
        throw ApiException(HttpStatusCode.PayloadTooLarge, "PAYLOAD_TOO_LARGE", "요청 본문이 너무 큽니다.")
    } catch (_: InvalidInputException) {
        invalid("body")
    }
    body.keys.firstOrNull { it !in fields }?.let { invalid(it) }
    return body
}

private fun ApplicationCall.noStore() = response.headers.append(HttpHeaders.CacheControl, "no-store")

private fun ApplicationCall.project(): UUID = collaborationUuid(parameters["p"]) ?: throw projectNotFound()

internal fun Route.registerCollaborationRoutes(
    verifier: SupabaseJwtVerifier?,
    users: UserService?,
    service: CollaborationService?,
    realtime: Realtime?,
) {
    // A dedicated selector keeps JWT-only authentication off sibling routes under /api/v1.
    val jwtOnly = createChild(object : RouteSelector() {
        override suspend fun evaluate(context: RoutingResolveContext, segmentIndex: Int) =
            RouteSelectorEvaluation.Transparent
    })
    jwtOnly.install(AuthPlugin) {
        jwtVerifier = verifier
        userService = users
        persistJwtUser = false
        unavailableCode = "COLLAB_UNAVAILABLE"
    }
    jwtOnly.route("/api/v1") {
        fun available() = service ?: throw collaborationUnavailable()
        route("/projects/{p}") {
            post("/realtime-ticket") {
                val rt = realtime ?: throw collaborationUnavailable()
                val ticket = try {
                    rt.issue(call.project(), call.requireAuth())
                } catch (limit: RealtimeTicketLimit) {
                    call.response.headers.append(HttpHeaders.RetryAfter, TICKET_TTL_SECONDS.toString())
                    throw limit
                }
                call.noStore()
                call.respond(HttpStatusCode.Created, ticket)
            }
            get("/sharing") {
                val sharing = available().sharing(call.project(), call.requireAuth().userId)
                call.noStore()
                call.respond(sharing)
            }
            post("/invitations") {
                val svc = available()
                val project = call.project()
                val user = call.requireAuth().userId
                svc.authorizeOwner(project, user)
                val body = call.body("invitationId", "email", "role")
                val id = uuid(body.text("invitationId"), "invitationId")
                val email = body.text("email")?.let(::normalizeEmail) ?: invalid("email")
                val (invite, created) = try {
                    svc.issue(project, user, id, email, body.role())
                } catch (e: DailyInvitationLimit) {
                    call.response.headers.append(HttpHeaders.RetryAfter, e.seconds.toString())
                    throw e
                }
                call.noStore()
                call.respond(if (created) HttpStatusCode.Created else HttpStatusCode.OK, InviteResponse(invite))
            }
            delete("/invitations/{i}") {
                val svc = available()
                val project = call.project()
                val user = call.requireAuth().userId
                svc.authorizeOwner(project, user)
                svc.revoke(project, user, uuid(call.parameters["i"], "invitationId"))
                call.noStore()
                call.respond(HttpStatusCode.NoContent)
            }
            patch("/members/{u}") {
                val svc = available()
                val project = call.project()
                val user = call.requireAuth().userId
                svc.authorizeOwner(project, user)
                val target = uuid(call.parameters["u"], "userId")
                val body = call.body("role", "expectedVersion")
                val member = svc.changeRole(project, user, target, body.role(), uuid(body.text("expectedVersion"), "expectedVersion"))
                call.noStore()
                call.respond(MemberResponse(member))
            }
            delete("/members/{u}") {
                val svc = available()
                val project = call.project()
                val user = call.requireAuth().userId
                svc.authorizeOwner(project, user)
                val target = uuid(call.parameters["u"], "userId")
                val params = call.request.queryParameters
                params.names().firstOrNull { it != "expectedVersion" }?.let { invalid(it) }
                val expected = uuid(params.getAll("expectedVersion")?.singleOrNull(), "expectedVersion")
                svc.remove(project, user, target, expected)
                call.noStore()
                call.respond(HttpStatusCode.NoContent)
            }
        }
        post("/invitations/accept") {
            val svc = available()
            val token = call.body("token").text("token") ?: throw inviteNotFound()
            val accepted = svc.accept(call.requireAuth(), checkNotNull(call.request.headers[HttpHeaders.Authorization]), token)
            call.noStore()
            call.respond(accepted)
        }
    }
}
