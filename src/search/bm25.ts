import type { Database } from "sql.js";

export interface BM25Hit {
	chunkId: number;
	score: number;
}

const K1 = 1.2;
const B = 0.75;

interface Bm25Stats {
	N: number;
	avgdl: number;
	dlMap: Map<number, number>;
	/** 청크 id → 노트 경로. 활성 프로파일 0점 노트를 후보 단계에서 거르는 술어용. */
	notePath: Map<number, string>;
}

// 문서 통계(N·avgdl·문서길이 맵) 캐시 — 매 쿼리 전체 집계를 피한다.
// chunks는 UPDATE 없이 delete+insert(AUTOINCREMENT)라 COUNT+MAX(id)로 감지되고,
// chunk_terms만 바뀌는 경우(보호 단어 재계산)는 chunk_terms COUNT로 감지된다.
// 예외: 노트 이름 변경은 chunks.note_path를 제자리에서 UPDATE해 지문이 안 바뀌므로
// main이 resetBm25Cache()로 명시 무효화한다.
let statsCache: { fp: string; stats: Bm25Stats } | null = null;

/** 캐시 강제 무효화 — 지문이 바뀌지 않는 제자리 UPDATE(이름 변경) 뒤에 호출. */
export function resetBm25Cache(): void {
	statsCache = null;
}

function chunksFingerprint(db: Database): string {
	const r = db.exec(
		"SELECT COUNT(*), MAX(id), (SELECT COUNT(*) FROM chunk_terms) FROM chunks",
	);
	const row = r[0]?.values[0];
	return row ? `${row[0]}:${row[1]}:${row[2]}` : "0:null:0";
}

function loadStats(db: Database): Bm25Stats {
	const nRow = db.exec("SELECT COUNT(*) FROM chunks")[0];
	const N = nRow ? Number(nRow.values[0][0]) : 0;

	const totalRow = db.exec("SELECT COUNT(*) FROM chunk_terms")[0];
	const totalTerms = totalRow ? Number(totalRow.values[0][0]) : 0;

	const dlMap = new Map<number, number>();
	const dlRes = db.exec(
		"SELECT chunk_id, COUNT(*) FROM chunk_terms GROUP BY chunk_id",
	);
	if (dlRes[0]) {
		for (const row of dlRes[0].values) {
			dlMap.set(Number(row[0]), Number(row[1]));
		}
	}
	const notePath = new Map<number, string>();
	const npRes = db.exec("SELECT id, note_path FROM chunks");
	if (npRes[0]) {
		for (const row of npRes[0].values) {
			notePath.set(Number(row[0]), String(row[1]));
		}
	}
	return { N, avgdl: N > 0 ? totalTerms / N : 0, dlMap, notePath };
}

/**
 * @param allow 노트 경로 술어 — false를 반환한 노트의 청크는 topK 자르기 전에
 *   제외된다(활성 테마 프로파일 0점 노트가 후보 슬롯을 소모하지 않도록).
 *   미지정 시 전 청크가 후보. df/idf는 항상 전 청크 기준(프로파일 간 안정).
 */
export function bm25Search(
	db: Database,
	queryTerms: string[],
	topK: number,
	allow?: (notePath: string) => boolean,
): BM25Hit[] {
	return bm25SearchDetailed(db, queryTerms, topK, allow).hits;
}

/**
 * bm25Search + 색인에 실제로 있는(df>0) 쿼리 단어 수.
 * df는 tf 집계 결과(청크·단어 쌍)에서 함께 센다 — 예전에는 단어마다 COUNT(DISTINCT)로 chunk_terms를
 * 한 번 더 훑어, 청크 3만 개에서 그것만 0.2~0.6초였다.
 */
export function bm25SearchDetailed(
	db: Database,
	queryTerms: string[],
	topK: number,
	allow?: (notePath: string) => boolean,
): { hits: BM25Hit[]; matchedTerms: number } {
	const uniqueTerms = Array.from(new Set(queryTerms.filter((t) => t.length > 0)));
	if (uniqueTerms.length === 0) return { hits: [], matchedTerms: 0 };

	const fp = chunksFingerprint(db);
	if (!statsCache || statsCache.fp !== fp) {
		statsCache = { fp, stats: loadStats(db) };
	}
	const { N, avgdl, dlMap, notePath } = statsCache.stats;
	if (N === 0 || avgdl === 0) return { hits: [], matchedTerms: 0 };

	const placeholders = uniqueTerms.map(() => "?").join(",");
	const tfRes = db.exec(
		`SELECT chunk_id, term, COUNT(*) FROM chunk_terms WHERE term IN (${placeholders}) GROUP BY chunk_id, term`,
		uniqueTerms,
	);

	// df = 그 단어가 든 청크 수 = 결과에서 그 단어의 행 수(행은 청크·단어 쌍마다 하나).
	// idf는 allow로 거르기 전의 전 청크 기준이라 프로파일을 바꿔도 같다.
	const dfMap = new Map<string, number>();
	if (tfRes[0]) {
		for (const row of tfRes[0].values) {
			const term = row[1] as string;
			dfMap.set(term, (dfMap.get(term) ?? 0) + 1);
		}
	}

	const scoreMap = new Map<number, number>();
	if (tfRes[0]) {
		for (const row of tfRes[0].values) {
			const chunkId = Number(row[0]);
			if (allow && !allow(notePath.get(chunkId) ?? "")) continue;
			const term = row[1] as string;
			const tf = Number(row[2]);
			const df = dfMap.get(term) ?? 0;
			if (df === 0) continue;
			const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
			const dl = dlMap.get(chunkId) ?? avgdl;
			const norm =
				(tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * dl) / avgdl));
			scoreMap.set(chunkId, (scoreMap.get(chunkId) ?? 0) + idf * norm);
		}
	}

	const hits = Array.from(scoreMap.entries())
		.sort((a, b) => b[1] - a[1])
		.slice(0, topK)
		.map(([chunkId, score]) => ({ chunkId, score }));
	return { hits, matchedTerms: dfMap.size };
}
