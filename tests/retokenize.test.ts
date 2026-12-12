// 형태소 재계산(retokenizeAllChunks) — 배치 COMMIT·진행 위치 기록·중단 후 이어서 하기.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("obsidian", () => ({ App: class {}, TFile: class {} }));

// 토크나이저 대역 — 공백 분리 + "new:" 표지로 새로 계산된 토큰을 옛 토큰("old")과 구별한다.
const tok = vi.hoisted(() => ({ calls: 0, failOn: null as string | null }));
vi.mock("../src/morpheme", () => ({
	tokenize: async (text: string) => {
		tok.calls++;
		if (text === tok.failOn) throw new Error("tokenize 실패(테스트)");
		return text
			.split(/\s+/)
			.filter(Boolean)
			.map((w) => `new:${w}`);
	},
}));

import {
	retokenizeAllChunks,
	readRetokenizeProgress,
	readIndexedProtectedTerms,
	RETOKENIZE_BATCH,
} from "../src/indexer/indexer";
import {
	getMeta,
	setMeta,
	PROTECTED_FP_KEY,
	PROTECTED_TERMS_KEY,
	RETOKENIZE_PROGRESS_KEY,
} from "../src/db/meta";
import {
	protectedFingerprint,
	topUpProtected,
} from "../src/morpheme/protected";
import { makeMiniDb, type MiniDb } from "./helpers/mini-db";

/** 청크 n개(본문 "w{i}", 옛 토큰 "old")를 가진 미니 DB와 청크 id 목록. */
async function seed(n: number): Promise<{ m: MiniDb; ids: number[] }> {
	const m = await makeMiniDb();
	m.addNote("a.md");
	const ids: number[] = [];
	for (let i = 1; i <= n; i++) {
		ids.push(m.addChunk("a.md", { text: `w${i}`, terms: ["old"] }));
	}
	return { m, ids };
}

function countTerms(m: MiniDb, where = "1 = 1"): number {
	return Number(
		m.db.exec(`SELECT COUNT(*) FROM chunk_terms WHERE ${where}`)[0].values[0][0],
	);
}

beforeEach(() => {
	tok.calls = 0;
	tok.failOn = null;
});

