// 고친 노트 다시 색인 — 글이 그대로인 청크는 형태소 토큰·임베딩을 물려받는다.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("obsidian", () => {
	class TFile {
		path = "";
		extension = "md";
		stat = { mtime: 0, size: 0 };
	}
	return {
		App: class {},
		TFile,
		// 볼트 대역이 캐시에 넣어 둔 태그를 그대로 돌려준다
		getAllTags: (cache: { __tags?: string[] } | null) => cache?.__tags ?? [],
	};
});

const tok = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("../src/morpheme", () => ({
	tokenize: async (text: string) => {
		tok.calls.push(text);
		return text.split(/\s+/).filter(Boolean);
	},
}));

import { TFile, type App } from "obsidian";
import { runIndex } from "../src/indexer/indexer";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/settings";
import { upsertEmbedding, getMissingChunks } from "../src/db/embeddings";
import { EMBEDDING_MODEL } from "../src/embedder/openai";
import { makeMiniDb, type MiniDb } from "./helpers/mini-db";

const settings = normalizeSettings({
	...DEFAULT_SETTINGS,
	folders: [{ path: "s/", weight: 5, groupId: "internal" as const }],
	profiles: [],
	excludedFolders: [],
});

/** 볼트 대역 — 경로 → 글. write가 mtime·size를 바꾼다. */
function fakeVault() {
	const files = new Map<string, { file: TFile; content: string }>();
	/** cachedRead로 본문을 읽은 경로(차례대로). */
	const reads: string[] = [];
	/** 경로 → 태그(#까지) — setTags로 바꾼다. */
	const tags = new Map<string, string[]>();
	let clock = 1;
	const app = {
		vault: {
			getMarkdownFiles: () => [...files.values()].map((f) => f.file),
			getAbstractFileByPath: (p: string) => files.get(p)?.file ?? null,
			cachedRead: async (f: TFile) => {
				reads.push(f.path);
				return files.get(f.path)?.content ?? "";
			},
		},
		metadataCache: {
			getFileCache: (f: TFile) => ({ __tags: tags.get(f.path) ?? [] }),
		},
	} as unknown as App;
	return {
		app,
		reads,
		write(path: string, content: string) {
			const prev = files.get(path);
			const file = prev?.file ?? new TFile();
			file.path = path;
			file.stat = { mtime: ++clock, size: content.length } as TFile["stat"];
			files.set(path, { file, content });
		},
		remove(path: string) {
			files.delete(path);
		},
		/** 태그를 바꾼다(속성 수정처럼 수정 시각도 바뀐다). */
		setTags(path: string, list: string[]) {
			tags.set(path, list);
			const cur = files.get(path);
			if (cur) cur.file.stat = { ...cur.file.stat, mtime: ++clock };
		},
	};
}

function chunkRows(m: MiniDb, path: string) {
	const r = m.db.exec(
		"SELECT c.id, c.heading, c.text, (SELECT COUNT(*) FROM chunk_terms t WHERE t.chunk_id = c.id), (SELECT COUNT(*) FROM embeddings e WHERE e.chunk_id = c.id) FROM chunks c WHERE c.note_path = ? ORDER BY c.ord",
		[path],
	)[0];
	return (r?.values ?? []).map((v) => ({
		id: Number(v[0]),
		heading: v[1] as string | null,
		text: String(v[2]),
		terms: Number(v[3]),
		embedded: Number(v[4]) === 1,
	}));
}

function embedAll(m: MiniDb) {
	for (const c of getMissingChunks(m.db, EMBEDDING_MODEL)) {
		upsertEmbedding(m.db, c.id, EMBEDDING_MODEL, new Float32Array([c.id, 1]));
	}
}

const NOTE = "# 하나\n\n첫째 문단 글\n\n# 둘\n\n둘째 문단 글\n\n# 셋\n\n셋째 문단 글\n";

beforeEach(() => {
	tok.calls = [];
});

