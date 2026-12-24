// 지도에서 [링크 삽입]을 누른 뒤 — 지도는 닫히고, 넣을 노트의 그 자리 가까이에 뜨는 작은 확인 띠.
//   묻는 중 : 「여기에 ○○를 넣을까요?」 [링크로 넣기] [콜아웃으로 넣기] [취소]
//             — 본문의 다른 곳을 누르면 자리가 그리로 바뀐다. 강조 단추는 패널의 삽입 방식(링크|콜아웃)을 따른다.
//   끝난 뒤 : 「넣었습니다」(또는 「넣지 않았습니다」) [지도로 돌아가기] [닫기] — 잠깐 남았다 사라진다.
// 화면을 가리는 창이 아니라 띠라서, 넣을 자리와 둘레 글을 그대로 보며 정한다.
import { MarkdownView, setIcon, type EventRef } from "obsidian";
import type { InsertPlace } from "../insert-place";
import type { InsertMode } from "../settings";

export interface InsertConfirmOptions {
	view: MarkdownView;
	/** 넣을 링크의 노트 이름(물음에 보여 준다). */
	linkName: string;
	/** 패널에서 고른 삽입 방식 — 그 단추를 강조한다. */
	preferred: InsertMode;
	/** 지금 넣을 자리 — moved: 띠가 뜬 뒤 사용자가 본문을 눌러 커서를 옮겼는가. */
	getPlace(moved: boolean): InsertPlace;
	/** 그 자리에 링크 또는 콜아웃을 넣는다. 넣은 줄(1부터) — 못 넣었으면 null. */
	insert(place: InsertPlace, mode: InsertMode): Promise<number | null>;
	/** 끝난 뒤 돌아갈 곳(지도) — 없으면 [닫기]만 보인다(패널에서 넣을 때). */
	back?: { label: string; run(): void };
	/** 콜아웃 단추 설명 — 무엇을 인용 상자로 넣는지. */
	calloutHint?: string;
	/** 띠가 사라질 때(호스트가 참조를 지운다). */
	onDismiss(): void;
}

/** CodeMirror 화면 좌표 — 공개 API에 없어 있으면 쓰고, 없으면 띠를 화면 위쪽에 둔다. */
interface CmLike {
	coordsAtPos(pos: number): { left: number; top: number; bottom: number } | null;
	scrollDOM: HTMLElement;
}

/** 끝난 뒤 띠가 남아 있는 시간(ms). */
const DONE_LINGER_MS = 12000;
const GAP = 8;

export class InsertConfirmBar {
	private opts: InsertConfirmOptions;
	private el: HTMLElement;
	private markEl: HTMLElement;
	private cm: CmLike | null;
	private moved = false;
	private asking = true;
	private inserted = false;
	private timer: number | null = null;
	private gone = false;
	private leafRef: EventRef;
	/** 읽기 화면 — 커서가 보이지 않아 본문을 눌러 자리를 바꿀 수 없다. */
	private reading: boolean;

