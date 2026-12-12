// 오래 걸릴 수 있는 색인 작업의 시간 안내 — 진행 알림의 남은 시간.

/** 분 → "약 N분" / "약 H시간" / "약 H시간 M분" (최소 1분). */
export function formatDuration(minutes: number): string {
	const m = Math.max(1, Math.round(minutes));
	if (m < 60) return `약 ${m}분`;
	const h = Math.floor(m / 60);
	const r = m % 60;
	return r === 0 ? `약 ${h}시간` : `약 ${h}시간 ${r}분`;
}

/** 이번 실행의 처리 속도로 본 남은 시간. 처리한 청크가 50개 미만이면 null(추정이 흔들린다). */
export function remainingText(
	processed: number,
	elapsedMs: number,
	remaining: number,
): string | null {
	if (processed < 50 || elapsedMs <= 0 || remaining <= 0) return null;
	const minutes = ((elapsedMs / processed) * remaining) / 60_000;
	return minutes < 1 ? "곧 끝남" : `${formatDuration(minutes)} 남음`;
}
