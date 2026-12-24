import { normalizeTag } from "./search/tag-normalize";

export type GroupId = "internal" | "external";

export type SearchMode = "semantic" | "tag";

/** 검색 결과를 노트에 넣는 방식 — 드래그·카드 버튼·팝업 버튼 공통. */
export type InsertMode = "link" | "callout";

// 종료된 모델(gpt-5-mini 2026-12-11 · gpt-4o-mini·gpt-4.1-mini 2027-01-14)을 골라 둔 설정은
// normalizeChatModel이 기본값으로 옮긴다.
export const CHAT_MODELS = ["gpt-6-luna", "gpt-6.1-terra"] as const;
export type ChatModel = (typeof CHAT_MODELS)[number];
export const DEFAULT_CHAT_MODEL: ChatModel = "gpt-6-luna";

function normalizeChatModel(v: unknown): ChatModel {
	return CHAT_MODELS.includes(v as ChatModel)
		? (v as ChatModel)
		: DEFAULT_CHAT_MODEL;
}

export const CHAT_TOP_K_MIN = 3;
export const CHAT_TOP_K_MAX = 20;
export const DEFAULT_CHAT_TOP_K = 15;

/** 검색 결과 카드 개수(의미·태그 공통). 패널 '결과' 칩·설정 탭에서 선택. */
export const RESULT_COUNTS = [10, 20, 50] as const;
export type ResultCount = (typeof RESULT_COUNTS)[number];
export const DEFAULT_RESULT_COUNT: ResultCount = 10;

export function normalizeResultCount(v: unknown): ResultCount {
	return (RESULT_COUNTS as readonly number[]).includes(v as number)
		? (v as ResultCount)
		: DEFAULT_RESULT_COUNT;
}

/** 검색 결과 카드 글자 크기(%). 패널 '글자' −/+ 에서만 바꾼다(설정 창에는 없음). */
export const RESULT_FONT_SCALES = [90, 100, 110, 120, 130, 140, 150] as const;
export type ResultFontScale = (typeof RESULT_FONT_SCALES)[number];
export const DEFAULT_RESULT_FONT_SCALE: ResultFontScale = 100;

export function normalizeResultFontScale(v: unknown): ResultFontScale {
	return (RESULT_FONT_SCALES as readonly number[]).includes(v as number)
		? (v as ResultFontScale)
		: DEFAULT_RESULT_FONT_SCALE;
}

export function clampChatTopK(v: unknown): number {
	const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : DEFAULT_CHAT_TOP_K;
	return Math.max(CHAT_TOP_K_MIN, Math.min(CHAT_TOP_K_MAX, n));
}

export interface FolderEntry {
	path: string;
	groupId: GroupId;
	/**
	 * 0~10 정수. 0 = 검색에서 제외.
	 * v3부터는 "활성 프로파일 가중치의 미러"다 — 색인·검색의 실제 가중치는
	 * profiles가 결정하고, 이 필드는 구버전(≤0.5.x) 호환·롤백용으로 유지된다.
	 * saveSettings 경로의 mirrorActiveWeights()가 동기화를 담당한다.
	 */
	weight: number;
}

/** 테마별 폴더 가중치 세트. 폴더 목록(path/groupId)은 전 프로파일 공유. */
export interface WeightProfile {
	id: string;
	name: string;
	/** 폴더 path → 0~10 정수. normalizeSettings가 folders 전체 커버를 보장. */
	weights: Record<string, number>;
	/** 이 테마의 태그 검색이 쓰는 주제어 목록 id(순서 = 병합 순서). 빈 배열 = 태그 전용. */
	lexiconIds: string[];
	/** 채팅 시스템 프롬프트 첫 문장의 역할 — "당신은 ${chatRole}입니다." */
	chatRole: string;
}

/**
 * 이름 있는 주제어 목록(렉시콘) — 태그 검색의 키워드 매칭·동의어·키 임베딩 단위.
 * v3 이하의 전역 '교리(DOCTRINE)' 설정은 id "doctrine" 렉시콘으로 무손실 백필된다.
 */
export interface Lexicon {
	id: string;
	name: string;
	/** 매핑할 frontmatter 필드. "tags"를 넣으면 태그 중 keywords와 일치하는 것만 승격(태그 폴백). */
	fields: string[];
	/** 동의어 생성 AI에게 알려줄 분야. 예 "한국 기독교 신학" / "AI 윤리·기술 철학" */
	domain: string;
	/** 사용자가 붙여넣은 키워드 원문(재분석용). */
	raw: string;
	keywords: string[];
	synonyms: Record<string, string[]>;
}

