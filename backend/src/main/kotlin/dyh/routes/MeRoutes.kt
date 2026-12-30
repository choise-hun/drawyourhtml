package dyh.routes

import authkit.SupabaseJwtVerifier
import dyh.auth.AuthKind
import dyh.auth.AuthPlugin
import dyh.auth.requireAuth
import dyh.user.UserService
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.Serializable

@Serializable
data class MeResponse(
    val id: String,
    val email: String,
    val displayName: String,
    val drawingVersion: Int,
    val annotationVersion: Int,
    val authKind: String
)

/** `GET /api/v1/me` — JWT와 PAT 둘 다 받는다(C9). 응답은 인증 단계에서 얻은 사용자 정보 그대로 */
fun Route.registerMeRoutes(jwtVerifier: SupabaseJwtVerifier?, userService: UserService?) {
    route("/api/v1/me") {
        install(AuthPlugin) {
            this.jwtVerifier = jwtVerifier
            this.userService = userService
            acceptPat = true
        }
        get {
            val auth = call.requireAuth()
            call.respond(
                MeResponse(
                    drawingVersion = 1,
                    annotationVersion = 1,
                    id = auth.userId.toString(),
                    email = auth.email,
                    displayName = auth.displayName,
                    authKind = when (auth.kind) {
                        AuthKind.JWT -> "jwt"
                        AuthKind.PAT -> "pat"
                    }
                )
            )
        }
    }
}
