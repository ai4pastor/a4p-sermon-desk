// 「이어진 노트」 — 결과 카드의 노트와 관계로 이어진 노트 찾기(지식 그래프 1단계).
// obsidian 무의존: 링크 그래프(metadataCache.resolvedLinks/unresolvedLinks 모양)와 색인 DB만 받는다.
//
//   링크한 노트: 이 노트를 링크한 노트(백링크) — 설교조각이면 원래 설교
//   같은 구절  : 같은 성경 구절 링크([[요3_16]])를 가진 노트 — 이 노트가 직접 가진 구절만
//   같은 주제  : 어휘 사전 키워드·태그를 함께 가진 노트(색인 DB)
//
// 길을 고른다: 링크가 아주 많은 모음 노트(허브)와 성경 구절 노트 자신은 따라가지 않는다.
// 캐시·역색인을 만들지 않는다 — 카드 하나를 펼칠 때 그래프를 한두 번 훑는다
// (노트 수 × 구절 수만큼 조회, 큰 볼트에서도 메모리를 더 쓰지 않는다).
import type { Database } from "sql.js";
import { buildTermRegex } from "./markdown-text";

export type RelatedKind = "source" | "verse" | "topic";

export interface RelatedItem {
	path: string;
	/** 근거 — 함께 가진 구절·키워드(중요한 것부터). 링크한 노트는 빈 배열. */
	shared: string[];
}

export interface RelatedGroup {
	kind: RelatedKind;
	/** 관련 높은 순. 표시 개수는 UI가 자른다. */
	items: RelatedItem[];
}

/** 원본 경로 → { 대상: 횟수 }. resolved는 대상이 경로, unresolved는 링크 이름. */
export type LinkMap = Record<string, Record<string, number>>;

export interface LinkGraph {
	resolved: LinkMap;
	unresolved: LinkMap;
}

export interface RelatedScope {
	/** 검색 폴더 안(활성 테마에서 0점이 아님)인가. */
	inScope: (path: string) => boolean;
	/** 제외 폴더(.trash 등) 안인가. */
	isExcluded: (path: string) => boolean;
}

/** 성경 구절 노트 이름(성경구절 플러그인 규칙: 약자+장_절, 예: 고후13_13 · 요3_16-18). */
export const VERSE_NAME_RE = /^[가-힣]{1,3}\d{1,3}_\d{1,3}(?:-\d{1,3})?$/;

/** 이보다 링크가 많은 노트는 모음 노트(허브)로 보고 따라가지 않는다. */
export const HUB_MAX_LINKS = 100;
/** 한 노트에서 따라갈 구절 수 상한. */
const MAX_VERSES = 40;
/** 그룹마다 돌려줄 최대 개수. */
const MAX_ITEMS = 10;

export function linkBasename(key: string): string {
	const slash = key.lastIndexOf("/");
	const name = slash >= 0 ? key.slice(slash + 1) : key;
	return (name.endsWith(".md") ? name.slice(0, -3) : name).normalize("NFC");
}

/**
 * 위키링크 하나로만 된 머리글(`[[이름]]` · `[[폴더/이름#소제목|별칭]]`)이 가리키는 노트 이름. 아니면 null.
 * 설교 원고는 조각을 `## [[조각 이름]]` 머리글 아래에 글자 그대로 품는다 — 그 표시를 읽는다.
 */
export function headingLinkTarget(heading: string | null): string | null {
	const m = /^\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*$/.exec(
		heading ?? "",
	);
	return m ? linkBasename(m[1].trim()) || null : null;
}

/**
 * 원고가 기준 조각을 `## [[조각]]` 머리글로 품고 있으면(그 아래 문단이 조각과 같은 글이다)
 * 그 문단 대신 보여 줄 조각 목차 — 지금 조각에 표시. 그런 머리글이 없으면 null.
 */
