package dyh.workspace

import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.*
import java.io.ByteArrayOutputStream
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/** 검증·재직렬화·압축을 마친 문서 교체 요청. 모두 `dbQuery` 밖에서 만든다(불변식 6, W15) */
class PreparedDocument(
    val req: DocumentPutRequest,
    val refs: Set<String>,
    val frames: List<PreparedFrame>,
    val variantsJson: String
)

class PreparedFrame(
    val key: FrameKey,
    val position: Int,
    val input: FrameInput,
    val actionsJson: String,
    val contentGz: ByteArray
)

/**
 * 프레임 본문·문서 메타 구조 규칙(§4.3, W14). 리프 세부 필드 스키마는 F6에서 다룬다.
 * 위험 경로(인라인 dataURL·외부 URL 참조)만 지금 막는다(불변식 4).
 */
object FrameContent {
    const val MAX_LEAVES = 5_000
    const val MAX_GROUPS = 1_000
    const val MAX_ACTIONS = 500
    const val MAX_LABEL = 200
    const val MAX_GROUP_NAME = 100

    val HEX = Regex("^[0-9a-f]{64}$")
    private val REF = Regex("^sha256:([0-9a-f]{64})$")
    val STATE_ID = Regex("^[a-z0-9-]{1,64}$")
    val VARIANT_IDS = setOf("A", "B", "C")
    private val CONTENT_KEYS = setOf("board", "nodes", "groups")
    private val json = Json { encodeDefaults = true; explicitNulls = true }

    /** `"sha256:<hex>"` 참조 → hex. 없거나 형식이 틀리면 규칙 위반 */
    fun ref(e: JsonElement?, path: String): String {
        val p = e as? JsonPrimitive
        if (p == null || !p.isString) rule(path, "sha256 참조가 필요합니다")
        return REF.matchEntire(p.content)?.groupValues?.get(1) ?: rule(path, "sha256 참조 형식이 아닙니다")
    }

    private fun hasDrawing(items: JsonArray) = items.any { it is JsonObject && "drawing" in it }

    fun requireCompatible(bytes: ByteArray) {
        val text = gunzip(bytes)
        val old = Json.parseToJsonElement(text).jsonObject
        if (hasDrawing(old.getValue("nodes").jsonArray))
            rule("content.drawingVersion", "그리기가 포함된 시안입니다. 최신 편집기로 다시 열어 주세요")
    }

    private fun validateDrawing(leaf: JsonObject, path: String) {
        fun invalid(): Nothing = rule(path, "그리기 종류, 크기 또는 점 좌표가 올바르지 않습니다")
        fun number(value: JsonElement?): Double {
            val p = value as? JsonPrimitive ?: invalid()
            if (p.isString) invalid()
            return p.doubleOrNull?.takeIf { it.isFinite() } ?: invalid()
        }
        val d = leaf["drawing"] as? JsonObject ?: invalid()
        val b = leaf["bbox"] as? JsonObject ?: invalid()
        if (leaf["kind"] != JsonPrimitive("box") || leaf["source"] != JsonNull ||
            leaf["origin"] !in listOf(JsonPrimitive("drawn"), JsonPrimitive("library")) ||
            "imageAsset" in leaf || "icons" in leaf || leaf["style"] !is JsonObject ||
            number(b["w"]) <= 0 || number(b["h"]) <= 0) invalid()
        listOf("x", "y", "rotation").forEach { number(b[it]) }
        val style = leaf["style"] as? JsonObject ?: invalid()
        if (number(style["strokeWidth"]) < 0 || number(style["opacity"]) !in 0.0..1.0 ||
            number(style["radius"]) < 0) invalid()
        val type = (d["type"] as? JsonPrimitive)?.content ?: invalid()
        if (type != "textBox" && leaf["text"] != JsonNull) invalid()
        when (type) {
            "ellipse" -> if (d.size != 1) invalid()
            "textBox" -> {
                val t = leaf["text"] as? JsonObject ?: invalid()
                if (d.size != 3 || number(d["padding"]) < 0 || number(d["minHeight"]) <= 0 ||
                    !isString(t["content"]) || !isString(t["fontFamily"]) || !isString(t["color"]) ||
                    number(t["fontSize"]) <= 0 || number(t["lineHeight"]) <= 0 ||
                    number(t["fontWeight"]) !in 1.0..1000.0) invalid()
                number(t["letterSpacing"])
            }
            "pen", "highlighter", "line", "arrow" -> {
                val points = d["points"] as? JsonArray ?: invalid()
                if (d.size != 2 || points.isEmpty() || (type in listOf("line", "arrow") &&
                    points.size != 2)) invalid()
                for (point in points) {
                    if (point !is JsonArray || point.size != 2 || point.any { number(it) !in 0.0..1.0 }) invalid()
                }
                if (type in listOf("line", "arrow") && (0..1).all {
                        number(points[0].jsonArray[it]) == number(points[1].jsonArray[it])
                    }) invalid()
            }
            else -> invalid()
        }
    }

