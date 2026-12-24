import { describe, it, expect, vi } from "vitest";
import type { Plugin } from "obsidian";
import type { Database } from "sql.js";

vi.mock("obsidian", () => ({
	normalizePath: (p: string) => p.replace(/\/+/g, "/"),
	Notice: class {},
	Plugin: class {},
}));
vi.mock("../src/db/sqljs-loader", () => ({
	loadSqlJs: async () => ({
		Database: class {
			/** 파일에서 열었으면 그 바이트, 새로 만든 빈 색인이면 undefined. */
			constructor(public bytes?: Uint8Array) {}
		},
	}),
}));
vi.mock("../src/db/migrate", () => ({ runMigrations: () => {} }));

import {
	saveDb,
	loadOrCreateDb,
	setLoadRetryMsForTests,
} from "../src/db/persistence";

setLoadRetryMsForTests(1);

const DIR = ".obsidian/plugins/a4p-sermon-desk";
const DB = `${DIR}/index.db`;
const BAK = `${DIR}/index.db.bak`;

type Files = Map<string, ArrayBuffer>;

function makeAdapter(files: Files, opts?: { failRenameFromTmp?: boolean }) {
	return {
		async exists(p: string) {
			return files.has(p);
		},
		async remove(p: string) {
			if (!files.delete(p)) throw new Error(`ENOENT: remove ${p}`);
		},
		async rename(from: string, to: string) {
			if (opts?.failRenameFromTmp && from.includes("index.db.tmp")) {
				throw new Error(`EIO: rename ${from} -> ${to}`);
			}
			const v = files.get(from);
			if (v === undefined) throw new Error(`ENOENT: rename ${from}`);
			files.delete(from);
			files.set(to, v);
		},
		async writeBinary(p: string, data: ArrayBuffer) {
			files.set(p, data);
		},
		async readBinary(p: string) {
			const v = files.get(p);
			if (v === undefined) throw new Error(`ENOENT: read ${p}`);
			return v;
		},
		async list(dir: string) {
			return {
				files: [...files.keys()].filter((k) =>
					k.startsWith(`${dir}/`),
				),
				folders: [] as string[],
			};
		},
	};
}

function makePlugin(adapter: ReturnType<typeof makeAdapter>): Plugin {
	return {
		app: { vault: { adapter } },
		manifest: { dir: DIR },
	} as unknown as Plugin;
}

function fakeDb(byte: number): Database {
	return { export: () => new Uint8Array([byte]) } as unknown as Database;
}

function bytesAt(files: Files, path: string): number[] {
	const buf = files.get(path);
	return buf ? [...new Uint8Array(buf)] : [];
}

function tmpFiles(files: Files): string[] {
	return [...files.keys()].filter((k) => k.includes("index.db.tmp"));
}

describe("saveDb", () => {
	it("저장 성공 시 index.db를 교체하고 직전 버전을 .bak로 보관한다", async () => {
		const files: Files = new Map([[DB, new Uint8Array([1]).buffer]]);
		const plugin = makePlugin(makeAdapter(files));

		await saveDb(plugin, fakeDb(2));

		expect(bytesAt(files, DB)).toEqual([2]);
		expect(bytesAt(files, BAK)).toEqual([1]);
		expect(tmpFiles(files)).toEqual([]);
	});

	it("동시 호출은 직렬화되어 마지막 저장이 index.db가 된다", async () => {
		const files: Files = new Map([[DB, new Uint8Array([1]).buffer]]);
		const plugin = makePlugin(makeAdapter(files));

		await Promise.all([
			saveDb(plugin, fakeDb(2)),
			saveDb(plugin, fakeDb(3)),
		]);

		expect(bytesAt(files, DB)).toEqual([3]);
		expect(bytesAt(files, BAK)).toEqual([2]);
		expect(tmpFiles(files)).toEqual([]);
	});

	it("교체(rename) 실패 시 .bak를 index.db로 즉시 복원한다", async () => {
		const files: Files = new Map([[DB, new Uint8Array([1]).buffer]]);
		const plugin = makePlugin(
			makeAdapter(files, { failRenameFromTmp: true }),
		);

		await expect(saveDb(plugin, fakeDb(2))).rejects.toThrow("EIO");

		expect(bytesAt(files, DB)).toEqual([1]);
		expect(files.has(BAK)).toBe(false);
		expect(tmpFiles(files)).toEqual([]);
	});
});