describe("retokenizeAllChunks — 배치 COMMIT과 이어서 하기", () => {
	it("처음부터 끝까지: 배치마다 콜백, 끝나면 지문 기록·진행 기록 삭제", async () => {
		const n = RETOKENIZE_BATCH * 2 + 100;
		const { m } = await seed(n);
		try {
			let batches = 0;
			const progress: Array<[number, number]> = [];
			const r = await retokenizeAllChunks(
				m.db,
				"fpA",
				(d, t) => progress.push([d, t]),
				async () => {
					batches++;
				},
			);
			expect(r).toEqual({ chunks: n, terms: n, resumedFrom: 0, reanalyzed: n });
			expect(batches).toBe(3);
			expect(tok.calls).toBe(n);
			expect(countTerms(m, "term = 'old'")).toBe(0);
			expect(countTerms(m)).toBe(n);
			expect(getMeta(m.db, PROTECTED_FP_KEY)).toBe("fpA");
			expect(getMeta(m.db, RETOKENIZE_PROGRESS_KEY)).toBeNull();
			expect(progress[0]).toEqual([0, n]);
			expect(progress[progress.length - 1]).toEqual([n, n]);
		} finally {
			m.close();
		}
	});

	it("중간에 실패하면 끝난 배치까지만 남고, 다시 부르면 남은 청크만 이어서 한다", async () => {
		const n = RETOKENIZE_BATCH * 2 + 100;
		const { m, ids } = await seed(n);
		try {
			tok.failOn = `w${RETOKENIZE_BATCH + 200}`; // 두 번째 배치 한가운데
			await expect(retokenizeAllChunks(m.db, "fpA")).rejects.toThrow(
				"tokenize 실패",
			);
			// 첫 배치만 COMMIT — 두 번째 배치는 ROLLBACK돼 옛 토큰 그대로
			expect(readRetokenizeProgress(m.db, "fpA")).toEqual({
				lastId: ids[RETOKENIZE_BATCH - 1],
				done: RETOKENIZE_BATCH,
			});
			expect(countTerms(m, "term = 'old'")).toBe(n - RETOKENIZE_BATCH);
			expect(getMeta(m.db, PROTECTED_FP_KEY)).toBeNull();

			tok.failOn = null;
			tok.calls = 0;
			const r = await retokenizeAllChunks(m.db, "fpA");
			expect(r.resumedFrom).toBe(RETOKENIZE_BATCH);
			expect(r.chunks).toBe(n);
			expect(tok.calls).toBe(n - RETOKENIZE_BATCH);
			expect(countTerms(m, "term = 'old'")).toBe(0);
			expect(countTerms(m)).toBe(n);
			expect(getMeta(m.db, PROTECTED_FP_KEY)).toBe("fpA");
			expect(getMeta(m.db, RETOKENIZE_PROGRESS_KEY)).toBeNull();
		} finally {
			m.close();
		}
	});

	it("배치 사이에 디스크 저장(export)을 해도 다음 배치가 이어진다", async () => {
		// sql.js export()는 준비된 문장을 모두 해제하고 DB를 다시 연다 — 중간 저장과 같은 상황
		const n = RETOKENIZE_BATCH + 10;
		const { m } = await seed(n);
		try {
			let saves = 0;
			const r = await retokenizeAllChunks(m.db, "fpA", undefined, async () => {
				m.db.export();
				saves++;
			});
			expect(saves).toBe(2);
			expect(r.chunks).toBe(n);
			expect(countTerms(m, "term = 'old'")).toBe(0);
			expect(getMeta(m.db, PROTECTED_FP_KEY)).toBe("fpA");
		} finally {
			m.close();
		}
	});

	it("멈춘 뒤 보호 단어가 바뀌었으면(지문 다름) 기록을 버리고 처음부터 한다", async () => {
		const { m, ids } = await seed(30);
		try {
			setMeta(
				m.db,
				RETOKENIZE_PROGRESS_KEY,
				JSON.stringify({ fp: "fpA", lastId: ids[9] }),
			);
			expect(readRetokenizeProgress(m.db, "fpB")).toBeNull();
			const r = await retokenizeAllChunks(m.db, "fpB");
			expect(r.resumedFrom).toBe(0);
			expect(tok.calls).toBe(30);
		} finally {
			m.close();
		}
	});

	it("이미 반영된 지문이면(전체 재색인 등) 멈춘 기록은 무시한다", async () => {
		const { m, ids } = await seed(30);
		try {
			setMeta(m.db, PROTECTED_FP_KEY, "fpA");
			setMeta(
				m.db,
				RETOKENIZE_PROGRESS_KEY,
				JSON.stringify({ fp: "fpA", lastId: ids[9] }),
			);
			expect(readRetokenizeProgress(m.db, "fpA")).toBeNull();
			const r = await retokenizeAllChunks(m.db, "fpA");
			expect(r.resumedFrom).toBe(0);
			expect(tok.calls).toBe(30);
			expect(getMeta(m.db, RETOKENIZE_PROGRESS_KEY)).toBeNull();
		} finally {
			m.close();
		}
	});

	it("깨진 진행 기록은 무시한다", async () => {
		const { m } = await seed(3);
		try {
			setMeta(m.db, RETOKENIZE_PROGRESS_KEY, "not json");
			expect(readRetokenizeProgress(m.db, "fpA")).toBeNull();
		} finally {
			m.close();
		}
	});
});