describe("runIndex — 고친 노트의 그대로인 청크 물려받기", () => {
	it("한 문단만 고치면 그 청크만 다시 분석하고, 나머지는 토큰·임베딩을 그대로 옮긴다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		const first = await runIndex(v.app, m.db, settings);
		expect(first.mode).toBe("full");
		expect(first.reusedChunks).toBe(0);
		embedAll(m);
		const before = chunkRows(m, "s/a.md");
		expect(before).toHaveLength(3);
		const vecBefore = m.db.exec(
			"SELECT vector FROM embeddings WHERE chunk_id = ?",
			[before[0].id],
		)[0].values[0][0];

		tok.calls = [];
		v.write("s/a.md", NOTE.replace("둘째 문단 글", "둘째 문단을 고쳐 쓴 글"));
		const r = await runIndex(v.app, m.db, settings);
		expect(r.mode).toBe("incremental");
		expect(r.updated).toBe(1);
		expect(r.chunks).toBe(3);
		expect(r.reusedChunks).toBe(2);
		// 분석기는 고친 청크 하나에만 돈다
		expect(tok.calls).toEqual(["둘\n둘째 문단을 고쳐 쓴 글"]);

		const after = chunkRows(m, "s/a.md");
		expect(after.map((c) => c.text)).toEqual([
			"첫째 문단 글",
			"둘째 문단을 고쳐 쓴 글",
			"셋째 문단 글",
		]);
		expect(after.map((c) => c.embedded)).toEqual([true, false, true]);
		expect(after.map((c) => c.terms)).toEqual([
			before[0].terms,
			6,
			before[2].terms,
		]);
		// 옛 청크는 남지 않는다
		const oldIds = before.map((c) => c.id);
		expect(after.some((c) => oldIds.includes(c.id))).toBe(false);
		const total = (sql: string) => Number(m.db.exec(sql)[0].values[0][0]);
		expect(total("SELECT COUNT(*) FROM chunks")).toBe(3);
		expect(total("SELECT COUNT(*) FROM embeddings")).toBe(2);
		expect(
			total(
				"SELECT COUNT(*) FROM chunk_terms WHERE chunk_id NOT IN (SELECT id FROM chunks)",
			),
		).toBe(0);
		// 옮겨 온 임베딩은 글자 그대로 같다
		const vecAfter = m.db.exec(
			"SELECT vector FROM embeddings WHERE chunk_id = ?",
			[after[0].id],
		)[0].values[0][0];
		expect(vecAfter).toEqual(vecBefore);
		// 임베딩이 필요한 것은 고친 청크뿐
		expect(getMissingChunks(m.db, EMBEDDING_MODEL).map((c) => c.id)).toEqual([
			after[1].id,
		]);
		m.close();
	});

	it("같은 글이 두 번 나오면 하나씩만 물려준다 · 지운 문단의 청크는 사라진다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", "# 가\n\n같은 글\n\n# 가\n\n같은 글\n\n# 나\n\n다른 글\n");
		await runIndex(v.app, m.db, settings);
		embedAll(m);

		tok.calls = [];
		// 「나」를 지우고 같은 글을 세 번으로 — 둘은 물려받고 하나는 새로 분석
		v.write(
			"s/a.md",
			"# 가\n\n같은 글\n\n# 가\n\n같은 글\n\n# 가\n\n같은 글\n",
		);
		const r = await runIndex(v.app, m.db, settings);
		expect(r.reusedChunks).toBe(2);
		expect(tok.calls).toHaveLength(1);
		const after = chunkRows(m, "s/a.md");
		expect(after.map((c) => c.embedded)).toEqual([true, true, false]);
		expect(after.every((c) => c.terms > 0)).toBe(true);
		m.close();
	});

	it("고치지 않은 노트·새 노트·지운 노트는 예전과 같다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		v.write("s/b.md", "# 비\n\n비 노트 글\n");
		await runIndex(v.app, m.db, settings);
		embedAll(m);
		const aBefore = chunkRows(m, "s/a.md");

		tok.calls = [];
		v.remove("s/b.md");
		v.write("s/c.md", "# 씨\n\n새 노트 글\n");
		const r = await runIndex(v.app, m.db, settings);
		expect(r).toMatchObject({
			added: 1,
			updated: 0,
			removed: 1,
			unchanged: 1,
			reusedChunks: 0,
		});
		expect(chunkRows(m, "s/a.md")).toEqual(aBefore);
		expect(chunkRows(m, "s/b.md")).toEqual([]);
		expect(chunkRows(m, "s/c.md")).toHaveLength(1);
		expect(
			Number(m.db.exec("SELECT COUNT(*) FROM notes")[0].values[0][0]),
		).toBe(2);
		m.close();
	});
});

