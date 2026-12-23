// 이어진 노트 지도: 결과 노트와 관계로 이어진 노트를 두 칸으로 펼쳐 타고 들어가며 조망한다.
// 형태는 Zotero 브릿지의 참고문헌·피인용 드릴다운과 같다 —
//   왼쪽 = 맥락(기준 노트가 든 목록, 기준 노트는 강조), 오른쪽 = 그 노트와 이어진 노트.
//   오른쪽 카드의 [이어진 노트]를 누르면 오른쪽이 왼쪽으로 밀리고 새 목록이 열린다.
//   경로 칩 · ← 뒤로 · Esc · ⌘[ · 마우스 뒤로 버튼으로 돌아온다.
// 카드를 누르면 근거 문단만 살짝(미리보기), 한 번 더 누르면 노트 전체, 또 누르면 접힌다(칸마다 하나만 펼침).
// 스택 판단은 related-map.ts(순수 모듈)에 있다.

import {
	App,
	Component,
	MarkdownRenderer,
	Modal,
	TFile,
	setIcon,
} from "obsidian";
import { pickAnchor } from "../anchor";
import {
	fragmentOutline,
	linkBasename,
	pickPreviewBlock,
	type RelatedGroup,
	type RelatedKind,
} from "../related";
import {
	drillBase,
	frameCount,
	popTo,
	pushFrame,
	relatedFrame,
	rootFrame,
	visiblePanes,
	type MapFrame,
	type MapNodeSpec,
} from "../related-map";
import {
	DEFAULT_RESULT_FONT_SCALE,
	RESULT_FONT_SCALES,
	type ResultFontScale,
} from "../settings";
import { folderLabel, formatVerse, parseNoteName } from "../related-label";
import { collectBlocks, highlightRendered } from "./highlight-dom";

/** [링크 삽입]이 들어갈 곳 — 지도 창이 화면을 덮고 있어 글로 보여 준다. */
export interface MapInsertTarget {
	noteName: string;
	/** 자리 설명(「23번째 줄 · 「…」 뒤」 · 「노트 맨 끝」). */
	place: string;
	/** 읽기 화면인가(넣은 자리가 편집 커서로 보이지 않는다). */
	reading: boolean;
}

export interface RelatedMapHost {
	app: App;
	getRelated(notePath: string): RelatedGroup[];
	openNote(notePath: string, pane: "split" | "tab"): void;
	/** 지금 링크가 들어갈 곳. 넣을 노트가 열려 있지 않으면 null. */
	getInsertTarget(): MapInsertTarget | null;
	/**
	 * 지도가 닫힌 뒤 불린다 — 넣을 노트에서 자리를 보여 주고, 링크로 넣을지 콜아웃으로 넣을지 물은 뒤 넣는다.
	 * spec: 콜아웃에 인용할 근거 문단을 고르는 데 쓴다. reopen: 지도로 돌아가기.
	 */
	insertLink(spec: MapNodeSpec, reopen: () => void): void;
	/** 지도 창 글자 크기(%) — 바꾸면 설정에 저장된다. */
	getFontScale(): ResultFontScale;
	setFontScale(scale: ResultFontScale): void;
}

const KIND_LABEL: Record<RelatedKind, string> = {
	source: "링크한 노트",
	verse: "같은 구절",
	topic: "같은 주제",
};

const KIND_ICON: Record<RelatedKind, string> = {
	source: "link",
	verse: "book-open",
	topic: "tags",
};

const KIND_HINT: Record<RelatedKind, string> = {
	source: "기준 노트를 링크한 노트 — 설교조각이면 원래 설교",
	verse: "기준 노트와 같은 성경 구절을 다룬 노트",
	topic: "기준 노트와 어휘 사전 키워드·태그를 함께 가진 노트",
};

type NodeState = "closed" | "peek" | "full";

/** 한눈 요약에서 가지마다 보여 줄 노트 수. */
const OVERVIEW_LEAVES = 4;