export const DEFAULT_CHAT_ROLE_SERMON =
	"한국 개신교 목회자의 설교 준비를 돕는 조수";
export const DEFAULT_CHAT_ROLE_RESEARCH =
	"목회자의 연구·논문·강의 준비를 돕는 조수";
/** v3 이하 교리 설정을 이관할 때 쓰는 고정 렉시콘 id — 백필이 반복돼도 결정적. */
export const LEGACY_DOCTRINE_LEXICON_ID = "doctrine";

/** 프로파일 id별 기본 채팅 역할 — 백필 '연구'(id research)만 연구 조수. */
export function defaultChatRole(profileId: string): string {
	return profileId === "research"
		? DEFAULT_CHAT_ROLE_RESEARCH
		: DEFAULT_CHAT_ROLE_SERMON;
}

export interface WeightedRecallSettings {
	settingsVersion: number;
	folders: FolderEntry[];
	/** 테마 프로파일 목록. normalizeSettings가 최소 1개를 보장. */
	profiles: WeightProfile[];
	/** 현재 사용 중인 프로파일 id. normalizeSettings가 유효성을 보장. */
	activeProfileId: string;
	excludedFolders: string[];
	/**
	 * 검색에서 뺀 노트(경로) — 책 한 권처럼 아주 긴 노트를 골라 뺀다(설정 › 관리 › 아주 긴 노트).
	 * 노트 파일은 그대로 두고 색인만 하지 않는다. 폴더 지문에는 넣지 않는다(빼고 넣는 일이 「폴더 설정 변경」으로 보이지 않게).
	 */
	excludedNotes: string[];
	openaiApiKey: string;
	searchMode: SearchMode;
	/** 링크만 넣을지, 매칭 문단을 콜아웃으로 넣을지. Option(Alt)으로 1회 반전. */
	insertMode: InsertMode;
	/** 💡 아이디어 메모를 저장할 폴더(FolderSuggest 규약: 끝 슬래시). 비어 있으면 기능 비활성 + 안내. */
	ideaMemoFolder: string;
	/** 아이디어 메모 생성 직후 Templater로 실행할 템플릿 .md 경로. 비어 있으면 실행 안 함. */
	ideaMemoTemplate: string;
	/** 아이디어 메모 콜아웃 종류 — `> [!<type>]+`. 한국어 종류(확장필요 등) 허용. */
	ideaMemoCallout: string;
	/** 채팅 탭(노트 기반 Q&A)에 사용할 OpenAI 모델. */
	chatModel: ChatModel;
	/** 채팅 답변 시 참고할 자료(청크) 최대 개수. 3~20. */
	chatTopK: number;
	/** true면 편집·선택 시 실시간 자동 검색. false(기본)면 우클릭 메뉴 등 수동 트리거만. */
	autoSearch: boolean;
	/**
	 * true(기본)면 노트를 새로 쓰거나 고친 뒤 잠시 조용해지면 바뀐 노트만 알아서 다시 색인한다
	 * (고친 문단만 다시 읽고, API 키가 있으면 그 문단만 임베딩). false면 [색인 업데이트] 버튼만.
	 */
	autoIndex: boolean;
	/** 🔬 분석 — 결과 카드에 점수 구성(어휘·의미·가중치)과 "왜 이 결과?" 근거 표시. */
	showAnalysis: boolean;
	/** 키워드 — 결과 카드의 미리보기·펼친 본문에 검색어와 일치한 단어를 형광으로 표시. 기본 꺼짐(읽기 우선). */
	showKeywordMarks: boolean;
	/** 검색 결과 카드 개수(10/20/50). 채팅 참고 자료 수(chatTopK)와는 별개. */
	resultCount: ResultCount;
	/** 검색 결과 카드 글자 크기(%, 90~150). 카드만 확대·축소 — 헤더·채팅은 그대로. */
	resultFontScale: ResultFontScale;
	/** 이어진 노트 지도(모달) 글자 크기(%, 90~150). 지도 창의 − / + 에서만 바꾼다. */
	mapFontScale: ResultFontScale;
	/** 형태소 보호 단어(직접 추가분). 주제어 목록의 키워드·동의어는 자동 포함. */
	protectedTerms: string[];
	relevanceThreshold: number;
	/**
	 * 주제어 목록 목록. v3 이하의 doctrineRaw/doctrineKeywords/doctrineSynonyms는
	 * normalizeSettings가 id "doctrine" 렉시콘 1개로 무손실 백필한다.
	 */
	lexicons: Lexicon[];
}

