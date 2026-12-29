package dyh.mcp

import kotlinx.serialization.json.*

/**
 * 저장된 프레임 본문 → `drawyourhtml.scene/v1`(요구사항 §5). `frontend/src/export/scene.mjs` `toScene`과 같은 의미를 서버에서 만든다
 * (F6-2 명세 E3·§3.4). PNG는 만들 수 없으므로 `image`는 `null`이다. 두 구현은 `test/fixtures/scene/`의 같은 입력·기대값으로
 * Node(`test/ai-content-parity.test.js`)와 Kotlin(`SceneV1Test`)이 함께 검사한다(§7 A7).
 *
 * JS에서 `undefined`라 JSON에 나오지 않는 키는 여기서도 넣지 않는다.
 */
object SceneV1 {
    const val SCHEMA = "drawyourhtml.scene/v1"
    const val COORDINATE_SYSTEM = "css-px, origin=artboard top-left, png-px = value * image.pixelRatio"
    private val TOLERANT = Regex("^(bbox\\.|style\\.(radius|strokeWidth)|text\\.(fontSize|letterSpacing))")
    private val COMPOSITE = setOf("group", "button", "input")

    /** 보드가 없으면(빈 프레임) `null`. [frame]은 spec 문서 프레임일 때만 `{variantId,stateId,kind,baseStateId}` */
    fun build(content: JsonObject, exportedAt: String, frame: JsonObject?): JsonObject? {
        val board = content["board"] as? JsonObject ?: return null
        val originalList = (board["original"] as? JsonArray).orEmpty().map { it.jsonObject }
        val nodes = (content["nodes"] as? JsonArray).orEmpty().map { it.jsonObject }
        val names = (content["groups"] as? JsonArray).orEmpty().map { it.jsonObject }

        val original = LinkedHashMap<String, Pair<JsonObject, Int>>()
        originalList.forEachIndexed { z, n -> original[idOf(n)] = n to z }
        val live = nodes.map(::idOf).toSet()
        fun rank(list: List<JsonObject>): Map<String, Int> =
            list.filter { idOf(it) in live && idOf(it) in original }.withIndex().associate { idOf(it.value) to it.index }
        val before = rank(originalList)
        val after = rank(nodes)

        return buildJsonObject {
            put("schema", SCHEMA)
            put("exportedAt", exportedAt)
            put("coordinateSystem", COORDINATE_SYSTEM)
            board["source"]?.let { put("source", it) }
            board["artboard"]?.let { put("artboard", it) }
            put("image", JsonNull)
            if (frame != null) {
                putJsonObject("frame") {
                    put("variantId", frame.getValue("variantId"))
                    put("stateId", frame.getValue("stateId"))
                    put("kind", frame.getValue("kind"))
                    put("baseStateId", frame["baseStateId"] ?: JsonNull)
                }
            }
            putJsonArray("nodes") {
                nodes.forEachIndexed { z, n -> add(node(n, z, original, before, after)) }
            }
            put("groups", groupsOf(nodes, names))
            putJsonArray("removed") {
                for (n in originalList) {
                    if (idOf(n) in live) continue
                    addJsonObject {
                        for (k in listOf("id", "kind", "source")) n[k]?.let { put(k, it) }
                    }
                }
            }
            put("warnings", board["warnings"] as? JsonArray ?: JsonArray(emptyList()))
        }
    }

    private fun idOf(n: JsonObject): String = (n["id"] as JsonPrimitive).content

    private fun node(
        n: JsonObject,
        z: Int,
        original: Map<String, Pair<JsonObject, Int>>,
        before: Map<String, Int>,
        after: Map<String, Int>
    ): JsonObject {
        val id = idOf(n)
        val kind = (n["kind"] as? JsonPrimitive)?.content
        val children = if (kind in COMPOSITE) buildJsonArray {
            addJsonObject {
                put("kind", "box")
                n["style"]?.let { put("style", it) }
            }
            (n["icons"] as? JsonArray)?.forEach { icon ->
                addJsonObject {
                    put("kind", "image")
                    icon.jsonObject["bbox"]?.let { put("bbox", it) }
                }
            }
            addJsonObject {
                put("kind", "text")
                n["text"]?.let { put("text", it) }
            }
        } else JsonArray(emptyList())

        val prior = original[id]
        val change = if (prior == null) {
            buildJsonObject { put("status", "added") }
        } else {
            val old = prior.first
            val fields = mutableListOf<String>()
            val beforeObj = LinkedHashMap<String, JsonElement>()
            differences(
                listOf("bbox", "style", "text").associateWith { n[it] },
                listOf("bbox", "style", "text").associateWith { old[it] },
                "", fields, beforeObj
            )
            if (before[id] != after[id]) {
                fields += "z"
                beforeObj["z"] = JsonPrimitive(prior.second)
            }
            if (fields.isNotEmpty()) buildJsonObject {
                put("status", "modified")
                put("fields", JsonArray(fields.map(::JsonPrimitive)))
                put("before", JsonObject(beforeObj))
            } else buildJsonObject {
                put("status", "unchanged")
                put("fields", JsonArray(emptyList()))
                put("before", JsonObject(emptyMap()))
            }
        }

        return buildJsonObject {
            n["id"]?.let { put("id", it) }
            n["kind"]?.let { put("kind", it) }
            n["name"]?.let { put("name", it) }
            n["origin"]?.let { put("origin", it) }
            n["source"]?.let { put("source", it) }
            n["bbox"]?.let { put("bbox", it) }
            put("z", z)
            n["style"]?.let { put("style", it) }
            n["drawing"]?.let { put("drawing", it) }
            n["text"]?.let { put("text", it) }
            put("children", children)
            put("groupId", n["groupId"] ?: JsonNull)
            put("change", change)
        }
    }

