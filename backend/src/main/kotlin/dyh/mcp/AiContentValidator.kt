package dyh.mcp

import dyh.workspace.FrameContent
import dyh.workspace.rule
import kotlinx.serialization.json.*

/**
 * AI 쓰기(`update_frame`) 본문 검증(F6-2 명세 §4, D3). W14 구조 규칙([FrameContent.validateFrame]) 위에 리프 세부 규칙을 더한다.
 * 첫 위반 하나를 400 `INVALID_INPUT` `detail={path, reason}`으로 던진다(경로는 W14와 같은 `content.nodes[3].style.fill`).
 *
 * 서버를 통과한 본문은 클라이언트 `fromServerContent`(`frontend/src/cloud/content.ts`)도 통과해야 한다(패리티 — 픽스처
 * `test/fixtures/frame-content/`를 Kotlin·Node 테스트가 함께 읽는다). 그래서 규칙은 클라이언트보다 엄격하거나 같다.
 *
 * 기본값(AI): 저장된 현재 리프와 JSON이 같은 리프(AI가 손대지 않고 돌려준 리프)는 세부 규칙을 다시 보지 않는다 — 사용자가
 * 앱에서 만든 값(예: 브라우저가 준 다른 색 표기)이 AI 쓰기를 막지 않게. 바꾼 리프의 `origin`·`source`는 저장값과 같아야 한다
 * (가져온 리프로 위장·변경 추적 기준 훼손 금지).
 */
object AiContentValidator {
    private const val ROOT = "content"
    private val LEAF_KEYS = setOf("id", "kind", "name", "origin", "source", "bbox", "style", "text", "groupId", "original", "inset", "imageAsset", "icons")
    private val KINDS = setOf("text", "box", "button", "input", "image", "mask", "group")
    private val ORIGINS = setOf("imported", "drawn", "library")
    private val STYLE_REQUIRED = listOf("fill", "stroke", "strokeWidth", "radius", "opacity", "shadow")
    private val STYLE_KEYS = STYLE_REQUIRED.toSet() + "glass"
    private val GLASS_KEYS = setOf("blur", "tint", "tintOpacity", "highlight")
    private val TEXT_KEYS = listOf("content", "fontFamily", "fontSize", "fontWeight", "color", "align", "lineHeight", "letterSpacing")
    private val ALIGNS = setOf("left", "center", "right")
    private val BBOX_KEYS = listOf("x", "y", "w", "h", "rotation")
    private val SOURCE_KEYS = setOf("tag", "selector", "text", "bbox")
    private val ORIGINAL_KEYS = setOf("bbox", "style", "text")
    private val HEX6 = Regex("^#[0-9A-Fa-f]{6}$")
    private val RGBA = Regex("^rgba\\(\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d*\\.?\\d+)\\s*\\)$")
    private const val MAX_COORD = 100_000.0

    /** 검증 결과: 참조 자산 hex → 그 자산을 처음 쓴 경로(없는 자산을 `detail.path`로 알려 주려고) */
    class Result(val refPaths: Map<String, String>)

    /** [stored] = 저장된 현재 본문(같은 revision). `board`가 다르면 위반 */
    fun validate(content: JsonObject, stored: JsonObject): Result {
        FrameContent.validateFrame(content, ROOT)
        if (content["board"] != stored["board"]) rule("$ROOT.board", "board는 바꿀 수 없어요")

        val groups = content.getValue("groups").jsonArray
        val groupIds = HashSet<String>()
        groups.forEachIndexed { i, g ->
            val id = g.jsonObject.getValue("id").jsonPrimitive.content
            if (id.isEmpty() || id.length > 64) rule("$ROOT.groups[$i].id", "1~64자여야 해요")
            if (!groupIds.add(id)) rule("$ROOT.groups[$i].id", "그룹 id가 겹쳐요")
        }

        val storedNodes = (stored["nodes"] as? JsonArray).orEmpty()
            .mapNotNull { it as? JsonObject }
            .associateBy { (it["id"] as? JsonPrimitive)?.content }
        val nodes = content.getValue("nodes").jsonArray
        fun drawings(items: JsonArray) = items.filter { "drawing" in it.jsonObject }
        if (drawings(nodes) != drawings(stored.getValue("nodes").jsonArray))
            rule("$ROOT.nodes", "그리기 요소는 원형을 유지해야 해요")
        val seen = HashSet<String>()
        nodes.forEachIndexed { i, e ->
            val at = "$ROOT.nodes[$i]"
            val leaf = e.jsonObject
            val id = leaf.getValue("id").jsonPrimitive.content
            if (!seen.add(id)) rule("$at.id", "프레임 안에서 id가 겹쳐요")
            val prior = storedNodes[id]
            if (prior != null && prior == leaf) {
                checkGroup(leaf, groupIds, at)
                return@forEachIndexed
            }
            leaf(leaf, at, groupIds)
            if (prior == null) {
                if (leaf["origin"]?.jsonPrimitive?.content != "drawn") rule("$at.origin", "새 리프는 drawn이어야 해요")
            } else {
                if (leaf["origin"] != prior["origin"]) rule("$at.origin", "기존 리프의 origin은 바꿀 수 없어요")
                if ((leaf["source"] ?: JsonNull) != (prior["source"] ?: JsonNull)) rule("$at.source", "기존 리프의 source는 바꿀 수 없어요")
            }
        }
        return Result(refPaths(content))
    }