// ── 빠른 길: terms를 주면 분석기를 다시 돌리지 않고 모자란 보호 단어만 더한다 ──
describe("retokenizeAllChunks — 보호 단어만 맞추기(분석기 없이)", () => {
	/** 대역 분석기가 낼 토큰(공백 분리 + new:) — '분석기 결과'를 색인에 미리 넣어 둔다. */
	const base = (text: string) =>
		text
			.split(/\s+/)
			.filter(Boolean)
			.map((w) => `new:${w}`);
	const TEXTS = ["거룩해지는 삶", "회개 와 거룩 거룩", "은혜 만", "회개하라"];

	async function seedTexts(
		topUp: readonly string[],
	): Promise<{ m: MiniDb; ids: number[] }> {
		const m = await makeMiniDb();
		m.addNote("a.md");
		const ids = TEXTS.map((text) =>
			m.addChunk("a.md", {
				text,
				terms: topUpProtected(base(text), text, topUp),
			}),
		);
		return { m, ids };
	}

	function termsOf(m: MiniDb, id: number): string[] {
		const rows =
			m.db.exec("SELECT term FROM chunk_terms WHERE chunk_id = ?", [id])[0]
				?.values ?? [];
		return rows.map((r) => String(r[0])).sort();
	}

	/** 전체 재계산이 냈을 결과 — 분석기 토큰 + 보호 단어 보충. */
	const expected = (text: string, terms: readonly string[]) =>
		topUpProtected(base(text), text, terms).sort();

	it("단어를 더하면 분석기 없이 모자란 만큼만 더한다 — 결과는 전체 재계산과 같다", async () => {
		const { m, ids } = await seedTexts([]);
		try {
			const terms = ["거룩", "회개"];
			const fp = protectedFingerprint(terms);
			const r = await retokenizeAllChunks(m.db, fp, undefined, undefined, terms);

			expect(tok.calls).toBe(0);
			expect(r.reanalyzed).toBe(0);
			ids.forEach((id, i) =>
				expect(termsOf(m, id)).toEqual(expected(TEXTS[i], terms)),
			);
			expect(getMeta(m.db, PROTECTED_FP_KEY)).toBe(fp);
			expect(readIndexedProtectedTerms(m.db)).toEqual(terms);
		} finally {
			m.close();
		}
	});

	it("이미 반영된 단어는 다시 더하지 않는다(두 번 눌러도 같다)", async () => {
		const { m } = await seedTexts(["거룩"]);
		try {
			const terms = ["거룩", "회개"];
			const fp = protectedFingerprint(terms);
			await retokenizeAllChunks(m.db, fp, undefined, undefined, terms);
			const once = countTerms(m);
			setMeta(m.db, PROTECTED_FP_KEY, "다른 지문"); // 다시 돌게 만든다
			await retokenizeAllChunks(m.db, fp, undefined, undefined, terms);
			expect(countTerms(m)).toBe(once);
		} finally {
			m.close();
		}
	});

	it("뺀 단어가 든 청크만 분석기로 다시 계산한다 — 결과는 전체 재계산과 같다", async () => {
		const old = ["거룩", "회개"];
		const { m, ids } = await seedTexts(old);
		try {
			setMeta(m.db, PROTECTED_FP_KEY, protectedFingerprint(old));
			setMeta(m.db, PROTECTED_TERMS_KEY, JSON.stringify(old));
			const terms = ["거룩", "은혜"];
			const r = await retokenizeAllChunks(
				m.db,
				protectedFingerprint(terms),
				undefined,
				undefined,
				terms,
			);

			// '회개'가 든 청크는 둘("회개 와 거룩 거룩", "회개하라")
			expect(tok.calls).toBe(2);
			expect(r.reanalyzed).toBe(2);
			// 대역 분석기는 보호 단어를 보충하지 않는다 — 다시 계산한 청크는 분석기 결과 그대로,
			// 나머지는 보충까지 된 결과와 같아야 한다
			expect(termsOf(m, ids[0])).toEqual(expected(TEXTS[0], terms));
			expect(termsOf(m, ids[1])).toEqual(base(TEXTS[1]).sort());
			expect(termsOf(m, ids[2])).toEqual(expected(TEXTS[2], terms));
			expect(termsOf(m, ids[3])).toEqual(base(TEXTS[3]).sort());
			expect(readIndexedProtectedTerms(m.db)).toEqual(terms);
		} finally {
			m.close();
		}
	});

	it("기록된 목록이 지문과 맞지 않으면(옛 색인) 뺀 단어를 모른다 — 더하기만 한다", async () => {
		const { m } = await seedTexts(["회개"]);
		try {
			setMeta(m.db, PROTECTED_FP_KEY, "옛 버전이 남긴 지문");
			setMeta(m.db, PROTECTED_TERMS_KEY, JSON.stringify(["회개"]));
			expect(readIndexedProtectedTerms(m.db)).toBeNull();
			const terms = ["거룩"];
			const r = await retokenizeAllChunks(
				m.db,
				protectedFingerprint(terms),
				undefined,
				undefined,
				terms,
			);
			expect(tok.calls).toBe(0);
			expect(r.reanalyzed).toBe(0);
		} finally {
			m.close();
		}
	});
});
