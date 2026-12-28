// 출처: doloop ce8fc6b src/test/kotlin/<doloop 패키지>/support/ApiTestSupport.kt (부분 복사)
// 수정: TestJwt(46-139)에 iss·aud·alg·kid·nbf·is_anonymous·서명 키 변형 인자와 RSA 키 추가,
// configureApiTestApp(298-331) 축소, assertStandardError(333-358)를 C8 모양으로 재작성, TestDb·TestPat·MutableClock 신규
// F5-2: TestDb.reset에 작업공간 표, TestMember·TestUser·Ws(작업공간 픽스처) 신규, configureApiTestApp planLimits
package dyh.support

import authkit.StaticJwksProvider
import authkit.SupabaseAuthConfig
import dyh.auth.PatTokens
import dyh.collaboration.CollaborationConfig
import dyh.db.DatabaseConfig
import dyh.db.DatabaseFactory
import dyh.db.PersonalAccessTokensTable
import dyh.db.PostgresTestContainer
import dyh.db.FrameHistoryTable
import dyh.db.FramesTable
import dyh.db.ProjectMembersTable
import dyh.db.UsersTable
import dyh.module
import dyh.workspace.AssetService
import dyh.workspace.Plan
import dyh.workspace.PlanLimits
import io.ktor.client.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.testing.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.SortOrder
import org.jetbrains.exposed.sql.and
import org.jetbrains.exposed.sql.deleteAll
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.update
import org.jetbrains.exposed.sql.transactions.transaction
import java.math.BigInteger
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.interfaces.RSAPublicKey
import java.security.spec.ECGenParameterSpec
import java.time.Clock
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.Base64
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertTrue

object TestJwt {
    private const val TEST_SUPABASE_URL = "https://testproj.supabase.co"
    const val TEST_ISSUER = "$TEST_SUPABASE_URL/auth/v1"
    const val TEST_AUDIENCE = "authenticated"
    const val EC_KID = "test-ec-key-1"
    const val RSA_KID = "test-rsa-key-1"

