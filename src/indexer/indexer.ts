import { App, TFile } from "obsidian";
import type { Database } from "sql.js";
import {
	type WeightedRecallSettings,
	foldersFingerprint,
	lexiconIndexFingerprint,
} from "../settings";
import { scanVault, reapplyFolderSettings, type NoteRecord } from "./scanner";
import {
	getMeta,
	setMeta,
	deleteMeta,
	FOLDERS_FP_KEY,
	ALGO_VERSION_KEY,
	DOCTRINE_FP_KEY,
	PROTECTED_FP_KEY,
	PROTECTED_TERMS_KEY,
	RETOKENIZE_PROGRESS_KEY,
} from "../db/meta";
import { countOccurrences, protectedFingerprint } from "../morpheme/protected";
import { parseFile, parseNoteMeta } from "./parser";
import { chunkBody } from "./chunker";
import { tokenizeChunk, tokenizeTagPrefix } from "./chunk-tokens";
import { toIndexLexicons } from "./note-keys";
import { deleteNoteRows } from "./note-rows";
import {
	collectOldChunks,
	copyChunkData,
	copyEmbedding,
	deleteChunksById,
	swapTagTerms,
	takeOldChunk,
	takeOldChunkByBody,
} from "./chunk-reuse";

/**
 * 토큰화/색인 알고리즘 버전 — heading 포함(0.2.0) + NFC 정규화(0.3.0) = 2.
 * tokenize/chunk 로직이 바뀌면 올릴 것. meta와 불일치하면 전체 재색인을 강제한다.
 */
export const INDEX_ALGO_VERSION = 2;

/** 문단이 이만큼 넘는 노트는 「큰 노트」 — 색인 알림에 노트 안의 진행을 함께 보여 준다. */
export const BIG_NOTE_CHUNKS = 40;

/**
 * 자동 반영이 한 번에 살펴보는 노트 수 — 새로 생기거나 바뀐 노트가 이보다 많으면(동기화로 수백 개가
 * 한꺼번에 바뀐 경우 등) 파일을 읽어 보지도 않고 [색인 업데이트]를 기다린다.
 */
export const AUTO_INDEX_MAX_NOTES = 300;
/**
 * 자동 반영이 한 번에 새로 분석하는 문단(청크) 수 — 분석기가 문단 하나에 0.1~0.5초라 이만큼이면 30초 안팎의
 * 뒤 작업이다. 속성(frontmatter)만 바뀐 노트는 글이 그대로라 0으로 센다 — 노트 수가 아니라 실제 일의 양으로 정한다.
 */
export const AUTO_INDEX_MAX_CHUNKS = 120;

export interface SlowChunkInfo {
	path: string;
	heading: string | null;
	ord: number;
	chars: number;
	ms: number;
}

export interface IndexTimings {
	parseMs: number;
	chunkMs: number;
	morphemeMs: number;
	insertChunkMs: number;
	insertTermMs: number;
	yieldMs: number;
	totalTerms: number;
	morphemeMin: number;
	morphemeMax: number;
	morphemeP50: number;
	morphemeP95: number;
	slowestChunks: SlowChunkInfo[];
}

export interface IndexResult {
	mode: "full" | "incremental";
	added: number;
	updated: number;
	removed: number;
	unchanged: number;
	/** 이번에 삽입된 청크 수. */
	chunks: number;
	/** 그중 글이 그대로라 옛 청크의 형태소 토큰·임베딩을 물려받은 수(분석·API 비용 0). */
	reusedChunks: number;
	/** 그중 태그만 바뀌어 임베딩을 물려받은 수(API 비용 0). */
	embeddingKept: number;
	/** 그중 태그만 바뀌어 본문을 다시 분석하지 않고 태그 단어만 갈아 끼운 수(분석 0). */
	tagSwapped: number;
	/** 색인 DB에 실제로 바뀐 것이 있는지 — false면 호출자가 큰 index.db를 다시 쓰지 않아도 된다. */
	changedDb: boolean;
	/**
	 * 자동 반영이 이번에 남겨 둔 노트 수 — 혼자서도 상한을 넘는 긴 노트(녹취록 등). 나머지는 반영했다.
	 * [색인 업데이트]를 눌러야 읽는다.
	 */
	deferred: number;
	/**
	 * 자동 반영(quietMax)이 하지 않고 물러난 까닭 — 색인은 건드리지 않았다.
	 * full = 전체를 다시 만들어야 함 · folders = 폴더 설정이 바뀜 · lexicon = 주제어 목록이 바뀜 ·
	 * protected = 보호 단어가 바뀜 · many = 바뀐 노트가 너무 많음.
	 */
	skipped?: "full" | "folders" | "lexicon" | "protected" | "many";
	timings: IndexTimings;
}

