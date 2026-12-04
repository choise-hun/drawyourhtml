package dyh.workspace

/** `users.plan` 값(W21). 요청 본문·토큰 클레임에서 받지 않고 DB에서만 읽는다 */
enum class Plan(val db: String) {
    FREE("free"),
    UNLIMITED("unlimited");

    companion object {
        fun fromDb(value: String): Plan = entries.firstOrNull { it.db == value } ?: FREE
    }
}

/**
 * 요금제별 상한. `null` = 무제한. 요청 본문 상한(W4)은 plan과 무관해 여기 두지 않는다.
 * free 소유자 사용량 10 MB — 2026-12-04 실측(진행_F5 §4.7) 뒤 사용자 확정.
 */
data class PlanLimits(val maxOwnedProjects: Int?, val maxOwnerAssetBytes: Long?) {
    companion object {
        const val FREE_OWNER_BYTES: Long = 10L * 1024 * 1024

        fun of(plan: Plan): PlanLimits = when (plan) {
            Plan.FREE -> PlanLimits(maxOwnedProjects = 10, maxOwnerAssetBytes = FREE_OWNER_BYTES)
            Plan.UNLIMITED -> PlanLimits(maxOwnedProjects = null, maxOwnerAssetBytes = null)
        }
    }
}
