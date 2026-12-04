// 출처: doloop ce8fc6b src/test/kotlin/<doloop 패키지>/ArchitectureGuardrailTest.kt (복사)
// 수정: 패키지명, 세 번째 규칙(타 앱 식별자)을 doloop 잔재 금지 규칙으로 교체
package dyh

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import kotlin.io.path.extension
import kotlin.io.path.invariantSeparatorsPathString
import kotlin.io.path.readText
import kotlin.test.Test
import kotlin.test.fail

class ArchitectureGuardrailTest {

    private val mainKotlinDir: Path = Paths.get("src/main/kotlin")

    private fun allKotlinFiles(): List<Path> {
        if (!Files.exists(mainKotlinDir)) return emptyList()
        return Files.walk(mainKotlinDir).use { stream ->
            stream.filter { Files.isRegularFile(it) && it.extension == "kt" }.toList()
        }
    }

    @Test
    fun `Exposed newSuspendedTransaction에 디스패처를 직접 인자로 전달하지 않는다 (PR 12)`() {
        val forbiddenRegex = Regex("""newSuspendedTransaction\s*\(\s*Dispatchers\.""")
        val violations = mutableListOf<String>()

        for (file in allKotlinFiles()) {
            val content = file.readText()
            forbiddenRegex.findAll(content).forEach { match ->
                val line = content.take(match.range.first).count { it == '\n' } + 1
                violations.add("${file.invariantSeparatorsPathString}:$line -> withContext(Dispatchers.IO) { newSuspendedTransaction(db = db) { ... } } 패턴을 사용하세요.")
            }
        }

        if (violations.isNotEmpty()) {
            fail("잘못된 newSuspendedTransaction 디스패처 전달 감지:\n" + violations.joinToString("\n"))
        }
    }

    @Test
    fun `코루틴 내에서 HttpClient의 블로킹 send 호출을 금지한다 (PR 27)`() {
        val forbiddenRegex = Regex("""\bhttpClient\s*\.\s*send\s*\(""")
        val violations = mutableListOf<String>()

        for (file in allKotlinFiles()) {
            val content = file.readText()
            forbiddenRegex.findAll(content).forEach { match ->
                val line = content.take(match.range.first).count { it == '\n' } + 1
                violations.add("${file.invariantSeparatorsPathString}:$line -> 블로킹 send() 대신 sendAsync(...).await()를 사용하세요.")
            }
        }

        if (violations.isNotEmpty()) {
            fail("HttpClient 블로킹 send() 호출 감지:\n" + violations.joinToString("\n"))
        }
    }

    @Test
    fun `doloop 잔재(패키지명·원격 DB 변수·모바일 출처)를 남기지 않는다 (F5-1 C15)`() {
        // 이 파일 자체가 잔재 검사(grep)에 걸리지 않게 금지 문자열을 나눠 적는다
        val forbidden = listOf("ulev" + "elp", "REMOTE" + "_DB_", "capa" + "citor")
        val violations = mutableListOf<String>()
        for (file in allKotlinFiles()) {
            val content = file.readText()
            for (word in forbidden) {
                if (content.contains(word)) {
                    violations.add("${file.invariantSeparatorsPathString} -> '$word' 참조를 지우세요.")
                }
            }
        }
        if (violations.isNotEmpty()) {
            fail("doloop 잔재 감지:\n" + violations.joinToString("\n"))
        }
    }
}
