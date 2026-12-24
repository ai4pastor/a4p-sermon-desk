import {
	ItemView,
	MarkdownView,
	Menu,
	Notice,
	TFile,
	WorkspaceLeaf,
	debounce,
	normalizePath,
	setIcon,
	type Debouncer,
	type Editor,
} from "obsidian";
import type { Database } from "sql.js";
import type {
	GroupId,
	InsertMode,
	ResultCount,
	ResultFontScale,
	WeightedRecallSettings,
} from "../settings";
import {
	DEFAULT_RESULT_FONT_SCALE,
	RESULT_COUNTS,
	RESULT_FONT_SCALES,
	getActiveLexicons,
	getActiveProfile,
	isPathExcluded,
	makeWeightResolver,
} from "../settings";
import { findRelated, pickPreviewBlock, type RelatedGroup } from "../related";
import { buildCallout, calloutAlias, effectiveInsertMode } from "../insert";
import { pickInsertPlace, type InsertPlace } from "../insert-place";
import { stripTagPrefix } from "../markdown-text";
import { paragraphAround } from "../paragraph";
import { preloadMorpheme, tokenize } from "../morpheme";
import { hybridSearch, HybridHit } from "../search/hybrid";
import { dedupeHits, foldFragmentCopies } from "../search/dedupe";
import {
	extractQueryKeysWithSynonyms,
	buildSynonymTokenIndex,
	loadSearchLexicons,
	tagSearch,
	VEC_THRESHOLD_DOCTRINE,
	VEC_THRESHOLD_TAG,
	VEC_TOPK,
} from "../search/tag";
import { topVectorKeyHits } from "../search/vector";
import {
	loadAllKeyEmbeddings,
	getKeyEmbeddingFingerprint,
	lexScope,
	TAG_SCOPE,
} from "../db/embeddings";
import {
	embedTexts,
	EMBEDDING_MODEL,
	MissingApiKeyError,
	MAX_EMBED_INPUT_CHARS,
} from "../embedder/openai";
import { renderHitList, unmountHitList } from "./HitList";
import { renderChatPanel, unmountChatPanel } from "./ChatPanel";
import { AnswerPopupModal } from "./AnswerPopupModal";
import { NotePopupModal } from "./NotePopupModal";
import { RelatedMapModal, type MapInsertTarget } from "./RelatedMapModal";
import { InsertConfirmBar } from "./InsertConfirmBar";
import type { MapNodeSpec } from "../related-map";
import {
	MAX_CHUNKS_PER_NOTE,
	buildContext,
	buildChatMessages,
	capPerNote,
	maxContextCharsFor,
	type ChatMessage,
} from "../chat/rag";
import { createChatMemo } from "../idea-memo-create";
import { chatComplete } from "../chat/complete";

declare const __DEV__: boolean;

export const RECALL_VIEW_TYPE = "a4p-sermon-desk-view";

const DEBOUNCE_MS = 2500;
export const MIN_PARAGRAPH_CHARS = 10;
/**
 * 사용자가 직접 드래그해 선택한 텍스트의 최소 길이(우클릭·명령). 의도가 명확하니 짧아도 허용 —
 * 태그 검색은 "칭의" 2자로 충분하다. 자동 검색(문단·선택 폴링)은 MIN_PARAGRAPH_CHARS 유지.
 */
export const MIN_SELECTION_CHARS = 2;
const SELECTION_POLL_MS = 250;

export interface RecallViewHost {
	db: Database | null;
	settings: WeightedRecallSettings;
	saveSettings(): Promise<void>;
	/** 색인 지연 로드가 끝날 때까지 기다려 DB를 돌려준다(실패하면 null). */
	whenDbReady(): Promise<Database | null>;
}

interface QueryContext {
	text: string;
	mode: "selection" | "paragraph" | "fullnote";
}

type RenderMode = QueryContext["mode"] | "tag";

/** 🔬 분석 요약 헤더용 — 이 검색이 어떻게 해석·실행됐는지. */
interface QuerySummary {
	text: string;
	tokens: string[];
	embeddingUsed: boolean;
	/** BM25·벡터 각각의 후보 수(의미 모드). 태그 모드는 0. */
	candidateK: number;
	rawCount: number;
	shownCount: number;
	/** 태그 모드 — 추출된 키(종류별)와 벡터 발견 키 유사도. */
	keys?: {
		dExact: string[];
		dSyn: string[];
		dVec: string[];
		tExact: string[];
		tVec: string[];
		sims: Map<string, number>;
	};
}

interface RenderState {
	hits: HybridHit[];
	queryTerms: string[];
	mode: RenderMode;
	summary?: QuerySummary;
}

interface CachedQuery {
	tokens: string[];
	embedding: Float32Array | null;
}

const QUERY_CACHE_MAX = 50;
const SEARCH_HISTORY_MAX = 8;
const HISTORY_LABEL_CHARS = 28;

/** 확인 띠를 거쳐 넣을 것 — 지도의 [노트에 넣기]와, 넣을 노트가 가려져 있을 때의 패널 [링크 삽입]. */
interface InsertRequest {
	notePath: string;
	/** 링크가 가리킬 머리글(패널의 문단 결과). 지도는 노트만 가리킨다. */
	heading: string | null;
	/** 콜아웃 제목 줄 링크의 별칭(노트 › 머리글). */
	calloutAlias?: string;
	/** 콜아웃에 인용할 글. */
	quote(): Promise<string>;
	/** 강조할 단추. */
	preferred: InsertMode;
	calloutHint?: string;
	/** 끝난 뒤 돌아갈 곳(지도). */
	back?: { label: string; run(): void };
}

export class RecallView extends ItemView {
	private host: RecallViewHost;
	private debouncedRefresh: Debouncer<[], void>;
	private statusEl: HTMLElement | null = null;
	private statusRowEl: HTMLElement | null = null;
	private mountEl: HTMLElement | null = null;
	private currentTrackedPath: string | null = null;
	/** 지도에서 링크를 넣으려고 노트에 띄운 확인 띠(한 번에 하나). */
	private insertBar: InsertConfirmBar | null = null;
	private selectionPollId: number | null = null;
	private lastSelection = "";
	private expandedChunkIds = new Set<number>();
	private semanticRender: RenderState | null = null;
	private tagRender: RenderState | null = null;
	private paused = false;
	private pauseToggleEl: HTMLButtonElement | null = null;
	private modeSemanticEl: HTMLButtonElement | null = null;
	private modeTagEl: HTMLButtonElement | null = null;
	private modeChatEl: HTMLButtonElement | null = null;
	private themeGroupEl: HTMLElement | null = null;
	private insertGroupEl: HTMLElement | null = null;
	private countGroupEl: HTMLElement | null = null;
	/** 글자 크기 칩(− 100% +) — 결과 카드만 확대·축소. */
	private fontGroupEl: HTMLElement | null = null;
	/** 🔬 분석 토글 칩 — onOpen에서 1회 생성, updateAnalysisUI가 상태만 갱신. */
	private analysisChipEl: HTMLButtonElement | null = null;
	/** 🔬 분석 켬일 때 결과 위에 뜨는 쿼리 요약 한 줄. */
	private summaryEl: HTMLElement | null = null;
	/** 검색 ⇄ 채팅 화면 전환 (세션 전용 — 재시작 시 검색으로 시작). */
	private viewMode: "search" | "chat" = "search";
	private chatMountEl: HTMLElement | null = null;
	private searchUiEls: HTMLElement[] = [];
	private chatMessages: ChatMessage[] = [];
	private chatLoading = false;
	private chatLoadingText: string | null = null;
	private chatError: string | null = null;
	private chatAbort: AbortController | null = null;
	/** 펼쳐 둔 과거 문답 턴 (질문 메시지 인덱스). 최신 턴은 항상 펼침. */
	private expandedChatTurns = new Set<number>();
	private relevanceSliderEl: HTMLInputElement | null = null;
	private relevanceValueEl: HTMLElement | null = null;
	private relevanceSaveTimer: number | null = null;
	private pinnedHits: HybridHit[] = [];
	/** 「이어진 노트」 계산 결과(노트 경로별) — 링크·테마·색인이 바뀌면 비운다. */
	private relatedMemo = new Map<string, RelatedGroup[]>();
	private activeTab: GroupId = "internal";
	private queryCache = new Map<string, CachedQuery>();
	private refreshGen = 0;
	private pinRatio = 0.33;
	private suppressAutoRefreshPath: string | null = null;
	private suppressTimer: number | null = null;
	private lastQueryCtx: {
		text: string;
		mode: QueryContext["mode"];
		filePath: string;
		/** 「최근」에서 닫힌 노트의 검색을 다시 본 것 — 다시 찾을 때도 넣을 노트는 바꾸지 않는다. */
		keepTracked?: boolean;
	} | null = null;
	/** 마지막으로 실제 검색한 것(노트 경로 + 글) — 편집기와 패널을 오갈 때 같은 문단을 다시 찾지 않는다. */
	private lastRunKey: string | null = null;
	/** 최근에 찾은 글(새것이 앞) — 「최근」 칩에서 골라 다시 본다. 세션 동안만 기억한다. */
	private searchHistory: {
		text: string;
		mode: QueryContext["mode"];
		filePath: string;
	}[] = [];
	private historyChipEl: HTMLButtonElement | null = null;
	/** [노트 열기 →]로 띄운 칸 — 다음 결과도 이 칸에서 연다(누를 때마다 화면을 더 쪼개지 않게). */
	private resultLeaf: WorkspaceLeaf | null = null;
	/** 그 칸에 마지막으로 연 결과 노트 — 칸이 지금도 이 노트를 보여 줄 때만 다시 쓴다(그 칸에 원고를 열어 쓰고 있으면 덮지 않는다). */
	private resultLeafPath: string | null = null;
	/** 열려 있는 「답변 크게 보기」 창 — 그 위의 근거 팝업에서 넣을 때 함께 닫는다. */
	private answerPopup: AnswerPopupModal | null = null;
	/** 렉시콘별 동의어 어간 인덱스 — synonyms 객체 참조가 바뀔 때만 재계산. */
	private synonymIndexes = new Map<
		string,
		{ src: Record<string, string[]>; index: Map<string, string[][]> }
	>();
	private keyEmbeddings: {
		lexicon: Map<string, Float32Array>;
		tag: Map<string, Float32Array>;
		fp: string;
	} | null = null;

	constructor(leaf: WorkspaceLeaf, host: RecallViewHost) {
		super(leaf);
		this.host = host;
		this.debouncedRefresh = debounce(
			() => {
				void this.refresh();
			},
			DEBOUNCE_MS,
			true,
		);
	}

	getViewType(): string {
		return RECALL_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "A4P Sermon Desk";
	}

	getIcon(): string {
		return "search";
	}