export interface IndexOptions {
	/**
	 * big: 문단이 많은 노트(책 등)를 도는 중이면 그 노트 안의 진행 — 노트 수만 보이면 멈춘 것처럼 보인다.
	 */
	onProgress?: (
		done: number,
		total: number,
		big?: { chunkDone: number; chunkTotal: number },
	) => void;
	/** true면 변경 감지 없이 전체 재색인(임베딩도 전량 재생성됨). */
	force?: boolean;
	/** 현재 보호 단어 지문 — 전체 재색인이면 모든 청크가 새 규칙으로 토큰화되므로 기록. */
	protectedFp?: string;
	/** 현재 보호 단어 목록 — 지문과 함께 기록해 두면 나중에 뺀 단어를 알아낼 수 있다. */
	protectedTerms?: readonly string[];
	/**
	 * 자동 반영용 — 새로 분석해야 하는 문단(청크)이 이 수 이하일 때만 조용히 반영한다(글이 그대로라
	 * 물려받는 문단은 세지 않는다). 전체를 다시 만들어야 하거나 폴더 설정·주제어 목록·보호 단어가 바뀌었거나
	 * 바뀐 노트가 AUTO_INDEX_MAX_NOTES보다 많거나 새 문단이 이보다 많으면 아무것도 하지 않고 skipped로 알린다
	 * (오래 걸리거나 범위가 바뀌는 일은 쓰는 사람이 [색인 업데이트]를 눌렀을 때만).
	 * 바뀐 노트가 없으면 색인에 손대지 않고 돌아온다.
	 */
	quietMax?: number;
}

/** 청크 글 앞에 붙는 색인용 태그 접두 — 태그로도 어휘·의미 검색에 걸리게 한다. */
function tagPrefixOf(tags: string[]): string {
	return tags.length > 0 ? `[태그: ${tags.join(", ")}] ` : "";
}

/** 바뀐 것이 없는 결과(자동 반영이 물러날 때) — timings는 비어 있다. */
function skippedResult(
	skipped: NonNullable<IndexResult["skipped"]>,
	unchanged: number,
): IndexResult {
	return {
		mode: "incremental",
		added: 0,
		updated: 0,
		removed: 0,
		unchanged,
		chunks: 0,
		reusedChunks: 0,
		embeddingKept: 0,
		tagSwapped: 0,
		changedDb: false,
		deferred: 0,
		skipped,
		timings: {
			parseMs: 0,
			chunkMs: 0,
			morphemeMs: 0,
			insertChunkMs: 0,
			insertTermMs: 0,
			yieldMs: 0,
			totalTerms: 0,
			morphemeMin: 0,
			morphemeMax: 0,
			morphemeP50: 0,
			morphemeP95: 0,
			slowestChunks: [],
		},
	};
}