export const SETTINGS_VERSION = 4;

/** 아이디어 메모 콜아웃 기본 종류. */
export const DEFAULT_IDEA_CALLOUT = "quote";
/** 콜아웃 종류로 허용하는 문자 — 글자·숫자·_·- (한국어 포함, 공백·기호 불가). */
const IDEA_CALLOUT_RE = /^[\p{L}\p{N}_-]+$/u;

/** 콜아웃 종류 정규화 — 문자열이 아니거나 허용 문자 밖이면 기본 quote. */
export function normalizeIdeaCallout(v: unknown): string {
	if (typeof v !== "string") return DEFAULT_IDEA_CALLOUT;
	const t = v.trim();
	return IDEA_CALLOUT_RE.test(t) ? t : DEFAULT_IDEA_CALLOUT;
}

export const WEIGHT_MIN = 0;
export const WEIGHT_MAX = 10;
export const WEIGHT_STEP = 1;
export const DEFAULT_WEIGHT = 5;
/** UI 0~10 점수를 내부 검색 배율 0~1.5로 변환하는 계수. */
const WEIGHT_SCALE = 0.15;

export function clampWeight10(n: number): number {
	if (!Number.isFinite(n)) return 0;
	return Math.max(0, Math.min(10, Math.round(n)));
}

/** UI 0~10 점수 → 내부 검색 배율 0~1.5 (점수식은 이 값을 그대로 곱한다). */
export function weightToInternal(uiWeight: number): number {
	return clampWeight10(uiWeight) * WEIGHT_SCALE;
}

/** 내부 검색 배율(0~1.5) → UI 0~10 점수. 검색결과 표시용. */
export function internalToWeight10(internal: number): number {
	return clampWeight10(internal / WEIGHT_SCALE);
}

function clampThreshold(v: unknown): number {
	const n = typeof v === "number" ? v : 10;
	return Math.max(0, Math.min(10, Math.round(n)));
}

export const DEFAULT_SETTINGS: WeightedRecallSettings = {
	settingsVersion: SETTINGS_VERSION,
	// 폴더는 볼트마다 다르므로 기본값은 비워 둔다. 사용자가 설정 탭에서 직접 추가한다.
	folders: [],
	// 비워 두면 normalizeSettings가 "설교"+"연구" 기본 프로파일을 백필한다.
	profiles: [],
	activeProfileId: "",
	excludedFolders: [".trash/"],
	excludedNotes: [],
	openaiApiKey: "",
	searchMode: "semantic",
	insertMode: "link",
	ideaMemoFolder: "",
	ideaMemoTemplate: "",
	ideaMemoCallout: DEFAULT_IDEA_CALLOUT,
	chatModel: DEFAULT_CHAT_MODEL,
	chatTopK: DEFAULT_CHAT_TOP_K,
	autoSearch: false,
	autoIndex: true,
	showAnalysis: false,
	showKeywordMarks: false,
	resultCount: DEFAULT_RESULT_COUNT,
	resultFontScale: DEFAULT_RESULT_FONT_SCALE,
	mapFontScale: DEFAULT_RESULT_FONT_SCALE,
	protectedTerms: [],
	relevanceThreshold: 10,
	lexicons: [],
};

export function isValidSettings(data: unknown): data is WeightedRecallSettings {
	if (!data || typeof data !== "object") return false;
	const d = data as Record<string, unknown>;
	// 의도적으로 관용적: profiles 없는 v2 데이터도 유효 판정 → merge 경로로 들어와
	// normalizeSettings가 프로파일을 백필한다(무중단 마이그레이션).
	return Array.isArray(d.folders) && Array.isArray(d.excludedFolders);
}

function normalizeSynonyms(v: unknown): Record<string, string[]> {
	if (!v || typeof v !== "object") return {};
	const out: Record<string, string[]> = {};
	for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
		if (!Array.isArray(val)) continue;
		const arr = val
			.filter((s): s is string => typeof s === "string")
			.map((s) => s.trim())
			.filter((s) => s.length >= 2);
		if (arr.length) out[k] = arr;
	}
	return out;
}

function filterStrings(v: unknown): string[] {
	return Array.isArray(v)
		? v.filter((s): s is string => typeof s === "string")
		: [];
}

function uniqueTrimmed(arr: string[]): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const s of arr) {
		const t = s.trim();
		if (!t || seen.has(t)) continue;
		seen.add(t);
		out.push(t);
	}
	return out;
}