interface NodeView {
	spec: MapNodeSpec;
	state: NodeState;
	el: HTMLElement;
	chevEl: HTMLElement;
	bodyEl: HTMLElement;
	/** 비동기 렌더 경합 방지 — 상태가 바뀔 때마다 올린다. */
	seq: number;
}

interface PaneView {
	frame: MapFrame;
	el: HTMLElement;
	nodes: NodeView[];
	/** 관계 종류별 상자 — 한눈 요약에서 누르면 이리로 스크롤한다. */
	sectionEls: Map<RelatedKind, HTMLElement>;
	entered: boolean;
}

export class RelatedMapModal extends Modal {
	private host: RelatedMapHost;
	private center: MapNodeSpec;
	private focusPath: string | null;
	private stack: MapFrame[] = [];
	/** 프레임 id → 칸 DOM. 좌우로 옮겨도 펼침·스크롤 상태가 남도록 한 번만 만든다. */
	private panes = new Map<number, PaneView>();
	private nextId = 1;
	private crumbEl: HTMLElement | null = null;
	private fontEl: HTMLElement | null = null;
	private panesEl: HTMLElement | null = null;
	private targetEl: HTMLElement | null = null;
	/** 링크를 넣으러 나갔다 돌아올 때 다시 펼칠 노트. */
	private returnPath: string | null = null;
	private scopeReady = false;
	private closed = false;
	private renderComponent = new Component();
	/** 한눈에 보기의 잎(노트 경로 → 단추들) — 오른쪽에서 펼친 노트를 표시한다. */
	private overviewLeaves = new Map<string, HTMLElement[]>();
	/** 「+N개 더」 안에 접혀 있는 노트 경로 → 그 가지를 펴는 함수. */
	private overviewExpand = new Map<string, () => void>();

	/** 왼쪽 칸(뿌리)의 이름표 — 검색 결과에서 열면 「검색 결과 노트」, 열려 있는 노트에서 열면 「지금 노트」. */
	private rootLabel: string;

	constructor(
		host: RelatedMapHost,
		center: MapNodeSpec,
		focusPath: string | null = null,
		rootLabel = "검색 결과 노트",
	) {
		super(host.app);
		this.host = host;
		this.center = center;
		this.focusPath = focusPath;
		this.rootLabel = rootLabel;
	}

	onOpen(): void {
		// 링크를 넣으러 닫았다가 같은 창을 다시 열 수 있다 — 타고 들어간 자리(stack)는 그대로 둔다.
		this.closed = false;
		this.renderComponent.load();
		this.modalEl.addClass("wr-popup", "wr-map");
		if (!this.scopeReady) this.registerKeys();
		window.addEventListener("mousedown", this.onMouseNav, { capture: true });
		window.addEventListener("mouseup", this.onMouseNav, { capture: true });

		const { contentEl } = this;
		contentEl.empty();
		const header = contentEl.createDiv({ cls: "wr-popup-header" });
		const titleRow = header.createDiv({ cls: "wr-map-title-row" });
		titleRow.createDiv({ cls: "wr-popup-title", text: "이어진 노트 지도" });
		this.fontEl = titleRow.createDiv({ cls: "wr-map-font" });
		header.createDiv({
			cls: "wr-popup-path",
			text: "카드를 누르면 근거 문단, 한 번 더 누르면 전체 · 카드 오른쪽 단추로 그 노트를 기준 삼아 타고 들어갑니다",
		});
		this.targetEl = header.createDiv({ cls: "wr-map-target" });
		this.crumbEl = contentEl.createDiv({ cls: "wr-map-crumbs" });
		this.panesEl = contentEl.createDiv({ cls: "wr-map-panes" });
		this.renderFontControl();
		this.renderInsertTarget();

		if (this.stack.length > 0) {
			this.render();
			const { left, right } = visiblePanes(this.stack);
			for (const frame of [right, left]) {
				const pane = frame ? this.panes.get(frame.id) : undefined;
				const node = pane?.nodes.find((n) => n.spec.path === this.returnPath);
				if (pane && node) {
					this.setState(pane, node, "peek");
					break;
				}
			}
			return;
		}

		this.stack = [rootFrame(this.nextId++, this.center)];
		pushFrame(
			this.stack,
			relatedFrame(
				this.nextId++,
				this.center.path,
				this.host.getRelated(this.center.path),
			),
		);
		this.render();

		// 기준 노트는 검색에 걸린 문단을 펼쳐 두고, 눌러서 들어온 노트는 근거 문단을 펼친다.
		const rootPane = this.panes.get(this.stack[0].id);
		if (rootPane?.nodes[0]) this.setState(rootPane, rootPane.nodes[0], "peek");
		const top = this.panes.get(this.stack[this.stack.length - 1].id);
		const focus = top?.nodes.find((n) => n.spec.path === this.focusPath);
		if (top && focus) this.setState(top, focus, "peek");
	}