    /** 프레임 본문 `{board, nodes, groups}`. 참조 해시(hex) 집합을 돌려준다 */
    fun validateFrame(content: JsonObject, path: String): Set<String> {
        val refs = linkedSetOf<String>()
        content.keys.firstOrNull { it !in CONTENT_KEYS && it != "drawingVersion" }?.let { rule("$path.$it", "board·nodes·groups 밖의 키는 받지 않습니다") }
        CONTENT_KEYS.firstOrNull { it !in content }?.let { rule("$path.$it", "필수 키가 없습니다") }

        if ("drawingVersion" in content && content["drawingVersion"] != JsonPrimitive(1))
            rule("$path.drawingVersion", "지원하지 않는 그리기 버전입니다")
        val board = content.getValue("board")
        when (board) {
            is JsonNull -> Unit
            is JsonObject -> {
                if ("backgroundDataUrl" in board) rule("$path.board.backgroundDataUrl", "dataURL 대신 backgroundAsset 참조를 써야 합니다")
                refs += ref(board["backgroundAsset"], "$path.board.backgroundAsset")
                val original = board["original"] as? JsonArray ?: rule("$path.board.original", "배열이어야 합니다")
                if (hasDrawing(original)) rule("$path.board.original", "원본에 그리기를 추가할 수 없습니다")
                refs += validateLeaves(original, "$path.board.original")
            }
            else -> rule("$path.board", "null 또는 객체여야 합니다")
        }

        val nodes = content.getValue("nodes") as? JsonArray ?: rule("$path.nodes", "배열이어야 합니다")
        if (board is JsonNull && nodes.isNotEmpty()) rule("$path.nodes", "board가 null이면 비어 있어야 합니다")
        refs += validateLeaves(nodes, "$path.nodes")
        if (hasDrawing(nodes) && "drawingVersion" !in content)
            rule("$path.drawingVersion", "그리기 버전이 필요합니다")

        val groups = content.getValue("groups") as? JsonArray ?: rule("$path.groups", "배열이어야 합니다")
        if (groups.size > MAX_GROUPS) rule("$path.groups", "${MAX_GROUPS}개를 넘을 수 없습니다")
        groups.forEachIndexed { i, g ->
            val at = "$path.groups[$i]"
            val o = g as? JsonObject ?: rule(at, "객체여야 합니다")
            if (!isString(o["id"])) rule("$at.id", "문자열이어야 합니다")
            if (!isString(o["name"])) rule("$at.name", "문자열이어야 합니다")
            val name = (o.getValue("name") as JsonPrimitive).content
            if (name.codePointCount(0, name.length) > MAX_GROUP_NAME) rule("$at.name", "${MAX_GROUP_NAME}자를 넘을 수 없습니다")
        }
        return refs
    }

    /** 리프 배열(프레임 `nodes`·`board.original`, 파츠 `nodes`). 참조 해시 집합 */
    fun validateLeaves(leaves: JsonArray, path: String): Set<String> {
        if (leaves.size > MAX_LEAVES) rule(path, "${MAX_LEAVES}개를 넘을 수 없습니다")
        val refs = linkedSetOf<String>()
        val ids = mutableSetOf<JsonElement?>()
        leaves.forEachIndexed { i, e ->
            val at = "$path[$i]"
            val leaf = e as? JsonObject ?: rule(at, "객체여야 합니다")
            if (!isString(leaf["id"])) rule("$at.id", "문자열이어야 합니다")
            if (!ids.add(leaf["id"])) rule("$at.id", "중복 id입니다")
            if ("drawing" in leaf) validateDrawing(leaf, "$at.drawing")
            if ("imageDataUrl" in leaf) rule("$at.imageDataUrl", "dataURL 대신 imageAsset 참조를 써야 합니다")
            if ("imageAsset" in leaf) refs += ref(leaf["imageAsset"], "$at.imageAsset")
            if ("icons" in leaf) {
                val icons = leaf["icons"] as? JsonArray ?: rule("$at.icons", "배열이어야 합니다")
                icons.forEachIndexed { j, ie ->
                    val iat = "$at.icons[$j]"
                    val icon = ie as? JsonObject ?: rule(iat, "객체여야 합니다")
                    if ("dataUrl" in icon) rule("$iat.dataUrl", "dataURL 대신 asset 참조를 써야 합니다")
                    icon.keys.firstOrNull { it != "asset" && it != "bbox" }?.let { rule("$iat.$it", "asset·bbox 밖의 키는 받지 않습니다") }
                    refs += ref(icon["asset"], "$iat.asset")
                    if (icon["bbox"] !is JsonObject) rule("$iat.bbox", "객체여야 합니다")
                }
            }
        }
        return refs
    }