export async function runIndex(
	app: App,
	db: Database,
	settings: WeightedRecallSettings,
	options: IndexOptions = {},
): Promise<IndexResult> {
	const records = scanVault(app, settings);
	const now = Date.now();

	// 어휘 사전(렉시콘) — 노트 ↔ 키 매핑용. 지문은 id·매핑 필드·정규화 키워드만(동의어 제외).
	const indexLexicons = toIndexLexicons(settings.lexicons);
	const lexiconFp = lexiconIndexFingerprint(settings);

	// 알고리즘 버전 불일치(첫 실행·업그레이드 포함)면 전체 재색인 강제.
	const full =
		options.force === true ||
		getMeta(db, ALGO_VERSION_KEY) !== String(INDEX_ALGO_VERSION);
	const lexiconChanged =
		!full && getMeta(db, DOCTRINE_FP_KEY) !== lexiconFp;
	const foldersChanged =
		getMeta(db, FOLDERS_FP_KEY) !== foldersFingerprint(settings);
	const quiet = options.quietMax !== undefined;
	if (quiet && full) return skippedResult("full", 0);
	if (quiet && foldersChanged) return skippedResult("folders", 0);
	if (quiet && lexiconChanged) return skippedResult("lexicon", 0);
	// 보호 단어가 색인에 기록된 것과 다르면 물러난다 — 새 청크만 새 단어로 분석해 두면, 그 단어를
	// 다시 뺐을 때(지문이 기록과 같아져 재계산이 돌지 않는다) 보충 토큰이 남는다.
	if (
		quiet &&
		options.protectedFp !== undefined &&
		getMeta(db, PROTECTED_FP_KEY) !== options.protectedFp
	) {
		return skippedResult("protected", 0);
	}

	// 기존 색인과 diff — 신규/변경만 다시 읽고, 사라진 노트는 정리한다.
	// rename은 구경로 removed + 신경로 added로, 폴더 스코프 변경은 scan 결과
	// 차이로 자연 처리된다.
	const toIndex: NoteRecord[] = [];
	const unchangedRecs: NoteRecord[] = [];
	const updatedPaths: string[] = [];
	let removedPaths: string[] = [];
	if (full) {
		toIndex.push(...records);
	} else {
		const existing = new Map<string, { mtime: number; size: number }>();
		const rows = db.exec("SELECT path, mtime, size FROM notes");
		if (rows[0]) {
			for (const r of rows[0].values) {
				existing.set(String(r[0]), {
					mtime: Number(r[1]),
					size: Number(r[2]),
				});
			}
		}
		const seen = new Set<string>();
		for (const rec of records) {
			seen.add(rec.path);
			const prev = existing.get(rec.path);
			if (!prev) {
				toIndex.push(rec);
			} else if (prev.mtime !== rec.mtime || prev.size !== rec.size) {
				toIndex.push(rec);
				updatedPaths.push(rec.path);
			} else {
				unchangedRecs.push(rec);
			}
		}
		removedPaths = [...existing.keys()].filter((p) => !seen.has(p));
	}
	let deferred = 0;
	if (quiet) {
		if (toIndex.length === 0 && removedPaths.length === 0) {
			const none = skippedResult("many", unchangedRecs.length);
			delete none.skipped;
			return none;
		}
		if (
			toIndex.length > AUTO_INDEX_MAX_NOTES ||
			removedPaths.length > AUTO_INDEX_MAX_NOTES
		) {
			return skippedResult("many", unchangedRecs.length);
		}
		// 실제로 새로 분석해야 하는 문단 수를 먼저 센다(색인은 건드리지 않고 읽기만) — 속성만 바뀐 노트
		// 수십 개는 일이 거의 없고, 긴 새 노트 몇 개는 일이 많다.
		const max = options.quietMax ?? 0;
		const updatedNow = new Set(updatedPaths);
		const tooBig = new Set<string>();
		let fresh = 0;
		for (let i = 0; i < toIndex.length; i++) {
			const rec = toIndex[i];
			const file = app.vault.getAbstractFileByPath(rec.path);
			if (!(file instanceof TFile)) continue;
			const parsed = await parseFile(app, file, indexLexicons);
			const prefix = tagPrefixOf(parsed.tags);
			const old = updatedNow.has(rec.path)
				? collectOldChunks(db, rec.path)
				: null;
			let own = 0;
			for (const chunk of chunkBody(parsed.body)) {
				// 글이 그대로이거나 태그만 바뀐 문단은 분석 없이 물려받는다 — 일로 세지 않는다.
				if (
					old &&
					(takeOldChunk(old, chunk.heading, prefix + chunk.text) !== null ||
						takeOldChunkByBody(old, chunk.heading, chunk.text) !== null)
				) {
					continue;
				}
				own++;
			}
			// 혼자서도 상한을 넘는 긴 노트(녹취록 등)는 남겨 두고 나머지만 반영한다 — 그 노트 하나 때문에
			// 다른 노트의 반영까지 막히지 않게. 나머지를 합쳐도 넘으면 통째로 물러난다(밀린 일은 버튼으로).
			if (own > max) {
				tooBig.add(rec.path);
			} else {
				fresh += own;
				if (fresh > max) return skippedResult("many", unchangedRecs.length);
			}
			if (i % 20 === 19) await new Promise((r) => setTimeout(r, 0));
		}
		if (tooBig.size > 0) {
			deferred = tooBig.size;
			const keep = toIndex.filter((r) => !tooBig.has(r.path));
			toIndex.length = 0;
			toIndex.push(...keep);
			for (let k = updatedPaths.length - 1; k >= 0; k--) {
				if (tooBig.has(updatedPaths[k])) updatedPaths.splice(k, 1);
			}
			if (toIndex.length === 0 && removedPaths.length === 0) {
				const none = skippedResult("many", unchangedRecs.length);
				delete none.skipped;
				none.deferred = deferred;
				return none;
			}
		}
	}
	// 작은 노트부터 — 책 한 권 같은 아주 긴 노트가 앞에서 나머지 노트의 반영을 오래 막지 않게.
	toIndex.sort((a, b) => a.size - b.size);
	const total =
		toIndex.length + (lexiconChanged ? unchangedRecs.length : 0);
	let done = 0;

	db.exec("BEGIN TRANSACTION");
	const insertNote = db.prepare(
		"INSERT INTO notes(path, mtime, size, category_id, weight, indexed_at) VALUES (?, ?, ?, ?, ?, ?)",
	);
	// 고친 노트는 행을 지우지 않고 제자리에서 바꾼다 — FK ON 세션에서 notes 행을 지우면
	// 물려줄 옛 청크까지 CASCADE로 사라진다.
	const updateNote = db.prepare(
		"UPDATE notes SET mtime = ?, size = ?, category_id = ?, weight = ?, indexed_at = ? WHERE path = ?",
	);
	const delNoteLexiconKeys = db.prepare(
		"DELETE FROM note_lexicon_keys WHERE note_path = ?",
	);
	const delNoteTags = db.prepare("DELETE FROM note_tags WHERE note_path = ?");
	const updatedSet = new Set(updatedPaths);
	const insertChunk = db.prepare(
		"INSERT INTO chunks(note_path, ord, heading, text) VALUES (?, ?, ?, ?)",
	);
	const insertTerm = db.prepare(
		"INSERT INTO chunk_terms(chunk_id, term) VALUES (?, ?)",
	);
	const insertNoteLexiconKey = db.prepare(
		"INSERT OR IGNORE INTO note_lexicon_keys(note_path, lexicon_id, key) VALUES (?, ?, ?)",
	);
	const insertNoteTag = db.prepare(
		"INSERT OR IGNORE INTO note_tags(note_path, tag_key) VALUES (?, ?)",
	);

	const timings: IndexTimings = {
		parseMs: 0,
		chunkMs: 0,
		morphemeMs: 0,
		insertChunkMs: 0,
		insertTermMs: 0,
		yieldMs: 0,
		totalTerms: 0,
		morphemeMin: 0,
		morphemeMax: 0,
		morphemeP50: 0,
		morphemeP95: 0,
		slowestChunks: [],
	};
	const chunkMorphemeMs: number[] = [];
	const chunkInfo: SlowChunkInfo[] = [];

	try {
		if (full) {
			db.exec(
				"DELETE FROM chunk_terms; DELETE FROM embeddings; DELETE FROM chunks; DELETE FROM note_lexicon_keys; DELETE FROM note_tags; DELETE FROM notes;",
			);
		} else {
			// 고친 노트의 옛 청크는 아래에서 새 청크에 토큰·임베딩을 물려준 뒤 지운다.
			deleteNoteRows(db, removedPaths);
		}

		let totalChunks = 0;
		let reusedChunks = 0;
		let embeddingKept = 0;
		let tagSwapped = 0;
		let lastChunkYield = performance.now();
		for (let i = 0; i < toIndex.length; i++) {
			const rec = toIndex[i];
			const file = app.vault.getAbstractFileByPath(rec.path);
			const isUpdate = updatedSet.has(rec.path);
			if (!(file instanceof TFile)) {
				if (isUpdate) deleteNoteRows(db, [rec.path]);
				continue;
			}

			const old = isUpdate ? collectOldChunks(db, rec.path) : null;
			if (old) {
				updateNote.run([
					rec.mtime,
					rec.size,
					rec.groupId,
					rec.weight,
					now,
					rec.path,
				]);
				delNoteLexiconKeys.run([rec.path]);
				delNoteTags.run([rec.path]);
			} else {
				insertNote.run([
					rec.path,
					rec.mtime,
					rec.size,
					rec.groupId,
					rec.weight,
					now,
				]);
			}

			let t = performance.now();
			const parsed = await parseFile(app, file, indexLexicons);
			timings.parseMs += performance.now() - t;

			for (const { lexiconId, key } of parsed.lexiconKeys) {
				insertNoteLexiconKey.run([rec.path, lexiconId, key]);
			}
			for (const tk of parsed.tagKeys) {
				insertNoteTag.run([rec.path, tk]);
			}

			t = performance.now();
			const chunks = chunkBody(parsed.body);
			timings.chunkMs += performance.now() - t;

			const tagPrefix = tagPrefixOf(parsed.tags);
			// 태그 접두의 토큰 — 이 노트의 모든 문단이 같이 쓴다. 옛 접두의 토큰은 접두마다 한 번만 만든다.
			const newTagTokens = old
				? await tokenizeTagPrefix(tagPrefix.trim())
				: [];
			const oldTagTokens = new Map<string, string[]>();
			const isBig = chunks.length >= BIG_NOTE_CHUNKS;
			let chunkDone = 0;
			// 문단 사이에 양보한다 — 분석기는 문단 하나에 0.1~0.5초라, 긴 노트 하나가 도는 동안 화면이 멈추지 않게.
			// 큰 노트는 이때 노트 안의 진행도 알린다.
			const tick = async (): Promise<void> => {
				chunkDone++;
				if (performance.now() - lastChunkYield <= 80) return;
				if (isBig) {
					options.onProgress?.(done, total, {
						chunkDone,
						chunkTotal: chunks.length,
					});
				}
				const t0 = performance.now();
				await new Promise((r) => setTimeout(r, 0));
				timings.yieldMs += performance.now() - t0;
				lastChunkYield = performance.now();
			};

			for (const chunk of chunks) {
				const chunkText = tagPrefix + chunk.text;
				t = performance.now();
				insertChunk.run([rec.path, chunk.ord, chunk.heading, chunkText]);
				const idRow = db.exec("SELECT last_insert_rowid()")[0];
				const chunkId = Number(idRow.values[0][0]);
				timings.insertChunkMs += performance.now() - t;

				// 글이 그대로인 청크 — 옛 청크의 토큰·임베딩을 옮겨 온다(분석·API 비용 0).
				const oldId = old
					? takeOldChunk(old, chunk.heading, chunkText)
					: null;
				if (oldId !== null && copyChunkData(db, oldId, chunkId)) {
					reusedChunks++;
					totalChunks++;
					await tick();
					continue;
				}
				// 태그만 바뀐 문단 — 임베딩을 물려받고, 어휘 토큰은 태그 부분만 갈아 끼운다(본문은 다시 분석하지 않는다).
				if (old && oldId === null) {
					const sameBody = takeOldChunkByBody(old, chunk.heading, chunk.text);
					if (sameBody !== null) {
						if (copyEmbedding(db, sameBody, chunkId)) embeddingKept++;
						const oldPrefix = old.prefixOf.get(sameBody) ?? "";
						let oldTokens = oldTagTokens.get(oldPrefix);
						if (!oldTokens) {
							oldTokens = await tokenizeTagPrefix(oldPrefix);
							oldTagTokens.set(oldPrefix, oldTokens);
						}
						if (swapTagTerms(db, sameBody, chunkId, oldTokens, newTagTokens)) {
							tagSwapped++;
							totalChunks++;
							await tick();
							continue;
						}
					}
				}

				t = performance.now();
				// heading도 검색 대상에 포함 — 주제어가 제목에만 있는 노트 누락 방지.
				// 본문과 태그 접두는 따로 분석한다(chunk-tokens.ts).
				const terms = await tokenizeChunk(chunk.heading, chunkText);
				const dt = performance.now() - t;
				timings.morphemeMs += dt;
				chunkMorphemeMs.push(dt);
				chunkInfo.push({
					path: rec.path,
					heading: chunk.heading,
					ord: chunk.ord,
					chars: chunk.text.length,
					ms: dt,
				});

				t = performance.now();
				for (const term of terms) {
					insertTerm.run([chunkId, term]);
					timings.totalTerms++;
				}
				timings.insertTermMs += performance.now() - t;

				totalChunks++;
				await tick();
			}
			if (old) deleteChunksById(db, old.ids);

			done++;
			options.onProgress?.(done, total);
			t = performance.now();
			await new Promise((r) => setTimeout(r, 0));
			timings.yieldMs += performance.now() - t;
		}

		if (lexiconChanged) {
			// 경량 렉시콘 재적용 — 불변 노트의 note_lexicon_keys/note_tags만 재계산.
			// parseFile은 metadataCache 기반(tokenize 없음)이라 저렴하고,
			// chunks/embeddings는 건드리지 않는다(tagPrefix는 렉시콘 무관).
			const delDoc = db.prepare(
				"DELETE FROM note_lexicon_keys WHERE note_path = ?",
			);
			const delTag = db.prepare("DELETE FROM note_tags WHERE note_path = ?");
			try {
				for (let i = 0; i < unchangedRecs.length; i++) {
					const rec = unchangedRecs[i];
					const file = app.vault.getAbstractFileByPath(rec.path);
					if (!(file instanceof TFile)) continue;
					// 키는 속성·태그·링크에서만 나온다 — 본문은 읽지 않는다.
					const parsed = parseNoteMeta(app, file, indexLexicons);
					delDoc.run([rec.path]);
					delTag.run([rec.path]);
					for (const { lexiconId, key } of parsed.lexiconKeys) {
						insertNoteLexiconKey.run([rec.path, lexiconId, key]);
					}
					for (const tk of parsed.tagKeys) {
						insertNoteTag.run([rec.path, tk]);
					}
					done++;
					options.onProgress?.(done, total);
					if (i % 50 === 49) {
						await new Promise((r) => setTimeout(r, 0));
					}
				}
			} finally {
				delDoc.free();
				delTag.free();
			}
		}

		// COMMIT과 함께 원자적으로 기록 — 중단 시 다음 실행이 다시 판정한다.
		setMeta(db, ALGO_VERSION_KEY, String(INDEX_ALGO_VERSION));
		setMeta(db, DOCTRINE_FP_KEY, lexiconFp);
		if (full && options.protectedFp !== undefined) {
			recordProtected(db, options.protectedFp, options.protectedTerms);
			// 전체 재색인이 모든 청크를 현재 보호 단어로 다시 토큰화했다 — 멈춘 재계산 기록은 무의미
			deleteMeta(db, RETOKENIZE_PROGRESS_KEY);
		}
		db.exec("COMMIT");
		if (full) {
			setMeta(db, FOLDERS_FP_KEY, foldersFingerprint(settings));
		} else {
			// 불변 노트의 그룹/가중치도 현재 설정으로 최신화 (자체 트랜잭션 사용).
			// records는 방금 색인됐거나 불변인 범위 전체이므로 missing은 0이다.
			reapplyFolderSettings(
				db,
				settings,
				records.map((r) => r.path),
			);
		}
		if (chunkMorphemeMs.length > 0) {
			const sorted = [...chunkMorphemeMs].sort((a, b) => a - b);
			const pick = (q: number) =>
				sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
			timings.morphemeMin = sorted[0];
			timings.morphemeMax = sorted[sorted.length - 1];
			timings.morphemeP50 = pick(0.5);
			timings.morphemeP95 = pick(0.95);
			timings.slowestChunks = [...chunkInfo]
				.sort((a, b) => b.ms - a.ms)
				.slice(0, 5);
		}
		return {
			mode: full ? "full" : "incremental",
			added: full ? toIndex.length : toIndex.length - updatedPaths.length,
			updated: full ? 0 : updatedPaths.length,
			removed: removedPaths.length,
			unchanged: unchangedRecs.length,
			chunks: totalChunks,
			reusedChunks,
			embeddingKept,
			tagSwapped,
			deferred,
			changedDb:
				full ||
				lexiconChanged ||
				foldersChanged ||
				toIndex.length > 0 ||
				removedPaths.length > 0,
			timings,
		};
	} catch (e) {
		db.exec("ROLLBACK");
		throw e;
	} finally {
		insertNote.free();
		updateNote.free();
		delNoteLexiconKeys.free();
		delNoteTags.free();
		insertChunk.free();
		insertTerm.free();
		insertNoteLexiconKey.free();
		insertNoteTag.free();
	}
}