	/** Esc · ⌘[ — 창을 다시 열어도 한 번만 등록한다. */
	private registerKeys(): void {
		this.scopeReady = true;
		// Esc 사다리 — 타고 들어간 중이면 한 칸 뒤로, 처음 화면에서만 닫기.
		// 옵시디언은 같은 키에 먼저 등록된 처리기를 쓰고 Modal 기본(Esc = 닫기)이 먼저라,
		// 우리 것을 맨 앞으로 옮긴다(내부 목록을 못 찾으면 기본 동작 그대로 = 닫기).
		const escHandler = this.scope.register([], "Escape", (evt) => {
			evt.preventDefault();
			this.goBack();
			return false;
		});
		const keys = (this.scope as unknown as { keys?: unknown[] }).keys;
		if (Array.isArray(keys) && keys.remove) {
			keys.remove(escHandler);
			keys.unshift(escHandler);
		}
		this.scope.register(["Mod"], "[", (evt) => {
			if (this.stack.length <= 2) return;
			evt.preventDefault();
			this.goBack();
			return false;
		});
	}

	onClose(): void {
		this.closed = true;
		window.removeEventListener("mousedown", this.onMouseNav, {
			capture: true,
		});
		window.removeEventListener("mouseup", this.onMouseNav, { capture: true });
		this.renderComponent.unload();
		this.panes.clear();
		this.contentEl.empty();
	}

	/** 마우스 뒤로 버튼 → 한 칸 뒤로(옵시디언 전역 내비가 가로채지 않게 캡처 단계에서). */
	private onMouseNav = (evt: MouseEvent): void => {
		if (evt.button !== 3 && evt.button !== 4) return;
		if (this.stack.length <= 2) return;
		evt.preventDefault();
		evt.stopPropagation();
		if (evt.type === "mouseup" && evt.button === 3) this.goBack();
	};

	/** 머리말의 「링크가 들어갈 곳」 — 누르기 전에 어느 노트 어디인지 미리 알려 준다. */
	private renderInsertTarget(): void {
		const el = this.targetEl;
		if (!el) return;
		el.empty();
		const target = this.host.getInsertTarget();
		el.toggleClass("is-none", target === null);
		const icon = el.createSpan({ cls: "wr-map-target-icon" });
		setIcon(icon, target ? "text-cursor-input" : "circle-slash");
		if (!target) {
			el.createSpan({
				text: "[노트에 넣기]를 쓸 노트가 열려 있지 않습니다 — 넣을 노트를 편집 화면에 연 뒤 지도를 다시 열어 주세요",
			});
			return;
		}
		el.createSpan({ cls: "wr-map-target-label", text: "[노트에 넣기]가 들어갈 곳" });
		el.createSpan({ cls: "wr-map-target-note", text: target.noteName });
		el.createSpan({
			cls: "wr-map-target-place",
			text: target.reading ? `${target.place} (읽기 화면)` : target.place,
		});
	}

