// 고친 노트의 청크 물려받기 — 순수 sql.js 모듈(obsidian 무의존, 테스트 가능).
//
// 노트 한 곳만 고쳐도 예전에는 그 노트의 청크를 모두 지우고 다시 만들었다 — 형태소 분석
// (옵시디언 안에서 청크당 0.1~0.5초)과 임베딩 API 호출이 청크 수만큼 다시 든다.
// 머리글과 글이 글자 그대로 같은 청크는 형태소 토큰·임베딩이 달라질 까닭이 없으므로
// (임베딩 입력 = 머리글 + 글, 토큰 입력도 같다) 옛 청크의 것을 새 청크로 옮겨 온다.
import type { Database } from "sql.js";
import { stripTagPrefix } from "../markdown-text";

/** 머리글 + 글이 같으면 같은 청크 — 임베딩·토큰 입력과 같은 재료. */
export function chunkKey(heading: string | null, text: string): string {
	return `${heading ?? ""}\u0000${text}`;
}

export interface OldChunks {
	/** 머리글 + (태그 접두 포함) 글 → 옛 청크 id들. */
	byKey: Map<string, number[]>;
	/** 머리글 + 태그 접두를 뗀 글 → 옛 청크 id들 — 태그만 바뀐 문단을 알아본다. */
	byBody: Map<string, number[]>;
	/** 이미 물려준 옛 청크 — 한 번 쓴 것은 다시 주지 않는다. */
	used: Set<number>;
	/** 옛 청크 id → 그 글의 태그 접두(`[태그: …]`, 없으면 ""). */
	prefixOf: Map<number, string>;
	ids: number[];
}

/**
 * 노트의 지금 청크를 key → id 목록으로 모은다(같은 글이 여러 번 나오면 차례대로).
 * 호출자는 새 청크를 넣으며 takeOldChunk로 하나씩 꺼내 쓰고, 끝나면 ids 전체를 지운다.
 */
export function collectOldChunks(db: Database, notePath: string): OldChunks {
	const byKey = new Map<string, number[]>();
	const byBody = new Map<string, number[]>();
	const prefixOf = new Map<number, string>();
	const ids: number[] = [];
	const push = (map: Map<string, number[]>, key: string, id: number) => {
		const list = map.get(key);
		if (list) list.push(id);
		else map.set(key, [id]);
	};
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
			push(byKey, chunkKey(heading, text), id);
			const body = stripTagPrefix(text);
			push(byBody, chunkKey(heading, body), id);
			prefixOf.set(id, text.slice(0, text.length - body.length).trim());
		}
	} finally {
		stmt.free();
	}
	return { byKey, byBody, used: new Set(), prefixOf, ids };
}

function takeFrom(
	old: OldChunks,
	map: Map<string, number[]>,
	key: string,
): number | null {
	const list = map.get(key);
	if (!list) return null;
	while (list.length > 0) {
		const id = list.shift() as number;
		if (old.used.has(id)) continue;
		old.used.add(id);
		return id;
	}
	return null;
}

/** 같은 글의 옛 청크 id를 하나 꺼낸다(없으면 null) — 한 번 쓴 것은 다시 주지 않는다. */
export function takeOldChunk(
	old: OldChunks,
	heading: string | null,
	text: string,
): number | null {
	return takeFrom(old, old.byKey, chunkKey(heading, text));
}

/**
 * 태그만 바뀐 문단의 옛 청크 — 머리글과 (태그 접두를 뺀) 글은 같고 접두만 다르다.
 * 이런 문단은 임베딩만 물려받고 어휘 토큰은 새 태그로 다시 만든다(성현님 2026-12-24 결정:
 * 태그를 일괄로 고칠 때마다 그 노트들의 문단 전체를 다시 임베딩하지 않는다 — 의미 검색의 벡터에는
 * 새 태그가 반영되지 않지만 어휘·태그 검색에는 반영된다).
 */
export function takeOldChunkByBody(
	old: OldChunks,
	heading: string | null,
	body: string,
): number | null {
	return takeFrom(old, old.byBody, chunkKey(heading, body));
}

/**
 * 태그만 바뀐 문단의 어휘 토큰 — 옛 청크의 토큰을 옮긴 뒤 태그 부분만 갈아 끼운다(본문은 다시 분석하지 않는다).
 * 옛 토큰에서 옛 태그 토큰을 하나씩 빼고 새 태그 토큰을 더한다. 옛 태그 토큰이 옛 토큰 안에 그대로 들어 있지
 * 않으면(예전 방식으로 통째 분석해 다르게 쪼개진 경우) 아무것도 남기지 않고 false — 호출자가 새로 분석한다.
 */
export function swapTagTerms(
	db: Database,
	oldId: number,
	newId: number,
	oldTagTokens: readonly string[],
	newTagTokens: readonly string[],
): boolean {
	db.run(
		"INSERT INTO chunk_terms(chunk_id, term) SELECT ?, term FROM chunk_terms WHERE chunk_id = ? ORDER BY rowid",
		[newId, oldId],
	);
	if (db.getRowsModified() === 0) return false;
	for (const term of oldTagTokens) {
		db.run(
			"DELETE FROM chunk_terms WHERE rowid = (SELECT rowid FROM chunk_terms WHERE chunk_id = ? AND term = ? LIMIT 1)",
			[newId, term],
		);
		if (db.getRowsModified() === 0) {
			db.run("DELETE FROM chunk_terms WHERE chunk_id = ?", [newId]);
			return false;
		}
	}
	for (const term of newTagTokens) {
		db.run("INSERT INTO chunk_terms(chunk_id, term) VALUES (?, ?)", [
			newId,
			term,
		]);
	}
	return true;
}

/** 옛 청크의 임베딩만 새 청크로 복사한다. @returns 옮긴 임베딩이 있었으면 true. */
export function copyEmbedding(
	db: Database,
	oldId: number,
	newId: number,
): boolean {
	db.run(
		"INSERT OR REPLACE INTO embeddings(chunk_id, model, dim, vector) SELECT ?, model, dim, vector FROM embeddings WHERE chunk_id = ?",
		[newId, oldId],
	);
	return db.getRowsModified() > 0;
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