/** 형태소 재계산 배치 크기 — 배치마다 COMMIT하고 진행 위치를 meta에 남긴다. */
export const RETOKENIZE_BATCH = 500;

export interface RetokenizeProgress {
	/** 마지막으로 반영된 청크 id — chunks.id는 AUTOINCREMENT라 새 청크는 항상 더 크다. */
	lastId: number;
	/** 그중 지금 남아 있는 청크 수(진행 표시용). */
	done: number;
}

/**
 * 같은 보호 단어로 하다 멈춘 재계산이 있으면 그 위치. 이미 반영됐거나(전체 재색인 등)
 * 그 뒤 보호 단어가 바뀌었으면 null — 처음부터 한다.
 */
export function readRetokenizeProgress(
	db: Database,
	protectedFp: string,
): RetokenizeProgress | null {
	if (getMeta(db, PROTECTED_FP_KEY) === protectedFp) return null;
	const raw = getMeta(db, RETOKENIZE_PROGRESS_KEY);
	if (!raw) return null;
	let p: { fp?: unknown; lastId?: unknown };
	try {
		p = JSON.parse(raw);
	} catch {
		return null;
	}
	if (p.fp !== protectedFp || typeof p.lastId !== "number") return null;
	const done = Number(
		db.exec("SELECT COUNT(*) FROM chunks WHERE id <= ?", [p.lastId])[0]
			?.values[0]?.[0] ?? 0,
	);
	return { lastId: p.lastId, done };
}

