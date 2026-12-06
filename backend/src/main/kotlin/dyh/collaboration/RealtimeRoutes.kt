package dyh.collaboration

import dyh.api.ApiException
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.routing.*
import io.ktor.server.websocket.*
import io.ktor.websocket.*
import kotlinx.coroutines.channels.ClosedSendChannelException
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.SQLException
import java.time.Duration
import java.util.UUID

@Serializable private data class Ready(val type: String, val projectId: String, val role: String, val expiresAt: String)
@Serializable private data class Invalidate(val type: String, val projectId: String)
@Serializable private data class Presence(val type: String, val projectId: String, val onlineUserIds: List<String>)

private class SocketClosed(val code: Short) : RuntimeException()

private fun ApplicationCall.handshakeFailure(realtime: Realtime?, allowedOrigins: List<String>): ApiException? {
    val headers = request.headers
    val origin = headers.getAll(HttpHeaders.Origin)?.singleOrNull()
    val protocol = headers.getAll(HttpHeaders.SecWebSocketProtocol)?.singleOrNull()
    return when {
        realtime?.listening != true -> collaborationUnavailable()
        origin == null || origin !in allowedOrigins ->
            ApiException(HttpStatusCode.Forbidden, "ORIGIN_FORBIDDEN", "허용되지 않은 요청입니다.")
        protocol != REALTIME_PROTOCOL || !headers[HttpHeaders.Upgrade].equals("websocket", ignoreCase = true) ->
            ApiException(HttpStatusCode.BadRequest, "INVALID_INPUT", "입력을 확인해 주세요.",
                buildJsonObject { put("path", "subprotocol") })
        else -> null
    }
}

internal fun Application.installRealtimeHandshake(realtime: Realtime?, allowedOrigins: List<String>) {
    // This check precedes generic HTTP CORS and Ktor's subprotocol route selector.
    intercept(ApplicationCallPipeline.Setup) {
        if (call.request.httpMethod != HttpMethod.Get || call.request.path() != REALTIME_PATH) return@intercept
        call.handshakeFailure(realtime, allowedOrigins)?.let { throw it }
    }
}

internal fun Route.registerRealtimeSocket(realtime: Realtime?, allowedOrigins: List<String>) {
    val handshake = createRouteScopedPlugin("RealtimeHandshake") {
        onCall { call ->
            // Routing may match an encoded path that bypassed the raw URI check.
            call.handshakeFailure(realtime, allowedOrigins)?.let { throw it }
        }
    }
    webSocket(REALTIME_PATH, REALTIME_PROTOCOL) {
        try {
            if (realtime == null) throw SocketClosed(1013)
            val session = authenticate(realtime)
            try {
                serve(realtime, session)
            } finally {
                realtime.unregister(session)
            }
        } catch (reason: SocketClosed) {
            withTimeoutOrNull(5000) { close(CloseReason(reason.code, "")) }
        } catch (_: ClosedSendChannelException) {
            // The peer or the transport already closed the output.
        } catch (_: SQLException) {
            withTimeoutOrNull(5000) { close(CloseReason(1013, "")) }
        }
    }.install(handshake)
}

private val ticketPattern = Regex("[A-Za-z0-9_-]{43}")

private fun reject(frame: Frame): Short = when {
    frame is Frame.Binary -> 1003
    frame is Frame.Text && frame.data.size > 1024 -> 1009
    else -> 1008
}

private fun ticket(frame: Frame): String {
    if (frame !is Frame.Text || frame.data.size > 1024) throw SocketClosed(reject(frame))
    val body = try {
        Json.parseToJsonElement(frame.readText()) as? JsonObject
    } catch (_: SerializationException) {
        null
    }
    if (body == null || body.keys != setOf("type", "ticket") || body.text("type") != "auth") throw SocketClosed(1008)
    return body.text("ticket")?.takeIf(ticketPattern::matches) ?: throw SocketClosed(1008)
}

private suspend fun DefaultWebSocketServerSession.authenticate(rt: Realtime): RealtimeSession {
    if (!rt.beginAuth()) throw SocketClosed(1013)
    try {
        val frame = withTimeoutOrNull(5000) { incoming.receiveCatching() } ?: throw SocketClosed(1008)
        val admission = rt.consume(ticket(frame.getOrNull() ?: throw SocketClosed(1000))) ?: throw SocketClosed(1008)
        val member = rt.members(admission.project)[admission.user]
        if (member?.joinedAt != admission.joinedAt) throw SocketClosed(4404)
        if (!admission.expires.isAfter(rt.clock.instant())) throw SocketClosed(4401)
        val session = RealtimeSession(admission)
        if (!rt.register(session)) throw SocketClosed(1013)
        return session
    } finally {
        rt.endAuth()
    }
}

private fun RealtimeSession.ensureOpen(rt: Realtime) {
    if (stop.isCompleted) throw SocketClosed(1013)
    if (!admission.expires.isAfter(rt.clock.instant())) throw SocketClosed(4401)
}

private suspend fun RealtimeSession.current(rt: Realtime): Map<UUID, Membership> {
    ensureOpen(rt)
    val members = rt.members(admission.project)
    ensureOpen(rt)
    if (members[admission.user]?.joinedAt != admission.joinedAt) throw SocketClosed(4404)
    return members
}

private suspend inline fun <reified T> DefaultWebSocketServerSession.emit(rt: Realtime, session: RealtimeSession, signal: T) {
    session.ensureOpen(rt)
    if (withTimeoutOrNull(5000) {
            send(Frame.Text(Json.encodeToString(signal)))
            flush()
            true
        } == null) throw SocketClosed(1013)
}

private suspend fun DefaultWebSocketServerSession.serve(rt: Realtime, session: RealtimeSession) {
    val admission = session.admission
    val project = admission.project.toString()
    val first = session.current(rt).getValue(admission.user)
    emit(rt, session, Ready("ready", project, first.role.db, admission.expires.toString()))
    var previousPresence: List<String>? = null
    while (true) {
        if (rt.takeInvalidation(session)) {
            session.current(rt)
            emit(rt, session, Invalidate("invalidate", project))
        }
        val online = rt.online(admission.project, session.current(rt))
        if (online != previousPresence) {
            emit(rt, session, Presence("presence", project, online))
            previousPresence = online
        }
        val delayMillis = minOf(25000, Duration.between(rt.clock.instant(), admission.expires).toMillis().coerceAtLeast(1))
        val code = withTimeoutOrNull(delayMillis) {
            select<Short> {
                session.stop.onAwait { it }
                incoming.onReceiveCatching { result -> result.getOrNull()?.let(::reject) ?: 1000 }
                session.wake.onReceive { 0 }
            }
        }
        if (code != null && code != 0.toShort()) throw SocketClosed(code)
    }
}