export function fragmentOutline(
	markdown: string,
	fragmentName: string,
): string | null {
	const heads = [...markdown.matchAll(/^#{1,6}[ \t]+(\[\[[^\]\n]+\]\])[ \t]*$/gm)].map(
		(m) => m[1],
	);
	const me = fragmentName.normalize("NFC");
	const isMe = (h: string): boolean => headingLinkTarget(h) === me;
	if (!heads.some(isMe)) return null;
	const lines = heads.map((h) =>
		isMe(h) ? `- **${h}** ← 지금 보는 조각` : `- ${h}`,
	);
	return `이 노트에 든 조각 ${heads.length}개\n\n${lines.join("\n")}`;
}

function folderOf(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash >= 0 ? path.slice(0, slash) : "";
}

function linkCount(graph: LinkGraph, src: string): number {
	return (
		Object.keys(graph.resolved[src] ?? {}).length +
		Object.keys(graph.unresolved[src] ?? {}).length
	);
}

interface VerseRef {
	name: string;
	/** resolved 맵에서 찾을 대상 경로(구절 노트가 있을 때). */
	path: string | null;
	/** unresolved 맵에서 찾을 이름들(NFC·NFD). */
	names: string[];
}

function versesOf(graph: LinkGraph, path: string): VerseRef[] {
	const out = new Map<string, VerseRef>();
	for (const dest of Object.keys(graph.resolved[path] ?? {})) {
		const name = linkBasename(dest);
		if (VERSE_NAME_RE.test(name)) out.set(name, { name, path: dest, names: [] });
	}
	for (const raw of Object.keys(graph.unresolved[path] ?? {})) {
		const name = linkBasename(raw);
		if (!VERSE_NAME_RE.test(name) || out.has(name)) continue;
		out.set(name, {
			name,
			path: null,
			names: [...new Set([raw, name, name.normalize("NFD")])],
		});
	}
	return [...out.values()].slice(0, MAX_VERSES);
}

function citesVerse(graph: LinkGraph, src: string, v: VerseRef): boolean {
	if (v.path !== null) return graph.resolved[src]?.[v.path] !== undefined;
	const u = graph.unresolved[src];
	return u !== undefined && v.names.some((n) => u[n] !== undefined);
}

export interface LinkRelated {
	sources: RelatedItem[];
	verses: RelatedItem[];
	/** 다른 그룹에서 다시 보여 주지 않을 노트(자신·링크한 노트·같은 원고의 형제). */
	skip: Set<string>;
}

/** 링크 그래프로 찾는 두 그룹 — 링크한 노트·같은 구절. */
export function relatedByLinks(
	path: string,
	graph: LinkGraph,
	scope: RelatedScope,
): LinkRelated {
	const { resolved } = graph;
	const allSources = Object.keys(resolved);
	const usable = (src: string): boolean =>
		src !== path &&
		src.endsWith(".md") &&
		!scope.isExcluded(src) &&
		!VERSE_NAME_RE.test(linkBasename(src)) &&
		linkCount(graph, src) <= HUB_MAX_LINKS;

	// ① 링크한 노트 — 같은 폴더의 노트를 많이 링크한 것(원고)을 앞에.
	const myFolder = folderOf(path);
	const ranked: { path: string; siblings: number; links: number }[] = [];
	for (const src of allSources) {
		if (resolved[src][path] === undefined || !usable(src)) continue;
		let siblings = 0;
		for (const dest of Object.keys(resolved[src])) {
			if (folderOf(dest) === myFolder) siblings++;
		}
		ranked.push({ path: src, siblings, links: linkCount(graph, src) });
	}
	ranked.sort(
		(a, b) =>
			b.siblings - a.siblings ||
			a.links - b.links ||
			a.path.localeCompare(b.path),
	);
	const sources = ranked
		.slice(0, MAX_ITEMS)
		.map((r) => ({ path: r.path, shared: [] }));

	const skip = new Set<string>([path]);
	for (const r of ranked) {
		skip.add(r.path);
		for (const dest of Object.keys(resolved[r.path])) skip.add(dest);
	}

	// ② 같은 구절 — 이 노트가 직접 가진 구절만. 구절이 없는 조각은 원고의 구절을 빌리지 않는다
	// (원고의 다른 조각에 달린 구절로 무관한 노트가 걸린다 — 원고를 기준 삼아 타고 들어가면 나온다).
	const verseRefs = versesOf(graph, path);
	const verses: RelatedItem[] = [];
	if (verseRefs.length > 0) {
		const df = new Map<string, number>();
		let found: { path: string; shared: string[] }[] = [];
		// 이 노트가 직접 링크한 노트(원고라면 자기 조각)는 이미 이어져 있으므로 뺀다.
		const mine = resolved[path] ?? {};
		for (const src of allSources) {
			if (skip.has(src) || mine[src] !== undefined) continue;
			let shared: string[] | null = null;
			for (const v of verseRefs) {
				if (citesVerse(graph, src, v)) (shared ??= []).push(v.name);
			}
			if (shared === null || !usable(src)) continue;
			// 후보는 검색 폴더 안의 노트이거나, 검색 폴더 안의 노트를 링크한 원고.
			if (
				!scope.inScope(src) &&
				!Object.keys(resolved[src]).some((d) => scope.inScope(d))
			) {
				continue;
			}
			found.push({ path: src, shared });
		}
		// 조각과 그 조각을 품은 원고가 같은 구절로 함께 걸리면 조각만 남긴다 —
		// 원고의 겹친 구절이 모두 자기가 링크한 후보(조각)에서 나올 때. 원고는 조각의 「링크한 노트」로 간다.
		const sharedOf = new Map(found.map((f) => [f.path, f.shared]));
		found = found.filter((f) => {
			const covered = new Set<string>();
			for (const dest of Object.keys(resolved[f.path] ?? {})) {
				if (resolved[dest]?.[f.path] !== undefined) continue;
				for (const name of sharedOf.get(dest) ?? []) covered.add(name);
			}
			return !f.shared.every((name) => covered.has(name));
		});
		for (const f of found) {
			for (const name of f.shared) df.set(name, (df.get(name) ?? 0) + 1);
		}
		const weight = (name: string): number =>
			1 / Math.log2(1 + (df.get(name) ?? 1));
		const scored = found.map((f) => ({
			path: f.path,
			shared: f.shared.slice().sort((a, b) => weight(b) - weight(a)),
			score: f.shared.reduce((s, n) => s + weight(n), 0),
		}));
		scored.sort(
			(a, b) => b.score - a.score || a.path.localeCompare(b.path),
		);
		for (const s of scored.slice(0, MAX_ITEMS)) {
			verses.push({ path: s.path, shared: s.shared });
		}
	}
	return { sources, verses, skip };
}

function rowsOf(db: Database, sql: string, params: string[]): unknown[][] {
	const r = db.exec(sql, params);
	return r[0]?.values ?? [];
}

/**
 * 같은 주제 — 어휘 사전 키워드(가중 2)·태그(가중 1)를 함께 가진 노트.
 * 너무 흔한 키(노트의 5% 초과이면서 30개 초과)는 근거로 쓰지 않는다.
 * 쓸 키가 둘 이상이면 둘 이상 겹쳐야 한다.
 */
export function relatedByTopics(
	db: Database,
	path: string,
	lexiconIds: string[],
	inScope: (path: string) => boolean,
	skip: Set<string>,
): RelatedItem[] {
	const lexPh = lexiconIds.map(() => "?").join(",");
	const keyWeight = new Map<string, number>();
	if (lexiconIds.length > 0) {
		for (const [k] of rowsOf(
			db,
			`SELECT DISTINCT key FROM note_lexicon_keys WHERE note_path = ? AND lexicon_id IN (${lexPh})`,
			[path, ...lexiconIds],
		)) {
			keyWeight.set(String(k), 2);
		}
	}
	for (const [k] of rowsOf(
		db,
		"SELECT tag_key FROM note_tags WHERE note_path = ?",
		[path],
	)) {
		const key = String(k);
		if (!keyWeight.has(key)) keyWeight.set(key, 1);
	}
	for (const k of [...keyWeight.keys()]) {
		if (VERSE_NAME_RE.test(k)) keyWeight.delete(k);
	}
	if (keyWeight.size === 0) return [];

	const keys = [...keyWeight.keys()];
	const keyPh = keys.map(() => "?").join(",");
	const lexSql =
		lexiconIds.length > 0
			? `SELECT note_path, key FROM note_lexicon_keys WHERE key IN (${keyPh}) AND lexicon_id IN (${lexPh})`
			: null;
	const tagSql = `SELECT note_path, tag_key AS key FROM note_tags WHERE tag_key IN (${keyPh})`;
	const unionSql = lexSql ? `${lexSql} UNION ${tagSql}` : tagSql;
	const unionParams = lexSql ? [...keys, ...lexiconIds, ...keys] : keys;

	const total = Number(rowsOf(db, "SELECT COUNT(*) FROM notes", [])[0]?.[0] ?? 0);
	const hubDf = Math.max(30, total * 0.05);
	const df = new Map<string, number>();
	for (const [k, n] of rowsOf(
		db,
		`SELECT key, COUNT(*) FROM (${unionSql}) GROUP BY key`,
		unionParams,
	)) {
		df.set(String(k), Number(n));
	}
	const useKeys = keys.filter((k) => {
		const n = df.get(k) ?? 0;
		return n > 1 && n <= hubDf;
	});
	if (useKeys.length === 0) return [];

	const usePh = useKeys.map(() => "?").join(",");
	const useLexSql =
		lexiconIds.length > 0
			? `SELECT note_path, key FROM note_lexicon_keys WHERE key IN (${usePh}) AND lexicon_id IN (${lexPh})`
			: null;
	const useTagSql = `SELECT note_path, tag_key AS key FROM note_tags WHERE tag_key IN (${usePh})`;
	const sharedBy = new Map<string, string[]>();
	for (const [p, k] of rowsOf(
		db,
		useLexSql ? `${useLexSql} UNION ${useTagSql}` : useTagSql,
		useLexSql ? [...useKeys, ...lexiconIds, ...useKeys] : useKeys,
	)) {
		const notePath = String(p);
		if (skip.has(notePath)) continue;
		const list = sharedBy.get(notePath);
		if (list) list.push(String(k));
		else sharedBy.set(notePath, [String(k)]);
	}

	const weight = (k: string): number =>
		(keyWeight.get(k) ?? 1) * Math.log(1 + total / (df.get(k) ?? 1));
	const minShared = Math.min(2, useKeys.length);
	const scored: { path: string; shared: string[]; score: number }[] = [];
	for (const [notePath, shared] of sharedBy) {
		if (shared.length < minShared || !inScope(notePath)) continue;
		scored.push({
			path: notePath,
			shared: shared.slice().sort((a, b) => weight(b) - weight(a)),
			score: shared.reduce((s, k) => s + weight(k), 0),
		});
	}
	scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
	return scored
		.slice(0, MAX_ITEMS)
		.map((s) => ({ path: s.path, shared: s.shared }));
}

/** 세 그룹을 한 번에 — 앞 그룹에 나온 노트는 뒤 그룹에서 뺀다. 빈 그룹은 돌려주지 않는다. */
export function findRelated(
	path: string,
	graph: LinkGraph,
	scope: RelatedScope,
	db: Database | null,
	lexiconIds: string[],
): RelatedGroup[] {
	const { sources, verses, skip } = relatedByLinks(path, graph, scope);
	for (const v of verses) skip.add(v.path);
	const topics = db
		? relatedByTopics(db, path, lexiconIds, scope.inScope, skip)
		: [];
	const groups: RelatedGroup[] = [
		{ kind: "source", items: sources },
		{ kind: "verse", items: verses },
		{ kind: "topic", items: topics },
	];
	return groups.filter((g) => g.items.length > 0);
}

/** 미리보기 길이 상한(글자). */
const PREVIEW_MAX_CHARS = 700;

/**
 * 「지도」 미리보기 — 노트 본문에서 근거(terms)가 가장 많이 든 문단 하나를 고른다.
 * 속성(frontmatter)은 빼고, 빈 줄로 나눈 덩어리 단위. 고른 것이 제목 줄뿐이면 다음 덩어리를 붙인다.
 * 근거가 본문에 없으면(속성에만 있는 구절 등) 첫 문단.
 * maxChars: 미리보기는 700자에서 자른다 — 노트에 인용해 넣을 때는 Infinity로 문단 전체.
 */
export function pickPreviewBlock(
	markdown: string,
	terms: string[],
	maxChars = PREVIEW_MAX_CHARS,
): string {
	const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
	const blocks = body
		.split(/\r?\n\s*\r?\n/)
		.map((b) => b.trim())
		.filter((b) => b.length > 0);
	if (blocks.length === 0) return "";
	const isHeadingOnly = (b: string): boolean =>
		/^#{1,6}\s/.test(b) && !b.includes("\n");

	let best = -1;
	let bestScore = 0;
	const re = buildTermRegex(terms);
	if (re) {
		blocks.forEach((b, i) => {
			const found = new Set<string>();
			for (const m of b.normalize("NFC").matchAll(re)) {
				found.add(m[0].toLowerCase());
			}
			if (found.size > bestScore) {
				bestScore = found.size;
				best = i;
			}
		});
	}
	if (best < 0) {
		best = blocks.findIndex((b) => !isHeadingOnly(b));
		if (best < 0) best = 0;
	}
	let text = blocks[best];
	if (isHeadingOnly(text) && best + 1 < blocks.length) {
		text += `\n\n${blocks[best + 1]}`;
	}
	return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}