/** 색인이 어떤 보호 단어로 만들어졌는지 기록 — 지문과 목록을 함께. */
function recordProtected(
	db: Database,
	protectedFp: string,
	terms?: readonly string[],
): void {
	setMeta(db, PROTECTED_FP_KEY, protectedFp);
	if (terms) setMeta(db, PROTECTED_TERMS_KEY, JSON.stringify(terms));
	else deleteMeta(db, PROTECTED_TERMS_KEY);
}

/**
 * 색인에 반영돼 있는 보호 단어 목록. 기록이 없거나 지문과 맞지 않으면(목록을 남기지 않던
 * 옛 버전이 지문만 바꾼 경우) null — 그때는 무엇이 빠졌는지 알 수 없다.
 */
export function readIndexedProtectedTerms(db: Database): string[] | null {
	const raw = getMeta(db, PROTECTED_TERMS_KEY);
	if (!raw) return null;
	let list: unknown;
	try {
		list = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!Array.isArray(list) || !list.every((t) => typeof t === "string")) {
		return null;
	}
	return protectedFingerprint(list) === getMeta(db, PROTECTED_FP_KEY)
		? list
		: null;
}

/**
 * 보호 단어 변경을 형태소 색인(chunk_terms)에 반영한다. chunks·embeddings는 그대로 두므로
 * API 비용 0. bm25 통계 캐시는 chunk_terms COUNT 지문 변화로 자동 무효화된다.
 *
 * 보호 단어는 분석기 결과에 "본문 등장 횟수에 모자란 만큼" 덧붙이는 것(topUpProtected)이라,
 * terms를 주면 분석기를 다시 돌리지 않고 모자란 만큼만 더한다 — 청크마다 문자열 찾기뿐이라
 * 몇 초면 끝난다. 분석기가 필요한 것은 뺀 단어가 들어 있는 청크뿐이다(덧붙였던 토큰과 분석기가
 * 낸 토큰을 구별할 수 없어서). 뺀 단어는 색인에 기록된 목록으로 알아내고, 기록이 없으면
 * (옛 색인) 더하기만 한다 — 그때 남는 것은 본문에 실제로 있는 단어의 토큰뿐이다.
 * terms를 주지 않으면 모든 청크를 분석기로 다시 계산한다(실측: 청크 4,480개를 옵시디언에서 45분).
 *
 * 배치마다 COMMIT하고 진행 위치를 meta에 남긴다 — 중간에 멈춰도 같은 보호 단어로 다시
 * 부르면 이어서 한다. onBatchCommitted는 트랜잭션 밖에서 불리므로 호출자가 여기서 디스크에
 * 저장할 수 있다. sql.js export()는 준비된 문장을 모두 해제하므로 문장은 배치마다 만든다.
 */