    private fun isComposite(e: JsonElement?) = e is JsonObject || e is JsonArray

    private fun entries(e: JsonElement?): Map<String, JsonElement?> = when (e) {
        is JsonObject -> e
        is JsonArray -> e.withIndex().associate { it.index.toString() to it.value }
        else -> emptyMap()
    }

    private fun number(e: JsonElement?): Double? {
        val p = e as? JsonPrimitive ?: return null
        if (p.isString || p is JsonNull) return null
        return p.content.toDoubleOrNull()
    }

    /** JS `!==`: 원시값은 종류·값이 같아야 같고, 객체·배열은(같은 참조일 수 없으므로) 늘 다르다. `undefined`는 null(키 없음) */
    private fun strictDifferent(a: JsonElement?, b: JsonElement?): Boolean {
        if (a == null || b == null) return !(a == null && b == null)
        if (isComposite(a) || isComposite(b)) return true
        val pa = a as JsonPrimitive
        val pb = b as JsonPrimitive
        if (pa is JsonNull || pb is JsonNull) return !(pa is JsonNull && pb is JsonNull)
        if (pa.isString != pb.isString) return true
        if (pa.isString) return pa.content != pb.content
        val na = pa.content.toDoubleOrNull()
        val nb = pb.content.toDoubleOrNull()
        if (na != null && nb != null) return na != nb
        return pa.content != pb.content // 불리언
    }

    /** scene.mjs `differences`와 같은 순서·규칙 */
    private fun differences(
        current: Map<String, JsonElement?>,
        original: Map<String, JsonElement?>,
        prefix: String,
        fields: MutableList<String>,
        before: MutableMap<String, JsonElement>
    ) {
        val keys = LinkedHashSet(current.keys)
        for ((k, v) in original) if (v != null) keys += k
        for (key in keys) {
            val value = current[key]
            val old = original[key]
            val path = prefix + key
            if (isComposite(value) && isComposite(old)) {
                val nested = LinkedHashMap<String, JsonElement>()
                differences(entries(value), entries(old), "$path.", fields, nested)
                if (nested.isNotEmpty()) before[key] = JsonObject(nested)
            } else {
                val tolerance = if (TOLERANT.containsMatchIn(path)) 0.5 else 0.0
                val nv = number(value)
                val no = number(old)
                val changed = if (nv != null && no != null) kotlin.math.abs(nv - no) > tolerance else strictDifferent(value, old)
                if (changed) {
                    fields += path
                    before[key] = old ?: JsonNull
                }
            }
        }
    }

    /** 사용자 그룹 묶음: 리프가 처음 나오는 순서, 이름은 groups 이름표(없으면 `그룹`), bbox는 구성원을 감싸는 사각형 */
    private fun groupsOf(nodes: List<JsonObject>, names: List<JsonObject>): JsonArray {
        val name = names.associate { (it["id"] as JsonPrimitive).content to it["name"] }
        val boxes = LinkedHashMap<String, DoubleArray>()
        for (n in nodes) {
            val g = (n["groupId"] as? JsonPrimitive)?.takeIf { it.isString && it.content.isNotEmpty() }?.content ?: continue
            val b = n["bbox"]?.jsonObject ?: continue
            val x = number(b["x"]) ?: 0.0
            val y = number(b["y"]) ?: 0.0
            val w = number(b["w"]) ?: 0.0
            val h = number(b["h"]) ?: 0.0
            val box = boxes[g]
            if (box == null) boxes[g] = doubleArrayOf(x, y, x + w, y + h)
            else {
                box[0] = minOf(box[0], x)
                box[1] = minOf(box[1], y)
                box[2] = maxOf(box[2], x + w)
                box[3] = maxOf(box[3], y + h)
            }
        }
        return buildJsonArray {
            for ((id, b) in boxes) addJsonObject {
                put("id", id)
                put("name", name[id] ?: JsonPrimitive("그룹"))
                putJsonObject("bbox") {
                    put("x", b[0])
                    put("y", b[1])
                    put("w", b[2] - b[0])
                    put("h", b[3] - b[1])
                }
            }
        }
    }
}
