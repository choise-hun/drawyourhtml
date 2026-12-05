package dyh.routes

import dyh.api.ServiceUnavailableException
import dyh.api.receiveBytesLimited
import dyh.api.receiveJsonLimited
import dyh.auth.AuthPlugin
import dyh.auth.SupabaseJwtVerifier
import dyh.auth.requireAuth
import dyh.user.UserService
import dyh.workspace.AssetPutResponse
import dyh.workspace.AssetService
import dyh.workspace.FrameContent
import dyh.workspace.FileRequests
import dyh.workspace.FileResponse
import dyh.workspace.rule
import dyh.workspace.FrameKey
import dyh.workspace.MissingResponse
import dyh.workspace.PartService
import dyh.workspace.PartsResponse
import dyh.workspace.ProjectsResponse
import dyh.workspace.Requests
import dyh.workspace.WorkspaceService
import dyh.workspace.projectNotFound
import dyh.workspace.userJson
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

/** W4 요청 본문 상한(plan과 무관) */
private const val FRAME_BODY_LIMIT: Long = 8L * 1024 * 1024
private const val DOCUMENT_BODY_LIMIT: Long = 24L * 1024 * 1024
private const val JSON_BODY_LIMIT: Long = 64L * 1024

private val UUID_RE = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
private val VARIANT_PATH = setOf("single", "A", "B", "C")

/** 형식이 틀린 경로 값도 미존재와 같은 404(존재를 드러내지 않는다) */
private fun ApplicationCall.pathUuid(name: String): UUID =
    parameters[name]?.takeIf { UUID_RE.matches(it) }?.let(UUID::fromString) ?: throw projectNotFound()

private fun ApplicationCall.documentAccess(): Boolean {
    val values = request.headers.getAll("X-DYH-Documents") ?: return false
    if (values != listOf("2")) rule("X-DYH-Documents", "지원하는 버전은 2입니다")
    return true
}

private fun ApplicationCall.pathHash(): String =
    parameters["hex"]?.takeIf { FrameContent.HEX.matches(it) } ?: throw projectNotFound()

private fun ApplicationCall.pathFrameKey(): FrameKey {
    val v = parameters["v"]?.takeIf { it in VARIANT_PATH } ?: throw projectNotFound()
    val s = parameters["s"]?.takeIf { FrameContent.STATE_ID.matches(it) } ?: throw projectNotFound()
    return FrameKey(v, s)
}

/** 이력 revision(양의 정수). 형식이 틀리면 미존재와 같은 404 */
private fun ApplicationCall.pathRevision(): Long =
    parameters["rev"]?.takeIf { REVISION_RE.matches(it) }?.toLongOrNull() ?: throw projectNotFound()

private val REVISION_RE = Regex("^[1-9][0-9]{0,17}$")

private fun ApplicationCall.noStore() = response.headers.append(HttpHeaders.CacheControl, "no-store")

/** 앞부분 JSON 객체 뒤에 저장된 본문 문자열을 다시 파싱하지 않고 잇는다(W15) */
private suspend fun ApplicationCall.respondSpliced(head: String, key: String, raw: String) {
    noStore()
    val text = head.dropLast(1) + (if (head.length > 2) "," else "") + "\"" + key + "\":" + raw + "}"
    respondText(text, ContentType.Application.Json)
}

/**
 * `/api/v1/projects/…` 작업공간 API(§4.2 R1~R16, F6-2 R17~R19). 전부 JWT 전용(W19). 소유자·사용자 id는 `requireAuth()`에서만 얻는다(불변식 7).
 * 본문 파싱·검증·재직렬화·gzip·해시는 여기(트랜잭션 밖)에서 끝내고 서비스에 넘긴다(불변식 6).
 */