	/** 글자 − 100% + — 칸 안의 내용만 확대·축소(가운데 숫자를 누르면 100%). */
	private renderFontControl(): void {
		const el = this.fontEl;
		if (!el) return;
		const scale = this.host.getFontScale();
		this.panesEl?.style.setProperty("--wr-map-zoom", String(scale / 100));
		el.empty();
		el.createSpan({ cls: "wr-map-font-label", text: "글자" });
		const idx = RESULT_FONT_SCALES.indexOf(scale);
		const step = (dir: -1 | 1): void => {
			const now = RESULT_FONT_SCALES.indexOf(this.host.getFontScale());
			const next = RESULT_FONT_SCALES[now + dir];
			if (next === undefined) return;
			this.host.setFontScale(next);
			this.renderFontControl();
		};
		const smaller = el.createEl("button", { cls: "wr-map-font-btn" });
		setIcon(smaller, "minus");
		smaller.setAttr("title", "글자 작게");
		smaller.disabled = idx <= 0;
		smaller.addEventListener("click", () => step(-1));
		const value = el.createEl("button", {
			cls: "wr-map-font-btn wr-map-font-value",
			text: `${scale}%`,
		});
		value.setAttr("title", "누르면 기본 크기(100%)로 돌아갑니다");
		value.addEventListener("click", () => {
			this.host.setFontScale(DEFAULT_RESULT_FONT_SCALE);
			this.renderFontControl();
		});
		const larger = el.createEl("button", { cls: "wr-map-font-btn" });
		setIcon(larger, "plus");
		larger.setAttr("title", "글자 크게");
		larger.disabled = idx >= RESULT_FONT_SCALES.length - 1;
		larger.addEventListener("click", () => step(1));
	}

	// ── 스택 → 화면 ──────────────────────────────────────────────

	private render(): void {
		const el = this.panesEl;
		if (!el) return;
		const { left, right } = visiblePanes(this.stack);
		const shown = [left, right].filter((f): f is MapFrame => f !== null);
		for (const [id, pane] of this.panes) {
			if (!shown.some((f) => f.id === id)) pane.el.detach();
		}
		for (const frame of shown) {
			const pane = this.panes.get(frame.id) ?? this.buildPane(frame);
			const scrollTop = pane.el.scrollTop;
			el.appendChild(pane.el);
			pane.el.removeClasses(["is-left", "is-right", "is-entering"]);
			pane.el.addClass(frame === left ? "is-left" : "is-right");
			// 노드를 옮기면 스크롤이 0으로 돌아간다 — 보던 자리를 되돌린다.
			if (scrollTop) pane.el.scrollTop = scrollTop;
			// 새로 열린 오른쪽 칸만 뻗어 나온다.
			if (frame === right && !pane.entered) pane.el.addClass("is-entering");
			pane.entered = true;
		}
		this.markOrigin();
		this.renderCrumbs();
	}

	/** 왼쪽 칸에서 지금 기준인 노트를 강조한다(오른쪽 목록이 어디서 뻗었는지). */
	private markOrigin(): void {
		const { left, right } = visiblePanes(this.stack);
		for (const pane of this.panes.values()) {
			for (const n of pane.nodes) {
				const on =
					pane.frame === left && n.spec.path === right?.originPath;
				n.el.toggleClass("is-origin", on);
				if (on) n.el.scrollIntoView({ block: "nearest" });
			}
		}
	}