describe("runIndex — 조용한 자동 반영(quietMax)", () => {
	const count = (m: MiniDb, sql: string) =>
		Number(m.db.exec(sql)[0].values[0][0]);

	it("색인이 아직 없으면(전체를 만들어야 함) 아무것도 하지 않는다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		const r = await runIndex(v.app, m.db, settings, { quietMax: 30 });
		expect(r.skipped).toBe("full");
		expect(r.changedDb).toBe(false);
		expect(count(m, "SELECT COUNT(*) FROM notes")).toBe(0);
		m.close();
	});

	it("바뀐 노트가 없으면 손대지 않고, 있으면 그 노트만 반영한다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		v.write("s/b.md", "# 비\n\n비 노트 글\n");
		const first = await runIndex(v.app, m.db, settings);
		expect(first.changedDb).toBe(true);

		tok.calls = [];
		const none = await runIndex(v.app, m.db, settings, { quietMax: 30 });
		expect(none.skipped).toBeUndefined();
		expect(none).toMatchObject({ added: 0, updated: 0, removed: 0, unchanged: 2 });
		expect(none.changedDb).toBe(false);
		// 버튼으로 눌러도 바뀐 것이 없으면 저장할 것이 없다
		expect((await runIndex(v.app, m.db, settings)).changedDb).toBe(false);

		v.write("s/b.md", "# 비\n\n비 노트를 고친 글\n");
		v.write("s/c.md", "# 씨\n\n새 노트 글\n");
		const r = await runIndex(v.app, m.db, settings, { quietMax: 30 });
		expect(r.skipped).toBeUndefined();
		expect(r).toMatchObject({ added: 1, updated: 1, removed: 0, changedDb: true });
		expect(tok.calls).toHaveLength(2);
		expect(count(m, "SELECT COUNT(*) FROM notes")).toBe(3);
		m.close();
	});

	it("바뀐 노트가 상한보다 많으면 물러난다 — 색인은 그대로", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		await runIndex(v.app, m.db, settings);
		for (let i = 0; i < 3; i++) v.write(`s/n${i}.md`, `# 새\n\n새 글 ${i}\n`);
		tok.calls = [];
		const r = await runIndex(v.app, m.db, settings, { quietMax: 2 });
		expect(r.skipped).toBe("many");
		expect(tok.calls).toHaveLength(0);
		expect(count(m, "SELECT COUNT(*) FROM notes")).toBe(1);
		m.close();
	});

	it("상한은 노트 수가 아니라 새로 분석할 문단 수 — 글이 그대로인 노트는 몇 개든 반영한다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		const body = (i: number) => `# 가\n\n노트 ${i} 첫 글\n\n# 나\n\n노트 ${i} 둘째 글\n`;
		for (let i = 0; i < 6; i++) v.write(`s/n${i}.md`, body(i));
		await runIndex(v.app, m.db, settings);
		// 여섯 개 모두 수정 시각만 바뀜(속성만 고친 경우처럼 글은 그대로) + 하나는 한 문단을 고침
		for (let i = 0; i < 5; i++) v.write(`s/n${i}.md`, body(i));
		v.write("s/n5.md", body(5).replace("노트 5 둘째 글", "노트 5 고친 글"));
		tok.calls = [];
		// 상한 0: 글이 그대로인 다섯 개는 분석 없이 반영하고, 한 문단을 고친 노트만 남겨 둔다
		const tight = await runIndex(v.app, m.db, settings, { quietMax: 0 });
		expect(tight.skipped).toBeUndefined();
		expect(tight).toMatchObject({ updated: 5, chunks: 10, reusedChunks: 10, deferred: 1 });
		expect(tok.calls).toHaveLength(0);
		const r = await runIndex(v.app, m.db, settings, { quietMax: 1 });
		expect(r.skipped).toBeUndefined();
		expect(r).toMatchObject({ updated: 1, chunks: 2, reusedChunks: 1, deferred: 0 });
		expect(tok.calls).toHaveLength(1);
		m.close();
	});

	it("혼자서도 상한을 넘는 긴 노트는 남겨 두고 나머지만 반영한다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		await runIndex(v.app, m.db, settings);
		// 긴 새 노트(문단 5개) + 짧게 고친 노트(문단 1개)
		v.write(
			"s/long.md",
			[1, 2, 3, 4, 5].map((i) => `# 장 ${i}\n\n긴 노트 문단 ${i}\n`).join("\n"),
		);
		v.write("s/a.md", NOTE.replace("셋째 문단 글", "셋째 문단을 고친 글"));
		tok.calls = [];
		const r = await runIndex(v.app, m.db, settings, { quietMax: 2 });
		expect(r.skipped).toBeUndefined();
		expect(r).toMatchObject({ added: 0, updated: 1, deferred: 1, reusedChunks: 2 });
		expect(tok.calls).toHaveLength(1);
		expect(count(m, "SELECT COUNT(*) FROM notes WHERE path = 's/long.md'")).toBe(0);
		// 남겨 둔 것만 있으면 색인을 건드리지 않고 남은 수만 알린다
		tok.calls = [];
		const again = await runIndex(v.app, m.db, settings, { quietMax: 2 });
		expect(again).toMatchObject({ added: 0, updated: 0, deferred: 1, changedDb: false });
		expect(tok.calls).toHaveLength(0);
		// 버튼(조용하지 않은 실행)은 긴 노트도 읽는다
		const manual = await runIndex(v.app, m.db, settings);
		expect(manual).toMatchObject({ added: 1, deferred: 0 });
		expect(count(m, "SELECT COUNT(*) FROM chunks WHERE note_path = 's/long.md'")).toBe(5);
		m.close();
	});

	it("폴더 설정이 바뀌어 있으면 물러난다(범위가 바뀌는 일은 버튼으로)", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		v.write("t/x.md", "# 티\n\n다른 폴더 글\n");
		await runIndex(v.app, m.db, settings);
		const wider = normalizeSettings({
			...settings,
			folders: [
				...settings.folders,
				{ path: "t/", weight: 5, groupId: "internal" as const },
			],
			profiles: [],
		});
		const r = await runIndex(v.app, m.db, wider, { quietMax: 30 });
		expect(r.skipped).toBe("folders");
		expect(count(m, "SELECT COUNT(*) FROM notes")).toBe(1);
		m.close();
	});
});