    /** 문서 메타 규칙 + 프레임별 본문 규칙. 프레임 키 → 참조 해시 집합 */
    fun validateDocument(body: DocumentPutRequest): Map<FrameKey, Set<String>> {
        if (body.documentId == body.expectedDocumentId) rule("expectedDocumentId", "documentId와 같을 수 없습니다")
        body.variants.forEachIndexed { i, v ->
            if (v.label.length > MAX_LABEL) rule("variants[$i].label", "${MAX_LABEL}자를 넘을 수 없습니다")
        }
        body.frames.forEachIndexed { i, f ->
            // variantId·stateId는 kind별 규칙에서 single/default 또는 후보×stateIds(형식 검사 끝) 일치로 확인한다
            if (f.label.length > MAX_LABEL) rule("frames[$i].label", "${MAX_LABEL}자를 넘을 수 없습니다")
            if (f.kind != "screen" && f.kind != "overlay") rule("frames[$i].kind", "screen 또는 overlay여야 합니다")
            if (f.actions.size > MAX_ACTIONS) rule("frames[$i].actions", "${MAX_ACTIONS}개를 넘을 수 없습니다")
        }
        when (body.kind) {
            "single" -> validateSingle(body)
            "spec" -> validateSpec(body)
            else -> rule("kind", "single 또는 spec이어야 합니다")
        }
        val out = LinkedHashMap<FrameKey, Set<String>>()
        body.frames.forEachIndexed { i, f ->
            out[FrameKey(f.variantId, f.stateId)] = validateFrame(f.content, "frames[$i].content")
        }
        return out
    }

    private fun validateSingle(body: DocumentPutRequest) {
        if (body.specVersion != null) rule("specVersion", "single 문서는 null이어야 합니다")
        if (body.variants.isNotEmpty()) rule("variants", "single 문서는 비어 있어야 합니다")
        if (body.frames.size != 1) rule("frames", "single 문서는 프레임이 정확히 1개여야 합니다")
        val f = body.frames[0]
        if (f.variantId != "single" || f.stateId != "default") rule("frames[0]", "single 문서의 프레임은 single/default여야 합니다")
        if (f.kind != "screen") rule("frames[0].kind", "single 문서의 프레임은 screen이어야 합니다")
        if (f.baseStateId != null) rule("frames[0].baseStateId", "screen은 null이어야 합니다")
        if (f.actions.isNotEmpty()) rule("frames[0].actions", "single 문서는 동작이 없어야 합니다")
    }

