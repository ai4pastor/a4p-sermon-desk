// 고친 노트의 청크 물려받기 — 순수 sql.js 모듈(obsidian 무의존, 테스트 가능).
//
// 노트 한 곳만 고쳐도 예전에는 그 노트의 청크를 모두 지우고 다시 만들었다 — 형태소 분석
// (옵시디언 안에서 청크당 0.1~0.5초)과 임베딩 API 호출이 청크 수만큼 다시 든다.
// 머리글과 글이 글자 그대로 같은 청크는 형태소 토큰·임베딩이 달라질 까닭이 없으므로
// (임베딩 입력 = 머리글 + 글, 토큰 입력도 같다) 옛 청크의 것을 새 청크로 옮겨 온다.
import type { Database } from "sql.js";

/** 머리글 + 글이 같으면 같은 청크 — 임베딩·토큰 입력과 같은 재료. */
export function chunkKey(heading: string | null, text: string): string {
	return `${heading ?? ""}\u0000${text}`;
}

/**
 * 노트의 지금 청크를 key → id 목록으로 모은다(같은 글이 여러 번 나오면 차례대로).
 * 호출자는 새 청크를 넣으며 takeOldChunk로 하나씩 꺼내 쓰고, 끝나면 ids 전체를 지운다.
 */
export function collectOldChunks(
	db: Database,
	notePath: string,
): { byKey: Map<string, number[]>; ids: number[] } {
	const byKey = new Map<string, number[]>();
	const ids: number[] = [];
	const stmt = db.prepare(
		"SELECT id, heading, text FROM chunks WHERE note_path = ? ORDER BY ord, id",
	);
	try {
		stmt.bind([notePath]);
		while (stmt.step()) {
			const [id, heading, text] = stmt.get() as [
				number,
				string | null,
				string,
			];
			ids.push(id);
			const key = chunkKey(heading, text);
			const list = byKey.get(key);
			if (list) list.push(id);
			else byKey.set(key, [id]);
		}
	} finally {
		stmt.free();
	}
	return { byKey, ids };
}

/** 같은 글의 옛 청크 id를 하나 꺼낸다(없으면 null) — 한 번 쓴 것은 다시 주지 않는다. */
export function takeOldChunk(
	byKey: Map<string, number[]>,
	heading: string | null,
	text: string,
): number | null {
	const list = byKey.get(chunkKey(heading, text));
	if (!list || list.length === 0) return null;
	return list.shift() ?? null;
}

/**
 * 옛 청크의 형태소 토큰·임베딩을 새 청크로 복사한다.
 * @returns 토큰을 옮겼으면 true — false면(옛 청크에 토큰이 없음) 호출자가 새로 분석한다.
 */
export function copyChunkData(
	db: Database,
	oldId: number,
	newId: number,
): boolean {
	db.run(
		"INSERT INTO chunk_terms(chunk_id, term) SELECT ?, term FROM chunk_terms WHERE chunk_id = ? ORDER BY rowid",
		[newId, oldId],
	);
	const copiedTerms = db.getRowsModified() > 0;
	db.run(
		"INSERT OR REPLACE INTO embeddings(chunk_id, model, dim, vector) SELECT ?, model, dim, vector FROM embeddings WHERE chunk_id = ?",
		[newId, oldId],
	);
	return copiedTerms;
}

/** 청크를 id로 지운다(토큰·임베딩 포함) — FK OFF 세션에서도 안전하게 자식부터. */
export function deleteChunksById(db: Database, ids: number[]): void {
	if (ids.length === 0) return;
	const stmts = [
		"DELETE FROM chunk_terms WHERE chunk_id = ?",
		"DELETE FROM embeddings WHERE chunk_id = ?",
		"DELETE FROM chunks WHERE id = ?",
	].map((sql) => db.prepare(sql));
	try {
		for (const id of ids) for (const s of stmts) s.run([id]);
	} finally {
		for (const s of stmts) s.free();
	}
}