	private renderCrumbs(): void {
		const el = this.crumbEl;
		if (!el) return;
		el.empty();
		const back = el.createEl("button", { cls: "wr-map-back", text: "← 뒤로" });
		back.setAttr("title", "이전 목록 (Esc / ⌘[)");
		back.disabled = this.stack.length <= 2;
		back.addEventListener("click", () => this.goBack());
		this.stack.forEach((frame, i) => {
			if (frame.originPath === null) return;
			if (i > 1) el.createSpan({ cls: "wr-map-crumb-sep", text: "›" });
			const chip = el.createEl("button", {
				cls: "wr-map-crumb",
				text: parseNoteName(linkBasename(frame.originPath)).title,
			});
			chip.setAttr("title", frame.originPath);
			if (i === this.stack.length - 1) {
				chip.addClass("is-current");
				chip.setAttr("aria-current", "page");
				return;
			}
			chip.addEventListener("click", () => {
				this.dispose(popTo(this.stack, i + 1));
				this.render();
			});
		});
	}

	private goBack(): void {
		if (this.stack.length <= 2) {
			this.close();
			return;
		}
		this.dispose(popTo(this.stack, this.stack.length - 1));
		this.render();
	}

	/** spec 노트를 기준으로 타고 들어간다. 왼쪽 칸에서 누르면 오른쪽을 갈아 끼운다. */
	private drill(spec: MapNodeSpec, fromFrame: MapFrame): void {
		const top = this.stack[this.stack.length - 1];
		if (top !== fromFrame && top.originPath === spec.path) return;
		this.dispose(popTo(this.stack, drillBase(this.stack, fromFrame)));
		this.dispose(
			pushFrame(
				this.stack,
				relatedFrame(
					this.nextId++,
					spec.path,
					this.host.getRelated(spec.path),
				),
			),
		);
		this.render();
	}

	private dispose(frames: MapFrame[]): void {
		for (const f of frames) {
			const pane = this.panes.get(f.id);
			if (!pane) continue;
			for (const n of pane.nodes) n.seq += 1;
			pane.el.remove();
			this.panes.delete(f.id);
		}
	}

	// ── 칸 ──────────────────────────────────────────────────────

	private buildPane(frame: MapFrame): PaneView {
		const el = createDiv({ cls: "wr-map-pane" });
		const pane: PaneView = {
			frame,
			el,
			nodes: [],
			sectionEls: new Map(),
			entered: false,
		};
		this.panes.set(frame.id, pane);

		if (frame.originPath === null) {
			el.createDiv({ cls: "wr-map-caption", text: this.rootLabel });
		} else {
			const strip = el.createDiv({ cls: "wr-map-strip" });
			const badge = strip.createSpan({ cls: "wr-map-badge" });
			setIcon(badge, "pin");
			badge.createSpan({ text: "기준 노트" });
			strip.createDiv({
				cls: "wr-map-origin-title",
				text: parseNoteName(linkBasename(frame.originPath)).title,
			});
			strip.createDiv({
				cls: "wr-map-sentence",
				text: `이 노트와 이어진 노트 ${frameCount(frame)}개`,
			});
		}

		if (frameCount(frame) === 0) {
			el.createDiv({
				cls: "wr-map-empty",
				text: "이어진 노트가 없습니다 — 이 노트를 링크한 노트도, 같은 구절·주제를 가진 노트도 찾지 못했습니다.",
			});
			return pane;
		}
		for (const section of frame.sections) {
			// 관계 종류마다 상자 하나 — 머리(아이콘·이름·개수) + 노트 목록.
			let box = el;
			if (section.kind !== null) {
				box = el.createDiv({
					cls: `wr-map-section wr-map-section-${section.kind}`,
				});
				pane.sectionEls.set(section.kind, box);
				const label = box.createDiv({ cls: "wr-map-kind" });
				setIcon(label.createSpan({ cls: "wr-map-kind-icon" }), KIND_ICON[section.kind]);
				label.createSpan({ text: KIND_LABEL[section.kind] });
				label.createSpan({
					cls: "wr-map-count",
					text: String(section.items.length),
				});
				label.setAttr("title", KIND_HINT[section.kind]);
			}
			const list = box.createDiv({ cls: "wr-map-list" });
			for (const spec of section.items) {
				this.addNode(pane, list, spec, section.kind);
			}
		}
		if (frame.originPath === null) this.buildOverview(el);
		return pane;
	}