/** 렉시콘 배열 정제 — id 문자열·중복 제거, 이름 폴백, 필드·키워드 trim·중복 제거, 동의어 정규화. */
function normalizeLexicons(v: unknown): Lexicon[] {
	if (!Array.isArray(v)) return [];
	const out: Lexicon[] = [];
	const seen = new Set<string>();
	for (const raw of v) {
		if (!raw || typeof raw !== "object") continue;
		const l = raw as Record<string, unknown>;
		if (typeof l.id !== "string" || !l.id || seen.has(l.id)) continue;
		seen.add(l.id);
		out.push({
			id: l.id,
			name:
				typeof l.name === "string" && l.name.trim()
					? l.name.trim()
					: `주제어 목록 ${out.length + 1}`,
			fields: uniqueTrimmed(filterStrings(l.fields)),
			domain: typeof l.domain === "string" ? l.domain.trim() : "",
			raw: typeof l.raw === "string" ? l.raw : "",
			keywords: uniqueTrimmed(filterStrings(l.keywords)),
			synonyms: normalizeSynonyms(l.synonyms),
		});
	}
	return out;
}

/** v3 이하 교리 필드 → 렉시콘 1개(값 그대로, 무손실). 셋 다 비어 있으면 []. */
function legacyDoctrineLexicons(d: Record<string, unknown>): Lexicon[] {
	const raw = typeof d.doctrineRaw === "string" ? d.doctrineRaw : "";
	const keywords = filterStrings(d.doctrineKeywords);
	const synonyms = normalizeSynonyms(d.doctrineSynonyms);
	if (!raw && keywords.length === 0 && Object.keys(synonyms).length === 0) {
		return [];
	}
	return [
		{
			id: LEGACY_DOCTRINE_LEXICON_ID,
			name: "교리",
			fields: ["doctrine"],
			domain: "한국 기독교 신학",
			raw,
			keywords,
			synonyms,
		},
	];
}

/**
 * 레거시 카테고리 모델(categories[] + folders[].categoryId, weight 0~1.5)을
 * 평면 모델(folders[].groupId, weight 0~10)로 변환하는 one-shot 마이그레이션.
 * settingsVersion이 현재 버전 이상이거나 카테고리 모델이 아니면 null.
 */
export function migrateToFlat(data: unknown): WeightedRecallSettings | null {
	if (!data || typeof data !== "object") return null;
	const d = data as Record<string, unknown>;
	if (
		typeof d.settingsVersion === "number" &&
		d.settingsVersion >= SETTINGS_VERSION
	) {
		return null;
	}
	if (!Array.isArray(d.categories) || !Array.isArray(d.folders)) return null;

	const groupOf = new Map<string, GroupId>();
	for (const c of d.categories as unknown[]) {
		if (!c || typeof c !== "object") continue;
		const cat = c as Record<string, unknown>;
		const id = typeof cat.id === "string" ? cat.id : null;
		if (!id) continue;
		let gid: GroupId;
		if (cat.groupId === "internal" || cat.groupId === "external") {
			gid = cat.groupId;
		} else if (typeof cat.isExternal === "boolean") {
			gid = cat.isExternal ? "external" : "internal";
		} else {
			gid = id === "raw" ? "external" : "internal";
		}
		groupOf.set(id, gid);
	}

	const folders: FolderEntry[] = [];
	for (const f of d.folders as unknown[]) {
		if (!f || typeof f !== "object") continue;
		const fe = f as Record<string, unknown>;
		if (typeof fe.path !== "string") continue;
		const catId = typeof fe.categoryId === "string" ? fe.categoryId : "";
		const gid = groupOf.get(catId);
		if (gid === undefined) {
			console.warn(
				`[a4p-sermon-desk] migrateToFlat: 알 수 없는 categoryId "${catId}" (${fe.path}) → internal`,
			);
		}
		const oldWeight = typeof fe.weight === "number" ? fe.weight : 0.75;
		folders.push({
			path: fe.path,
			groupId: gid ?? "internal",
			weight: clampWeight10(oldWeight / WEIGHT_SCALE),
		});
	}

	return {
		settingsVersion: SETTINGS_VERSION,
		folders,
		profiles: [],
		activeProfileId: "",
		excludedFolders: Array.isArray(d.excludedFolders)
			? filterStrings(d.excludedFolders)
			: [...DEFAULT_SETTINGS.excludedFolders],
		excludedNotes: [],
		openaiApiKey: typeof d.openaiApiKey === "string" ? d.openaiApiKey : "",
		searchMode: d.searchMode === "tag" ? "tag" : "semantic",
		insertMode: "link",
	ideaMemoFolder: "",
	ideaMemoTemplate: "",
	ideaMemoCallout: DEFAULT_IDEA_CALLOUT,
		chatModel: normalizeChatModel(d.chatModel),
		chatTopK: clampChatTopK(d.chatTopK),
		autoSearch: d.autoSearch === true,
		autoIndex: true,
		showAnalysis: false,
		showKeywordMarks: false,
		resultCount: DEFAULT_RESULT_COUNT,
		resultFontScale: DEFAULT_RESULT_FONT_SCALE,
		mapFontScale: DEFAULT_RESULT_FONT_SCALE,
		protectedTerms: [],
		relevanceThreshold: clampThreshold(d.relevanceThreshold),
		lexicons: legacyDoctrineLexicons(d),
	};
}