    val FIXED_NOW: Instant = Instant.parse("2026-10-30T12:00:00Z")
    val TEST_CLOCK: Clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC)
    private val urlEncoder = Base64.getUrlEncoder().withoutPadding()

    private val ecKeyPair: KeyPair = KeyPairGenerator.getInstance("EC").apply {
        initialize(ECGenParameterSpec("secp256r1"))
    }.generateKeyPair()

    /** JWKS에 없는 키(위조 서명용) */
    val wrongEcKeyPair: KeyPair = KeyPairGenerator.getInstance("EC").apply {
        initialize(ECGenParameterSpec("secp256r1"))
    }.generateKeyPair()

    private val rsaKeyPair: KeyPair = KeyPairGenerator.getInstance("RSA").apply {
        initialize(2048)
    }.generateKeyPair()

    val jwksJson: String
    val authConfig: SupabaseAuthConfig

    init {
        val ecPub = ecKeyPair.public as ECPublicKey
        val rsaPub = rsaKeyPair.public as RSAPublicKey
        jwksJson = buildJsonObject {
            putJsonArray("keys") {
                addJsonObject {
                    put("kty", "EC")
                    put("crv", "P-256")
                    put("alg", "ES256")
                    put("use", "sig")
                    put("kid", EC_KID)
                    put("x", urlEncoder.encodeToString(toFixedUnsignedBytes(ecPub.w.affineX, 32)))
                    put("y", urlEncoder.encodeToString(toFixedUnsignedBytes(ecPub.w.affineY, 32)))
                }
                addJsonObject {
                    put("kty", "RSA")
                    put("alg", "RS256")
                    put("use", "sig")
                    put("kid", RSA_KID)
                    put("n", urlEncoder.encodeToString(toUnsignedBytes(rsaPub.modulus)))
                    put("e", urlEncoder.encodeToString(toUnsignedBytes(rsaPub.publicExponent)))
                }
            }
        }.toString()

        val jwksProvider = StaticJwksProvider.fromJwksJson(jwksJson)
        authConfig = SupabaseAuthConfig(
            issuer = TEST_ISSUER,
            audience = TEST_AUDIENCE,
            jwksProvider = jwksProvider,
            clock = TEST_CLOCK
        )
    }

    private fun toUnsignedBytes(bigInt: BigInteger): ByteArray {
        val bytes = bigInt.toByteArray()
        return if (bytes.size > 1 && bytes[0] == 0.toByte()) {
            bytes.copyOfRange(1, bytes.size)
        } else {
            bytes
        }
    }

    private fun toFixedUnsignedBytes(bigInt: BigInteger, length: Int): ByteArray {
        val unsigned = toUnsignedBytes(bigInt)
        return when {
            unsigned.size == length -> unsigned
            unsigned.size > length -> unsigned.copyOfRange(unsigned.size - length, unsigned.size)
            else -> ByteArray(length).also {
                System.arraycopy(unsigned, 0, it, length - unsigned.size, unsigned.size)
            }
        }
    }

    /**
     * 테스트 토큰. 기본값은 유효한 ES256 토큰이고, 인자 하나만 바꿔 각 검증 실패를 만든다.
     * `alg`가 ES256이 아니어도 서명은 EC 키로 한다(검증기가 alg 단계에서 거부해야 한다).
     */
    fun token(
        sub: String,
        email: String = "player@example.com",
        exp: Long = FIXED_NOW.epochSecond + 3600,
        nbf: Long? = null,
        iss: String = TEST_ISSUER,
        aud: String = TEST_AUDIENCE,
        alg: String = "ES256",
        kid: String = EC_KID,
        isAnonymous: Boolean? = null,
        fullName: String? = null,
        privateKey: PrivateKey = ecKeyPair.private,
        clientId: String? = null
    ): String {
        val headerJson = buildJsonObject {
            put("alg", alg)
            put("typ", "JWT")
            put("kid", kid)
        }.toString()

        val payloadJson = buildJsonObject {
            put("iss", iss)
            put("aud", aud)
            put("sub", sub)
            put("email", email)
            put("exp", exp)
            if (clientId != null) put("client_id", clientId)
            if (nbf != null) put("nbf", nbf)
            if (isAnonymous != null) put("is_anonymous", isAnonymous)
            if (fullName != null) putJsonObject("user_metadata") { put("full_name", fullName) }
        }.toString()

        val headerB64 = urlEncoder.encodeToString(headerJson.toByteArray(Charsets.UTF_8))
        val payloadB64 = urlEncoder.encodeToString(payloadJson.toByteArray(Charsets.UTF_8))
        val signingInput = "$headerB64.$payloadB64".toByteArray(Charsets.US_ASCII)

        val signatureBytes = Signature.getInstance("SHA256withECDSAinP1363Format").run {
            initSign(privateKey)
            update(signingInput)
            sign()
        }

        val sigB64 = urlEncoder.encodeToString(signatureBytes)
        return "$headerB64.$payloadB64.$sigB64"
    }

    /** 헤더·페이로드 JSON 원문을 그대로 EC 키로 서명한다(비원시 클레임 같은 비정상 모양을 만들 때) */
    fun rawToken(headerJson: String, payloadJson: String): String {
        val headerB64 = urlEncoder.encodeToString(headerJson.toByteArray(Charsets.UTF_8))
        val payloadB64 = urlEncoder.encodeToString(payloadJson.toByteArray(Charsets.UTF_8))
        val signingInput = "$headerB64.$payloadB64".toByteArray(Charsets.US_ASCII)
        val sig = Signature.getInstance("SHA256withECDSAinP1363Format").run {
            initSign(ecKeyPair.private)
            update(signingInput)
            sign()
        }
        return "$headerB64.$payloadB64.${urlEncoder.encodeToString(sig)}"
    }

    fun token(sub: UUID, email: String = "player@example.com", fullName: String? = null): String =
        token(sub = sub.toString(), email = email, fullName = fullName)
}

/** 한 JVM에서 컨테이너 DB 하나를 마이그레이션해 공유한다. 테스트마다 [reset]으로 비운다 */
object TestDb {
    val config: DatabaseConfig by lazy { PostgresTestContainer.getConfig() }
    val database: Database by lazy { DatabaseFactory.init(config).second }

    fun reset() {
        transaction(database) {
            // 작업공간 표(V3)는 projects를 참조하므로 연쇄로 함께 비운다
            exec("TRUNCATE projects CASCADE")
            PersonalAccessTokensTable.deleteAll()
            UsersTable.deleteAll()
        }
    }

    fun setPlan(id: UUID, plan: String) {
        transaction(database) {
            UsersTable.update({ UsersTable.id eq id }) { it[UsersTable.plan] = plan }
        }
    }

    fun userCount(): Long = transaction(database) { UsersTable.selectAll().count() }