	constructor(opts: InsertConfirmOptions) {
		this.opts = opts;
		const { view } = opts;
		const cm = (view.editor as unknown as { cm?: CmLike }).cm;
		this.reading = view.getMode() !== "source";
		this.cm =
			!this.reading && cm && typeof cm.coordsAtPos === "function" ? cm : null;
		// 탭 칸 안에 넣으면 안 된다 — 칸이 fixed 좌표의 기준이 되어 띠가 칸 밖으로 밀리고,
		// 단추에 초점이 갈 때 칸이 옆으로 스크롤된다(개발 볼트 실측). 창의 body에 붙인다.
		const body = view.containerEl.ownerDocument.body;
		this.markEl = body.createDiv({ cls: "wr-insert-mark" });
		this.el = body.createDiv({ cls: "wr-insert-bar" });
		// 다른 탭으로 넘어가 넣을 노트가 안 보이면 띠를 거둔다(넣지 않음).
		this.leafRef = view.app.workspace.on("active-leaf-change", () => {
			if (view.contentEl.offsetParent === null) this.dismiss();
		});
		this.el.addEventListener("keydown", (e) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			if (this.asking) void this.finish(null);
			else this.dismiss();
		});
		this.el.addEventListener("mouseenter", () => this.stopTimer());
		this.el.addEventListener("mouseleave", () => {
			if (!this.asking) this.startTimer();
		});
		// 읽기 화면에서는 본문을 눌러도 (숨은) 편집 커서가 움직이지 않는다 — 누름을 「자리를 옮겼다」로
		// 읽으면 넣을 자리가 엉뚱한 곳(숨은 커서)으로 바뀌므로 듣지 않는다.
		if (!this.reading) {
			view.contentEl.addEventListener("mouseup", this.onCursorMove);
			view.contentEl.addEventListener("keyup", this.onCursorMove);
		}
		this.cm?.scrollDOM.addEventListener("scroll", this.reposition, {
			passive: true,
		});
		window.addEventListener("resize", this.reposition);
		view.register(() => this.dismiss());
		this.renderAsk();
		// 자리로 화면을 옮긴 직후라 좌표는 다음 그리기 때 잡는다.
		window.requestAnimationFrame(() => {
			this.reposition();
			this.el
				.querySelector<HTMLButtonElement>("button.mod-cta")
				?.focus({ preventScroll: true });
		});
	}

	dismiss(): void {
		if (this.gone) return;
		this.gone = true;
		this.stopTimer();
		const { view } = this.opts;
		view.contentEl.removeEventListener("mouseup", this.onCursorMove);
		view.contentEl.removeEventListener("keyup", this.onCursorMove);
		this.cm?.scrollDOM.removeEventListener("scroll", this.reposition);
		window.removeEventListener("resize", this.reposition);
		view.app.workspace.offref(this.leafRef);
		this.el.remove();
		this.markEl.remove();
		this.opts.onDismiss();
	}

	/** 본문을 누르거나 방향키로 커서를 옮기면 넣을 자리가 그리로 바뀐다. */
	private onCursorMove = (): void => {
		if (this.gone || !this.asking) return;
		this.moved = true;
		this.renderAsk();
		this.reposition();
	};

	private renderAsk(): void {
		const place = this.opts.getPlace(this.moved);
		const el = this.el;
		el.empty();
		el.removeClass("is-done");
		const icon = el.createSpan({ cls: "wr-insert-bar-icon" });
		setIcon(icon, "text-cursor-input");
		const text = el.createDiv({ cls: "wr-insert-bar-text" });
		const ask = text.createDiv({ cls: "wr-insert-bar-ask" });
		ask.appendText("여기에 ");
		ask.createSpan({ cls: "wr-insert-bar-name", text: this.opts.linkName });
		ask.appendText(" 넣을까요?");
		text.createDiv({ cls: "wr-insert-bar-place", text: place.label });
		text.createDiv({
			cls: "wr-insert-bar-hint",
			text: this.reading
				? "읽기 화면입니다 — 자리를 고르려면 [취소] 후 편집 화면에서 넣을 곳을 누르고 다시 넣으세요"
				: "본문의 다른 곳을 누르면 그 자리로 바뀝니다",
		});
		const btns = el.createDiv({ cls: "wr-insert-bar-btns" });
		const modes: InsertMode[] =
			this.opts.preferred === "callout" ? ["callout", "link"] : ["link", "callout"];
		for (const mode of modes) {
			const btn = btns.createEl("button", {
				cls: mode === this.opts.preferred ? "mod-cta" : "",
				text: mode === "link" ? "링크로 넣기" : "콜아웃으로 넣기",
			});
			btn.title =
				mode === "link"
					? "노트 이름 링크만 넣습니다"
					: (this.opts.calloutHint ??
						"지도에서 본 근거 문단을 인용 상자로 넣습니다(위에 노트 링크)");
			btn.addEventListener("click", () => void this.finish(mode));
		}
		const no = btns.createEl("button", { text: "취소" });
		no.addEventListener("click", () => void this.finish(null));
	}

	private async finish(mode: InsertMode | null): Promise<void> {
		if (this.gone || !this.asking) return;
		this.asking = false;
		let message = "넣지 않았습니다";
		if (mode) {
			const place = this.opts.getPlace(this.moved);
			const lineNo = await this.opts.insert(place, mode);
			if (this.gone) return;
			if (lineNo !== null) {
				this.inserted = true;
				const what = mode === "link" ? "링크를" : "콜아웃을";
				message = place.atEnd
					? `노트 맨 끝(${lineNo}번째 줄)에 ${what} 넣었습니다`
					: `${lineNo}번째 줄에 ${what} 넣었습니다`;
			}
		}
		const insert = this.inserted;
		const el = this.el;
		el.empty();
		el.toggleClass("is-done", insert);
		const icon = el.createSpan({ cls: "wr-insert-bar-icon" });
		setIcon(icon, insert ? "check" : "x");
		el.createDiv({ cls: "wr-insert-bar-text" }).createDiv({
			cls: "wr-insert-bar-ask",
			text: message,
		});
		const btns = el.createDiv({ cls: "wr-insert-bar-btns" });
		const backTo = this.opts.back;
		if (backTo) {
			const back = btns.createEl("button", { text: backTo.label });
			back.addEventListener("click", () => {
				this.dismiss();
				backTo.run();
			});
		}
		const close = btns.createEl("button", { text: "닫기" });
		close.addEventListener("click", () => this.dismiss());
		this.reposition();
		this.startTimer();
	}

	private startTimer(): void {
		this.stopTimer();
		this.timer = window.setTimeout(() => this.dismiss(), DONE_LINGER_MS);
	}

	private stopTimer(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = null;
	}

	/** 넣을 자리(끝난 뒤에는 넣은 링크 끝)에 표시를 세우고 띠를 그 줄 바로 아래(자리가 없으면 위)에 둔다. */
	private reposition = (): void => {
		if (this.gone) return;
		const { view } = this.opts;
		const box = view.contentEl.getBoundingClientRect();
		const { editor } = view;
		let at: { left: number; top: number; bottom: number } | null = null;
		if (this.cm) {
			const pos = this.asking
				? this.opts.getPlace(this.moved).pos
				: editor.getCursor("to");
			try {
				at = this.cm.coordsAtPos(editor.posToOffset(pos));
			} catch {
				at = null;
			}
			// 화면 밖으로 스크롤된 자리는 표시하지 않는다.
			if (at && (at.bottom < box.top || at.top > box.bottom)) at = null;
		}
		const barW = this.el.offsetWidth;
		const barH = this.el.offsetHeight;
		const clampLeft = (x: number): number =>
			Math.max(box.left + GAP, Math.min(x, box.right - barW - GAP));
		// 취소한 뒤에는 표시를 세우지 않는다.
		const mark = at !== null && (this.asking || this.inserted);
		this.markEl.style.display = mark ? "" : "none";
		if (!at) {
			this.el.style.left = `${clampLeft(box.left + (box.width - barW) / 2)}px`;
			this.el.style.top = `${box.top + GAP}px`;
			return;
		}
		this.markEl.style.left = `${at.left - 1}px`;
		this.markEl.style.top = `${at.top}px`;
		this.markEl.style.height = `${at.bottom - at.top}px`;
		const below = at.bottom + GAP;
		const top =
			below + barH <= box.bottom - GAP ? below : at.top - barH - GAP;
		this.el.style.left = `${clampLeft(at.left - 24)}px`;
		this.el.style.top = `${Math.max(box.top + GAP, top)}px`;
	};
}