/**
 * 초레거시 folderWeights 형식(평면, weight 0~1.5)을 새 모델로 변환.
 */
export function migrateLegacySettings(
	data: unknown,
): WeightedRecallSettings | null {
	if (!data || typeof data !== "object") return null;
	const d = data as Record<string, unknown>;
	if (!Array.isArray(d.folderWeights)) return null;

	const folders: FolderEntry[] = [];
	for (const item of d.folderWeights) {
		if (!item || typeof item !== "object") continue;
		const f = item as Record<string, unknown>;
		if (typeof f.path !== "string" || typeof f.weight !== "number") continue;
		folders.push({
			path: f.path,
			groupId: "internal",
			weight: clampWeight10(f.weight / WEIGHT_SCALE),
		});
	}

	return {
		settingsVersion: SETTINGS_VERSION,
		folders,
		profiles: [],
		activeProfileId: "",
		excludedFolders: Array.isArray(d.excludedFolders)
			? filterStrings(d.excludedFolders)
			: [...DEFAULT_SETTINGS.excludedFolders],
		excludedNotes: [],
		openaiApiKey: typeof d.openaiApiKey === "string" ? d.openaiApiKey : "",
		searchMode: "semantic",
		insertMode: "link",
	ideaMemoFolder: "",
	ideaMemoTemplate: "",
	ideaMemoCallout: DEFAULT_IDEA_CALLOUT,
		chatModel: DEFAULT_CHAT_MODEL,
		chatTopK: DEFAULT_CHAT_TOP_K,
		autoSearch: false,
		autoIndex: true,
		showAnalysis: false,
		showKeywordMarks: false,
		resultCount: DEFAULT_RESULT_COUNT,
		resultFontScale: DEFAULT_RESULT_FONT_SCALE,
		mapFontScale: DEFAULT_RESULT_FONT_SCALE,
		protectedTerms: [],
		relevanceThreshold: 10,
		lexicons: [],
	};
}

export function parseDoctrineRaw(raw: string): string[] {
	const set = new Set<string>();
	const emojiRe =
		/^[\p{Extended_Pictographic}\p{Emoji_Component}︀-️‍]+/gu;
	const clean = (s: string): string => {
		let kw = s.trim();
		const pipeIdx = kw.indexOf("|");
		if (pipeIdx >= 0) kw = kw.slice(0, pipeIdx).trim();
		return kw.replace(emojiRe, "").trim();
	};
	let m: RegExpExecArray | null;
	// [[키워드]] 위키링크 형식
	const reLink = /\[\[([^\]]+)\]\]/g;
	while ((m = reLink.exec(raw)) !== null) {
		const kw = clean(m[1]);
		if (kw) set.add(kw);
	}
	// "키워드" 큰따옴표 형식 (일반 " + 스마트 " "). 작은따옴표는 본문 오인식 위험으로 제외.
	const reQuote = /["“”]([^"“”\n]+)["“”]/g;
	while ((m = reQuote.exec(raw)) !== null) {
		const kw = clean(m[1]);
		if (kw) set.add(kw);
	}
	return [...set];
}

/**
 * clamp/sanitize + 프로파일 불변식 보장. 모든 로드 경로의 단일 관문.
 * (구조 변환 마이그레이션은 migrateToFlat/migrateLegacySettings가 담당하고,
 *  v2 → v3 프로파일 백필은 여기서 일어난다: profiles가 비어 있으면
 *  folders의 미러 weight로 "설교" + 복제본 "연구"를 생성.)
 */