export async function retokenizeAllChunks(
	db: Database,
	protectedFp: string,
	onProgress?: (done: number, total: number) => void,
	onBatchCommitted?: () => Promise<void>,
	terms?: readonly string[],
): Promise<{
	chunks: number;
	terms: number;
	resumedFrom: number;
	/** 분석기로 다시 계산한 청크 수. */
	reanalyzed: number;
}> {
	const keep = terms ? new Set(terms) : null;
	const removed = keep
		? (readIndexedProtectedTerms(db) ?? []).filter((t) => !keep.has(t))
		: [];
	let reanalyzed = 0;
	let lastYield = Date.now();
	const resume = readRetokenizeProgress(db, protectedFp);
	const total = Number(
		db.exec("SELECT COUNT(*) FROM chunks")[0]?.values[0]?.[0] ?? 0,
	);
	const resumedFrom = resume?.done ?? 0;
	let lastId = resume?.lastId ?? 0;
	let done = resumedFrom;
	let addedTerms = 0;
	onProgress?.(done, total);
	for (;;) {
		const rows =
			db.exec(
				"SELECT id, heading, text FROM chunks WHERE id > ? ORDER BY id LIMIT ?",
				[lastId, RETOKENIZE_BATCH],
			)[0]?.values ?? [];
		if (rows.length === 0) break;
		db.exec("BEGIN TRANSACTION");
		const del = db.prepare("DELETE FROM chunk_terms WHERE chunk_id = ?");
		const ins = db.prepare(
			"INSERT INTO chunk_terms(chunk_id, term) VALUES (?, ?)",
		);
		const have = db.prepare(
			"SELECT COUNT(*) FROM chunk_terms WHERE chunk_id = ? AND term = ?",
		);
		try {
			for (let i = 0; i < rows.length; i++) {
				const [idRaw, headingRaw, textRaw] = rows[i];
				const id = Number(idRaw);
				const heading = headingRaw === null ? null : String(headingRaw);
				const text = String(textRaw ?? "");
				// runIndex와 동일한 입력(heading + 본문)으로 토큰화해야 색인이 일치한다.
				const input = heading ? `${heading}\n${text}` : text;
				// tokenize와 같은 기준(NFC)으로 등장 횟수를 센다
				const nfc = input.normalize("NFC");
				if (!terms || removed.some((t) => countOccurrences(nfc, t) > 0)) {
					del.run([id]);
					// runIndex와 같은 방식(본문과 태그 접두를 따로)으로 분석해야 색인이 일치한다.
					const toks = await tokenizeChunk(heading, text);
					for (const t of toks) ins.run([id, t]);
					addedTerms += toks.length;
					reanalyzed++;
				} else {
					for (const term of terms) {
						const occ = countOccurrences(nfc, term);
						if (occ === 0) continue;
						have.bind([id, term]);
						have.step();
						const missing = occ - Number(have.get()[0]);
						have.reset();
						for (let k = 0; k < missing; k++) ins.run([id, term]);
						if (missing > 0) addedTerms += missing;
					}
				}
				lastId = id;
				done++;
				// 개수가 아니라 시간으로 양보한다 — 더하기만 하는 청크는 순식간이라 50개마다
				// 타이머를 기다리면(창이 뒤에 있으면 더 느리다) 기다리는 시간이 일보다 길어진다.
				if (Date.now() - lastYield > 100) {
					onProgress?.(done, total);
					await new Promise((r) => setTimeout(r, 0));
					lastYield = Date.now();
				}
			}
			setMeta(
				db,
				RETOKENIZE_PROGRESS_KEY,
				JSON.stringify({ fp: protectedFp, lastId }),
			);
			db.exec("COMMIT");
		} catch (e) {
			db.exec("ROLLBACK");
			throw e;
		} finally {
			del.free();
			ins.free();
			have.free();
		}
		onProgress?.(done, total);
		await onBatchCommitted?.();
	}
	recordProtected(db, protectedFp, terms);
	deleteMeta(db, RETOKENIZE_PROGRESS_KEY);
	return { chunks: total, terms: addedTerms, resumedFrom, reanalyzed };
}