    private fun validateSpec(body: DocumentPutRequest) {
        if (body.specVersion != 1) rule("specVersion", "1이어야 합니다")
        if (body.variants.size !in 1..3) rule("variants", "후보는 1~3개여야 합니다")
        val seenVariants = mutableSetOf<String>()
        var total = 0
        body.variants.forEachIndexed { i, v ->
            val at = "variants[$i]"
            if (v.id !in VARIANT_IDS) rule("$at.id", "A·B·C 중 하나여야 합니다")
            if (!seenVariants.add(v.id)) rule("$at.id", "후보 id가 겹칩니다")
            if (v.stateIds.size !in 1..4) rule("$at.stateIds", "상태는 1~4개여야 합니다")
            if (v.stateLabels.size != v.stateIds.size) rule("$at.stateLabels", "stateIds와 길이가 같아야 합니다")
            val seen = mutableSetOf<String>()
            v.stateIds.forEachIndexed { j, s ->
                if (!STATE_ID.matches(s)) rule("$at.stateIds[$j]", "영문 소문자·숫자·-로 1~64자여야 합니다")
                if (!seen.add(s)) rule("$at.stateIds[$j]", "상태 id가 겹칩니다")
            }
            if ("default" !in seen) rule("$at.stateIds", "default 상태가 없습니다")
            v.stateLabels.forEachIndexed { j, l ->
                if (l.length > MAX_LABEL) rule("$at.stateLabels[$j]", "${MAX_LABEL}자를 넘을 수 없습니다")
            }
            total += v.stateIds.size
        }
        if (total !in 3..12) rule("variants", "상태는 전체 3~12개여야 합니다")

        val expected = body.variants.flatMap { v -> v.stateIds.map { FrameKey(v.id, it) } }.toSet()
        val seenFrames = mutableSetOf<FrameKey>()
        body.frames.forEachIndexed { i, f ->
            val key = FrameKey(f.variantId, f.stateId)
            if (key !in expected) rule("frames[$i]", "후보×stateIds에 없는 프레임입니다")
            if (!seenFrames.add(key)) rule("frames[$i]", "프레임 키가 겹칩니다")
        }
        if (seenFrames != expected) rule("frames", "프레임 키 집합이 후보×stateIds와 다릅니다")

        val byKey = body.frames.associateBy { FrameKey(it.variantId, it.stateId) }
        body.frames.forEachIndexed { i, f ->
            when (f.kind) {
                "screen" -> if (f.baseStateId != null) rule("frames[$i].baseStateId", "screen은 null이어야 합니다")
                else -> {
                    val base = f.baseStateId ?: rule("frames[$i].baseStateId", "overlay는 base 상태가 필요합니다")
                    if (base == f.stateId) rule("frames[$i].baseStateId", "자기 자신을 base로 쓸 수 없습니다")
                    if (FrameKey(f.variantId, base) !in byKey) rule("frames[$i].baseStateId", "같은 후보에 없는 상태입니다")
                }
            }
        }
        // base 순환 금지(import/spec.ts:185-190과 같음): 상태마다 base를 따라가며 다시 만나면 위반
        body.frames.forEachIndexed { i, f ->
            val seen = mutableSetOf<String>()
            var cur: FrameInput? = f
            while (cur != null) {
                if (!seen.add(cur.stateId)) rule("frames[$i].baseStateId", "base가 순환합니다")
                cur = cur.baseStateId?.let { byKey[FrameKey(f.variantId, it)] }
            }
        }
    }

    /** 검증 + 재직렬화 + gzip(전부 트랜잭션 밖). 위치는 후보 순 → stateIds 순 */
    fun prepareDocument(body: DocumentPutRequest): PreparedDocument {
        val refsByKey = validateDocument(body)
        val order = if (body.kind == "single") {
            mapOf(FrameKey("single", "default") to 0)
        } else {
            body.variants.flatMap { v -> v.stateIds.map { FrameKey(v.id, it) } }.withIndex().associate { it.value to it.index }
        }
        val actionsSer = ListSerializer(ActionDto.serializer())
        val frames = body.frames.map { f ->
            val key = FrameKey(f.variantId, f.stateId)
            PreparedFrame(
                key = key,
                position = order.getValue(key),
                input = f,
                actionsJson = json.encodeToString(actionsSer, f.actions),
                contentGz = gzip(encode(f.content))
            )
        }.sortedBy { it.position }
        return PreparedDocument(
            req = body,
            refs = refsByKey.values.flatten().toCollection(linkedSetOf()),
            frames = frames,
            variantsJson = json.encodeToString(ListSerializer(VariantDto.serializer()), body.variants)
        )
    }

    fun decodeVariants(text: String): List<VariantDto> = json.decodeFromString(ListSerializer(VariantDto.serializer()), text)

    fun decodeActions(text: String): List<ActionDto> = json.decodeFromString(ListSerializer(ActionDto.serializer()), text)

    /** W15: 파싱한 값을 다시 직렬화(키 순서·숫자 원문 보존 — JsonObject는 삽입 순서, 숫자는 원문 문자열) */
    fun encode(content: JsonElement): String = content.toString()

    fun gzip(text: String): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        return out.toByteArray()
    }

    fun gunzip(bytes: ByteArray): String = GZIPInputStream(bytes.inputStream()).use { it.readBytes().toString(Charsets.UTF_8) }

    private fun isString(e: JsonElement?): Boolean = e is JsonPrimitive && e.isString
}