fun Route.registerWorkspaceRoutes(
    jwtVerifier: SupabaseJwtVerifier?,
    userService: UserService?,
    workspace: WorkspaceService?,
    assets: AssetService?,
    parts: PartService?
) {
    route("/api/v1/projects") {
        install(AuthPlugin) {
            this.jwtVerifier = jwtVerifier
            this.userService = userService
            acceptPat = false
        }
        // DB가 없으면 AuthPlugin이 먼저 503으로 끊는다. 서비스만 빠진 구성도 같은 503
        fun ws() = workspace ?: throw ServiceUnavailableException()
        fun assetSvc() = assets ?: throw ServiceUnavailableException()
        fun partSvc() = parts ?: throw ServiceUnavailableException()

        // R1
        get {
            val auth = call.requireAuth()
            call.noStore()
            call.respond(ProjectsResponse(ws().listProjects(auth.userId)))
        }
        // R2
        post {
            val auth = call.requireAuth()
            val req = Requests.projectCreate(call.receiveJsonLimited(JSON_BODY_LIMIT))
            val (dto, created) = ws().createProject(auth.userId, req)
            call.noStore()
            call.respond(if (created) HttpStatusCode.Created else HttpStatusCode.OK, dto)
        }

        route("{pid}") {
            // R3
            get {
                val auth = call.requireAuth()
                val pid = call.pathUuid("pid")
                call.noStore()
                call.respond(ws().getProject(auth.userId, pid))
            }
            // R4
            patch {
                val auth = call.requireAuth()
                val pid = call.pathUuid("pid")
                val name = Requests.rename(call.receiveJsonLimited(JSON_BODY_LIMIT))
                call.noStore()
                call.respond(ws().renameProject(auth.userId, pid, name))
            }
            // R5
            delete {
                val auth = call.requireAuth()
                val pid = call.pathUuid("pid")
                ws().deleteProject(auth.userId, pid)
                call.noStore()
                call.respond(HttpStatusCode.NoContent)
            }

            route("document") {
                // R6
                get {
                    val auth = call.requireAuth()
                    val pid = call.pathUuid("pid")
                    call.noStore()
                    call.respond(ws().getDocument(auth.userId, pid))
                }
                // R7
                put {
                    val auth = call.requireAuth()
                    val pid = call.pathUuid("pid")
                    val body = call.receiveJsonLimited(DOCUMENT_BODY_LIMIT)
                    val prepared = FrameContent.prepareDocument(Requests.document(body))
                    call.noStore()
                    call.respond(ws().replaceDocument(auth.userId, pid, prepared))
                }
            }

            route("documents") {
                get {
                    val raw = call.request.queryParameters["limit"]
                    val limit = raw?.toIntOrNull() ?: if (raw == null) 50 else rule("limit", "정수가 필요합니다")
                    call.noStore()
                    call.respond(ws().listDesignFiles(call.requireAuth().userId, call.pathUuid("pid"), limit, call.request.queryParameters["cursor"]))
                }
                post {
                    val user = call.requireAuth().userId
                    val pid = call.pathUuid("pid")
                    val req = FileRequests.create(call.receiveJsonLimited(DOCUMENT_BODY_LIMIT))
                    val result = ws().createDesignFile(user, pid, req)
                    call.noStore()
                    call.respond(if (result.created) HttpStatusCode.Created else HttpStatusCode.OK, result.file)
                }
                get("{did}") {
                    call.noStore()
                    call.respond(ws().getDesignFile(call.requireAuth().userId, call.pathUuid("pid"), call.pathUuid("did")))
                }
                patch("{did}") {
                    val user = call.requireAuth().userId
                    val pid = call.pathUuid("pid")
                    val did = call.pathUuid("did")
                    val req = FileRequests.rename(call.receiveJsonLimited(JSON_BODY_LIMIT))
                    call.noStore()
                    call.respond(FileResponse(ws().renameDesignFile(user, pid, did, req)))
                }
            }

            route("documents/{did}/frames/{v}/{s}") {
                // R8
                get {
                    val auth = call.requireAuth()
                    val pid = call.pathUuid("pid")
                    val did = call.pathUuid("did")
                    val key = call.pathFrameKey()
                    val row = ws().getFrame(auth.userId, pid, did, key, documentAccess = call.documentAccess())
                    val content = FrameContent.gunzip(row.contentGz)
                    val head = buildJsonObject {
                        put("documentId", row.documentId.toString())
                        put("variantId", row.variantId)
                        put("stateId", row.stateId)
                        put("revision", row.revision)
                        put("updatedAt", row.updatedAt)
                        put("updatedBy", userJson(row.updatedBy) ?: JsonNull)
                        put("source", row.source)
                    }.toString()
                    call.respondSpliced(head, "content", content)
                }
                // R9
                put {
                    val auth = call.requireAuth()
                    val pid = call.pathUuid("pid")
                    val did = call.pathUuid("did")
                    val key = call.pathFrameKey()
                    val req = Requests.framePut(call.receiveJsonLimited(FRAME_BODY_LIMIT))
                    val refs = FrameContent.validateFrame(req.content, "content")
                    val gz = FrameContent.gzip(FrameContent.encode(req.content))
                    val saved = ws().saveFrame(auth.userId, pid, did, key, req, gz, refs, documentAccess = call.documentAccess())
                    call.noStore()
                    call.respond(saved)
                }

                route("history") {
                    // R17
                    get {
                        val auth = call.requireAuth()
                        val pid = call.pathUuid("pid")
                        val did = call.pathUuid("did")
                        val key = call.pathFrameKey()
                        call.noStore()
                        call.respond(ws().listHistory(auth.userId, pid, did, key, documentAccess = call.documentAccess()))
                    }
                    route("{rev}") {
                        // R18
                        get {
                            val auth = call.requireAuth()
                            val pid = call.pathUuid("pid")
                            val did = call.pathUuid("did")
                            val key = call.pathFrameKey()
                            val rev = call.pathRevision()
                            val row = ws().getHistory(auth.userId, pid, did, key, rev, documentAccess = call.documentAccess())
                            val content = FrameContent.gunzip(row.contentGz)
                            val head = buildJsonObject {
                                put("revision", row.item.revision)
                                put("createdAt", row.item.createdAt)
                                put("author", userJson(row.item.author) ?: JsonNull)
                                put("source", row.item.source)
                            }.toString()
                            call.respondSpliced(head, "content", content)
                        }
                        // R19
                        post("restore") {
                            val auth = call.requireAuth()
                            val pid = call.pathUuid("pid")
                            val did = call.pathUuid("did")
                            val key = call.pathFrameKey()
                            val rev = call.pathRevision()
                            val (base, saveId) = Requests.restore(call.receiveJsonLimited(JSON_BODY_LIMIT))
                            val saved = ws().restoreHistory(auth.userId, pid, did, key, rev, base, saveId, documentAccess = call.documentAccess())
                            call.noStore()
                            call.respond(saved)
                        }
                    }
                }
            }

            route("assets") {
                // R10
                post("missing") {
                    val auth = call.requireAuth()
                    val pid = call.pathUuid("pid")
                    val hashes = Requests.missing(call.receiveJsonLimited(JSON_BODY_LIMIT))
                    call.noStore()
                    call.respond(MissingResponse(assetSvc().missing(auth.userId, pid, hashes)))
                }
                route("{hex}") {
                    // R11
                    put {
                        val auth = call.requireAuth()
                        val pid = call.pathUuid("pid")
                        val hex = call.pathHash()
                        val bytes = call.receiveBytesLimited(AssetService.MAX_ASSET_BYTES)
                        val created = assetSvc().put(
                            auth.userId, pid, hex, call.request.headers[HttpHeaders.ContentType], bytes
                        )
                        call.noStore()
                        call.respond(
                            if (created) HttpStatusCode.Created else HttpStatusCode.OK,
                            AssetPutResponse(hex, bytes.size)
                        )
                    }
                    // R12 — W17 헤더: SVG를 API 출처에서 직접 열어도 스크립트가 돌지 않게
                    get {
                        val auth = call.requireAuth()
                        val pid = call.pathUuid("pid")
                        val hex = call.pathHash()
                        val (mime, bytes) = assetSvc().get(auth.userId, pid, hex)
                        call.response.headers.append(HttpHeaders.CacheControl, "private, max-age=31536000, immutable")
                        call.response.headers.append(
                            "Content-Security-Policy",
                            "default-src 'none'; style-src 'unsafe-inline'; sandbox"
                        )
                        call.response.headers.append(HttpHeaders.ContentDisposition, "attachment")
                        call.respondBytes(bytes, ContentType.parse(mime))
                    }
                }
            }

            route("parts") {
                // R13
                get {
                    val auth = call.requireAuth()
                    val pid = call.pathUuid("pid")
                    call.noStore()
                    call.respond(PartsResponse(partSvc().list(auth.userId, pid)))
                }
                route("{partId}") {
                    // R14
                    get {
                        val auth = call.requireAuth()
                        val pid = call.pathUuid("pid")
                        val partId = call.pathUuid("partId")
                        val nodes = FrameContent.gunzip(partSvc().get(auth.userId, pid, partId))
                        call.respondSpliced(buildJsonObject { put("id", partId.toString()) }.toString(), "nodes", nodes)
                    }
                    // R15
                    put {
                        val auth = call.requireAuth()
                        val pid = call.pathUuid("pid")
                        val partId = call.pathUuid("partId")
                        val prepared = PartService.prepare(Requests.partPut(call.receiveJsonLimited(FRAME_BODY_LIMIT)))
                        val (summary, created) = partSvc().put(auth.userId, pid, partId, prepared)
                        call.noStore()
                        call.respond(if (created) HttpStatusCode.Created else HttpStatusCode.OK, summary)
                    }
                    // R16
                    delete {
                        val auth = call.requireAuth()
                        val pid = call.pathUuid("pid")
                        val partId = call.pathUuid("partId")
                        partSvc().delete(auth.userId, pid, partId)
                        call.noStore()
                        call.respond(HttpStatusCode.NoContent)
                    }
                }
            }
        }
    }
}