describe("runIndex — 조용한 자동 반영은 보호 단어가 바뀌어 있으면 물러난다", () => {
	it("색인에 기록된 보호 단어 지문과 다르면 skipped=protected, 같으면 반영", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		// 전체 색인이 지문 "fp1"을 기록한다
		await runIndex(v.app, m.db, settings, { protectedFp: "fp1", protectedTerms: [] });
		v.write("s/a.md", NOTE.replace("첫째 문단 글", "첫째 문단을 고친 글"));
		const skipped = await runIndex(v.app, m.db, settings, {
			quietMax: 30,
			protectedFp: "fp2",
		});
		expect(skipped.skipped).toBe("protected");
		expect(skipped.changedDb).toBe(false);
		const done = await runIndex(v.app, m.db, settings, {
			quietMax: 30,
			protectedFp: "fp1",
		});
		expect(done.skipped).toBeUndefined();
		expect(done).toMatchObject({ updated: 1, reusedChunks: 2 });
		m.close();
	});
});

describe("runIndex — 태그만 바뀐 노트", () => {
	const termsOf = (m: MiniDb, chunkId: number) =>
		(
			m.db.exec("SELECT term FROM chunk_terms WHERE chunk_id = ? ORDER BY rowid", [
				chunkId,
			])[0]?.values ?? []
		).map((r) => String(r[0]));

	it("임베딩을 물려받고, 본문은 다시 분석하지 않고 태그 단어만 갈아 끼운다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		v.setTags("s/a.md", ["#은혜"]);
		await runIndex(v.app, m.db, settings);
		embedAll(m);
		const before = chunkRows(m, "s/a.md");
		expect(before.map((c) => c.text)).toEqual([
			"[태그: 은혜] 첫째 문단 글",
			"[태그: 은혜] 둘째 문단 글",
			"[태그: 은혜] 셋째 문단 글",
		]);
		const vecOf = (id: number) =>
			m.db.exec("SELECT vector FROM embeddings WHERE chunk_id = ?", [id])[0]
				.values[0][0];
		const vecsBefore = before.map((c) => vecOf(c.id));

		// 태그 하나를 더하고, 둘째 문단은 글도 고친다
		v.write("s/a.md", NOTE.replace("둘째 문단 글", "둘째 문단을 고친 글"));
		v.setTags("s/a.md", ["#은혜", "#믿음"]);
		tok.calls = [];
		const r = await runIndex(v.app, m.db, settings);
		expect(r).toMatchObject({
			updated: 1,
			chunks: 3,
			reusedChunks: 0,
			embeddingKept: 2,
			tagSwapped: 2,
		});
		// 분석기는 새 태그·옛 태그(짧은 글)와, 글을 고친 문단 하나에만 돈다 — 글이 그대로인 문단의 본문은 돌지 않는다
		expect(tok.calls).toEqual([
			"[태그: 은혜, 믿음]",
			"[태그: 은혜]",
			"둘\n둘째 문단을 고친 글",
			"[태그: 은혜, 믿음]",
		]);
		const after = chunkRows(m, "s/a.md");
		expect(after.map((c) => c.text)).toEqual([
			"[태그: 은혜, 믿음] 첫째 문단 글",
			"[태그: 은혜, 믿음] 둘째 문단을 고친 글",
			"[태그: 은혜, 믿음] 셋째 문단 글",
		]);
		// 물려받은 문단의 토큰 = 본문 토큰 + 새 태그 토큰(옛 태그 토큰은 빠진다)
		expect(termsOf(m, after[0].id).sort()).toEqual(
			["하나", "첫째", "문단", "글", "[태그:", "은혜,", "믿음]"].sort(),
		);
		expect(termsOf(m, after[2].id).sort()).toEqual(
			["셋", "셋째", "문단", "글", "[태그:", "은혜,", "믿음]"].sort(),
		);
		// 글이 그대로인 두 문단은 임베딩을 그대로 물려받고, 글을 고친 문단만 임베딩이 필요하다
		expect(after.map((c) => c.embedded)).toEqual([true, false, true]);
		expect(vecOf(after[0].id)).toEqual(vecsBefore[0]);
		expect(vecOf(after[2].id)).toEqual(vecsBefore[2]);
		expect(getMissingChunks(m.db, EMBEDDING_MODEL).map((c) => c.id)).toEqual([
			after[1].id,
		]);
		expect(
			Number(m.db.exec("SELECT COUNT(*) FROM embeddings")[0].values[0][0]),
		).toBe(2);
		m.close();
	});

	it("태그를 모두 지워도(접두가 없어져도) 글이 같으면 임베딩을 물려받는다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		v.setTags("s/a.md", ["#은혜"]);
		await runIndex(v.app, m.db, settings);
		embedAll(m);
		v.setTags("s/a.md", []);
		const r = await runIndex(v.app, m.db, settings);
		expect(r).toMatchObject({
			updated: 1,
			reusedChunks: 0,
			embeddingKept: 3,
			tagSwapped: 3,
		});
		const rows = chunkRows(m, "s/a.md");
		expect(rows.map((c) => c.embedded)).toEqual([true, true, true]);
		expect(termsOf(m, rows[0].id).sort()).toEqual(
			["하나", "첫째", "문단", "글"].sort(),
		);
		m.close();
	});

	it("옛 토큰에 옛 태그 단어가 그대로 들어 있지 않으면(다르게 쪼개진 옛 색인) 그 문단은 새로 분석한다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		v.setTags("s/a.md", ["#은혜"]);
		await runIndex(v.app, m.db, settings);
		embedAll(m);
		const before = chunkRows(m, "s/a.md");
		// 첫 문단의 태그 토큰 하나를 지워, 옛 방식으로 다르게 쪼개진 색인을 흉내 낸다
		m.db.run("DELETE FROM chunk_terms WHERE chunk_id = ? AND term = ?", [
			before[0].id,
			"은혜]",
		]);
		v.setTags("s/a.md", ["#은혜", "#믿음"]);
		tok.calls = [];
		const r = await runIndex(v.app, m.db, settings);
		expect(r).toMatchObject({ embeddingKept: 3, tagSwapped: 2 });
		expect(tok.calls).toContain("하나\n첫째 문단 글");
		expect(tok.calls).not.toContain("둘\n둘째 문단 글");
		const after = chunkRows(m, "s/a.md");
		expect(termsOf(m, after[0].id).sort()).toEqual(
			["하나", "첫째", "문단", "글", "[태그:", "은혜,", "믿음]"].sort(),
		);
		m.close();
	});

	it("본문과 태그 접두를 따로 분석한다 — 영어 본문에 한글 태그가 붙어도 본문은 본문대로", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/book.md", "# Chapter One\n\nThe thought of Thomas Aquinas\n");
		v.setTags("s/book.md", ["#토마스아퀴나스"]);
		tok.calls = [];
		await runIndex(v.app, m.db, settings);
		expect(tok.calls).toEqual([
			"Chapter One\nThe thought of Thomas Aquinas",
			"[태그: 토마스아퀴나스]",
		]);
		// 저장되는 글(임베딩 입력)은 예전과 같다 — 접두가 붙은 그대로
		expect(chunkRows(m, "s/book.md")[0].text).toBe(
			"[태그: 토마스아퀴나스] The thought of Thomas Aquinas",
		);
		m.close();
	});

	it("작은 노트부터 읽는다(아주 긴 노트가 앞에서 막지 않게)", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a-long.md", "# 긴\n\n" + "긴 글 ".repeat(50) + "\n");
		v.write("s/b-short.md", "# 짧은\n\n짧은 글\n");
		tok.calls = [];
		await runIndex(v.app, m.db, settings);
		expect(tok.calls[0]).toBe("짧은\n짧은 글");
		m.close();
	});
});