describe("loadOrCreateDb", () => {
	it("고아 .tmp 파일을 prefix 매칭으로 정리한다 (구버전 고정명 포함)", async () => {
		const files: Files = new Map([
			[DB, new Uint8Array([1]).buffer],
			[`${DIR}/index.db.tmp`, new Uint8Array([9]).buffer],
			[`${DIR}/index.db.tmp-abc`, new Uint8Array([9]).buffer],
		]);
		const plugin = makePlugin(makeAdapter(files));

		await loadOrCreateDb(plugin);

		expect(tmpFiles(files)).toEqual([]);
		expect(files.has(DB)).toBe(true);
	});

	it("index.db가 없고 .bak만 있으면 .bak를 복구한다", async () => {
		const files: Files = new Map([[BAK, new Uint8Array([1]).buffer]]);
		const plugin = makePlugin(makeAdapter(files));

		await loadOrCreateDb(plugin);

		expect(bytesAt(files, DB)).toEqual([1]);
		expect(files.has(BAK)).toBe(false);
	});
});

describe("loadOrCreateDb — 다른 인스턴스의 저장과 겹칠 때(다시 불러오기·업데이트 직후)", () => {
	const loaded = (db: Database) =>
		(db as unknown as { bytes?: Uint8Array }).bytes;

	it("index.db가 바뀌는 찰나(index.db 없음 · .bak와 방금 만든 .tmp 있음)에 빈 색인으로 시작하지 않는다", async () => {
		// 옛 인스턴스의 저장이 「index.db → .bak」까지 하고 「.tmp → index.db」 직전인 상태
		const TMP = `${DIR}/index.db.tmp-live`;
		const files: Files = new Map([
			[BAK, new Uint8Array([1]).buffer],
			[TMP, new Uint8Array([2]).buffer],
		]);
		const adapter = makeAdapter(files) as ReturnType<typeof makeAdapter> & {
			stat: (p: string) => Promise<{ mtime: number }>;
		};
		adapter.stat = async () => ({ mtime: Date.now() });
		// 잠시 뒤 옛 인스턴스가 교체를 마친다
		setTimeout(() => {
			files.set(DB, files.get(TMP)!);
			files.delete(TMP);
		}, 5);

		const db = await loadOrCreateDb(makePlugin(adapter));

		expect(loaded(db)).toBeDefined();
		expect([...loaded(db)!]).toEqual([2]);
		// 저장 중이던 .tmp를 지우지 않았고(지웠으면 그 저장이 실패한다) .bak도 그대로
		expect(bytesAt(files, DB)).toEqual([2]);
		expect(bytesAt(files, BAK)).toEqual([1]);
	});

	it("방금 만든 .tmp가 끝내 index.db가 되지 않으면(저장이 죽음) .bak로 복구한다", async () => {
		const TMP = `${DIR}/index.db.tmp-dead`;
		const files: Files = new Map([
			[BAK, new Uint8Array([1]).buffer],
			[TMP, new Uint8Array([2]).buffer],
		]);
		const adapter = makeAdapter(files) as ReturnType<typeof makeAdapter> & {
			stat: (p: string) => Promise<{ mtime: number }>;
		};
		adapter.stat = async () => ({ mtime: Date.now() });

		const db = await loadOrCreateDb(makePlugin(adapter));

		expect([...loaded(db)!]).toEqual([1]);
		expect(bytesAt(files, DB)).toEqual([1]);
	});

	it("앞선 저장이 끝난 뒤에 읽는다 — 저장 중에 시작한 불러오기는 새로 저장된 색인을 연다", async () => {
		const files: Files = new Map([[DB, new Uint8Array([1]).buffer]]);
		const adapter = makeAdapter(files);
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const write = adapter.writeBinary;
		adapter.writeBinary = async (p: string, data: ArrayBuffer) => {
			await gate;
			await write(p, data);
		};
		const plugin = makePlugin(adapter);
		const saving = saveDb(plugin, fakeDb(7));
		let done = false;
		const loading = loadOrCreateDb(plugin).then((db) => {
			done = true;
			return db;
		});
		await new Promise((r) => setTimeout(r, 20));
		expect(done).toBe(false);
		release();
		await saving;
		expect([...loaded(await loading)!]).toEqual([7]);
	});

	it("색인이 정말 없으면(처음) 빈 색인으로 시작한다", async () => {
		const files: Files = new Map();
		const db = await loadOrCreateDb(makePlugin(makeAdapter(files)));
		expect(loaded(db)).toBeUndefined();
	});
});

describe("loadOrCreateDb — 손상이 아닌 실패는 색인 파일을 치우지 않는다", () => {
	it("파일을 읽지 못하면 그대로 실패하고 index.db는 그 자리에 남는다", async () => {
		const files: Files = new Map([[DB, new Uint8Array([1]).buffer]]);
		const adapter = makeAdapter(files);
		adapter.readBinary = async () => {
			throw new Error("EBUSY");
		};
		await expect(loadOrCreateDb(makePlugin(adapter))).rejects.toThrow(
			/읽지 못했습니다/,
		);
		expect(files.has(DB)).toBe(true);
		expect([...files.keys()].some((k) => k.includes("corrupt"))).toBe(false);
	});
});