    fun insertUser(id: UUID, email: String = "", displayName: String = "") {
        transaction(database) {
            UsersTable.insert {
                it[UsersTable.id] = id
                it[UsersTable.email] = email
                it[UsersTable.displayName] = displayName
            }
        }
    }
}

/** 프로젝트 멤버 행을 직접 넣는다(초대 API는 F5-4). viewer·editor 테스트용 */
object TestMember {
    fun insert(projectId: UUID, userId: UUID, role: String) {
        transaction(TestDb.database) {
            ProjectMembersTable.insert {
                it[ProjectMembersTable.projectId] = projectId
                it[ProjectMembersTable.userId] = userId
                it[ProjectMembersTable.role] = role
                it[createdAt] = OffsetDateTime.ofInstant(TestJwt.FIXED_NOW, ZoneOffset.UTC)
            }
        }
    }
}

/** 이름이 정해진 테스트 사용자(행을 먼저 만들어 displayName을 고정한다) */
data class TestUser(val id: UUID, val name: String) {
    val bearer: String get() = "Bearer " + TestJwt.token(id)

    companion object {
        fun create(name: String, plan: String = "free"): TestUser {
            val id = UUID.randomUUID()
            TestDb.insertUser(id, email = "$name@example.com", displayName = name)
            if (plan != "free") TestDb.setPlan(id, plan)
            return TestUser(id, name)
        }
    }
}

object TestPat {
    /** 사용자 행이 있어야 한다. 원문을 돌려준다(DB에는 해시만) */
    fun insert(
        userId: UUID,
        revokedAt: Instant? = null,
        expiresAt: Instant? = null
    ): String {
        val (raw, hash) = PatTokens.generate()
        transaction(TestDb.database) {
            PersonalAccessTokensTable.insert {
                it[id] = UUID.randomUUID()
                it[PersonalAccessTokensTable.userId] = userId
                it[tokenHash] = hash
                it[tokenHint] = raw.substring(PatTokens.PREFIX.length, PatTokens.PREFIX.length + 4)
                it[PersonalAccessTokensTable.revokedAt] = revokedAt?.let { t -> OffsetDateTime.ofInstant(t, ZoneOffset.UTC) }
                it[PersonalAccessTokensTable.expiresAt] = expiresAt?.let { t -> OffsetDateTime.ofInstant(t, ZoneOffset.UTC) }
            }
        }
        return raw
    }

    fun lastUsedAt(raw: String): Instant? = transaction(TestDb.database) {
        PersonalAccessTokensTable.selectAll()
            .where { PersonalAccessTokensTable.tokenHash eq PatTokens.hash(raw) }
            .single()[PersonalAccessTokensTable.lastUsedAt]
            ?.toInstant()
    }
}

/** 테스트 안에서 시각을 옮길 수 있는 시계 */
class MutableClock(var now: Instant = TestJwt.FIXED_NOW) : Clock() {
    override fun getZone(): ZoneId = ZoneOffset.UTC
    override fun withZone(zone: ZoneId?): Clock = this
    override fun instant(): Instant = now
}

const val TEST_ORIGIN = "http://localhost:3000"

fun ApplicationTestBuilder.configureApiTestApp(
    dbConfig: DatabaseConfig? = TestDb.config,
    authConfig: SupabaseAuthConfig? = TestJwt.authConfig,
    clock: Clock = TestJwt.TEST_CLOCK,
    planLimits: (Plan) -> PlanLimits = PlanLimits::of,
    collaborationConfig: CollaborationConfig? = null
) {
    application {
        module(
            dbConfig = dbConfig?.copy(runMigrations = false, maximumPoolSize = 3),
            authConfig = authConfig,
            allowedOrigins = listOf(TEST_ORIGIN),
            appEnv = "test",
            clock = clock,
            planLimits = planLimits,
            collaborationConfig = collaborationConfig
        )
    }
}

/** C8: 최상위 키는 `error` 하나, 그 아래는 정확히 code·message·detail(없으면 null) */
fun assertStandardError(bodyText: String, expectedCode: String): JsonObject {
    val root = Json.parseToJsonElement(bodyText).jsonObject
    assertEquals(setOf("error"), root.keys, "에러 응답 최상위 키는 error 하나여야 한다: $bodyText")
    val error = root.getValue("error").jsonObject
    assertEquals(setOf("code", "message", "detail"), error.keys, "error 하위 키는 code·message·detail: $bodyText")
    assertEquals(expectedCode, error.getValue("code").jsonPrimitive.content)
    assertTrue(error.getValue("message").jsonPrimitive.content.isNotBlank())
    val detail = error.getValue("detail")
    assertTrue(detail is JsonNull || detail is JsonObject, "detail은 null 또는 객체")
    return error
}