export function normalizeSettings(
	settings: WeightedRecallSettings,
): WeightedRecallSettings {
	const folders: FolderEntry[] = Array.isArray(settings.folders)
		? settings.folders
				.filter(
					(f): f is FolderEntry =>
						!!f && typeof f.path === "string",
				)
				.map((f) => ({
					path: f.path,
					groupId:
						f.groupId === "external" ? "external" : "internal",
					weight: clampWeight10(f.weight),
				}))
		: [];

	// 렉시콘 — v4 배열이 있으면 정제, 없으면 v3 이하의 교리 필드에서 무손실 백필.
	// (Object.assign(DEFAULT, data) 경로에서 구 필드는 extra prop으로 살아 있다.)
	const legacy = settings as unknown as Record<string, unknown>;
	let lexicons = normalizeLexicons(legacy.lexicons);
	if (lexicons.length === 0) lexicons = legacyDoctrineLexicons(legacy);
	const lexiconIdSet = new Set(lexicons.map((l) => l.id));
	const allLexiconIds = lexicons.map((l) => l.id);

	const rawProfiles: unknown[] = Array.isArray(settings.profiles)
		? settings.profiles
		: [];
	const seenIds = new Set<string>();
	const profiles: WeightProfile[] = [];
	for (const raw of rawProfiles) {
		if (!raw || typeof raw !== "object") continue;
		const p = raw as Record<string, unknown>;
		if (typeof p.id !== "string" || !p.id || seenIds.has(p.id)) continue;
		const name =
			typeof p.name === "string" && p.name.trim()
				? p.name.trim()
				: `프로파일 ${profiles.length + 1}`;
		const rawW =
			p.weights && typeof p.weights === "object"
				? (p.weights as Record<string, unknown>)
				: {};
		// folders 전체를 커버하도록 백필(누락 키는 미러 weight), folders에 없는 키는 버림.
		const weights: Record<string, number> = {};
		for (const f of folders) {
			const w = rawW[f.path];
			weights[f.path] =
				typeof w === "number" && Number.isFinite(w)
					? clampWeight10(w)
					: f.weight;
		}
		seenIds.add(p.id);
		// v3 프로파일(lexiconIds 없음) → 존재하는 모든 렉시콘. 있으면 존재하는 id만·중복 제거.
		const lexiconIds = Array.isArray(p.lexiconIds)
			? uniqueTrimmed(filterStrings(p.lexiconIds)).filter((id) =>
					lexiconIdSet.has(id),
				)
			: [...allLexiconIds];
		const chatRole =
			typeof p.chatRole === "string" && p.chatRole.trim()
				? p.chatRole.trim()
				: defaultChatRole(p.id);
		profiles.push({ id: p.id, name, weights, lexiconIds, chatRole });
	}
	if (profiles.length === 0) {
		const base: Record<string, number> = {};
		for (const f of folders) base[f.path] = f.weight;
		// 고정 id — 백필이 반복 실행돼도 결정적이도록.
		profiles.push({
			id: "default",
			name: "설교",
			weights: { ...base },
			lexiconIds: [...allLexiconIds],
			chatRole: defaultChatRole("default"),
		});
		profiles.push({
			id: "research",
			name: "연구",
			weights: { ...base },
			lexiconIds: [...allLexiconIds],
			chatRole: defaultChatRole("research"),
		});
	}
	const activeProfileId = profiles.some(
		(p) => p.id === settings.activeProfileId,
	)
		? settings.activeProfileId
		: profiles[0].id;

	const result: WeightedRecallSettings = {
		settingsVersion: SETTINGS_VERSION,
		folders,
		profiles,
		activeProfileId,
		excludedFolders: filterStrings(settings.excludedFolders),
		excludedNotes: Array.isArray(settings.excludedNotes)
			? Array.from(new Set(filterStrings(settings.excludedNotes)))
			: [],
		openaiApiKey:
			typeof settings.openaiApiKey === "string"
				? settings.openaiApiKey
				: "",
		searchMode: settings.searchMode === "tag" ? "tag" : "semantic",
		insertMode: settings.insertMode === "callout" ? "callout" : "link",
		ideaMemoFolder:
			typeof settings.ideaMemoFolder === "string"
				? settings.ideaMemoFolder.trim()
				: "",
		ideaMemoTemplate:
			typeof settings.ideaMemoTemplate === "string"
				? settings.ideaMemoTemplate.trim()
				: "",
		ideaMemoCallout: normalizeIdeaCallout(settings.ideaMemoCallout),
		chatModel: normalizeChatModel(settings.chatModel),
		chatTopK: clampChatTopK(settings.chatTopK),
		autoSearch: settings.autoSearch === true,
		autoIndex: settings.autoIndex !== false,
		showAnalysis: settings.showAnalysis === true,
		showKeywordMarks: settings.showKeywordMarks === true,
		resultCount: normalizeResultCount(settings.resultCount),
		resultFontScale: normalizeResultFontScale(settings.resultFontScale),
		mapFontScale: normalizeResultFontScale(settings.mapFontScale),
		protectedTerms: filterStrings(settings.protectedTerms),
		relevanceThreshold: clampThreshold(settings.relevanceThreshold),
		lexicons,
	};
	mirrorActiveWeights(result);
	return result;
}

