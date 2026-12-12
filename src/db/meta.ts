import type { Database } from "sql.js";

export const FOLDERS_FP_KEY = "index_folders_fingerprint";
/** 색인 알고리즘 버전 — indexer.INDEX_ALGO_VERSION과 불일치하면 전체 재색인 강제. */
export const ALGO_VERSION_KEY = "index_algo_version";
/** doctrine 렉시콘 지문 — 변경 시 불변 노트의 note_doctrines/note_tags만 재계산. */
export const DOCTRINE_FP_KEY = "index_doctrine_fingerprint";
/** 형태소 보호 단어 지문 — 불일치면 chunk_terms 재계산(임베딩 유지) 안내. */
export const PROTECTED_FP_KEY = "index_protected_fingerprint";
/** 형태소 재계산 진행 위치 {fp, lastId} — 중간에 멈추면 같은 보호 단어로 다시 누를 때 이어서 한다. */
export const RETOKENIZE_PROGRESS_KEY = "retokenize_progress";
/** 색인에 반영된 보호 단어 목록(JSON 배열) — 지문만으로는 무엇이 빠졌는지 알 수 없어 함께 둔다. */
export const PROTECTED_TERMS_KEY = "index_protected_terms";

export function getMeta(db: Database, key: string): string | null {
	const r = db.exec("SELECT value FROM meta WHERE key = ?", [key]);
	const v = r[0]?.values[0]?.[0];
	return v != null ? String(v) : null;
}

export function setMeta(db: Database, key: string, value: string): void {
	db.run("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)", [key, value]);
}

export function deleteMeta(db: Database, key: string): void {
	db.run("DELETE FROM meta WHERE key = ?", [key]);
}