describe("runIndex — 주제어 목록만 바뀌었을 때", () => {
	it("바뀌지 않은 노트는 본문을 읽지 않고 키만 다시 맞춘다", async () => {
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		v.write("s/b.md", "# 비\n\n비 노트 글\n");
		await runIndex(v.app, m.db, settings);
		const withLexicon = normalizeSettings({
			...settings,
			lexicons: [
				{
					id: "lx",
					name: "교리",
					fields: ["doctrine"],
					domain: "신학",
					raw: "[[칭의]]",
					keywords: ["칭의"],
					synonyms: {},
				},
			],
		});
		v.reads.length = 0;
		tok.calls = [];
		const r = await runIndex(v.app, m.db, withLexicon);
		expect(r).toMatchObject({ mode: "incremental", unchanged: 2, changedDb: true });
		expect(v.reads).toEqual([]);
		expect(tok.calls).toHaveLength(0);
		m.close();
	});
});

describe("countChanged — 색인한 뒤 고친 노트 수", () => {
	it("수정 시각이나 크기가 달라진 노트만 센다(새 노트는 세지 않는다)", async () => {
		const { countChanged, scanVault } = await import("../src/indexer/scanner");
		const m = await makeMiniDb();
		const v = fakeVault();
		v.write("s/a.md", NOTE);
		v.write("s/b.md", "# 비\n\n비 노트 글\n");
		await runIndex(v.app, m.db, settings);
		expect(countChanged(m.db, scanVault(v.app, settings))).toBe(0);
		v.write("s/b.md", "# 비\n\n고친 글\n");
		v.write("s/c.md", "# 씨\n\n새 글\n");
		expect(countChanged(m.db, scanVault(v.app, settings))).toBe(1);
		m.close();
	});
});