/** 폴더 경계를 존중하는 prefix 매칭 — "Ser"이 "Sermons2/…"에 오매칭되지 않게. */
/**
 * 알아볼 수 없는 모양의 설정(동기화 충돌·손으로 고친 data.json — folders나 excludedFolders가 배열이 아님)에서
 * 살릴 수 있는 값을 살린다: API 키·주제어 목록(돈 들여 만든 동의어)·테마·그 밖의 값은 그대로 두고,
 * 깨진 칸만 기본값으로 채운 뒤 정규화한다. 객체가 아니면 null(살릴 것이 없다).
 */
export function salvageSettings(data: unknown): WeightedRecallSettings | null {
	if (!data || typeof data !== "object" || Array.isArray(data)) return null;
	const d = data as Record<string, unknown>;
	const merged = Object.assign(
		{},
		JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as WeightedRecallSettings,
		d,
		{
			folders: Array.isArray(d.folders) ? d.folders : [],
			excludedFolders: Array.isArray(d.excludedFolders)
				? d.excludedFolders
				: [...DEFAULT_SETTINGS.excludedFolders],
		},
	) as WeightedRecallSettings;
	return normalizeSettings(merged);
}

export function isUnderFolder(path: string, folder: string): boolean {
	if (folder.length === 0) return false;
	const prefix = folder.endsWith("/") ? folder : `${folder}/`;
	return path === folder || path.startsWith(prefix);
}

export function isPathExcluded(
	settings: WeightedRecallSettings,
	path: string,
): boolean {
	return (
		settings.excludedFolders.some((excl) => isUnderFolder(path, excl)) ||
		settings.excludedNotes.includes(path)
	);
}

/** path가 속한 폴더 중 가장 긴(가장 구체적인) 폴더를 반환. */
export function longestPrefixFolder(
	settings: WeightedRecallSettings,
	path: string,
): FolderEntry | undefined {
	let best: FolderEntry | undefined;
	for (const f of settings.folders) {
		if (
			isUnderFolder(path, f.path) &&
			(!best || f.path.length > best.path.length)
		) {
			best = f;
		}
	}
	return best;
}

export function getFolderWeight(
	settings: WeightedRecallSettings,
	path: string,
): number | null {
	if (isPathExcluded(settings, path)) return null;
	const entry = longestPrefixFolder(settings, path);
	if (!entry || entry.weight === 0) return null;
	return weightToInternal(entry.weight);
}

// ── 테마 프로파일 ──