    private fun checkGroup(leaf: JsonObject, groupIds: Set<String>, at: String) {
        val g = leaf["groupId"] ?: return
        val p = g as? JsonPrimitive
        if (p == null || !p.isString || p.content !in groupIds) rule("$at.groupId", "groups에 없는 그룹이에요")
    }

    private fun leaf(leaf: JsonObject, at: String, groupIds: Set<String>) {
        leaf.keys.firstOrNull { it !in LEAF_KEYS }?.let { rule("$at.$it", "받지 않는 키예요") }
        val id = string(leaf["id"], "$at.id")
        if (id.isEmpty() || id.length > 64) rule("$at.id", "1~64자여야 해요")
        val kind = string(leaf["kind"], "$at.kind")
        if (kind !in KINDS) rule("$at.kind", "알 수 없는 종류예요")
        if (chars(string(leaf["name"], "$at.name")) > 200) rule("$at.name", "200자를 넘어요")
        val origin = string(leaf["origin"], "$at.origin")
        if (origin !in ORIGINS) rule("$at.origin", "알 수 없는 출처예요")
        val source = leaf["source"] ?: JsonNull
        if (origin == "imported") sourceObj(source, "$at.source")
        else if (source !is JsonNull) rule("$at.source", "imported가 아니면 null이어야 해요")
        bbox(leaf["bbox"], "$at.bbox")
        style(leaf["style"], "$at.style")
        text(leaf["text"], "$at.text", required = true)
        checkGroup(leaf, groupIds, at)
        leaf["original"]?.let { o ->
            val obj = o as? JsonObject ?: rule("$at.original", "객체여야 해요")
            obj.keys.firstOrNull { it !in ORIGINAL_KEYS }?.let { rule("$at.original.$it", "받지 않는 키예요") }
            bbox(obj["bbox"], "$at.original.bbox")
            style(obj["style"], "$at.original.style")
            text(obj["text"], "$at.original.text", required = true)
        }
        leaf["inset"]?.let { o ->
            val obj = o as? JsonObject ?: rule("$at.inset", "객체여야 해요")
            obj.keys.firstOrNull { it !in setOf("x", "y", "w") }?.let { rule("$at.inset.$it", "받지 않는 키예요") }
            for (k in listOf("x", "y", "w")) coord(obj[k], "$at.inset.$k")
        }
        if ("imageAsset" in leaf && kind != "image") rule("$at.imageAsset", "image 리프만 가질 수 있어요")
        (leaf["icons"] as? JsonArray)?.forEachIndexed { j, icon ->
            val b = icon.jsonObject["bbox"] as JsonObject
            for (k in listOf("x", "y", "w", "h")) coord(b[k], "$at.icons[$j].bbox.$k")
        }
    }

    private fun sourceObj(e: JsonElement, at: String) {
        val o = e as? JsonObject ?: rule(at, "imported 리프는 객체여야 해요")
        o.keys.firstOrNull { it !in SOURCE_KEYS }?.let { rule("$at.$it", "받지 않는 키예요") }
        string(o["tag"], "$at.tag")
        string(o["selector"], "$at.selector")
        val t = o["text"] ?: rule("$at.text", "필수 키가 없어요")
        if (t !is JsonNull) string(t, "$at.text")
        val b = o["bbox"] as? JsonObject ?: rule("$at.bbox", "객체여야 해요")
        for (k in listOf("x", "y", "w", "h")) coord(b[k], "$at.bbox.$k")
    }

    private fun bbox(e: JsonElement?, at: String) {
        val o = e as? JsonObject ?: rule(at, "객체여야 해요")
        o.keys.firstOrNull { it !in BBOX_KEYS }?.let { rule("$at.$it", "받지 않는 키예요") }
        for (k in BBOX_KEYS) {
            val v = coord(o[k], "$at.$k")
            if ((k == "w" || k == "h") && v < 0) rule("$at.$k", "0 이상이어야 해요")
        }
    }