/** 작업공간(F5-2) 테스트 픽스처: 본문 생성기·HTTP 호출·DB 조회 */
object Ws {
    private val PNG_SIG = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

    /** PNG 시그니처 + 씨앗 문자열(씨앗마다 다른 해시) */
    fun png(seed: String): ByteArray = PNG_SIG + seed.toByteArray()

    fun hex(bytes: ByteArray): String = AssetService.sha256Hex(bytes)

    fun ref(hex: String) = "sha256:$hex"

    fun leaf(id: String, text: String = "hi", extra: JsonObjectBuilder.() -> Unit = {}): JsonObject = buildJsonObject {
        put("id", id)
        put("kind", "text")
        put("x", 10)
        put("y", 20.5)
        put("text", text)
        extra()
    }

    fun content(bg: String, nodes: List<JsonObject> = listOf(leaf("n1")), groups: List<JsonObject> = emptyList()): JsonObject =
        buildJsonObject {
            putJsonObject("board") {
                put("width", 390)
                put("height", 844)
                put("backgroundAsset", ref(bg))
                put("original", JsonArray(nodes))
            }
            put("nodes", JsonArray(nodes))
            put("groups", JsonArray(groups))
        }

    fun frame(
        variantId: String,
        stateId: String,
        content: JsonObject,
        kind: String = "screen",
        base: String? = null,
        actions: List<JsonObject> = emptyList()
    ): JsonObject = buildJsonObject {
        put("variantId", variantId)
        put("stateId", stateId)
        put("label", stateId)
        put("kind", kind)
        put("baseStateId", base)
        put("actions", JsonArray(actions))
        put("content", content)
    }

    fun singleDoc(documentId: UUID, expected: UUID?, content: JsonObject): JsonObject = buildJsonObject {
        put("documentId", documentId.toString())
        put("expectedDocumentId", expected?.toString())
        put("kind", "single")
        put("specVersion", null as Int?)
        put("variants", JsonArray(emptyList()))
        put("frames", JsonArray(listOf(frame("single", "default", content))))
    }

    /** variants: 후보 id → stateIds. overlays: (후보, 상태) → base. frames를 바꾸려면 [mutateFrames] */
    fun specDoc(
        documentId: UUID,
        expected: UUID?,
        content: JsonObject,
        variants: List<Pair<String, List<String>>> = listOf("A" to listOf("default", "empty"), "B" to listOf("default")),
        overlays: Map<Pair<String, String>, String?> = emptyMap(),
        mutateFrames: (MutableList<JsonObject>) -> Unit = {}
    ): JsonObject {
        val frames = variants.flatMap { (v, states) ->
            states.map { s ->
                val key = v to s
                if (key in overlays) frame(v, s, content, kind = "overlay", base = overlays[key]) else frame(v, s, content)
            }
        }.toMutableList()
        mutateFrames(frames)
        return buildJsonObject {
            put("documentId", documentId.toString())
            put("expectedDocumentId", expected?.toString())
            put("kind", "spec")
            put("specVersion", 1)
            putJsonArray("variants") {
                variants.forEachIndexed { i, (v, states) ->
                    addJsonObject {
                        put("id", v)
                        put("label", "$v · 후보")
                        put("recommended", i == 0)
                        put("stateIds", JsonArray(states.map(::JsonPrimitive)))
                        put("stateLabels", JsonArray(states.map(::JsonPrimitive)))
                    }
                }
            }
            put("frames", JsonArray(frames))
        }
    }

    suspend fun HttpClient.call(method: HttpMethod, path: String, user: TestUser?, body: JsonElement? = null): HttpResponse =
        request(path) {
            this.method = method
            if (user != null) header(HttpHeaders.Authorization, user.bearer)
            if (body != null) setBody(TextContent(body.toString(), ContentType.Application.Json))
        }

    suspend fun HttpClient.createProject(user: TestUser, id: UUID = UUID.randomUUID(), name: String = "프로젝트"): UUID {
        val res = call(HttpMethod.Post, "/api/v1/projects", user, buildJsonObject {
            put("id", id.toString())
            put("name", name)
        })
        assertEquals(HttpStatusCode.Created, res.status, res.bodyAsText())
        return id
    }