export function makeProfileId(): string {
	return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 활성 프로파일. 미스매치·빈 목록도 안전(빈 weights → 미러 weight 폴백). */
export function getActiveProfile(
	settings: WeightedRecallSettings,
): WeightProfile {
	return (
		settings.profiles.find((p) => p.id === settings.activeProfileId) ??
		settings.profiles[0] ?? {
			id: "default",
			name: "설교",
			weights: {},
			// 빈 배열이면 렉시콘 검색이 조용히 사라지므로 전 렉시콘으로.
			lexiconIds: (settings.lexicons ?? []).map((l) => l.id),
			chatRole: DEFAULT_CHAT_ROLE_SERMON,
		}
	);
}

// ── 주제어 목록(렉시콘) ──

export function makeLexiconId(): string {
	return `lx${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 활성 프로파일이 쓰는 렉시콘(프로파일 lexiconIds 순서). 없는 id는 건너뜀. */
export function getActiveLexicons(settings: WeightedRecallSettings): Lexicon[] {
	const active = getActiveProfile(settings);
	const byId = new Map(
		(settings.lexicons ?? []).map((l) => [l.id, l] as const),
	);
	const out: Lexicon[] = [];
	for (const id of active.lexiconIds) {
		const l = byId.get(id);
		if (l) out.push(l);
	}
	return out;
}

/**
 * 색인 지문 — 노트 ↔ 키 매핑에 영향을 주는 것만(id·매핑 필드·정규화 키워드).
 * 동의어·raw·이름·분야는 질의 시점 전용이라 제외 → 바꿔도 재도출이 돌지 않는다.
 * 값이 바뀌면 다음 증분 재색인에서 불변 노트의 매핑을 경량 재도출한다(indexer).
 */
export function lexiconIndexFingerprint(
	settings: WeightedRecallSettings,
): string {
	return (settings.lexicons ?? [])
		.map((l) => {
			const keys = [
				...new Set(
					l.keywords.map((k) => normalizeTag(k)).filter((k) => k.length > 0),
				),
			].sort();
			return `${l.id}|${l.fields.join(",")}|${keys.join("|")}`;
		})
		.sort()
		.join(";");
}

/** 한 폴더의 프로파일별 가중치 중 최대값(0~10). 키 누락 시 미러 weight 폴백. */
export function folderMaxWeight10(
	settings: WeightedRecallSettings,
	folder: FolderEntry,
): number {
	let max = 0;
	let anyDefined = false;
	for (const p of settings.profiles) {
		const w = p.weights[folder.path];
		if (typeof w === "number" && Number.isFinite(w)) {
			anyDefined = true;
			max = Math.max(max, clampWeight10(w));
		}
	}
	return anyDefined ? max : clampWeight10(folder.weight);
}

/**
 * 인덱싱 범위(scope) 가중치(0~10) — 전 프로파일의 최대값.
 * notes.weight에는 이 값의 내부 배율이 저장되고, SQL의 `weight > 0`은
 * "어떤 프로파일에서든 사용됨" 게이트가 된다. 0 = 어떤 프로파일도 안 씀.
 */
export function scopeWeight10(
	settings: WeightedRecallSettings,
	path: string,
): number {
	if (isPathExcluded(settings, path)) return 0;
	const entry = longestPrefixFolder(settings, path);
	if (!entry) return 0;
	return folderMaxWeight10(settings, entry);
}

/** 활성 프로파일 관점의 가중치(0~10). 제외/미매칭은 0. */
export function resolveWeight10(
	settings: WeightedRecallSettings,
	path: string,
): number {
	if (isPathExcluded(settings, path)) return 0;
	const entry = longestPrefixFolder(settings, path);
	if (!entry) return 0;
	const w = getActiveProfile(settings).weights[entry.path];
	return typeof w === "number" && Number.isFinite(w)
		? clampWeight10(w)
		: clampWeight10(entry.weight);
}

export type WeightResolver = (notePath: string) => number;

/**
 * 활성 프로파일 기준 내부 배율(0~1.5) 해석기 — 검색 함수에 주입한다.
 * 같은 노트의 청크가 반복 조회되므로 경로별 메모이즈.
 */
export function makeWeightResolver(
	settings: WeightedRecallSettings,
): WeightResolver {
	const memo = new Map<string, number>();
	return (notePath: string) => {
		const cached = memo.get(notePath);
		if (cached !== undefined) return cached;
		const w = weightToInternal(resolveWeight10(settings, notePath));
		memo.set(notePath, w);
		return w;
	};
}

/** folders[].weight(구버전 호환 미러)를 활성 프로파일 값으로 in-place 동기화. */
export function mirrorActiveWeights(settings: WeightedRecallSettings): void {
	const active = getActiveProfile(settings);
	for (const f of settings.folders) {
		const w = active.weights[f.path];
		if (typeof w === "number" && Number.isFinite(w)) {
			f.weight = clampWeight10(w);
		}
	}
}

/**
 * 폴더 설정의 지문 — 인덱스(DB)가 현재 설정과 동기화됐는지 판별용.
 * v3부터 scope 기준: 프로파일 전환·가중치 조정(0↔N 제외)은 지문을 바꾸지 않아
 * 재적용 없이 즉시 반영되고, 폴더 추가/제거·그룹 이동·0↔N 전환·제외 변경만
 * 배너(재적용/재색인 안내)를 띄운다.
 */
export function foldersFingerprint(settings: WeightedRecallSettings): string {
	const f = settings.folders
		.map(
			(x) =>
				`${x.path}|${x.groupId}|${folderMaxWeight10(settings, x) > 0 ? 1 : 0}`,
		)
		.sort()
		.join(";");
	const e = settings.excludedFolders.slice().sort().join(";");
	return `v3|${f}||${e}`;
}