	/**
	 * 한눈 요약 — 기준 노트에서 관계 종류별 가지가 뻗고, 가지마다 노트 몇 개가 달린 작은 지도.
	 * 가지를 누르면 오른쪽의 그 상자로, 노트를 누르면 그 노트의 근거 문단을 펼친다.
	 * 뿌리 칸에만 그린다(뿌리 칸이 보이는 동안 오른쪽은 늘 기준 노트의 목록이다).
	 */
	private buildOverview(parent: HTMLElement): void {
		const related = this.stack[1];
		if (!related || frameCount(related) === 0) return;
		this.overviewLeaves.clear();
		this.overviewExpand.clear();
		const wrap = parent.createDiv({ cls: "wr-map-tree" });
		wrap.createDiv({ cls: "wr-map-tree-title", text: "한눈에 보기" });
		const rightPane = (): PaneView | undefined => this.panes.get(related.id);
		for (const section of related.sections) {
			const kind = section.kind;
			if (kind === null) continue;
			const branch = wrap.createDiv({
				cls: `wr-map-tree-branch wr-map-section-${kind}`,
			});
			const head = branch.createEl("button", { cls: "wr-map-tree-kind" });
			setIcon(head.createSpan({ cls: "wr-map-kind-icon" }), KIND_ICON[kind]);
			head.createSpan({ text: KIND_LABEL[kind] });
			head.createSpan({
				cls: "wr-map-count",
				text: String(section.items.length),
			});
			head.setAttr("title", "눌러서 오른쪽의 이 묶음으로 이동");
			head.addEventListener("click", () => {
				rightPane()?.sectionEls.get(kind)?.scrollIntoView({ block: "start" });
			});
			const addLeaf = (spec: MapNodeSpec, before: HTMLElement | null): void => {
				const leaf = branch.createEl("button", {
					cls: "wr-map-tree-leaf",
					text: parseNoteName(linkBasename(spec.path)).title,
				});
				if (before) branch.insertBefore(leaf, before);
				this.overviewLeaves.set(spec.path, [
					...(this.overviewLeaves.get(spec.path) ?? []),
					leaf,
				]);
				leaf.setAttr("title", "눌러서 오른쪽에서 근거 문단 펼치기");
				leaf.addEventListener("click", () => {
					const pane = rightPane();
					const node = pane?.nodes.find((n) => n.spec.path === spec.path);
					if (pane && node) this.setState(pane, node, "peek");
				});
			};
			const shown = section.items.slice(0, OVERVIEW_LEAVES);
			for (const spec of shown) addLeaf(spec, null);
			const rest = section.items.slice(shown.length);
			if (rest.length > 0) {
				// 누르면 나머지를 그 자리에 모두 편다(한 번 펴면 그대로 둔다).
				const more = branch.createEl("button", {
					cls: "wr-map-tree-rest",
					text: `+${rest.length}개 더`,
				});
				more.setAttr("title", "눌러서 나머지도 모두 보기");
				const expand = (): void => {
					if (!more.isConnected) return;
					for (const spec of rest) {
						this.overviewExpand.delete(spec.path);
						addLeaf(spec, more);
					}
					more.remove();
					this.syncOverview();
				};
				for (const spec of rest) this.overviewExpand.set(spec.path, expand);
				more.addEventListener("click", expand);
			}
		}
	}

	/**
	 * 한눈에 보기에서 「지금 오른쪽에 펼쳐진 노트」를 표시한다 — 잎을 눌렀을 때도, 오른쪽 카드를 직접
	 * 눌러 펼쳤을 때도. 접으면 꺼지고, 「+N개 더」 안에 있던 노트면 그 가지를 펴서 보이게 한다.
	 */
	private syncOverview(): void {
		const related = this.stack[1];
		const pane = related ? this.panes.get(related.id) : undefined;
		const open =
			pane?.nodes.find((n) => n.state !== "closed")?.spec.path ?? null;
		if (open && !this.overviewLeaves.has(open)) {
			this.overviewExpand.get(open)?.();
		}
		for (const [path, leaves] of this.overviewLeaves) {
			for (const leaf of leaves) leaf.toggleClass("is-active", path === open);
		}
	}