    private fun style(e: JsonElement?, at: String) {
        val o = e as? JsonObject ?: rule(at, "객체여야 해요")
        o.keys.firstOrNull { it !in STYLE_KEYS }?.let { rule("$at.$it", "받지 않는 키예요") }
        STYLE_REQUIRED.firstOrNull { it !in o }?.let { rule("$at.$it", "필수 키가 없어요") }
        colorOrNull(o["fill"], "$at.fill")
        colorOrNull(o["stroke"], "$at.stroke")
        range(o["strokeWidth"], "$at.strokeWidth", 0.0, 10_000.0)
        range(o["radius"], "$at.radius", 0.0, 10_000.0)
        range(o["opacity"], "$at.opacity", 0.0, 1.0)
        val shadow = o.getValue("shadow")
        if (shadow !is JsonNull && chars(string(shadow, "$at.shadow")) > 200) rule("$at.shadow", "200자를 넘어요")
        o["glass"]?.let { g ->
            val glass = g as? JsonObject ?: rule("$at.glass", "객체여야 해요")
            glass.keys.firstOrNull { it !in GLASS_KEYS }?.let { rule("$at.glass.$it", "받지 않는 키예요") }
            range(glass["blur"], "$at.glass.blur", 0.0, 40.0)
            val tint = string(glass["tint"], "$at.glass.tint")
            if (!HEX6.matches(tint)) rule("$at.glass.tint", "#RRGGBB여야 해요")
            range(glass["tintOpacity"], "$at.glass.tintOpacity", 0.0, 1.0)
            range(glass["highlight"], "$at.glass.highlight", 0.0, 1.0)
        }
    }

    private fun text(e: JsonElement?, at: String, required: Boolean) {
        if (e == null) {
            if (required) rule(at, "필수 키가 없어요")
            return
        }
        if (e is JsonNull) return
        val o = e as? JsonObject ?: rule(at, "객체 또는 null이어야 해요")
        o.keys.firstOrNull { it !in TEXT_KEYS }?.let { rule("$at.$it", "받지 않는 키예요") }
        TEXT_KEYS.firstOrNull { it !in o }?.let { rule("$at.$it", "필수 키가 없어요") }
        if (chars(string(o["content"], "$at.content")) > 10_000) rule("$at.content", "10,000자를 넘어요")
        if (chars(string(o["fontFamily"], "$at.fontFamily")) > 200) rule("$at.fontFamily", "200자를 넘어요")
        range(o["fontSize"], "$at.fontSize", 1.0, 1_000.0)
        range(o["fontWeight"], "$at.fontWeight", 100.0, 900.0)
        color(o["color"], "$at.color")
        if (string(o["align"], "$at.align") !in ALIGNS) rule("$at.align", "left·center·right 중 하나여야 해요")
        range(o["lineHeight"], "$at.lineHeight", 0.5, 10.0)
        range(o["letterSpacing"], "$at.letterSpacing", -100.0, 100.0)
    }

    private fun colorOrNull(e: JsonElement?, at: String) {
        if (e is JsonNull) return
        color(e, at)
    }

    private fun color(e: JsonElement?, at: String) {
        val s = string(e, at)
        if (HEX6.matches(s)) return
        val m = RGBA.matchEntire(s) ?: rule(at, "#RRGGBB 또는 rgba(r,g,b,a)여야 해요")
        val (r, g, b, a) = m.destructured
        if (listOf(r, g, b).any { it.toInt() > 255 } || a.toDouble() > 1.0) rule(at, "rgba 값 범위를 넘어요")
    }

    private fun string(e: JsonElement?, at: String): String {
        val p = e as? JsonPrimitive
        if (p == null || !p.isString) rule(at, "문자열이어야 해요")
        return p.content
    }

    private fun number(e: JsonElement?, at: String): Double {
        val p = e as? JsonPrimitive
        val v = if (p == null || p.isString || p is JsonNull) null else p.content.toDoubleOrNull()
        if (v == null || !v.isFinite()) rule(at, "유한한 수여야 해요")
        return v
    }

    private fun coord(e: JsonElement?, at: String): Double {
        val v = number(e, at)
        if (kotlin.math.abs(v) > MAX_COORD) rule(at, "절댓값이 100,000을 넘어요")
        return v
    }

    private fun range(e: JsonElement?, at: String, min: Double, max: Double) {
        val v = number(e, at)
        if (v < min || v > max) rule(at, "${fmt(min)}~${fmt(max)} 범위여야 해요")
    }

    private fun fmt(d: Double) = if (d == Math.floor(d)) d.toLong().toString() else d.toString()

    private fun chars(s: String) = s.codePointCount(0, s.length)

    /** 참조 hex → 처음 나온 경로(배경 → 원본 리프 → 현재 리프 순) */
    private fun refPaths(content: JsonObject): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        fun add(e: JsonElement?, path: String) {
            val s = (e as? JsonPrimitive)?.content ?: return
            out.putIfAbsent(s.removePrefix("sha256:"), path)
        }
        fun leaves(arr: JsonArray?, path: String) = arr?.forEachIndexed { i, l ->
            val o = l.jsonObject
            add(o["imageAsset"], "$path[$i].imageAsset")
            (o["icons"] as? JsonArray)?.forEachIndexed { j, icon -> add(icon.jsonObject["asset"], "$path[$i].icons[$j].asset") }
        }
        (content["board"] as? JsonObject)?.let {
            add(it["backgroundAsset"], "$ROOT.board.backgroundAsset")
            leaves(it["original"] as? JsonArray, "$ROOT.board.original")
        }
        leaves(content["nodes"] as? JsonArray, "$ROOT.nodes")
        return out
    }
}