    suspend fun HttpClient.putAsset(user: TestUser, pid: UUID, bytes: ByteArray, type: String = "image/png", hex: String = hex(bytes)): HttpResponse =
        request("/api/v1/projects/$pid/assets/$hex") {
            method = HttpMethod.Put
            header(HttpHeaders.Authorization, user.bearer)
            setBody(ByteArrayContent(bytes, ContentType.parse(type)))
        }

    suspend fun HttpClient.putDocument(user: TestUser, pid: UUID, body: JsonObject): HttpResponse =
        call(HttpMethod.Put, "/api/v1/projects/$pid/document", user, body)

    fun framePath(pid: UUID, did: UUID, v: String = "single", s: String = "default") =
        "/api/v1/projects/$pid/documents/$did/frames/$v/$s"

    fun saveBody(base: Long, saveId: UUID, content: JsonObject) = buildJsonObject {
        put("baseRevision", base)
        put("saveId", saveId.toString())
        put("content", content)
    }

    suspend fun HttpClient.saveFrame(
        user: TestUser, pid: UUID, did: UUID, base: Long, saveId: UUID, content: JsonObject,
        v: String = "single", s: String = "default"
    ): HttpResponse = call(HttpMethod.Put, framePath(pid, did, v, s), user, saveBody(base, saveId, content))

    /** 소유자 프로젝트 + 배경 자산 + single 문서(revision 1) */
    data class Setup(val pid: UUID, val did: UUID, val bg: String, val content: JsonObject)

    suspend fun HttpClient.projectWithDoc(owner: TestUser, seed: String = "bg"): Setup {
        val pid = createProject(owner)
        val bytes = png(seed)
        assertEquals(HttpStatusCode.Created, putAsset(owner, pid, bytes).status)
        val bg = hex(bytes)
        val did = UUID.randomUUID()
        val content = content(bg)
        val res = putDocument(owner, pid, singleDoc(did, null, content))
        assertEquals(HttpStatusCode.OK, res.status, res.bodyAsText())
        return Setup(pid, did, bg, content)
    }

    fun body(res: String): JsonObject = Json.parseToJsonElement(res).jsonObject

    fun count(sql: String): Long = transaction(TestDb.database) {
        exec(sql) { rs -> rs.next(); rs.getLong(1) } ?: 0L
    }

    fun frameRevision(pid: UUID, did: UUID, v: String = "single", s: String = "default"): Long? = transaction(TestDb.database) {
        FramesTable.select(FramesTable.revision)
            .where { (FramesTable.projectId eq pid) and (FramesTable.documentId eq did) and (FramesTable.variantId eq v) and (FramesTable.stateId eq s) }
            .singleOrNull()?.get(FramesTable.revision)
    }

    fun frameContentGz(pid: UUID, did: UUID, v: String = "single", s: String = "default"): ByteArray = transaction(TestDb.database) {
        FramesTable.select(FramesTable.content)
            .where { (FramesTable.projectId eq pid) and (FramesTable.documentId eq did) and (FramesTable.variantId eq v) and (FramesTable.stateId eq s) }
            .single()[FramesTable.content]
    }

    /** (revision, content gzip) 오름차순 */
    fun history(pid: UUID): List<Pair<Long, ByteArray>> = transaction(TestDb.database) {
        FrameHistoryTable.select(FrameHistoryTable.revision, FrameHistoryTable.content)
            .where { FrameHistoryTable.projectId eq pid }
            .orderBy(FrameHistoryTable.revision to SortOrder.ASC)
            .map { it[FrameHistoryTable.revision] to it[FrameHistoryTable.content] }
    }

    /** 프로젝트 하나의 행 수 요약(DB 불변 단언용) */
    fun snapshot(pid: UUID): List<Any?> = listOf(
        count("SELECT count(*) FROM projects WHERE id = '$pid'"),
        count("SELECT count(*) FROM project_members WHERE project_id = '$pid'"),
        count("SELECT count(*) FROM frames WHERE project_id = '$pid'"),
        count("SELECT COALESCE(SUM(revision), 0) FROM frames WHERE project_id = '$pid'"),
        count("SELECT count(*) FROM frame_history WHERE project_id = '$pid'"),
        count("SELECT count(*) FROM project_assets WHERE project_id = '$pid'"),
        count("SELECT count(*) FROM project_parts WHERE project_id = '$pid'"),
        transaction(TestDb.database) {
            exec("SELECT name || '|' || COALESCE(document_id::text, '') FROM projects WHERE id = '$pid'") { rs ->
                if (rs.next()) rs.getString(1) else null
            }
        }
    )
}