	private addNode(
		pane: PaneView,
		parent: HTMLElement,
		spec: MapNodeSpec,
		kind: RelatedKind | null,
	): void {
		const el = parent.createDiv({ cls: "wr-map-node" });
		const row = el.createDiv({ cls: "wr-map-row" });
		row.setAttr("role", "button");
		row.setAttr("tabindex", "0");
		row.setAttr("title", spec.path);
		const chevEl = row.createSpan({ cls: "wr-map-chev" });
		setIcon(chevEl, "chevron-right");
		const label = parseNoteName(linkBasename(spec.path));
		const main = row.createDiv({ cls: "wr-map-main" });
		main.createDiv({ cls: "wr-map-title", text: label.title });
		// 꼬리표 — 어디 있는 노트인지(폴더), 설교 원고면 날짜·구분·본문, 그리고 근거 칩.
		const meta = main.createDiv({ cls: "wr-map-meta" });
		const folder = folderLabel(spec.path);
		if (folder) meta.createSpan({ cls: "wr-map-folder", text: folder });
		const when = [label.date, label.kind].filter(Boolean).join(" · ");
		if (when) meta.createSpan({ cls: "wr-map-when", text: when });
		// 근거 칩에 같은 구절이 나오면 본문 꼬리표는 겹치므로 뺀다.
		const sharedVerses =
			kind === "verse" ? spec.shared.slice(0, 4).map(formatVerse) : [];
		if (label.passage && !sharedVerses.includes(label.passage)) {
			meta.createSpan({ cls: "wr-map-passage", text: label.passage });
		}
		if (spec.shared.length > 0 && kind !== null) {
			// 근거 칩 — 구절과 키워드는 모양을 달리한다.
			for (const k of spec.shared.slice(0, 4)) {
				meta.createSpan({
					cls: `wr-rel-chip wr-rel-chip-${kind}`,
					text: kind === "verse" ? formatVerse(k) : k,
				});
			}
			if (spec.shared.length > 4) {
				meta.createSpan({
					cls: "wr-rel-chip-more",
					text: `+${spec.shared.length - 4}`,
				});
			}
		}
		const drillBtn = row.createEl("button", { cls: "wr-map-drill" });
		setIcon(drillBtn, "git-fork");
		drillBtn.createSpan({ text: "이어진 노트" });
		drillBtn.setAttr(
			"title",
			"이 노트를 기준으로 이어진 노트를 오른쪽에 펼칩니다",
		);
		const bodyEl = el.createDiv({ cls: "wr-map-content wr-hidden" });
		const node: NodeView = {
			spec,
			state: "closed",
			el,
			chevEl,
			bodyEl,
			seq: 0,
		};
		pane.nodes.push(node);
		drillBtn.addEventListener("click", (e) => {
			e.stopPropagation();
			this.drill(spec, pane.frame);
		});
		const toggle = (): void => this.toggle(pane, node);
		row.addEventListener("click", toggle);
		row.addEventListener("keydown", (e) => {
			if (e.target !== row) return;
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				toggle();
			}
		});
	}

	/** 접힘 → 미리보기 → 전체 → 접힘. 같은 칸의 다른 노트는 접는다. */
	private toggle(pane: PaneView, node: NodeView): void {
		const next: NodeState =
			node.state === "closed"
				? "peek"
				: node.state === "peek"
					? "full"
					: "closed";
		this.setState(pane, node, next);
	}

	private setState(pane: PaneView, node: NodeView, state: NodeState): void {
		if (state !== "closed") {
			for (const other of pane.nodes) {
				if (other !== node && other.state !== "closed") {
					this.setState(pane, other, "closed");
				}
			}
		}
		node.state = state;
		node.seq += 1;
		node.el.toggleClass("is-peek", state === "peek");
		node.el.toggleClass("is-full", state === "full");
		node.chevEl.empty();
		setIcon(node.chevEl, state === "closed" ? "chevron-right" : "chevron-down");
		node.bodyEl.empty();
		node.bodyEl.toggleClass("wr-hidden", state === "closed");
		this.syncOverview();
		if (state === "closed") return;

		// 얇은 도구 줄 — 왼쪽은 다음 단계(전체 보기·접기), 오른쪽은 작은 단추. 본문이 바로 보이게.
		const bar = node.bodyEl.createDiv({ cls: "wr-map-bar" });
		const nextBtn = bar.createEl("button", {
			cls: "wr-map-next",
			text: state === "peek" ? "전체 보기" : "접기",
		});
		nextBtn.addEventListener("click", () => this.toggle(pane, node));
		const tools = bar.createDiv({ cls: "wr-map-tools" });
		const openBtn = tools.createEl("button", { text: "노트 열기" });
		openBtn.addEventListener("click", () => {
			this.close();
			this.host.openNote(node.spec.path, "split");
		});
		const linkBtn = tools.createEl("button", { text: "노트에 넣기" });
		linkBtn.title =
			"지도를 닫고 넣을 노트에서 자리를 보여 준 뒤, 링크로 넣을지 콜아웃으로 넣을지 물어보고 넣습니다";
		if (this.host.getInsertTarget() === null) {
			linkBtn.disabled = true;
			linkBtn.title = "넣을 노트가 열려 있지 않습니다";
		}
		linkBtn.addEventListener("click", () => {
			const notePath = node.spec.path;
			this.returnPath = notePath;
			this.close();
			this.host.insertLink(node.spec, () => this.open());
		});

		const md = node.bodyEl.createDiv({ cls: "wr-map-md wr-md" });
		md.setText("불러오는 중…");
		void this.renderNode(node, md, node.seq);
	}

	private async renderNode(
		node: NodeView,
		md: HTMLElement,
		seq: number,
	): Promise<void> {
		const stale = (): boolean => this.closed || node.seq !== seq;
		const { spec } = node;
		const file = this.host.app.vault.getAbstractFileByPath(spec.path);
		if (!(file instanceof TFile)) {
			md.setText("노트를 찾을 수 없습니다.");
			return;
		}
		let content: string;
		try {
			content = await this.host.app.vault.cachedRead(file);
		} catch {
			md.setText("노트를 읽지 못했습니다.");
			return;
		}
		if (stale()) return;
		const text =
			node.state === "full"
				? content
				: (spec.peekText ??
					(spec.originName
						? fragmentOutline(content, spec.originName)
						: null) ??
					pickPreviewBlock(content, spec.terms));
		const temp = document.createElement("div");
		try {
			await MarkdownRenderer.render(
				this.host.app,
				text,
				temp,
				spec.path,
				this.renderComponent,
			);
		} catch {
			md.setText("본문을 표시하지 못했습니다.");
			return;
		}
		if (stale()) return;
		md.empty();
		while (temp.firstChild) md.appendChild(temp.firstChild);
		highlightRendered(md, spec.terms);

		window.setTimeout(() => {
			if (stale()) return;
			if (node.state === "peek") {
				node.el.scrollIntoView({ block: "nearest" });
				return;
			}
			// 전체: 근거가 든 문단으로 — 없으면 노트 머리.
			const blocks = collectBlocks(md);
			const pick = pickAnchor(blocks, {
				terms: spec.terms,
				chunkText: spec.peekText ?? "",
				heading: null,
			});
			if (pick && pick.reason === "terms") {
				blocks[pick.index].el.addClass("wr-popup-anchor");
				blocks[pick.index].el.scrollIntoView({ block: "center" });
			} else {
				node.el.scrollIntoView({ block: "start" });
			}
		}, 50);
	}
}