	async onOpen(): Promise<void> {
		const root = this.containerEl.children[1] ?? this.containerEl;
		root.empty();
		root.addClass("wr-root");
		// ── 헤더: 모드 세그먼트(전폭 3등분) + 툴바(테마 | 삽입) ──
		const header = root.createDiv({ cls: "wr-header" });
		const seg = header.createDiv({ cls: "wr-seg" });
		this.modeSemanticEl = seg.createEl("button", { cls: "wr-seg-btn" });
		this.modeSemanticEl.addEventListener("click", () => {
			this.setViewMode("search");
			void this.setSearchMode("semantic");
		});
		setIcon(this.modeSemanticEl, "brain");
		this.modeSemanticEl.createSpan({ text: "의미 검색" });
		this.modeTagEl = seg.createEl("button", { cls: "wr-seg-btn" });
		this.modeTagEl.addEventListener("click", () => {
			this.setViewMode("search");
			void this.setSearchMode("tag");
		});
		setIcon(this.modeTagEl, "tag");
		this.modeTagEl.createSpan({ text: "태그 검색" });
		this.modeChatEl = seg.createEl("button", { cls: "wr-seg-btn" });
		this.modeChatEl.addEventListener("click", () =>
			this.setViewMode("chat"),
		);
		setIcon(this.modeChatEl, "message-circle");
		this.modeChatEl.createSpan({ text: "채팅" });
		this.updateModeUI();

		// 툴바 — 테마 그룹(검색·채팅 공통이라 searchUiEls 제외) + 삽입 그룹(검색 전용, 오른쫌 정렬).
		// 좁아지면 삽입 그룹이 통째로 다음 줄로 내려간다(그룹 안 세그먼트는 쪼개지지 않음).
		const toolbar = header.createDiv({ cls: "wr-toolbar" });
		this.themeGroupEl = toolbar.createDiv({
			cls: "wr-tb-group wr-tb-group-theme",
		});
		this.updateProfileUI();
		const insertGroup = toolbar.createDiv({
			cls: "wr-tb-group wr-tb-group-insert",
		});
		this.insertGroupEl = insertGroup;

		// ── 결과 보기 카드: 관련도 슬라이더 + (결과 개수 | 🔬 분석) — 검색 전용 ──
		const filterCard = root.createDiv({ cls: "wr-filter" });
		const relevanceRow = filterCard.createDiv({ cls: "wr-relevance" });
		relevanceRow.createSpan({ text: "관련도", cls: "wr-row-label" });
		relevanceRow.createSpan({
			text: "엄격",
			cls: "wr-relevance-end wr-relevance-end-strict",
		});
		this.relevanceSliderEl = relevanceRow.createEl("input", {
			cls: "wr-relevance-slider",
			type: "range",
		});
		this.relevanceSliderEl.min = "0";
		this.relevanceSliderEl.max = "10";
		this.relevanceSliderEl.step = "1";
		this.relevanceSliderEl.value = String(
			this.host.settings.relevanceThreshold,
		);
		relevanceRow.createSpan({
			text: "유연",
			cls: "wr-relevance-end wr-relevance-end-loose",
		});
		this.relevanceValueEl = relevanceRow.createSpan({
			text: String(this.host.settings.relevanceThreshold),
			cls: "wr-relevance-value",
		});
		this.relevanceSliderEl.addEventListener("input", () =>
			this.handleRelevanceInput(),
		);

		const viewRow = filterCard.createDiv({ cls: "wr-filter-view" });
		this.countGroupEl = viewRow.createDiv({
			cls: "wr-tb-group wr-tb-group-count",
		});
		this.updateResultCountUI();
		// 채움·적용은 mountEl을 만든 뒤 updateResultFontScaleUI가 한다(카드 배율을 mountEl에 건다).
		this.fontGroupEl = viewRow.createDiv({
			cls: "wr-tb-group wr-tb-group-font",
		});
		this.historyChipEl = viewRow.createEl("button", {
			cls: "wr-chip wr-chip-history",
		});
		setIcon(this.historyChipEl, "history");
		this.historyChipEl.createSpan({ text: "최근" });
		this.historyChipEl.addEventListener("click", (e) =>
			this.showHistoryMenu(e),
		);
		this.updateHistoryUI();
		this.analysisChipEl = viewRow.createEl("button", {
			cls: "wr-chip wr-chip-toggle",
		});
		setIcon(this.analysisChipEl, "microscope");
		this.analysisChipEl.createSpan({ text: "분석" });
		this.analysisChipEl.addEventListener("click", () => {
			void this.setShowAnalysis(!this.host.settings.showAnalysis);
		});
		// 삽입 그룹은 분석 칩이 만들어진 뒤 채운다(updateInsertModeUI → updateAnalysisUI).
		this.updateInsertModeUI();

		// ── 안내 한 줄 + 자동 갱신 일시정지 버튼(autoSearch 켬 + 검색 모드일 때만 표시) ──
		// 결과가 나오면 안내는 비운다(개수는 탭, 관련도는 슬라이더에 이미 있다) — 둘 다 없으면 줄째 숨긴다.
		const statusRow = root.createDiv({ cls: "wr-status-row" });
		this.statusRowEl = statusRow;
		this.statusEl = statusRow.createEl("p", {
			text: "활성 노트를 분석합니다…",
			cls: "wr-status-line",
		});
		this.pauseToggleEl = statusRow.createEl("button", {
			cls: "wr-btn-pause",
		});
		this.pauseToggleEl.addEventListener("click", () => this.togglePause());
		this.updatePauseUI();

		// 요약은 wrap(검색 UI 토글) 안의 inner(분석 토글)로 — 두 숨김 조건이 서로 덮어쓰지 않게.
		const summaryWrap = root.createDiv({ cls: "wr-query-summary-wrap" });
		this.summaryEl = summaryWrap.createDiv({
			cls: "wr-query-summary wr-hidden",
		});
		this.mountEl = root.createDiv({ cls: "wr-mount" });
		this.updateResultFontScaleUI();
		this.chatMountEl = root.createDiv({
			cls: "wr-chat-mount wr-hidden",
		});
		// 채팅 모드에서 숨기는 검색 전용 UI — 툴바 전체가 아니라 삽입 그룹만(테마는 공통).
		this.searchUiEls = [
			insertGroup,
			filterCard,
			statusRow,
			summaryWrap,
			this.mountEl,
		];

		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				// 패널 자신이나 다른 사이드바 칸으로 초점이 간 것은 검색할 일이 아니다 — 예전에는 편집기와
				// 패널을 오갈 때마다 같은 문단을 2.5초 뒤 통째로 다시 찾았다.
				if (!(leaf?.view instanceof MarkdownView)) return;
				this.trackNote(leaf);
				if (this.sameAsLastRun()) return;
				this.scheduleRefresh();
			}),
		);
		this.registerEvent(
			this.app.workspace.on("editor-change", () => {
				this.scheduleRefresh();
			}),
		);
		this.registerEvent(
			this.app.metadataCache.on("resolved", () => {
				this.relatedMemo.clear();
			}),
		);

		// registerInterval — 뷰 언로드 시 Obsidian이 자동 정리 (onClose 수동 clear는 유지).
		this.selectionPollId = this.registerInterval(
			window.setInterval(() => {
				this.checkSelection();
			}, SELECTION_POLL_MS),
		);

		// 패널을 막 열었을 때도 [링크 삽입]이 갈 곳을 안다 — 마지막으로 보던 노트.
		const recent = this.app.workspace.getMostRecentLeaf();
		if (recent) this.trackNote(recent);

		this.updateAutoSearchUI();
	}

	async onClose(): Promise<void> {
		this.debouncedRefresh.cancel();
		this.insertBar?.dismiss();
		if (this.selectionPollId !== null) {
			window.clearInterval(this.selectionPollId);
			this.selectionPollId = null;
		}
		if (this.suppressTimer !== null) {
			window.clearTimeout(this.suppressTimer);
			this.suppressTimer = null;
		}
		if (this.relevanceSaveTimer !== null) {
			window.clearTimeout(this.relevanceSaveTimer);
			this.relevanceSaveTimer = null;
			// 대기 중이던 저장을 flush — 뷰를 빨리 닫아도 임계값 변경이 유실되지 않게.
			void this.host.saveSettings();
		}
		if (this.mountEl) {
			unmountHitList(this.mountEl);
		}
		this.chatAbort?.abort();
		this.chatAbort = null;
		if (this.chatMountEl) {
			unmountChatPanel(this.chatMountEl);
		}
	}

	private checkSelection(): void {
		if (!this.host.settings.autoSearch) return;
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		const sel = view?.editor.getSelection() ?? "";
		if (sel !== this.lastSelection) {
			this.lastSelection = sel;
			this.scheduleRefresh();
		}
	}

	/**
	 * [링크 삽입]이 들어갈 노트(패널이 따라가는 노트)를 지금 누른 노트로 바꾼다 — 자동 검색을 꺼 두었어도.
	 * 검색 결과·핀으로 떠 있는 노트, [노트 열기 →]로 방금 띄운 노트(읽으려고 연 것)는 따라가지 않는다.
	 * (예전에는 검색을 한 번도 하지 않았거나 자동 검색이 꺼져 있으면 따라가는 노트가 비어 있었다.)
	 */
	private trackNote(leaf: WorkspaceLeaf): void {
		if (!(leaf.view instanceof MarkdownView) || !leaf.view.file) return;
		if (leaf === this.resultLeaf) return;
		const path = leaf.view.file.path;
		const nfc = normalizePath(path).normalize("NFC");
		if (this.suppressAutoRefreshPath === nfc) return;
		const same = (p: string) => normalizePath(p).normalize("NFC") === nfc;
		if (this.allHitPaths().some(same)) return;
		if (this.pinnedHits.some((h) => same(h.notePath))) return;
		this.currentTrackedPath = path;
	}

	private scheduleRefresh(): void {
		if (!this.host.settings.autoSearch) return;
		if (this.paused) return;
		const active = this.app.workspace.getActiveFile();
		if (active) {
			const activePath = normalizePath(active.path).normalize("NFC");
			if (this.suppressAutoRefreshPath === activePath) return;
			const inResult = this.allHitPaths().some(
				(p) => normalizePath(p).normalize("NFC") === activePath,
			);
			const inPinned = this.pinnedHits.some(
				(h) => normalizePath(h.notePath).normalize("NFC") === activePath,
			);
			if (inResult || inPinned) return;
			this.currentTrackedPath = active.path;
		}
		this.setStatus("검색 대기 중…");
		this.debouncedRefresh();
	}

	togglePause(): void {
		this.paused = !this.paused;
		this.updatePauseUI();
		if (!this.paused) {
			this.manualRefresh();
		}
	}

	manualRefresh(): void {
		void this.refresh({ manual: true });
	}

	/** 우클릭 메뉴·명령 등 외부 트리거용 — 캡처된 선택 텍스트(또는 커서 문단)로 즉시 검색. */
	searchWithText(
		text: string,
		file: TFile,
		mode: "selection" | "paragraph" = "selection",
		keepTracked = false,
	): void {
		this.lastQueryCtx = { text, mode, filePath: file.path, keepTracked };
		// 기다리던 자동 검색은 거둔다 — 짧은 선택(2~9자)으로 직접 찾은 결과를 2.5초 뒤 자동 검색이
		// 커서 문단 결과로 덮어쓰던 문제.
		this.debouncedRefresh.cancel();
		void this.refresh({
			manual: true,
			query: { text, mode },
			file,
			keepTracked,
		});
	}

	/** 방금 찾은 글을 최근 목록 맨 앞에 — 같은 글은 한 번만, 여덟 개까지. */
	private rememberSearch(ctx: QueryContext, filePath: string): void {
		this.searchHistory = [
			{ text: ctx.text, mode: ctx.mode, filePath },
			...this.searchHistory.filter(
				(h) => !(h.text === ctx.text && h.filePath === filePath),
			),
		].slice(0, SEARCH_HISTORY_MAX);
		this.updateHistoryUI();
	}

	private updateHistoryUI(): void {
		const el = this.historyChipEl;
		if (!el) return;
		// 지금 보고 있는 검색 말고 돌아갈 것이 있을 때만 눌린다
		const n = this.searchHistory.length;
		el.disabled = n < 2;
		el.title =
			n < 2
				? "최근에 찾은 글이 여기에 모입니다 — 골라서 그 결과를 다시 봅니다"
				: `최근에 찾은 글 ${n}개 — 골라서 그 결과를 다시 봅니다 (API 비용 없음)`;
	}

	/** 「최근」 칩 — 최근에 찾은 글 목록에서 골라 다시 찾는다(토큰·임베딩은 기억해 둔 것을 써서 API 비용 0). */
	private showHistoryMenu(e: MouseEvent): void {
		const menu = new Menu();
		for (const h of this.searchHistory) {
			const oneLine = h.text.replace(/\s+/g, " ").trim();
			const label =
				oneLine.length > HISTORY_LABEL_CHARS
					? `${oneLine.slice(0, HISTORY_LABEL_CHARS)}…`
					: oneLine;
			const note =
				h.filePath.replace(/\.md$/, "").split("/").pop() ?? h.filePath;
			menu.addItem((item) =>
				item
					.setTitle(`${label} — ${note}`)
					.setIcon(h.mode === "selection" ? "text-select" : "pilcrow")
					.onClick(() => {
						const file = this.app.vault.getAbstractFileByPath(h.filePath);
						if (!(file instanceof TFile)) {
							new Notice(
								"A4P Sermon Desk: 그 글을 찾았던 노트가 없어졌습니다",
							);
							return;
						}
						this.setViewMode("search");
						// 그 노트가 지금 닫혀 있으면 넣을 노트는 그대로 둔다(결과만 다시 본다).
						const open = this.app.workspace
							.getLeavesOfType("markdown")
							.some(
								(l) =>
									l.view instanceof MarkdownView &&
									l.view.file?.path === h.filePath,
							);
						this.searchWithText(
							h.text,
							file,
							h.mode === "paragraph" ? "paragraph" : "selection",
							!open,
						);
					}),
			);
		}
		menu.showAtMouseEvent(e);
	}

	/** 지금 편집기의 선택·문단이 마지막으로 검색한 것과 같은가(같으면 다시 찾을 까닭이 없다). */
	private sameAsLastRun(): boolean {
		if (!this.lastRunKey || !this.getCurrentRender()) return false;
		const file = this.app.workspace.getActiveFile();
		if (!file) return false;
		const text = this.extractSelection() ?? this.extractParagraph();
		return text !== null && this.lastRunKey === `${file.path}\u0000${text}`;
	}

	/** 키보드로 결과를 고르기 — 첫 결과 카드에 초점을 둔다(↑↓ 이동 · Enter 펼치기 · ⌘/Ctrl+Enter 넣기). */
	focusFirstCard(): boolean {
		const cards = Array.from(
			this.mountEl?.querySelectorAll<HTMLElement>(".wr-card") ?? [],
		).filter((c) => c.offsetParent !== null);
		if (cards.length === 0) return false;
		cards[0].focus();
		return true;
	}

	/** 테마 칩 재구성 — 프로파일 CRUD·전환 시 호출 (설정 탭 → refreshRecallViewsUI 포함). */
	updateProfileUI(): void {
		const row = this.themeGroupEl;
		if (!row) return;
		row.empty();
		const { profiles } = this.host.settings;
		// 프로파일이 1개뿐이면 테마 그룹을 숨긴다(삽입 그룹은 왼쪽으로 붙는다).
		row.toggleClass("wr-hidden", profiles.length <= 1);
		if (profiles.length <= 1) return;
		const activeId = getActiveProfile(this.host.settings).id;
		row.createSpan({ text: "테마", cls: "wr-row-label" });
		for (const p of profiles) {
			const btn = row.createEl("button", {
				text: p.name,
				cls: "wr-chip",
			});
			btn.toggleClass("is-active", p.id === activeId);
			btn.setAttr(
				"title",
				p.id === activeId
					? `'${p.name}' 테마 사용 중`
					: `'${p.name}' 테마로 전환 — 재색인 없이 즉시 반영됩니다`,
			);
			btn.addEventListener("click", () => {
				void this.setActiveProfile(p.id);
			});
		}
	}

	/**
	 * 삽입 방식 세그먼트(링크 | 콜아웃) 재구성 — 클릭·설정 탭 변경 시 호출 (refreshRecallViewsUI 포함).
	 * 🔬 분석 칩 상태도 함께 갱신한다(설정 탭 showAnalysis 토글이 이 경로로 들어온다).
	 */
	updateInsertModeUI(): void {
		const group = this.insertGroupEl;
		if (!group) return;
		group.empty();
		const current = this.host.settings.insertMode;
		group.createSpan({ text: "삽입", cls: "wr-row-label" });
		const seg = group.createDiv({ cls: "wr-seg wr-seg-sm" });
		const chips: [InsertMode, string, string][] = [
			["link", "링크", "위키링크만 넣습니다"],
			[
				"callout",
				"콜아웃",
				"매칭 문단을 인용 콜아웃으로 넣습니다 (제목 줄 링크로 백링크 유지)",
			],
		];
		for (const [mode, text, desc] of chips) {
			const btn = seg.createEl("button", { text, cls: "wr-seg-btn" });
			btn.toggleClass("is-active", mode === current);
			btn.setAttr(
				"title",
				`${desc} — Option(Alt)을 누른 채 드래그·클릭하면 이번만 반대 방식`,
			);
			btn.addEventListener("click", () => {
				void this.setInsertMode(mode);
			});
		}
		this.updateAnalysisUI();
		// 카드 버튼 라벨(링크 삽입 ⇄ 콜아웃 삽입)·분석 표시 갱신 — 렌더 상태가 없으면 no-op.
		this.doRender();
		// 채팅 화면이 떠 있으면 함께(출처 삽입 방식 표시).
		if (this.viewMode === "chat") this.renderChat();
	}

	/** 🔬 분석 토글 칩의 켬/꺼짐 표시만 갱신 (칩 자체는 onOpen에서 1회 생성). */
	private updateAnalysisUI(): void {
		const btn = this.analysisChipEl;
		if (!btn) return;
		const on = this.host.settings.showAnalysis;
		btn.toggleClass("is-active", on);
		btn.setAttr("aria-pressed", String(on));
		btn.setAttr(
			"title",
			on
				? "점수 구성(어휘·의미·가중치)과 '왜 이 결과?' 근거를 카드에 표시 중 — 클릭해 숨김"
				: "각 결과가 왜 나왔는지 — 점수 구성 막대와 '왜 이 결과?' 근거를 카드에 표시",
		);
	}

	private async setInsertMode(mode: InsertMode): Promise<void> {
		if (this.host.settings.insertMode === mode) return;
		this.host.settings.insertMode = mode;
		await this.host.saveSettings();
		this.updateInsertModeUI();
	}

	/** 키워드 토글(결과 탭 줄 오른쪽) — 일치한 단어의 형광 표시를 켜고 끈다. 기본 꺼짐. */
	private async setShowKeywordMarks(on: boolean): Promise<void> {
		if (this.host.settings.showKeywordMarks === on) return;
		this.host.settings.showKeywordMarks = on;
		await this.host.saveSettings();
		this.doRender();
	}

	private async setShowAnalysis(on: boolean): Promise<void> {
		if (this.host.settings.showAnalysis === on) return;
		this.host.settings.showAnalysis = on;
		await this.host.saveSettings();
		this.updateInsertModeUI();
	}

	/** 결과 개수 칩 재구성 — 칩 클릭·설정 탭 변경 시 호출 (refreshRecallViewsUI 포함). */
	updateResultCountUI(): void {
		const group = this.countGroupEl;
		if (!group) return;
		group.empty();
		const current = this.host.settings.resultCount;
		group.createSpan({ text: "결과", cls: "wr-row-label" });
		const seg = group.createDiv({ cls: "wr-seg wr-seg-sm" });
		for (const n of RESULT_COUNTS) {
			const btn = seg.createEl("button", {
				text: `${n}개`,
				cls: "wr-seg-btn",
			});
			btn.toggleClass("is-active", n === current);
			btn.setAttr(
				"title",
				`검색 결과를 최대 ${n}개까지 표시 (내 메모·외부 자료 합산) — 바꾸면 같은 문단으로 즉시 재검색`,
			);
			btn.addEventListener("click", () => {
				void this.setResultCount(n);
			});
		}
	}

	private async setResultCount(n: ResultCount): Promise<void> {
		if (this.host.settings.resultCount === n) return;
		this.host.settings.resultCount = n;
		await this.host.saveSettings();
		this.updateResultCountUI();
		// 결과는 검색 시점에 잘려 있으므로 재검색(캐시 히트 → API 0).
		this.rerunLastSearch();
	}

	/**
	 * 글자 크기 칩(글자 − 100% +) 재구성 + 결과 카드에 배율 적용.
	 * 배율은 mountEl의 CSS 변수로 걸고 .wr-card가 zoom으로 받는다 — 재검색·다시 그리기 없음.
	 */
	updateResultFontScaleUI(): void {
		const scale = this.host.settings.resultFontScale;
		this.mountEl?.style.setProperty("--wr-result-zoom", String(scale / 100));
		const group = this.fontGroupEl;
		if (!group) return;
		group.empty();
		group.createSpan({ text: "글자", cls: "wr-row-label" });
		const seg = group.createDiv({ cls: "wr-seg wr-seg-sm" });
		const idx = RESULT_FONT_SCALES.indexOf(scale);
		const smaller = seg.createEl("button", { cls: "wr-seg-btn" });
		setIcon(smaller, "minus");
		smaller.setAttr("title", "검색 결과 글자 작게");
		smaller.disabled = idx <= 0;
		smaller.addEventListener("click", () => this.stepResultFontScale(-1));
		const value = seg.createEl("button", {
			text: `${scale}%`,
			cls: "wr-seg-btn wr-font-value",
		});
		value.setAttr(
			"title",
			scale === DEFAULT_RESULT_FONT_SCALE
				? "검색 결과 글자 크기 — 기본 100%"
				: "누르면 기본 크기(100%)로 돌아갑니다",
		);
		value.addEventListener("click", () => {
			void this.setResultFontScale(DEFAULT_RESULT_FONT_SCALE);
		});
		const larger = seg.createEl("button", { cls: "wr-seg-btn" });
		setIcon(larger, "plus");
		larger.setAttr("title", "검색 결과 글자 크게");
		larger.disabled = idx >= RESULT_FONT_SCALES.length - 1;
		larger.addEventListener("click", () => this.stepResultFontScale(1));
	}

	/** 누른 때의 설정값에서 한 칸씩 — 빠르게 여러 번 눌러도 누른 만큼 움직이게. */
	private stepResultFontScale(dir: -1 | 1): void {
		const idx = RESULT_FONT_SCALES.indexOf(
			this.host.settings.resultFontScale,
		);
		const next = RESULT_FONT_SCALES[idx + dir];
		if (next !== undefined) void this.setResultFontScale(next);
	}

	private async setResultFontScale(n: ResultFontScale): Promise<void> {
		if (this.host.settings.resultFontScale === n) return;
		this.host.settings.resultFontScale = n;
		this.updateResultFontScaleUI();
		await this.host.saveSettings();
	}

	/** 현재 설정의 결과 개수. 후보(topN·candidateK)는 dedupe 손실을 감안해 3배로 뽑는다. */
	private get topN(): number {
		return this.host.settings.resultCount;
	}

	private async setActiveProfile(id: string): Promise<void> {
		if (this.host.settings.activeProfileId === id) return;
		this.host.settings.activeProfileId = id;
		this.relatedMemo.clear();
		await this.host.saveSettings();
		this.updateProfileUI();
		this.rerunLastSearch();
	}

	/**
	 * 마지막 검색을 같은 쿼리로 재실행 (테마 전환·결과 개수 변경 반영용).
	 * refresh()를 그대로 부르면 사이드바 포커스 상태에서 getActiveFile()이 null이라
	 * 결과가 지워질 수 있어, lastQueryCtx의 파일·텍스트를 명시 전달한다.
	 * 쿼리 토큰·임베딩은 LRU 캐시 히트 → 추가 API 호출 0.
	 */
	rerunLastSearch(): void {
		const ctx = this.lastQueryCtx;
		if (ctx) {
			const file = this.app.vault.getAbstractFileByPath(ctx.filePath);
			if (file instanceof TFile) {
				void this.refresh({
					manual: true,
					query: { text: ctx.text, mode: ctx.mode },
					file,
					keepTracked: ctx.keepTracked,
				});
				return;
			}
		}
		if (this.getCurrentRender()) {
			this.setStatus("설정 변경됨 — 다음 검색부터 적용됩니다.");
		}
	}

	/** autoSearch 설정 변화를 뷰에 반영 (설정 탭 토글·뷰 열기 시 호출). */
	updateAutoSearchUI(): void {
		const auto = this.host.settings.autoSearch;
		this.pauseToggleEl?.toggle(auto && this.viewMode === "search");
		this.syncStatusRow();
		if (auto) {
			this.scheduleRefresh();
		} else if (!this.getCurrentRender()) {
			this.setStatus(
				"수동 검색 모드 — 텍스트를 선택하고 우클릭 → '선택 텍스트로 참고자료 검색'을 누르세요.",
			);
		}
	}

	private updatePauseUI(): void {
		if (!this.pauseToggleEl) return;
		this.pauseToggleEl.empty();
		if (this.paused) {
			setIcon(this.pauseToggleEl, "pause");
			this.pauseToggleEl.createSpan({ text: " 일시정지됨" });
			this.pauseToggleEl.addClass("is-paused");
			this.pauseToggleEl.setAttr("title", "클릭하여 자동 갱신 재개");
		} else {
			setIcon(this.pauseToggleEl, "play");
			this.pauseToggleEl.createSpan({ text: " 자동 갱신 중" });
			this.pauseToggleEl.removeClass("is-paused");
			this.pauseToggleEl.setAttr("title", "클릭하여 자동 갱신 일시정지");
		}
	}

	setViewMode(mode: "search" | "chat"): void {
		if (this.viewMode === mode) return;
		this.viewMode = mode;
		const chat = mode === "chat";
		for (const el of this.searchUiEls) el.toggleClass("wr-hidden", chat);
		this.chatMountEl?.toggleClass("wr-hidden", !chat);
		// 일시정지 버튼은 검색 전용 컨트롤.
		this.pauseToggleEl?.toggle(this.host.settings.autoSearch && !chat);
		this.syncStatusRow();
		this.updateModeUI();
		if (chat) this.renderChat();
	}

	async setSearchMode(mode: "semantic" | "tag"): Promise<void> {
		if (this.host.settings.searchMode === mode) return;
		this.host.settings.searchMode = mode;
		await this.host.saveSettings();
		this.updateModeUI();
		if (this.getCurrentRender()) {
			this.doRender();
		} else {
			this.clearList();
			this.setStatus(
				mode === "tag"
					? "태그 검색 결과가 아직 없습니다. 문단을 선택해주세요."
					: "의미 검색 결과가 아직 없습니다. 문단을 선택해주세요.",
			);
		}
	}

	async toggleSearchMode(): Promise<void> {
		const next =
			this.host.settings.searchMode === "tag" ? "semantic" : "tag";
		await this.setSearchMode(next);
	}

	private handleRelevanceInput(): void {
		if (!this.relevanceSliderEl) return;
		const v = Math.max(
			0,
			Math.min(10, Math.round(Number(this.relevanceSliderEl.value))),
		);
		this.host.settings.relevanceThreshold = v;
		if (this.relevanceValueEl) this.relevanceValueEl.setText(String(v));
		this.doRender();
		if (this.relevanceSaveTimer !== null) {
			window.clearTimeout(this.relevanceSaveTimer);
		}
		this.relevanceSaveTimer = window.setTimeout(() => {
			void this.host.saveSettings();
			this.relevanceSaveTimer = null;
		}, 400);
	}

	private updateModeUI(): void {
		const chat = this.viewMode === "chat";
		const mode = this.host.settings.searchMode;
		if (this.modeSemanticEl) {
			this.modeSemanticEl.toggleClass(
				"is-active",
				!chat && mode === "semantic",
			);
			this.modeSemanticEl.setAttr(
				"title",
				!chat && mode === "semantic"
					? "의미 검색 활성"
					: "클릭하여 의미 검색으로 전환",
			);
		}
		if (this.modeTagEl) {
			this.modeTagEl.toggleClass("is-active", !chat && mode === "tag");
			this.modeTagEl.setAttr(
				"title",
				!chat && mode === "tag"
					? "태그 검색 활성"
					: "클릭하여 태그 검색으로 전환",
			);
		}
		if (this.modeChatEl) {
			this.modeChatEl.toggleClass("is-active", chat);
			this.modeChatEl.setAttr(
				"title",
				chat
					? "채팅 활성 — 노트를 근거로 질문에 답합니다"
					: "클릭하여 채팅으로 전환",
			);
		}
	}

	private setStatus(text: string): void {
		if (this.statusEl) this.statusEl.setText(text);
		this.syncStatusRow();
	}

	/** 안내 글도 일시정지 버튼도 없으면 줄을 숨긴다(채팅 모드의 wr-hidden과 따로 — 서로 덮어쓰지 않게). */
	private syncStatusRow(): void {
		const pauseShown =
			this.host.settings.autoSearch && this.viewMode === "search";
		this.statusRowEl?.toggleClass(
			"is-empty",
			!this.statusEl?.textContent && !pauseShown,
		);
	}

	private clearList(): void {
		this.lastRunKey = null;
		if (this.mountEl) unmountHitList(this.mountEl);
		this.summaryEl?.addClass("wr-hidden");
	}

	private extractSelection(): string | null {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view) return null;
		const sel = view.editor.getSelection().trim();
		return sel.length >= MIN_PARAGRAPH_CHARS ? sel : null;
	}

	private extractParagraph(): string | null {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view) return null;
		const editor = view.editor;
		const paragraph = paragraphAround(
			editor.getValue().split("\n"),
			editor.getCursor().line,
		);
		return paragraph.length >= MIN_PARAGRAPH_CHARS ? paragraph : null;
	}

	private resolveQuery(): QueryContext | null {
		const file = this.app.workspace.getActiveFile();
		const filePath = file?.path ?? null;
		const selection = this.extractSelection();
		if (selection) {
			if (filePath) {
				this.lastQueryCtx = { text: selection, mode: "selection", filePath };
			}
			return { text: selection, mode: "selection" };
		}
		const paragraph = this.extractParagraph();
		if (paragraph) {
			if (filePath) {
				this.lastQueryCtx = { text: paragraph, mode: "paragraph", filePath };
			}
			return { text: paragraph, mode: "paragraph" };
		}
		if (filePath && this.lastQueryCtx?.filePath === filePath) {
			return { text: this.lastQueryCtx.text, mode: this.lastQueryCtx.mode };
		}
		return null;
	}

	private modeLabel(mode: RenderMode): string {
		switch (mode) {
			case "selection":
				return "선택 영역";
			case "paragraph":
				return "현재 문단";
			case "fullnote":
				return "전체 노트";
			case "tag":
				return "태그 매칭";
		}
	}

	private async refresh(
		opts: {
			manual?: boolean;
			query?: QueryContext;
			file?: TFile;
			/** 「최근」에서 닫힌 노트의 검색을 다시 볼 때 — 넣을 노트(따라가는 노트)는 바꾸지 않는다. */
			keepTracked?: boolean;
		} = {},
	): Promise<void> {
		const gen = ++this.refreshGen;
		let db = this.host.db;
		if (!db) {
			// 옵시디언을 막 켜서 색인을 아직 불러오는 중 — 다 불러온 뒤 이어서 검색한다
			this.setStatus("색인 불러오는 중…");
			db = await this.host.whenDbReady();
			if (gen !== this.refreshGen) return;
		}
		if (!db) {
			this.clearList();
			this.setStatus("DB가 로드되지 않았습니다");
			return;
		}
		const cntRow = db.exec("SELECT COUNT(*) FROM chunks")[0];
		const chunkCount = cntRow ? Number(cntRow.values[0][0]) : 0;
		if (chunkCount === 0) {
			this.clearList();
			this.setStatus(
				"아직 색인된 노트가 없습니다 — 설정 → A4P Sermon Desk → 기본 탭에서 검색할 폴더를 넣고 [색인 업데이트]를 눌러 주세요.",
			);
			return;
		}

		const file = opts.file ?? this.app.workspace.getActiveFile();
		if (!file || !(file instanceof TFile) || file.extension !== "md") {
			this.clearList();
			this.setStatus("활성 마크다운 노트가 없습니다");
			return;
		}

		if (!opts.manual) {
			const filePathNFC = normalizePath(file.path).normalize("NFC");
			if (this.suppressAutoRefreshPath === filePathNFC) return;
			const inResult = this.allHitPaths().some(
				(p) => normalizePath(p).normalize("NFC") === filePathNFC,
			);
			const inPinned = this.pinnedHits.some(
				(h) => normalizePath(h.notePath).normalize("NFC") === filePathNFC,
			);
			if (inResult || inPinned) return;
		}
		if (!opts.keepTracked) this.currentTrackedPath = file.path;

		const ctx = opts.query ?? this.resolveQuery();
		if (!ctx) {
			if (this.getCurrentRender()) {
				this.setStatus(
					`선택/문단 없음 · 직전 결과 유지 (${file.basename})`,
				);
			} else {
				this.clearList();
				this.setStatus("문단을 선택하거나 커서를 단락에 두세요");
			}
			return;
		}
		this.setStatus(
			`${this.modeLabel(ctx.mode)} 검색 중… (${file.basename})`,
		);
		// 같은 글을 다시 찾지 않게 하는 열쇠는 결과를 실제로 그린 뒤에 기록한다 — 시작할 때 기록하면,
		// 다른 검색에 밀려 버려진 검색 때문에 「이미 찾았다」고 보고 다시 찾지 않는다.
		const runKey = `${file.path}\u0000${ctx.text}`;
		this.rememberSearch(ctx, file.path);

		try {
			const apiKey = this.host.settings.openaiApiKey;
			// 토큰+임베딩을 한 번 계산해 의미·태그 경로가 공유 → 추가 API 호출 0.
			const cached = await this.getOrCompute(ctx.text, apiKey || null);
			if (gen !== this.refreshGen) return;
			// 활성 테마 프로파일 가중치 해석기 — 의미·태그가 메모이즈를 공유.
			const resolveWeight = makeWeightResolver(this.host.settings);
			const tagPromise = this.runTagSearch(
				gen,
				db,
				file,
				ctx,
				cached.embedding,
				resolveWeight,
			);
			const semanticPromise = this.runSemanticSearch(
				gen,
				db,
				file,
				ctx,
				cached,
				resolveWeight,
			);
			await Promise.all([tagPromise, semanticPromise]);
			if (gen === this.refreshGen) this.lastRunKey = runKey;
		} catch (e) {
			console.error("[a4p-sermon-desk][view] refresh failed", e);
			this.lastRunKey = null;
			this.setStatus(`검색 실패: ${(e as Error).message}`);
		}
	}

	private async runSemanticSearch(
		gen: number,
		db: Database,
		file: TFile,
		ctx: QueryContext,
		cached: CachedQuery,
		resolveWeight: (notePath: string) => number,
	): Promise<void> {
		const queryTerms = cached.tokens;
		const queryEmbedding = cached.embedding;
		const t0 = performance.now();
		const topN = this.topN;
		const rawHits = hybridSearch(db, queryTerms, queryEmbedding, {
			topN: topN * 3,
			// 후보 목록(BM25·벡터 각각)도 같이 늘려야 50개 요청 시 후보가 모자라지 않는다.
			// 10개면 30 = 기존 기본값과 동일.
			candidateK: topN * 3,
			resolveWeight,
		});
		const ms = performance.now() - t0;
		// 원고 속 조각 복사 문단을 조각 하나로 합친 뒤 지금 노트를 뺀다 —
		// 지금 노트가 조각이면 원고의 같은 문단도 함께 빠진다.
		const filtered = foldFragmentCopies(rawHits).filter(
			(h) => h.notePath !== file.path,
		);
		const deduped = dedupeHits(filtered).slice(0, topN);
		if (gen !== this.refreshGen) return;
		if (__DEV__) {
			console.log(
				`[a4p-sermon-desk][view] mode=${ctx.mode} query="${file.basename}" qchars=${ctx.text.length} terms=${queryTerms.length} vector=${queryEmbedding ? "yes" : "no"} → ${deduped.length} hits in ${ms.toFixed(1)}ms (raw=${rawHits.length})`,
			);
		}
		this.renderHits({
			hits: deduped,
			queryTerms,
			mode: ctx.mode,
			summary: {
				text: ctx.text,
				tokens: queryTerms,
				embeddingUsed: queryEmbedding !== null,
				candidateK: topN * 3,
				rawCount: rawHits.length,
				shownCount: deduped.length,
			},
		});
	}

	private tagSummary(
		ctx: QueryContext,
		keys: {
			dExact: Set<string>;
			dSyn: Set<string>;
			dVec: Set<string>;
			tExact: Set<string>;
			tVec: Set<string>;
			vecSims?: Map<string, number>;
		},
		rawCount: number,
		shownCount: number,
	): QuerySummary {
		return {
			text: ctx.text,
			tokens: [],
			embeddingUsed: (keys.vecSims?.size ?? 0) > 0,
			candidateK: 0,
			rawCount,
			shownCount,
			keys: {
				dExact: [...keys.dExact],
				dSyn: [...keys.dSyn],
				dVec: [...keys.dVec],
				tExact: [...keys.tExact],
				tVec: [...keys.tVec],
				sims: keys.vecSims ?? new Map(),
			},
		};
	}

	private async runTagSearch(
		gen: number,
		db: Database,
		file: TFile,
		ctx: QueryContext,
		queryEmbedding: Float32Array | null,
		resolveWeight: (notePath: string) => number,
	): Promise<void> {
		// 활성 테마가 쓰는 어휘 사전만 — 키 범위·동의어·키 임베딩 모두 이 범위로.
		const activeLexicons = getActiveLexicons(this.host.settings);
		const lexiconIds = activeLexicons.map((l) => l.id);
		for (const id of [...this.synonymIndexes.keys()]) {
			if (!this.host.settings.lexicons.some((l) => l.id === id)) {
				this.synonymIndexes.delete(id);
			}
		}
		// 렉시콘별 인덱스를 병합 — 같은 키가 둘에 있으면 어간 목록을 이어 붙인다(둘 다 매칭).
		const synonymIndex = new Map<string, string[][]>();
		for (const lex of activeLexicons) {
			let cached = this.synonymIndexes.get(lex.id);
			if (!cached || cached.src !== lex.synonyms) {
				cached = {
					src: lex.synonyms,
					index: await buildSynonymTokenIndex(lex.synonyms),
				};
				this.synonymIndexes.set(lex.id, cached);
				if (gen !== this.refreshGen) return;
			}
			for (const [k, lists] of cached.index) {
				const prev = synonymIndex.get(k);
				synonymIndex.set(k, prev ? [...prev, ...lists] : lists);
			}
		}
		const lexicons = loadSearchLexicons(db, lexiconIds);
		const keys = await extractQueryKeysWithSynonyms(
			ctx.text,
			lexicons,
			synonymIndex,
		);
		if (gen !== this.refreshGen) return;

		// 텍스트(정확·동의어)가 놓친 의미 유사 키를 벡터로 발견.
		// 임베딩(=API 키)이 없으면 통째 skip → 기존 정확+동의어 동작 그대로.
		if (queryEmbedding) {
			const lexScopes = lexiconIds.map((id) => lexScope(id));
			const fp = [
				EMBEDDING_MODEL,
				...lexScopes.map(
					(s) => `${s}=${getKeyEmbeddingFingerprint(db, s, EMBEDDING_MODEL)}`,
				),
				`${TAG_SCOPE}=${getKeyEmbeddingFingerprint(db, TAG_SCOPE, EMBEDDING_MODEL)}`,
			].join(":");
			if (!this.keyEmbeddings || this.keyEmbeddings.fp !== fp) {
				const lexicon = new Map<string, Float32Array>();
				for (const s of lexScopes) {
					for (const [k, v] of loadAllKeyEmbeddings(db, s, EMBEDDING_MODEL)) {
						lexicon.set(k, v);
					}
				}
				this.keyEmbeddings = {
					lexicon,
					tag: loadAllKeyEmbeddings(db, TAG_SCOPE, EMBEDDING_MODEL),
					fp,
				};
			}
			const dExclude = new Set([...keys.dExact, ...keys.dSyn]);
			keys.vecSims = new Map();
			for (const k of topVectorKeyHits(
				queryEmbedding,
				this.keyEmbeddings.lexicon,
				lexicons.lexicon,
				dExclude,
				VEC_THRESHOLD_DOCTRINE,
				VEC_TOPK,
			)) {
				keys.dVec.add(k.key);
				keys.vecSims.set(k.key, k.sim);
			}
			for (const k of topVectorKeyHits(
				queryEmbedding,
				this.keyEmbeddings.tag,
				lexicons.tag,
				keys.tExact,
				VEC_THRESHOLD_TAG,
				VEC_TOPK,
			)) {
				keys.tVec.add(k.key);
				keys.vecSims.set(k.key, k.sim);
			}
		}

		const allKeys = new Set([
			...keys.dExact,
			...keys.dSyn,
			...keys.dVec,
			...keys.tExact,
			...keys.tVec,
		]);
		if (allKeys.size === 0) {
			this.tagRender = {
				hits: [],
				queryTerms: [],
				mode: "tag",
				summary: this.tagSummary(ctx, keys, 0, 0),
			};
			if (this.host.settings.searchMode === "tag") this.doRender();
			return;
		}
		const t0 = performance.now();
		const topN = this.topN;
		const rawHits = tagSearch(db, keys, this.app, {
			topN: topN * 3,
			excludePath: file.path,
			resolveWeight,
			lexiconIds,
		});
		const hits = dedupeHits(rawHits).slice(0, topN);
		const ms = performance.now() - t0;
		if (gen !== this.refreshGen) return;
		if (__DEV__) {
			console.log(
				`[a4p-sermon-desk][view] tag-mode dExact=[${[...keys.dExact].join(",")}] dSyn=[${[...keys.dSyn].join(",")}] dVec=[${[...keys.dVec].join(",")}] tExact=[${[...keys.tExact].join(",")}] tVec=[${[...keys.tVec].join(",")}] → ${hits.length} hits in ${ms.toFixed(1)}ms`,
			);
		}
		this.renderHits({
			hits,
			queryTerms: [...allKeys],
			mode: "tag",
			summary: this.tagSummary(ctx, keys, rawHits.length, hits.length),
		});
	}

	private renderHits(state: RenderState): void {
		const isTag = state.mode === "tag";
		if (isTag) this.tagRender = state;
		else this.semanticRender = state;
		this.relatedMemo.clear();
		const settingMode = this.host.settings.searchMode;
		const matches =
			(settingMode === "tag" && isTag) ||
			(settingMode !== "tag" && !isTag);
		if (matches) this.doRender();
	}

	private getCurrentRender(): RenderState | null {
		return this.host.settings.searchMode === "tag"
			? this.tagRender
			: this.semanticRender;
	}

	private allHitPaths(): string[] {
		const s = this.semanticRender?.hits.map((h) => h.notePath) ?? [];
		const t = this.tagRender?.hits.map((h) => h.notePath) ?? [];
		return [...s, ...t];
	}

	private doRender(): void {
		const state = this.getCurrentRender();
		if (!state) return;
		const t = this.host.settings.relevanceThreshold;
		const topScore = state.hits[0]?.finalScore ?? 0;
		const cutoff = topScore * (1 - t / 10);
		const filteredHits =
			t >= 10
				? state.hits
				: state.hits.filter((h) => h.finalScore >= cutoff);
		const pinnedChunkIds = new Set(this.pinnedHits.map((h) => h.chunkId));
		const unpinned = filteredHits.filter(
			(h) => !pinnedChunkIds.has(h.chunkId),
		);
		const visibleIds = new Set<number>();
		for (const h of filteredHits) visibleIds.add(h.chunkId);
		for (const h of this.pinnedHits) visibleIds.add(h.chunkId);
		for (const id of this.expandedChunkIds) {
			if (!visibleIds.has(id)) this.expandedChunkIds.delete(id);
		}
		// notes.category_id 컬럼에는 이제 그룹("internal"/"external")이 저장된다.
		const internalHits = unpinned.filter(
			(h) => h.categoryId !== "external",
		);
		const externalHits = unpinned.filter(
			(h) => h.categoryId === "external",
		);
		if (this.mountEl) {
			renderHitList(this.mountEl, {
				internalHits,
				externalHits,
				pinnedHits: this.pinnedHits.slice(),
				pinnedChunkIds,
				queryTerms: state.queryTerms,
				activeTab: this.activeTab,
				insertMode: this.host.settings.insertMode,
				showAnalysis: this.host.settings.showAnalysis,
				showMarks: this.host.settings.showKeywordMarks,
				onToggleMarks: () =>
					void this.setShowKeywordMarks(
						!this.host.settings.showKeywordMarks,
					),
				topScore,
				pinRatio: this.pinRatio,
				app: this.app,
				component: this,
				expandedChunkIds: this.expandedChunkIds,
				onToggleExpand: (chunkId) => {
					if (this.expandedChunkIds.has(chunkId)) {
						this.expandedChunkIds.delete(chunkId);
					} else {
						this.expandedChunkIds.add(chunkId);
					}
					this.doRender();
				},
				onTogglePin: (chunkId, hit) => this.togglePin(chunkId, hit),
				onInsertLink: (h, alt) => this.insertLink(h, alt),
				onDragLink: (e, h) => this.handleDragLink(e, h),
				onTabChange: (tab) => this.setActiveTab(tab),
				onPinResize: (r) => this.setPinRatio(r),
				onOpenNote: (h) => this.openHit(h),
				getRelated: (notePath) => this.getRelated(notePath),
				onOpenRelated: (h, focusPath) =>
					this.openRelatedMap(h, focusPath, state.queryTerms),
				onOpenPopup: (h) =>
					new NotePopupModal(
						{
							app: this.app,
							openHit: (hit, pane) => this.openHit(hit, pane),
							insertMode: this.host.settings.insertMode,
							insertLink: (hit, alt) => this.insertLink(hit, alt),
							openMap: (hit) =>
								this.openRelatedMap(hit, null, state.queryTerms),
						},
						h,
						state.queryTerms,
					).open(),
			});
		}
		this.renderQuerySummary(state);
		const label = this.modeLabel(state.mode);
		const pinCount = this.pinnedHits.length;
		const total = internalHits.length + externalHits.length + pinCount;
		if (total === 0) {
			this.setStatus(`관련 자료를 찾지 못했습니다 (${label})`);
		} else {
			this.setStatus("");
		}
	}

	/** 🔬 분석 켬일 때 결과 위 요약 한 줄 — 문단이 어떻게 토큰·키로 해석돼 몇 개 후보에서 골라졌는지. */
	private renderQuerySummary(state: RenderState): void {
		const el = this.summaryEl;
		if (!el) return;
		const s = state.summary;
		if (!this.host.settings.showAnalysis || !s) {
			el.addClass("wr-hidden");
			return;
		}
		el.removeClass("wr-hidden");
		el.empty();
		const short =
			s.text.length > 60 ? `${s.text.slice(0, 60).trim()}…` : s.text;
		const chips = (
			parent: HTMLElement,
			items: string[],
			sims?: Map<string, number>,
		) => {
			if (items.length === 0) {
				parent.createSpan({ text: "없음", cls: "wr-qs-muted" });
				return;
			}
			for (const it of items) {
				const sim = sims?.get(it);
				parent.createSpan({
					text: sim !== undefined ? `${it} ${sim.toFixed(2)}` : it,
					cls: "wr-why-term",
				});
			}
		};
		const row1 = el.createDiv({ cls: "wr-qs-row" });
		row1.createSpan({ text: "검색어", cls: "wr-qs-label" });
		row1.createSpan({ text: `“${short}”`, cls: "wr-qs-text", title: s.text });
		row1.createSpan({
			text: `${this.modeLabel(state.mode)} 기준`,
			cls: "wr-qs-muted",
		});

		if (s.keys) {
			const k = s.keys;
			const groups: [string, string[]][] = [
				["키워드 정확", k.dExact],
				["키워드 동의어", k.dSyn],
				["키워드 의미 유사", k.dVec],
				["태그 정확", k.tExact],
				["태그 의미 유사", k.tVec],
			];
			for (const [label, items] of groups) {
				if (items.length === 0) continue;
				const row = el.createDiv({ cls: "wr-qs-row" });
				row.createSpan({ text: label, cls: "wr-qs-label" });
				chips(row, items, k.sims);
			}
			const total =
				k.dExact.length + k.dSyn.length + k.dVec.length + k.tExact.length + k.tVec.length;
			const row = el.createDiv({ cls: "wr-qs-row" });
			row.createSpan({ text: "실행", cls: "wr-qs-label" });
			row.createSpan({
				text:
					total === 0
						? "추출된 키 없음 → 태그 검색 결과 없음"
						: `키 ${total}개로 노트 매칭 → 후보 ${s.rawCount} → 결과 ${s.shownCount} (노트당 1개, 매칭 문단 미리보기)`,
				cls: "wr-qs-text",
			});
			return;
		}

		const row2 = el.createDiv({ cls: "wr-qs-row" });
		row2.createSpan({ text: `토큰 ${s.tokens.length}개`, cls: "wr-qs-label" });
		chips(row2, s.tokens);
		const row3 = el.createDiv({ cls: "wr-qs-row" });
		row3.createSpan({ text: "실행", cls: "wr-qs-label" });
		row3.createSpan({
			text: `임베딩 ${s.embeddingUsed ? "✓ 사용" : "✗ 없음(BM25만)"} · 후보(테마 0점 제외) 어휘 ${s.candidateK} + 의미 ${s.embeddingUsed ? s.candidateK : 0} → 융합·필터 ${s.rawCount} → 노트당 1개 ${s.shownCount}`,
			cls: "wr-qs-text",
		});
	}

	private togglePin(chunkId: number, hit: HybridHit): void {
		const idx = this.pinnedHits.findIndex((h) => h.chunkId === chunkId);
		if (idx >= 0) {
			this.pinnedHits.splice(idx, 1);
		} else {
			this.pinnedHits.unshift(hit);
			this.expandedChunkIds.add(chunkId);
		}
		this.doRender();
	}

	private setActiveTab(tab: GroupId): void {
		this.activeTab = tab;
		this.doRender();
	}

	private setPinRatio(r: number): void {
		this.pinRatio = Math.max(0.15, Math.min(0.7, r));
		this.doRender();
	}

	private queryCacheKey(text: string): string {
		let h1 = 0x811c9dc5;
		let h2 = 0x9e3779b9;
		for (let i = 0; i < text.length; i++) {
			const c = text.charCodeAt(i);
			h1 = Math.imul(h1 ^ c, 16777619);
			h2 = Math.imul(h2 ^ c, 2246822519);
		}
		return `${text.length}:${h1 >>> 0}:${h2 >>> 0}`;
	}

	private async getOrCompute(
		text: string,
		apiKey: string | null,
	): Promise<CachedQuery> {
		const key = this.queryCacheKey(text);
		const cached = this.queryCache.get(key);
		let tokens = cached?.tokens;
		let embedding: Float32Array | null = cached?.embedding ?? null;
		if (cached) {
			this.queryCache.delete(key);
		}
		if (!tokens) {
			await preloadMorpheme();
			// 노트 전체를 선택한 것처럼 아주 긴 글은 앞부분만 분석한다 — 분석기가 몇 초씩 화면을 멈추지 않게
			// (검색어 단어는 어차피 앞에서부터 정해진 수만 쓴다).
			tokens = await tokenize(
				text.length > MAX_EMBED_INPUT_CHARS
					? text.slice(0, MAX_EMBED_INPUT_CHARS)
					: text,
			);
		}
		if (apiKey && !embedding) {
			try {
				const vecs = await embedTexts([text], apiKey, {
					interactive: true,
				});
				embedding = vecs[0] ?? null;
			} catch (e) {
				console.warn(
					"[a4p-sermon-desk][view] embedding failed",
					e,
				);
				embedding = null;
			}
		}
		const entry: CachedQuery = { tokens, embedding };
		this.queryCache.set(key, entry);
		if (this.queryCache.size > QUERY_CACHE_MAX) {
			const oldest = this.queryCache.keys().next().value;
			if (oldest !== undefined) this.queryCache.delete(oldest);
		}
		return entry;
	}

	// ── 채팅 (노트 기반 RAG) ──

	private renderChat(): void {
		if (!this.chatMountEl) return;
		const openSourcePopup = (h: HybridHit): void =>
			new NotePopupModal(
				{
					app: this.app,
					openHit: (hit, pane) => this.openHit(hit, pane),
					insertMode: this.host.settings.insertMode,
					insertLink: (hit, alt) => this.insertLink(hit, alt),
					openMap: (hit) =>
						this.openRelatedMap(hit, null, hit.trace?.matchedTerms ?? []),
				},
				h,
				h.trace?.matchedTerms ?? [],
			).open();
		renderChatPanel(this.chatMountEl, {
			messages: this.chatMessages,
			loading: this.chatLoading,
			loadingText: this.chatLoadingText,
			error: this.chatError,
			expandedTurns: this.expandedChatTurns,
			app: this.app,
			component: this,
			onSend: (text) => void this.sendChatMessage(text),
			onNewConversation: () => this.newConversation(),
			onToggleTurn: (qIdx) => {
				if (this.expandedChatTurns.has(qIdx)) {
					this.expandedChatTurns.delete(qIdx);
				} else {
					this.expandedChatTurns.add(qIdx);
				}
				this.renderChat();
			},
			onExpandAnswer: (message) => {
				const popup = new AnswerPopupModal(
					this.app,
					this.questionOf(message),
					message,
					openSourcePopup,
					() => this.saveAnswerAsNote(message),
				);
				// 창이 닫히면(Esc · 노트로 저장 등) 참조도 놓는다 — 닫힌 창을 다시 닫으려 들지 않게.
				const onClose = popup.onClose.bind(popup);
				popup.onClose = () => {
					onClose();
					if (this.answerPopup === popup) this.answerPopup = null;
				};
				this.answerPopup = popup;
				popup.open();
			},
			onSaveAnswer: (message) => this.saveAnswerAsNote(message),
			onOpenSource: (h) => void this.openHit(h),
			onOpenSourcePopup: openSourcePopup,
			showAnalysis: this.host.settings.showAnalysis,
			insertMode: this.host.settings.insertMode,
			onInsertSource: (h, alt) => this.insertLink(h, alt),
		});
	}

	/** 이 답을 부른 질문(바로 앞의 사용자 메시지). */
	private questionOf(message: ChatMessage): string {
		const idx = this.chatMessages.indexOf(message);
		return idx > 0 && this.chatMessages[idx - 1].role === "user"
			? this.chatMessages[idx - 1].content
			: "";
	}

	/** 채팅 문답 하나를 새 노트로 — 질문·답·근거 문단 링크(아이디어 메모 폴더·템플릿을 함께 쓴다). */
	private saveAnswerAsNote(message: ChatMessage): void {
		void createChatMemo(
			{ app: this.app, settings: this.host.settings },
			this.questionOf(message),
			message.content,
			message.sources ?? [],
		);
	}

	private newConversation(): void {
		this.chatAbort?.abort();
		this.chatAbort = null;
		this.chatMessages = [];
		this.chatLoading = false;
		this.chatLoadingText = null;
		this.chatError = null;
		this.expandedChatTurns.clear();
		this.renderChat();
	}

	private async sendChatMessage(text: string): Promise<void> {
		if (this.chatLoading) return;
		this.chatError = null;

		const db = this.host.db ?? (await this.host.whenDbReady());
		if (!db) {
			this.chatError = "DB가 로드되지 않았습니다.";
			this.renderChat();
			return;
		}
		const cntRow = db.exec("SELECT COUNT(*) FROM chunks")[0];
		const chunkCount = cntRow ? Number(cntRow.values[0][0]) : 0;
		if (chunkCount === 0) {
			this.chatError =
				"아직 인덱싱된 노트가 없습니다. 설정 탭에서 재색인을 먼저 실행해주세요.";
			this.renderChat();
			return;
		}
		const apiKey = this.host.settings.openaiApiKey;
		if (!apiKey || !apiKey.trim()) {
			this.chatError =
				"채팅에는 OpenAI API 키가 필요합니다. 설정 탭에서 키를 입력해주세요.";
			this.renderChat();
			return;
		}

		this.chatMessages.push({ role: "user", content: text });
		this.chatLoading = true;
		this.chatLoadingText = "관련 노트 검색 중";
		this.renderChat();

		const abort = new AbortController();
		this.chatAbort?.abort();
		this.chatAbort = abort;

		try {
			const cached = await this.getOrCompute(text, apiKey);
			if (this.chatAbort !== abort) return;
			const topK = this.host.settings.chatTopK;
			// 채팅 RAG에도 활성 테마 가중치 적용 — 소스 선정이 테마 의도와 일관되게.
			const rawHits = hybridSearch(db, cached.tokens, cached.embedding, {
				topN: topK * 3,
				resolveWeight: makeWeightResolver(this.host.settings),
			});
			// 조각과 원고의 같은 문단이 근거 자리를 두 번 차지하지 않게 합친다.
			const hits = capPerNote(
				foldFragmentCopies(rawHits),
				MAX_CHUNKS_PER_NOTE,
			).slice(
				0,
				topK,
			);
			// 총량 캡이 사용자가 고른 개수를 깎지 않도록 개수에 비례해 전달.
			const ctx = buildContext(hits, maxContextCharsFor(topK));
			this.chatLoadingText =
				ctx.used.length > 0
					? `노트 ${ctx.used.length}개를 참고해 답변 생성 중`
					: "답변 생성 중";
			this.renderChat();
			// 히스토리에는 최신 질문을 제외한 이전 턴만 넣는다.
			const history = this.chatMessages.slice(0, -1);
			const messages = buildChatMessages(
				history,
				text,
				ctx.block,
				getActiveProfile(this.host.settings).chatRole,
			);
			const answer = await chatComplete(
				messages,
				this.host.settings.chatModel,
				apiKey,
				abort.signal,
			);
			if (this.chatAbort !== abort) return;
			this.chatMessages.push({
				role: "assistant",
				content: answer,
				sources: ctx.used,
			});
		} catch (e) {
			if (this.chatAbort !== abort) return;
			if (e instanceof MissingApiKeyError) {
				this.chatError =
					"채팅에는 OpenAI API 키가 필요합니다. 설정 탭에서 키를 입력해주세요.";
			} else {
				console.error("[a4p-sermon-desk][chat] failed", e);
				this.chatError = (e as Error).message;
			}
		} finally {
			if (this.chatAbort === abort) {
				this.chatLoading = false;
				this.chatLoadingText = null;
				this.chatAbort = null;
				this.renderChat();
			}
		}
	}

	/**
	 * 「이어진 노트」 — 이 노트를 링크한 노트·같은 구절·같은 주제(related.ts).
	 * 옵시디언이 이미 가진 링크 정보와 색인 DB만 쓴다(API 호출 없음).
	 */
	getRelated(notePath: string): RelatedGroup[] {
		const cached = this.relatedMemo.get(notePath);
		if (cached) return cached;
		const settings = this.host.settings;
		const resolveWeight = makeWeightResolver(settings);
		const groups = findRelated(
			notePath,
			{
				resolved: this.app.metadataCache.resolvedLinks,
				unresolved: this.app.metadataCache.unresolvedLinks,
			},
			{
				inScope: (p) => resolveWeight(p) > 0,
				isExcluded: (p) => isPathExcluded(settings, p),
			},
			this.host.db,
			getActiveLexicons(settings).map((l) => l.id),
		);
		this.relatedMemo.set(notePath, groups);
		return groups;
	}

	/**
	 * 이어진 노트 지도 — 결과 노트를 기준으로 이어진 노트를 두 칸으로 펼쳐 타고 들어가며 본다.
	 * focusPath가 있으면(카드에서 누른 노트) 그 노트의 근거 문단을 펼친 채로 연다.
	 */
	private openRelatedMap(
		hit: HybridHit,
		focusPath: string | null,
		queryTerms: string[],
	): void {
		this.showRelatedMap(
			{
				path: hit.notePath,
				terms: queryTerms,
				peekText: stripTagPrefix(hit.fullText),
				shared: [],
			},
			focusPath,
		);
	}

	/**
	 * 검색을 거치지 않고, 열려 있는 노트를 기준으로 이어진 노트 지도를 연다
	 * (명령 · 우클릭 메뉴 · 리본 아이콘). 근거 검색어가 없으니 미리보기는 노트의 첫 문단.
	 */
	openMapForNote(file: TFile): void {
		this.showRelatedMap(
			{ path: file.path, terms: [], peekText: null, shared: [] },
			null,
			"지금 노트",
		);
	}

	private showRelatedMap(
		center: MapNodeSpec,
		focusPath: string | null,
		rootLabel?: string,
	): void {
		// 링크를 넣을 노트는 지도를 열 때 정해 둔다 — 창이 화면을 덮는 동안 바뀌지 않게.
		const insertView = this.findMapInsertView();
		new RelatedMapModal(
			{
				app: this.app,
				getRelated: (notePath) => this.getRelated(notePath),
				openNote: (notePath, pane) =>
					void this.openHit(this.pathHit(notePath), pane),
				getInsertTarget: () => this.mapInsertTarget(insertView),
				insertLink: (spec, reopen) =>
					this.confirmInsertFromMap(insertView, spec, reopen),
				getFontScale: () => this.host.settings.mapFontScale,
				setFontScale: (scale) => {
					this.host.settings.mapFontScale = scale;
					void this.host.saveSettings();
				},
			},
			center,
			focusPath,
			rootLabel,
		).open();
	}

	/** 청크 없이 노트 경로만 아는 경우(이어진 노트)의 열기·링크 삽입용. */
	private pathHit(notePath: string): Pick<HybridHit, "notePath" | "heading"> {
		return { notePath, heading: null };
	}

	private async openHit(
		hit: Pick<HybridHit, "notePath">,
		pane: "split" | "tab" = "split",
	): Promise<void> {
		const target = normalizePath(hit.notePath).normalize("NFC");
		this.suppressAutoRefreshPath = target;
		if (this.suppressTimer !== null) {
			window.clearTimeout(this.suppressTimer);
		}
		this.suppressTimer = window.setTimeout(() => {
			if (this.suppressAutoRefreshPath === target) {
				this.suppressAutoRefreshPath = null;
			}
			this.suppressTimer = null;
		}, 800);
		// 앞서 [노트 열기 →]로 띄운 칸이 남아 있으면 거기서 연다 — 누를 때마다 새로 쪼개면 원고 칸이 좁아진다.
		// 그 칸이 고정됐거나, 지금은 쓰고 있는 원고를 보여 주고 있으면 건드리지 않고 새로 쪼갠다.
		const reuse = pane === "split" ? this.reusableResultLeaf() : null;
		const file = this.app.vault.getAbstractFileByPath(hit.notePath);
		if (reuse && file instanceof TFile) {
			await reuse.openFile(file, { active: true });
			this.resultLeafPath = file.path;
			return;
		}
		await this.app.workspace.openLinkText(hit.notePath, "", pane);
		if (pane === "split") {
			// 새로 쪼갠 칸을 기억한다 — 정말 그 노트를 보여 주는 칸일 때만(다른 칸을 잘못 집지 않게).
			const leaf = this.app.workspace.getMostRecentLeaf();
			const shown =
				leaf?.view instanceof MarkdownView ? leaf.view.file?.path : null;
			const want = file instanceof TFile ? file.path : null;
			if (leaf && shown && shown === want) {
				this.resultLeaf = leaf;
				this.resultLeafPath = shown;
			} else {
				this.resultLeaf = null;
				this.resultLeafPath = null;
			}
		}
	}

	private reusableResultLeaf(): WorkspaceLeaf | null {
		const leaf = this.resultLeaf;
		if (!leaf) return null;
		let alive = false;
		this.app.workspace.iterateAllLeaves((l) => {
			if (l === leaf) alive = true;
		});
		const state = leaf.getViewState();
		const shown =
			leaf.view instanceof MarkdownView ? leaf.view.file?.path : null;
		// 그 칸에서 다른 노트로 넘어갔으면(원고를 열어 쓰는 중일 수 있다) 다시 쓰지 않는다.
		if (
			!alive ||
			state.pinned ||
			!shown ||
			shown !== this.resultLeafPath ||
			shown === this.currentTrackedPath
		) {
			this.resultLeaf = null;
			this.resultLeafPath = null;
			return null;
		}
		return leaf;
	}

	private getSourcePath(): string {
		return (
			this.currentTrackedPath ??
			this.app.workspace.getActiveFile()?.path ??
			""
		);
	}

	private buildWikilink(
		hit: Pick<HybridHit, "notePath" | "heading">,
		alias?: string,
		/** 링크가 들어갈 노트 — 링크 형식이 「상대 경로」일 때 기준이 된다. 모르면(드래그) 패널이 따라가던 노트. */
		intoPath?: string,
	): string {
		const file = this.app.vault.getAbstractFileByPath(hit.notePath);
		const sourcePath = intoPath ?? this.getSourcePath();
		if (file instanceof TFile) {
			return this.app.fileManager.generateMarkdownLink(
				file,
				sourcePath,
				hit.heading ? `#${hit.heading}` : "",
				alias,
			);
		}
		const name =
			hit.notePath.replace(/\.md$/, "").split("/").pop() ??
			hit.notePath;
		const tail = alias ? `|${alias}` : "";
		return hit.heading
			? `[[${name}#${hit.heading}${tail}]]`
			: `[[${name}${tail}]]`;
	}

	/** 매칭 청크를 제목 줄 링크(제목 › 헤딩)가 달린 인용 콜아웃으로. */
	private buildCalloutBlock(hit: HybridHit): string {
		const link = this.buildWikilink(
			hit,
			calloutAlias(hit.noteTitle, hit.heading),
		);
		// 색인용 [태그: …] 접두는 빼고, 나머지 마크다운은 원문 그대로 넣는다.
		return buildCallout(link, stripTagPrefix(hit.fullText));
	}

	/**
	 * 패널(결과 카드 · 팝업 보기 · 채팅 근거)의 [링크 삽입] — 지도의 [노트에 넣기]와 같은 규칙으로 넣는다.
	 * · 넣을 노트 = 지금 편집 중인 노트, 없으면 패널이 따라가던(검색한) 노트. 그 노트가 닫혀 있으면 넣지 않는다
	 *   (예전에는 열려 있는 아무 노트에나 넣어, 읽으려고 띄운 옛 설교가 조용히 바뀌었다).
	 * · 자리 = 커서. 글을 선택해 두었으면 그 끝(선택한 글은 그대로), 커서가 속성 칸 안이거나 한 번도 누르지
	 *   않은 노트면 노트 맨 끝.
	 * · 넣을 노트가 다른 탭 뒤에 가려져 있으면 그 노트를 앞으로 가져와 자리를 보여 주고 띠로 묻는다.
	 *   보이는 노트면 바로 넣고 「어느 노트 몇째 줄」에 넣었는지 알린다.
	 */
	private insertLink(hit: HybridHit, altKey = false): void {
		const view = this.findMapInsertView();
		if (!view?.file) {
			new Notice(
				"A4P Sermon Desk: 링크를 넣을 노트가 열려 있지 않습니다 — 넣을 노트를 열어 넣을 곳을 누른 뒤 다시 눌러 주세요",
			);
			return;
		}
		// 「답변 크게 보기」 창이 떠 있으면 닫는다 — 그 위의 근거 팝업에서 넣을 때, 남은 창이 넣은 자리와
		// 확인 띠를 가린다.
		this.answerPopup?.close();
		const mode = effectiveInsertMode(this.host.settings.insertMode, altKey);
		const intoPath = view.file.path;
		const req: InsertRequest = {
			notePath: hit.notePath,
			heading: hit.heading,
			calloutAlias: calloutAlias(hit.noteTitle, hit.heading),
			quote: async () => stripTagPrefix(hit.fullText),
			preferred: mode,
			calloutHint: "검색에 걸린 문단을 인용 상자로 넣습니다(위에 노트 링크)",
		};
		if (view.contentEl.offsetParent === null) {
			this.confirmInsert(view, req);
			return;
		}
		const { editor } = view;
		const selected = editor.somethingSelected();
		const place = pickInsertPlace(
			editor,
			editor.getCursor("from"),
			editor.getCursor("to"),
		);
		const lineNo = this.insertAt(
			editor,
			place,
			mode,
			this.buildWikilink(
				hit,
				mode === "callout" ? req.calloutAlias : undefined,
				intoPath,
			),
			stripTagPrefix(hit.fullText),
		);
		editor.scrollIntoView({ from: place.pos, to: place.pos }, true);
		const what = mode === "link" ? "링크를" : "콜아웃을";
		const where = place.atEnd
			? `맨 끝(${lineNo}번째 줄)`
			: `${lineNo}번째 줄`;
		new Notice(
			`A4P Sermon Desk: ‘${view.file.basename}’ ${where}에 ${what} 넣었습니다${selected ? " (선택한 글은 그대로)" : ""}`,
		);
	}

	/**
	 * 정해진 자리에 링크 또는 콜아웃을 넣고 커서를 넣은 글 뒤로 옮긴다(이어서 넣으면 그 뒤에 붙는다).
	 * 콜아웃은 블록이라 자기 줄에서 시작하고, 뒤 글이 인용에 흡수(lazy continuation)되지 않게 줄을 끊는다.
	 * @returns 넣은 글이 시작하는 줄(1부터).
	 */
	private insertAt(
		editor: Editor,
		place: InsertPlace,
		mode: InsertMode,
		link: string,
		quote: string,
	): number {
		let text = place.prefix + link;
		let lineNo = place.lineNo;
		if (mode === "callout") {
			const line = editor.getLine(place.pos.line);
			const lead = line.slice(0, place.pos.ch).trim() ? "\n" : "";
			const trail = line.slice(place.pos.ch).trim() ? "\n" : "";
			text = lead + buildCallout(link, quote) + trail;
			lineNo = place.pos.line + 1 + (lead ? 1 : 0);
		}
		editor.replaceRange(text, place.pos);
		const lines = text.split("\n");
		const last = lines[lines.length - 1];
		editor.setCursor({
			line: place.pos.line + lines.length - 1,
			ch: lines.length === 1 ? place.pos.ch + last.length : last.length,
		});
		return lineNo;
	}

	/**
	 * 링크를 넣을 편집 화면 — 지금 편집 중인 노트, 없으면 패널이 따라가던 노트.
	 * 그 노트가 닫혀 있으면 null(열려 있는 아무 노트에나 넣지 않는다).
	 */
	private findMapInsertView(): MarkdownView | null {
		const active = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (active?.file) return active;
		const tracked = this.currentTrackedPath;
		if (!tracked) return null;
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			if (
				leaf.view instanceof MarkdownView &&
				leaf.view.file?.path === tracked
			) {
				return leaf.view;
			}
		}
		return null;
	}

	/** 지도 위쪽 「링크가 들어갈 곳」 표시용 — 넣을 노트가 없으면 null. */
	private mapInsertTarget(view: MarkdownView | null): MapInsertTarget | null {
		if (!view?.file) return null;
		const { editor } = view;
		const place = pickInsertPlace(
			editor,
			editor.getCursor("from"),
			editor.getCursor("to"),
		);
		return {
			noteName: view.file.basename,
			place: place.label,
			reading: view.getMode() === "preview",
		};
	}

	/**
	 * 지도의 [노트에 넣기] — 지도가 닫힌 뒤, 넣을 노트를 앞으로 가져와 자리를 보여 주고
	 * 작은 띠로 「여기에 넣을까요?」(링크 | 콜아웃)를 물은 다음 넣는다. 끝나면 띠에서 지도로 돌아갈 수 있다.
	 */
	private confirmInsertFromMap(
		view: MarkdownView | null,
		spec: MapNodeSpec,
		reopen: () => void,
	): void {
		if (!view?.file) {
			new Notice("A4P Sermon Desk: 링크를 넣을 노트가 열려 있지 않습니다");
			return;
		}
		this.confirmInsert(view, {
			notePath: spec.path,
			heading: null,
			quote: () => this.mapQuoteText(spec),
			preferred: this.host.settings.insertMode,
			back: { label: "지도로 돌아가기", run: reopen },
		});
	}

	/** 넣을 노트를 앞으로 가져와 자리를 보여 주고, 작은 띠로 「여기에 넣을까요?」(링크 | 콜아웃)를 물은 다음 넣는다. */
	private confirmInsert(view: MarkdownView, req: InsertRequest): void {
		const notePath = req.notePath;
		if (!view.file) return;
		this.insertBar?.dismiss();
		const targetPath = view.file.path;
		const { editor } = view;
		const placeNow = (moved: boolean): InsertPlace =>
			pickInsertPlace(
				editor,
				editor.getCursor("from"),
				editor.getCursor("to"),
				moved,
			);
		this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
		// 커서·선택은 건드리지 않고 화면만 그 자리로 옮긴다.
		const first = placeNow(false).pos;
		editor.scrollIntoView({ from: first, to: first }, true);
		const name =
			notePath.replace(/\.md$/, "").split("/").pop() ?? notePath;
		const bar = new InsertConfirmBar({
			view,
			linkName: name,
			getPlace: placeNow,
			preferred: req.preferred,
			calloutHint: req.calloutHint,
			insert: async (place, mode) => {
				const link = this.buildWikilink(
					{ notePath, heading: req.heading },
					mode === "callout" ? req.calloutAlias : undefined,
					targetPath,
				);
				const quote = mode === "callout" ? await req.quote() : "";
				// 띠가 떠 있는 동안 그 칸에서 다른 노트를 열었으면 넣지 않는다.
				if (view.file?.path !== targetPath) {
					new Notice("A4P Sermon Desk: 넣을 노트가 바뀌어 넣지 않았습니다");
					return null;
				}
				return this.insertAt(editor, place, mode, link, quote);
			},
			back: req.back,
			onDismiss: () => {
				if (this.insertBar === bar) this.insertBar = null;
			},
		});
		this.insertBar = bar;
	}

	/** 콜아웃에 인용할 글 — 지도 카드가 미리보기로 보여 준 근거 문단(검색에 걸린 청크, 없으면 근거가 가장 많이 든 문단). */
	private async mapQuoteText(spec: MapNodeSpec): Promise<string> {
		if (spec.peekText) return stripTagPrefix(spec.peekText);
		const file = this.app.vault.getAbstractFileByPath(spec.path);
		if (!(file instanceof TFile)) return "";
		try {
			return pickPreviewBlock(
				await this.app.vault.cachedRead(file),
				spec.terms,
				Infinity,
			);
		} catch {
			return "";
		}
	}

	private handleDragLink(e: DragEvent, hit: HybridHit): void {
		if (!e.dataTransfer) return;
		const mode = effectiveInsertMode(this.host.settings.insertMode, e.altKey);
		// 드롭 위치를 dragstart 시점엔 모르므로 콜아웃은 앞뒤 개행으로 자기완결:
		// 앞 \n = 문단 중간에 떨어져도 자기 줄에서 시작, 뒤 \n = 다음 문단 흡수 방지.
		const payload =
			mode === "link"
				? this.buildWikilink(hit)
				: `\n${this.buildCalloutBlock(hit)}\n`;
		e.dataTransfer.setData("text/plain", payload);
		e.dataTransfer.effectAllowed = "copy";
	}
}
