import {
	App,
	PluginSettingTab,
	Setting,
	ButtonComponent,
	TextComponent,
	Notice,
	TFile,
	TFolder,
	normalizePath,
	setIcon,
} from "obsidian";
import type WeightedRecallPlugin from "./main";
import {
	WEIGHT_MIN,
	WEIGHT_MAX,
	WEIGHT_STEP,
	DEFAULT_WEIGHT,
	DEFAULT_SETTINGS,
	CHAT_MODELS,
	type ChatModel,
	CHAT_TOP_K_MIN,
	CHAT_TOP_K_MAX,
	clampChatTopK,
	GroupId,
	FolderEntry,
	parseDoctrineRaw,
	Lexicon,
	foldersFingerprint,
	lexiconIndexFingerprint,
	getActiveProfile,
	type WeightProfile,
	makeProfileId,
	makeLexiconId,
	defaultChatRole,
	normalizeSettings,
	isUnderFolder,
	DEFAULT_IDEA_CALLOUT,
} from "./settings";
import { FolderSuggest } from "./folder-suggest";
import { FileSuggest } from "./file-suggest";
import { hasTemplater, templaterTemplatesFolder } from "./idea-memo-create";
import { confirmModal } from "./views/ConfirmModal";
import {
	embedLexiconKeys,
	embedTagKeys,
	type LexiconProgress,
} from "./embedder/embed-lexicon";
import {
	generateSynonyms,
	type SynonymProgress,
} from "./embedder/generate-synonyms";
import {
	getEmbeddedKeys,
	getDistinctTagKeys,
	getMaxEmbeddedAt,
	lexScope,
	TAG_SCOPE,
} from "./db/embeddings";
import {
	getMeta,
	FOLDERS_FP_KEY,
	DOCTRINE_FP_KEY,
	PROTECTED_FP_KEY,
} from "./db/meta";
import { isCompactAvailable } from "./db/compact";
import { countChanged, countUnindexed, scanVault } from "./indexer/scanner";
import {
	AUTO_INDEX_MAX_CHUNKS,
	AUTO_INDEX_MAX_NOTES,
	readRetokenizeProgress,
} from "./indexer/indexer";
import type { Database } from "sql.js";
import {
	deriveProtectedTerms,
	parseProtectedInput,
} from "./morpheme/protected";
import { EMBEDDING_MODEL, MissingApiKeyError } from "./embedder/openai";

interface GroupMeta {
	icon: string;
	title: string;
	desc: string;
}

// 큰 볼트 안내 기준 — 실측: 노트 2,749개(청크 4,480개)의 첫 형태소 색인이 옵시디언에서 45분,
// 색인 322MB를 sql.js로 열면 메모리 692MB. 압축 버튼 강조는 빈 공간이 10MB 이상이면서 20% 이상일 때.
const LARGE_SCOPE_NOTES = 20_000;
const LARGE_INDEX_BYTES = 200 * 1048576;
const COMPACT_MIN_FREE_BYTES = 10 * 1048576;
const COMPACT_MIN_FREE_RATIO = 0.2;
// 「아주 긴 노트」 — 문단이 이만큼 넘는 노트를 관리 탭에 보여 준다(책 한 권 분량). 아직 읽지 않은 파일은 크기로 가늠한다.
const LONG_NOTE_CHUNKS = 100;
const LONG_NOTE_LIST_MAX = 30;
const LONG_NOTE_BYTES = 150_000;
/** 파일 크기로 문단 수를 어림하는 값(실측: 949KB 책이 846문단 ≈ 문단당 1.1KB). */
const LONG_NOTE_BYTES_PER_CHUNK = 1100;

// 그룹 이름은 패널 결과 목록의 구역 이름(내 메모 · 외부 자료)과 같게 둔다.
const GROUP_META: Record<GroupId, GroupMeta> = {
	internal: {
		icon: "📝",
		title: "내 메모",
		desc: "직접 쓴 설교·묵상·메모. 결과 위쪽(2/3)에 나옵니다.",
	},
	external: {
		icon: "🔗",
		title: "외부 자료",
		desc: "스크랩처럼 밖에서 가져온 글. 결과 아래쪽(1/3)에 나옵니다.",
	},
};

type TabId = "basic" | "features" | "boost" | "manage";

const TABS: { id: TabId; label: string }[] = [
	{ id: "basic", label: "기본" },
	{ id: "features", label: "기능" },
	{ id: "boost", label: "검색 강화" },
	{ id: "manage", label: "관리" },
];

const REINDEX_TOOLTIP =
	"새로 쓰거나 고친 노트만 다시 읽고, 사라진 노트의 색인은 정리합니다. 폴더·주제어 목록·보호 단어 변경도 함께 반영합니다. 처음이거나 업그레이드 직후엔 자동으로 전체를 다시 만듭니다.";

const count = (n: number) => n.toLocaleString("ko-KR");
const mb = (b: number) => (b / 1048576).toFixed(1);
const dbNum = (db: Database, sql: string) =>
	Number(db.exec(sql)[0]?.values[0]?.[0] ?? 0);

function agoText(ts: number): string {
	if (!ts) return "";
	const diffSec = Math.floor((Date.now() - ts) / 1000);
	if (diffSec < 60) return "방금 전";
	if (diffSec < 3600) return `${Math.floor(diffSec / 60)}분 전`;
	if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}시간 전`;
	const d = new Date(ts);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export class WeightedRecallSettingTab extends PluginSettingTab {
	plugin: WeightedRecallPlugin;
	/** 탭이 열려 있는지 — 색인을 다 불러왔을 때 다시 그릴지 판단한다. */
	private shown = false;
	/** 지금 보고 있는 탭 — 다시 그려도 같은 탭에 머문다. */
	private tab: TabId = "basic";
	/** 테마 칸 아래 줄이 지금 하는 일 — 보기 | 고른 테마 이름 바꾸기 | 새 테마 만들기(한 번에 하나만). */
	private profileMode: "view" | "rename" | "add" = "view";

	constructor(app: App, plugin: WeightedRecallPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	hide(): void {
		this.profileMode = "view";
		this.shown = false;
		this.tab = "basic";
		super.hide();
	}

	/** 열려 있으면 다시 그린다 — 지연 로드가 끝났을 때 '불러오는 중' 안내를 걷어낸다. */
	refreshIfShown(): void {
		if (this.shown) this.display();
	}

	/**
	 * 뒤에서 도는 일(자동 반영)이 상태 카드를 바꿨을 때 — 기본 탭을 보고 있고 입력 중이 아닐 때만 다시 그린다
	 * (글자를 치는 중에 화면을 다시 그리면 입력이 날아간다).
	 */
	refreshIfIdle(): void {
		if (!this.shown || this.tab !== "basic") return;
		const active = this.containerEl.ownerDocument.activeElement;
		if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
			return;
		}
		this.display();
	}

	/**
	 * 오래 걸리는 작업(색인·임베딩·압축)이 끝난 뒤 다시 그리기 — 그 사이 설정 창을 닫았으면 그리지 않는다.
	 * (닫힌 탭에 display()를 부르면 '열림'으로 표시돼, 보이지 않는 화면을 계속 다시 그리게 된다.)
	 */
	private refreshAfterWork(): void {
		this.refreshIfShown();
	}

	display(): void {
		this.shown = true;
		const { containerEl } = this;
		// 폴더 추가·삭제처럼 같은 탭을 다시 그릴 때 보던 자리를 지킨다(탭을 바꾸면 맨 위로)
		const keepScroll =
			containerEl.dataset.wrTab === this.tab ? containerEl.scrollTop : 0;
		containerEl.dataset.wrTab = this.tab;
		containerEl.empty();

		containerEl.createEl("h2", { text: "A4P Sermon Desk" });

		const bar = containerEl.createDiv({ cls: "wr-tabs" });
		for (const t of TABS) {
			const btn = bar.createEl("button", { text: t.label, cls: "wr-tab" });
			btn.dataset.tab = t.id;
			if (t.id === this.tab) btn.addClass("is-active");
			btn.addEventListener("click", () => {
				this.tab = t.id;
				this.display();
			});
		}

		const body = containerEl.createDiv();
		switch (this.tab) {
			case "basic":
				this.renderStatus(body);
				this.renderApiKey(body);
				this.renderFolders(body);
				break;
			case "features":
				this.renderSearch(body);
				this.renderChat(body);
				this.renderIdeaMemo(body);
				break;
			case "boost":
				this.renderLexicons(body);
				this.renderTagEmbeddings(body);
				this.renderProtectedTerms(body);
				break;
			case "manage":
				this.renderIndexAdmin(body);
				this.renderLongNotes(body);
				this.renderReset(body);
				break;
		}
		containerEl.scrollTop = keepScroll;
	}

	/** 구역 제목 + 한 줄 설명. */
	private heading(el: HTMLElement, name: string, desc?: string): void {
		const h = new Setting(el).setName(name).setHeading();
		if (desc) h.setDesc(desc);
	}

	// ───────────────────────── 기본 ─────────────────────────

	/** 상태 카드 — 지금 할 일 한 가지와 그때 권하는 버튼 하나. 안내와 강조는 같은 판정을 쓴다. */
	private renderStatus(el: HTMLElement): void {
		const plugin = this.plugin;
		const s = plugin.settings;
		const db = plugin.db;
		const card = el.createDiv({ cls: "wr-status" });
		const textEl = card.createDiv({ cls: "wr-status-text" });
		const say = (
			kind: "ok" | "todo" | "warn",
			title: string,
			detail: string,
		) => {
			card.addClass(`is-${kind}`);
			textEl.createDiv({ cls: "wr-status-title", text: title });
			textEl.createDiv({ cls: "wr-status-detail", text: detail });
		};

		if (s.folders.length === 0) {
			say(
				"todo",
				"① 먼저 검색할 폴더를 추가하세요",
				"아래 ‘📂 검색할 폴더’에 설교·묵상 폴더를 넣으면 다음 할 일이 여기에 나옵니다.",
			);
			return;
		}
		if (!db) {
			// 지연 로드 중 — 다 불러오면 main이 refreshIfShown으로 다시 그린다
			if (plugin.dbStatus === "failed") {
				say(
					"warn",
					"⚠️ 색인 파일을 불러오지 못했습니다",
					"옵시디언을 다시 시작해 보세요.",
				);
			} else {
				say(
					"todo",
					"⏳ 색인 파일을 불러오는 중입니다",
					"다 불러오면 이 화면이 저절로 바뀝니다.",
				);
			}
			return;
		}

		const scope = scanVault(this.app, s);
		const scopePaths = scope.map((r) => r.path);
		const notes = dbNum(db, "SELECT COUNT(*) FROM notes");
		// 범위에 있지만 색인에 없는 노트 — 새로 쓴 노트, 다시 살린 폴더, 새로 넣은 폴더
		const missing = countUnindexed(db, scopePaths);
		// 색인한 뒤에 고친 노트 — 버튼을 누르거나 자동 반영이 돌기 전까지는 옛 글로 검색된다
		const changed = countChanged(db, scope);
		const foldersChanged =
			getMeta(db, FOLDERS_FP_KEY) !== foldersFingerprint(s);
		const lexChanged =
			(getMeta(db, DOCTRINE_FP_KEY) ?? "") !== lexiconIndexFingerprint(s);
		const protectedChanged =
			getMeta(db, PROTECTED_FP_KEY) !== plugin.protectedFp();

		let recommend = false;
		if (notes === 0) {
			say(
				"todo",
				"② [색인 업데이트]를 눌러 노트를 읽어 들이세요",
				`폴더의 노트 ${count(scopePaths.length)}개를 읽습니다. 처음에는 몇 분쯤 걸리고, 노트가 많으면 더 오래 걸립니다.`,
			);
			recommend = true;
		} else if (foldersChanged || lexChanged || protectedChanged) {
			const why: string[] = [];
			if (missing > 0) why.push(`아직 읽지 않은 노트 ${count(missing)}개`);
			if (changed > 0) why.push(`고친 노트 ${count(changed)}개`);
			if (foldersChanged) why.push("폴더 설정 변경");
			if (lexChanged) why.push("주제어 목록 변경");
			if (protectedChanged) why.push("보호 단어 변경");
			say(
				"warn",
				"⚠️ [색인 업데이트]가 필요합니다",
				`${why.join(" · ")} — 버튼을 눌러야 검색에 반영됩니다.`,
			);
			recommend = true;
		} else if (missing + changed > 0) {
			const why: string[] = [];
			if (missing > 0) why.push(`아직 읽지 않은 노트 ${count(missing)}개`);
			if (changed > 0) why.push(`고친 노트 ${count(changed)}개`);
			// 자동 반영이 곧 처리할 만큼이면 권하기만 하고, 많으면(자동으로 하지 않는 양) 버튼을 강조한다
			const soon =
				s.autoIndex &&
				!plugin.autoIndexBacklog &&
				missing + changed <= AUTO_INDEX_MAX_NOTES;
			say(
				soon ? "ok" : "warn",
				soon
					? "✅ 검색 준비 완료 — 바뀐 노트는 곧 자동으로 반영됩니다"
					: "⚠️ [색인 업데이트]가 필요합니다",
				soon
					? `${why.join(" · ")} — 1분쯤 뒤 알아서 다시 읽습니다. 지금 바로 반영하려면 [색인 업데이트]를 누르세요.`
					: `${why.join(" · ")} — 버튼을 눌러야 검색에 반영됩니다.`,
			);
			recommend = !soon;
		} else {
			// 밀린 노트가 없다 — 물러나 있던 자동 반영이 있으면 푼다
			plugin.noteIndexClean();
			say(
				"ok",
				"✅ 검색 준비 완료",
				`노트 ${count(notes)}개를 찾을 수 있습니다. 문장을 선택하고 우클릭 → ‘선택 텍스트로 참고자료 검색’을 누르세요. ${
					s.autoIndex
						? "노트를 새로 쓰거나 고치면 1분쯤 뒤 자동으로 반영됩니다."
						: "노트를 새로 쓰거나 고친 뒤에는 [색인 업데이트]를 눌러 주세요."
				}`,
			);
		}

		if (!s.openaiApiKey.trim()) {
			textEl.createDiv({
				cls: "wr-status-detail",
				text: "ℹ️ OpenAI API 키가 없어 태그 검색만 됩니다. 의미 검색·채팅을 쓰려면 아래에 키를 넣으세요.",
			});
		}

		const sizeBytes =
			dbNum(db, "PRAGMA page_count") * dbNum(db, "PRAGMA page_size");
		const warnings: string[] = [];
		if (scopePaths.length >= LARGE_SCOPE_NOTES) {
			warnings.push(
				`검색할 노트가 ${count(scopePaths.length)}개라 처음 색인에 몇 시간이 걸릴 수 있습니다.`,
			);
		}
		if (sizeBytes >= LARGE_INDEX_BYTES) {
			warnings.push(
				`색인이 ${mb(sizeBytes)}MB라 옵시디언을 켤 때와 검색할 때 메모리를 많이 씁니다.`,
			);
		}
		if (warnings.length > 0) {
			textEl.createDiv({
				cls: "wr-status-detail",
				text: `⚠️ ${warnings.join(" ")} 설교 준비에 쓰는 폴더만 남기고 [색인 업데이트]를 누르세요${isCompactAvailable() ? ". 그다음 ‘관리’ 탭의 [색인 압축]을 누르면 파일도 줄어듭니다." : "."}`,
			});
		}

		const btn = new ButtonComponent(card)
			.setButtonText("색인 업데이트")
			.setTooltip(REINDEX_TOOLTIP)
			.onClick(async () => {
				btn.setButtonText("색인 업데이트 중…").setDisabled(true);
				await plugin.runReindex();
				this.refreshAfterWork();
			});
		if (recommend) btn.setCta();
	}

	private renderApiKey(el: HTMLElement): void {
		const desc = createFragment((f) => {
			f.appendText("의미 검색과 채팅에 씁니다. ");
			const link = f.createEl("a", {
				text: "platform.openai.com/api-keys",
				href: "https://platform.openai.com/api-keys",
			});
			link.setAttr("target", "_blank");
			f.appendText(
				"에서 발급받습니다. 키는 이 볼트 안에 그대로 저장되니 볼트를 공유할 때 주의하세요.",
			);
		});
		new Setting(el)
			.setName("🔑 OpenAI API 키")
			.setDesc(desc)
			.addText((text) => {
				text.inputEl.type = "password";
				text.setPlaceholder("sk-...")
					.setValue(this.plugin.settings.openaiApiKey)
					.onChange(async (value) => {
						this.plugin.settings.openaiApiKey = value.trim();
						await this.plugin.saveSettings();
					});
			})
			.addExtraButton((btn) => {
				let visible = false;
				btn.setIcon("eye")
					.setTooltip("키 보기/숨기기")
					.onClick(() => {
						visible = !visible;
						const input = btn.extraSettingsEl
							.closest(".setting-item")
							?.querySelector("input") as HTMLInputElement | null;
						if (input) input.type = visible ? "text" : "password";
						btn.setIcon(visible ? "eye-off" : "eye");
					});
			});
	}

	private renderFolders(el: HTMLElement): void {
		this.heading(
			el,
			"📂 검색할 폴더",
			"폴더마다 중요도를 0~10점으로 정합니다. 점수가 높을수록 결과 위쪽에 나오고, 0점이면 검색에서 빠집니다.",
		);
		this.renderProfiles(el);
		this.renderGroup(el, "internal");
		this.renderGroup(el, "external");
		this.renderExcludedFolders(el);
	}

	/**
	 * 테마 — 칩으로 고르고(패널의 테마 칩과 같은 모양), 바로 아래 줄이 「지금 고른 테마: ‘설교’」를 말한다.
	 * 그 줄의 [이름 바꾸기]를 누르면 「‘설교’ 테마의 이름 바꾸기」로, [＋ 새 테마]를 누르면 「새 테마 만들기」로 바뀐다.
	 * 주제어 목록 연결은 사전 카드, 채팅 역할은 ‘기능’ 탭에 있다.
	 */
	private renderProfiles(el: HTMLElement): void {
		const s = this.plugin.settings;
		const active = getActiveProfile(s);

		const refreshAfterChange = async () => {
			await this.plugin.saveSettings();
			this.plugin.refreshRecallViewsUI();
			this.display();
		};

		const pick = new Setting(el)
			.setName("테마")
			.setDesc(
				"상황(설교·연구…)마다 폴더 점수를 따로 저장합니다. 고른 테마의 점수가 아래에 나오고, 패널의 ‘테마’ 칩으로도 바꿉니다.",
			);
		pick.settingEl.addClass("wr-theme-pick");
		const chips = pick.infoEl.createDiv({ cls: "wr-theme-chips" });
		for (const p of s.profiles) {
			const on = p.id === active.id && this.profileMode !== "add";
			const chip = chips.createEl("button", {
				cls: `wr-theme-chip${on ? " is-active" : ""}`,
			});
			if (on) setIcon(chip.createSpan({ cls: "wr-theme-chip-icon" }), "check");
			chip.createSpan({ text: p.name });
			chip.title = on
				? "지금 고른 테마 — 아래 점수가 이 테마의 값입니다"
				: `‘${p.name}’ 테마로 바꿉니다`;
			chip.addEventListener("click", async () => {
				this.profileMode = "view";
				s.activeProfileId = p.id;
				await refreshAfterChange();
			});
		}
		const addChip = chips.createEl("button", {
			cls: `wr-theme-chip wr-theme-chip-add${this.profileMode === "add" ? " is-active" : ""}`,
		});
		setIcon(addChip.createSpan({ cls: "wr-theme-chip-icon" }), "plus");
		addChip.createSpan({ text: "새 테마" });
		addChip.title = "새 테마를 만듭니다";
		addChip.addEventListener("click", () => {
			this.profileMode = this.profileMode === "add" ? "view" : "add";
			this.display();
		});

		if (this.profileMode === "add") {
			this.renderProfileCreate(el, active, refreshAfterChange);
			return;
		}
		if (this.profileMode === "rename") {
			this.renderProfileRename(el, active, refreshAfterChange);
			return;
		}

		// 지금 고른 테마 한 줄 — 이름을 크게 보여 주고, 그 테마에 할 수 있는 일(이름 바꾸기·삭제)을 옆에 둔다.
		const edit = new Setting(el)
			.setName(`지금 고른 테마: ‘${active.name}’`)
			.setDesc("아래 폴더 점수가 이 테마의 값입니다.")
			.addButton((btn) => {
				btn.setButtonText("이름 바꾸기")
					.setTooltip(`‘${active.name}’ 테마의 이름을 바꿉니다.`)
					.onClick(() => {
						this.profileMode = "rename";
						this.display();
					});
			})
			.addExtraButton((btn) => {
				btn.setIcon("trash-2")
					.setTooltip(`‘${active.name}’ 테마 삭제`)
					.onClick(async () => {
						if (s.profiles.length <= 1) {
							new Notice("마지막 테마는 삭제할 수 없습니다.");
							return;
						}
						const ok = await confirmModal(this.app, {
							title: `‘${active.name}’ 테마를 삭제할까요?`,
							body: "이 테마에 저장한 폴더 점수와 채팅 역할이 지워집니다. 폴더와 주제어 목록, 다른 테마는 그대로입니다. 이 동작은 되돌릴 수 없습니다.",
							confirmText: "삭제",
							warning: true,
						});
						if (!ok) return;
						s.profiles = s.profiles.filter((p) => p.id !== active.id);
						s.activeProfileId = s.profiles[0].id;
						new Notice(`‘${active.name}’ 테마를 삭제했습니다.`);
						await refreshAfterChange();
					});
			});
		edit.settingEl.addClass("wr-theme-edit");
	}

	/** 「‘설교’ 테마의 이름 바꾸기」 줄 — 칸에 지금 이름을 채워 고르게 하고 [바꾸기]·[취소]. */
	private renderProfileRename(
		el: HTMLElement,
		active: WeightProfile,
		refreshAfterChange: () => Promise<void>,
	): void {
		const s = this.plugin.settings;
		let nameComp: TextComponent;
		const cancel = (): void => {
			this.profileMode = "view";
			this.display();
		};
		const rename = async (): Promise<void> => {
			const name = nameComp.getValue().trim();
			if (!name) {
				new Notice("새 이름을 입력해주세요.");
				return;
			}
			if (name === active.name) {
				cancel();
				return;
			}
			if (s.profiles.some((p) => p.name === name && p.id !== active.id)) {
				new Notice("같은 이름의 테마가 이미 있습니다.");
				return;
			}
			const before = active.name;
			active.name = name;
			this.profileMode = "view";
			new Notice(`테마 이름을 ‘${before}’ → ‘${name}’(으)로 바꿨습니다.`);
			await refreshAfterChange();
		};
		const row = new Setting(el)
			.setName(`‘${active.name}’ 테마의 이름 바꾸기`)
			.setDesc("폴더 점수는 그대로입니다.")
			.addText((text) => {
				nameComp = text;
				text.setValue(active.name);
				text.inputEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter") void rename();
				});
				window.setTimeout(() => {
					text.inputEl.focus();
					text.inputEl.select();
				}, 0);
			})
			.addButton((btn) => {
				btn.setButtonText("바꾸기")
					.setCta()
					.onClick(() => void rename());
			})
			.addButton((btn) => {
				btn.setButtonText("취소").onClick(cancel);
			});
		row.settingEl.addClass("wr-theme-edit", "is-rename");
	}

	/** 「새 테마 만들기」 줄 — 지금 고른 테마의 점수를 복사해서 시작한다. */
	private renderProfileCreate(
		el: HTMLElement,
		src: WeightProfile,
		refreshAfterChange: () => Promise<void>,
	): void {
		const s = this.plugin.settings;
		let nameComp: TextComponent;
		const create = async (): Promise<void> => {
			const name = nameComp.getValue().trim();
			if (!name) {
				new Notice("새 테마 이름을 입력해주세요.");
				return;
			}
			if (s.profiles.some((p) => p.name === name)) {
				new Notice("같은 이름의 테마가 이미 있습니다.");
				return;
			}
			const id = makeProfileId();
			s.profiles.push({
				id,
				name,
				weights: { ...src.weights },
				lexiconIds: [...src.lexiconIds],
				chatRole: src.chatRole,
			});
			s.activeProfileId = id; // 만든 테마를 바로 편집하도록 전환
			this.profileMode = "view";
			new Notice(
				`‘${name}’ 테마를 만들었습니다 (‘${src.name}’ 점수 복사). 아래에서 점수를 조정하세요.`,
			);
			await refreshAfterChange();
		};
		const row = new Setting(el)
			.setName("새 테마 만들기")
			.setDesc(
				`‘${src.name}’ 테마의 폴더 점수를 복사해서 시작합니다.`,
			)
			.addText((text) => {
				nameComp = text;
				text.setPlaceholder("새 테마 이름 (예: 청소년부)");
				text.inputEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter") void create();
				});
				window.setTimeout(() => text.inputEl.focus(), 0);
			})
			.addButton((btn) => {
				btn.setButtonText("만들기")
					.setCta()
					.onClick(() => void create());
			})
			.addButton((btn) => {
				btn.setButtonText("취소").onClick(() => {
					this.profileMode = "view";
					this.display();
				});
			});
		row.settingEl.addClass("wr-theme-edit", "is-new");
	}

	private renderGroup(containerEl: HTMLElement, groupId: GroupId): void {
		const meta = GROUP_META[groupId];
		const groupEl = containerEl.createDiv({
			cls: `wr-group wr-group-${groupId}`,
		});

		const header = groupEl.createDiv({ cls: "wr-group-header" });
		header.createSpan({ text: meta.icon, cls: "wr-group-icon" });
		header.createSpan({ text: meta.title });

		groupEl.createEl("p", { text: meta.desc, cls: "wr-group-desc" });

		const list = groupEl.createDiv({ cls: "wr-cat-list" });
		const folders = this.plugin.settings.folders.filter(
			(f) => f.groupId === groupId,
		);

		if (folders.length === 0) {
			list.createEl("p", {
				text: "(아직 폴더가 없습니다)",
				cls: "setting-item-description",
			});
		} else {
			folders.forEach((folder) => this.renderFolderRow(list, folder));
		}

		this.renderAddFolderRow(groupEl, groupId);
	}

	private renderFolderRow(
		containerEl: HTMLElement,
		folder: FolderEntry,
	): void {
		const fmt = (w: number) => (w === 0 ? "0 · 제외" : `${w}`);
		// 슬라이더는 활성 테마 프로파일의 값을 편집한다.
		// (folder.weight 미러 동기화는 saveSettings의 mirrorActiveWeights가 담당)
		const active = getActiveProfile(this.plugin.settings);
		const current = active.weights[folder.path] ?? folder.weight;
		const setting = new Setting(containerEl).setName(folder.path);
		const valueLabel = setting.controlEl.createSpan({
			cls: "weighted-recall-value",
		});
		setting.addSlider((slider) => {
			slider
				.setLimits(WEIGHT_MIN, WEIGHT_MAX, WEIGHT_STEP)
				.setValue(current)
				.setDynamicTooltip()
				.onChange(async (value) => {
					active.weights[folder.path] = value;
					valueLabel.setText(fmt(value));
					await this.plugin.saveSettings();
				});
		});
		valueLabel.setText(fmt(current));
		valueLabel.style.minWidth = "3.5em";
		valueLabel.style.textAlign = "right";
		valueLabel.style.marginLeft = "0.5em";
		setting.addExtraButton((btn) => {
			const target: GroupId =
				folder.groupId === "internal" ? "external" : "internal";
			btn.setIcon(
				folder.groupId === "internal" ? "arrow-down" : "arrow-up",
			)
				.setTooltip(`'${GROUP_META[target].title}'로 이동`)
				.onClick(async () => {
					folder.groupId = target;
					await this.plugin.saveSettings();
					this.display();
				});
		});
		setting.addExtraButton((btn) => {
			btn.setIcon("trash-2")
				.setTooltip("이 폴더 제거")
				.onClick(async () => {
					this.plugin.settings.folders =
						this.plugin.settings.folders.filter(
							(f) => f.path !== folder.path,
						);
					// 폴더 목록은 전 테마 공유 — 모든 프로파일에서 점수도 제거.
					for (const p of this.plugin.settings.profiles) {
						delete p.weights[folder.path];
					}
					await this.plugin.saveSettings();
					this.display();
				});
		});
	}

	private renderAddFolderRow(groupEl: HTMLElement, groupId: GroupId): void {
		const addEl = groupEl.createDiv({ cls: "wr-cat-add" });
		let textComp: TextComponent;
		new Setting(addEl)
			.setName("＋ 폴더 추가")
			.setDesc("새 폴더는 5점으로 들어갑니다.")
			.addText((text) => {
				textComp = text;
				text.setPlaceholder("폴더 경로 입력...");
				new FolderSuggest(this.app, text.inputEl);
			})
			.addButton((btn: ButtonComponent) => {
				btn.setButtonText("추가").onClick(async () => {
					const path = textComp.getValue().trim();
					if (!path) return;
					const conflict = this.plugin.settings.folders.find(
						(f) => f.path === path,
					);
					if (conflict) {
						new Notice(
							`이미 등록된 폴더입니다 (${GROUP_META[conflict.groupId].title}).`,
						);
						return;
					}
					this.plugin.settings.folders.push({
						path,
						groupId,
						weight: DEFAULT_WEIGHT,
					});
					// 모든 테마에 기본 점수로 추가 (폴더 목록은 전 테마 공유).
					for (const p of this.plugin.settings.profiles) {
						p.weights[path] = DEFAULT_WEIGHT;
					}
					textComp.setValue("");
					await this.plugin.saveSettings();
					this.display();
				});
			});
	}

	private renderExcludedFolders(containerEl: HTMLElement): void {
		const groupEl = containerEl.createDiv({
			cls: "wr-group wr-group-excluded",
		});

		const header = groupEl.createDiv({ cls: "wr-group-header" });
		header.createSpan({ text: "🚫", cls: "wr-group-icon" });
		header.createSpan({ text: "제외 폴더" });

		groupEl.createEl("p", {
			text: "여기 넣은 폴더는 위 폴더 안에 있어도 검색에서 완전히 빠집니다.",
			cls: "wr-group-desc",
		});

		const list = groupEl.createDiv({ cls: "wr-cat-list" });
		if (this.plugin.settings.excludedFolders.length === 0) {
			list.createEl("p", {
				text: "(제외 폴더 없음)",
				cls: "setting-item-description",
			});
		} else {
			this.plugin.settings.excludedFolders.forEach((path, index) => {
				new Setting(list).setName(path).addExtraButton((btn) => {
					btn.setIcon("trash-2")
						.setTooltip("제외 목록에서 제거")
						.onClick(async () => {
							this.plugin.settings.excludedFolders.splice(index, 1);
							await this.plugin.saveSettings();
							this.display();
						});
				});
			});
		}

		const addEl = groupEl.createDiv({ cls: "wr-cat-add" });
		let textComp: TextComponent;
		new Setting(addEl)
			.setName("＋ 제외 폴더 추가")
			.addText((text) => {
				textComp = text;
				text.setPlaceholder("폴더 경로 입력...");
				new FolderSuggest(this.app, text.inputEl);
			})
			.addButton((btn: ButtonComponent) => {
				btn.setButtonText("추가").onClick(async () => {
					const path = textComp.getValue().trim();
					if (!path) return;
					if (this.plugin.settings.excludedFolders.includes(path)) {
						new Notice("이미 제외 목록에 있는 폴더입니다.");
						return;
					}
					this.plugin.settings.excludedFolders.push(path);
					textComp.setValue("");
					await this.plugin.saveSettings();
					this.display();
				});
			});
	}

	// ───────────────────────── 기능 ─────────────────────────

	private renderSearch(el: HTMLElement): void {
		this.heading(el, "🔎 검색");
		new Setting(el)
			.setName("실시간 자동 검색")
			.setDesc(
				"끄면(기본) 문장을 선택하고 우클릭 → ‘선택 텍스트로 참고자료 검색’을 누를 때만 찾습니다. 켜면 글을 쓰거나 선택할 때마다 자동으로 찾아서 API 호출이 잦아집니다.",
			)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.settings.autoSearch)
					.onChange(async (value) => {
						this.plugin.settings.autoSearch = value;
						await this.plugin.saveSettings();
						this.plugin.refreshRecallViewsUI();
					});
			});
		new Setting(el)
			.setName("고친 노트 자동 반영")
			.setDesc(
				`켜면(기본) 노트를 새로 쓰거나 고친 뒤 1분쯤 조용하면 그 노트만 알아서 다시 읽습니다 — 고친 문단만 다시 읽고, API 키가 있으면 그 문단만 임베딩합니다(문단 하나에 0.1원 안팎). 새로 읽을 문단이 한꺼번에 ${AUTO_INDEX_MAX_CHUNKS}개를 넘거나(노트를 많이 들여온 뒤 등) 폴더·주제어 목록·보호 단어를 바꾼 뒤에는 자동으로 하지 않고 ‘기본’ 탭의 [색인 업데이트]를 기다립니다. 끄면 [색인 업데이트]를 누를 때만 반영합니다.`,
			)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.settings.autoIndex)
					.onChange(async (value) => {
						this.plugin.settings.autoIndex = value;
						await this.plugin.saveSettings();
						if (value) this.plugin.kickAutoIndex();
					});
			});
	}

	private renderChat(el: HTMLElement): void {
		const active = getActiveProfile(this.plugin.settings);
		this.heading(
			el,
			"💬 채팅",
			"패널의 ‘채팅’ 탭에서 내 노트를 근거로 답합니다. API 키가 필요하고 질문마다 소액의 비용이 듭니다.",
		);
		new Setting(el)
			.setName("채팅 모델")
			.setDesc(
				"gpt-6-luna(기본)는 빠르고 질문당 약 1~2원입니다. gpt-6.1-terra는 더 깊이 있게 답하지만 질문당 약 15원으로 10배쯤 비쌉니다.",
			)
			.addDropdown((dropdown) => {
				for (const m of CHAT_MODELS) dropdown.addOption(m, m);
				dropdown
					.setValue(this.plugin.settings.chatModel)
					.onChange(async (value) => {
						this.plugin.settings.chatModel = value as ChatModel;
						await this.plugin.saveSettings();
					});
			});
		new Setting(el)
			.setName("참고 자료 개수")
			.setDesc(
				"답할 때 노트에서 가져올 자료 수입니다(기본 15). 많을수록 답이 풍부하지만 비용이 조금 늘고 느려집니다.",
			)
			.addSlider((slider) => {
				slider
					.setLimits(CHAT_TOP_K_MIN, CHAT_TOP_K_MAX, 1)
					.setValue(this.plugin.settings.chatTopK)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.chatTopK = clampChatTopK(value);
						await this.plugin.saveSettings();
					});
			});
		new Setting(el)
			.setName(`채팅 역할 — ‘${active.name}’ 테마`)
			.setDesc(
				"AI에게 알려 줄 역할입니다(“당신은 ○○입니다”). 테마마다 따로 저장되고, 비우면 기본 문구를 씁니다.",
			)
			.addText((t) => {
				t.setPlaceholder(defaultChatRole(active.id))
					.setValue(active.chatRole)
					.onChange(async (v) => {
						active.chatRole = v.trim() || defaultChatRole(active.id);
						await this.plugin.saveSettings();
					});
				t.inputEl.style.minWidth = "280px";
			});
	}

	private renderIdeaMemo(el: HTMLElement): void {
		this.heading(
			el,
			"💡 아이디어 메모",
			"문장을 선택하고 우클릭 → ‘아이디어 메모로 생성하기’. 선택한 글을 인용으로 담은 새 노트를 만들어 엽니다(원본 노트는 그대로).",
		);

		const folderSetting = new Setting(el)
			.setName("메모를 저장할 폴더")
			.setDesc(
				"미리 만들어 둔 폴더를 고르세요. 비워 두면 이 기능은 꺼집니다.",
			)
			.addText((text) => {
				text.setPlaceholder("폴더 경로 입력...")
					.setValue(this.plugin.settings.ideaMemoFolder)
					.onChange(async (value) => {
						this.plugin.settings.ideaMemoFolder = value.trim();
						await this.plugin.saveSettings();
					});
				new FolderSuggest(this.app, text.inputEl);
			})
			.addButton((btn: ButtonComponent) => {
				btn.setButtonText("검증").onClick(() => renderFolderStatus());
			});
		const folderStatus = folderSetting.descEl.createDiv();
		const renderFolderStatus = () => {
			const raw = this.plugin.settings.ideaMemoFolder.trim();
			if (!raw) {
				folderStatus.setText("");
				return;
			}
			const folder = this.app.vault.getAbstractFileByPath(normalizePath(raw));
			if (!(folder instanceof TFolder)) {
				folderStatus.setText(
					`❌ 폴더를 찾을 수 없습니다: ${raw} — 옵시디언에서 먼저 만들어 주세요.`,
				);
				return;
			}
			const n = this.app.vault
				.getMarkdownFiles()
				.filter((f) => isUnderFolder(f.path, folder.path)).length;
			folderStatus.setText(
				`✅ 폴더 확인: ${folder.path}/ — 노트 ${n}개(하위 폴더 포함)`,
			);
		};
		renderFolderStatus();

		const templateSetting = new Setting(el)
			.setName("Templater 템플릿 (선택)")
			.setDesc(
				"메모를 만든 뒤 자동으로 실행할 템플릿입니다(예: WORD 분류). Templater 플러그인이 필요합니다.",
			)
			.addText((text) => {
				text.setPlaceholder("템플릿 .md 경로 입력...")
					.setValue(this.plugin.settings.ideaMemoTemplate)
					.onChange(async (value) => {
						this.plugin.settings.ideaMemoTemplate = value.trim();
						await this.plugin.saveSettings();
					});
				new FileSuggest(
					this.app,
					text.inputEl,
					templaterTemplatesFolder(this.app),
				);
			})
			.addButton((btn: ButtonComponent) => {
				btn.setButtonText("검증").onClick(() => renderTemplateStatus());
			});
		const templateStatus = templateSetting.descEl.createDiv();
		const renderTemplateStatus = () => {
			const raw = this.plugin.settings.ideaMemoTemplate.trim();
			if (!raw) {
				templateStatus.setText("");
				return;
			}
			const file = this.app.vault.getAbstractFileByPath(normalizePath(raw));
			const fileMsg =
				file instanceof TFile && file.extension === "md"
					? `✅ 템플릿 확인: ${file.path}`
					: `❌ 템플릿 파일을 찾을 수 없습니다: ${raw}`;
			const tpMsg = hasTemplater(this.app)
				? "✅ Templater 사용 가능"
				: "❌ Templater가 꺼져 있거나 설치되지 않았습니다 — 템플릿 단계는 건너뜁니다";
			templateStatus.setText(`${fileMsg} · ${tpMsg}`);
		};
		renderTemplateStatus();

		new Setting(el)
			.setName("콜아웃 종류")
			.setDesc(
				"선택한 글을 감싸는 콜아웃 이름입니다(기본 quote). 공백·기호 없이 적습니다.",
			)
			.addText((text) => {
				text.setPlaceholder(DEFAULT_IDEA_CALLOUT)
					.setValue(this.plugin.settings.ideaMemoCallout)
					.onChange(async (value) => {
						this.plugin.settings.ideaMemoCallout = value.trim();
						await this.plugin.saveSettings();
					});
			});
	}

	// ───────────────────────── 검색 강화 ─────────────────────────

	/** 📚 주제어 목록 — 사전마다 카드 하나(이름·노트 속성·분야·키워드 + [주제어 준비하기] + 쓰는 테마). */
	private renderLexicons(el: HTMLElement): void {
		const s = this.plugin.settings;
		this.heading(
			el,
			"📚 주제어 목록",
			"선택 사항입니다(건너뛰어도 검색은 됩니다). 노트에 붙이는 주제어를 등록해 두면 글에 다른 말로 적혀 있어도(예: ‘거듭남’ → ‘중생’) 그 주제어가 달린 노트를 찾아냅니다. WORD 분류법을 쓰신다면 D값(doctrine · discipline) 목록을 그대로 붙여 넣으면 됩니다.",
		);
		for (const lex of s.lexicons) this.renderLexiconCard(el, lex);

		// ＋ 새 주제어 목록 — 만든 사전은 지금 고른 테마에 바로 연결한다(다른 테마는 카드에서 켠다).
		// 예전에는 어느 테마에도 붙지 않아, 준비를 다 하고도 테마를 켜지 않으면 검색에 쓰이지 않았다.
		const addEl = el.createDiv({ cls: "wr-cat-add wr-lexicon-add" });
		let nameC: TextComponent;
		new Setting(addEl)
			.setName("＋ 새 주제어 목록")
			.setDesc("이름을 적고 [추가]를 누르면 카드가 생깁니다. 예: 교리(doctrine), 분야(discipline)")
			.addText((t) => {
				nameC = t;
				t.setPlaceholder("목록 이름");
			})
			.addButton((btn) => {
				btn.setButtonText("추가").onClick(async () => {
					const name = nameC.getValue().trim();
					if (!name) {
						new Notice("주제어 목록 이름을 입력해주세요.");
						return;
					}
					if (s.lexicons.some((l) => l.name === name)) {
						new Notice("같은 이름의 주제어 목록이 이미 있습니다.");
						return;
					}
					const id = makeLexiconId();
					s.lexicons.push({
						id,
						name,
						fields: [],
						domain: "",
						raw: "",
						keywords: [],
						synonyms: {},
					});
					const theme = getActiveProfile(s);
					if (!theme.lexiconIds.includes(id)) theme.lexiconIds.push(id);
					await this.plugin.saveSettings();
					new Notice(
						`‘${name}’ 주제어 목록을 만들어 ‘${theme.name}’ 테마에 연결했습니다. 카드에 주제어를 붙여 넣고 [주제어 준비하기]를 누르세요.`,
					);
					this.display();
				});
			});
	}

	/** 🗑 주제어 목록 삭제 — 설정(전 테마의 lexiconIds 포함)과 DB(노트 매핑·키 임베딩) 모두. 확인 모달 후. */
	private async deleteLexicon(lex: Lexicon): Promise<void> {
		// 색인을 불러오기 전에 지우면 노트 매핑·키 임베딩 행이 DB에 고아로 남는다
		if (!this.plugin.db) {
			new Notice(
				"A4P Sermon Desk: 색인을 불러오는 중입니다. 잠시 후 다시 시도해 주세요.",
			);
			return;
		}
		const s = this.plugin.settings;
		const users = s.profiles
			.filter((p) => p.lexiconIds.includes(lex.id))
			.map((p) => p.name);
		const ok = await confirmModal(this.app, {
			title: `‘${lex.name}’ 주제어 목록을 삭제할까요?`,
			body: `주제어 ${lex.keywords.length}개와 동의어, 임베딩, 노트 연결이 지워집니다.${
				users.length > 0 ? ` 이 목록을 쓰는 테마: ${users.join(", ")}.` : ""
			} 이 동작은 되돌릴 수 없습니다 — 다시 만들면 처음부터 다시 준비해야 합니다.`,
			confirmText: "삭제",
			warning: true,
		});
		if (!ok) return;
		// 색인·임베딩이 도는 중에 DB를 고치고 저장하면 그 작업의 트랜잭션이 깨진다(sql.js는 저장할 때
		// DB를 닫았다 다시 연다) — 같은 잠금 안에서 하고, 다른 작업이 도는 중이면 아무것도 지우지 않는다.
		const ran = await this.plugin.withBusy(async () => {
			const db = this.plugin.db;
			if (!db) return;
			db.run("DELETE FROM note_lexicon_keys WHERE lexicon_id = ?", [lex.id]);
			db.run("DELETE FROM key_embeddings WHERE scope = ?", [lexScope(lex.id)]);
			this.plugin.markDbDirty();
			await this.plugin.persistDb();
		});
		if (!ran) return;
		s.lexicons = s.lexicons.filter((l) => l.id !== lex.id);
		for (const p of s.profiles) {
			p.lexiconIds = p.lexiconIds.filter((id) => id !== lex.id);
		}
		await this.plugin.saveSettings();
		this.plugin.rerunRecallViewsSearch();
		new Notice(`‘${lex.name}’ 주제어 목록을 삭제했습니다.`);
		this.display();
	}

	private renderLexiconCard(containerEl: HTMLElement, lex: Lexicon): void {
		const s = this.plugin.settings;
		const groupEl = containerEl.createDiv({
			cls: "wr-group wr-group-lexicon",
		});
		const header = groupEl.createDiv({ cls: "wr-group-header" });
		header.createSpan({ text: "📚", cls: "wr-group-icon" });
		const titleEl = header.createSpan({ text: lex.name });
		const delBtn = header.createEl("button", {
			text: "🗑 삭제",
			cls: "wr-lexicon-del",
			title: "이 주제어 목록을 삭제합니다 (주제어·동의어·임베딩·노트 연결 포함)",
		});
		delBtn.addEventListener("click", () => void this.deleteLexicon(lex));

		// 이름·노트 속성·분야 — 입력마다 저장만 하고 display()는 부르지 않는다(포커스 유지).
		new Setting(groupEl).setName("이름").addText((t) =>
			t.setValue(lex.name).onChange(async (v) => {
				const name = v.trim();
				if (!name) return;
				lex.name = name;
				titleEl.setText(name);
				await this.plugin.saveSettings();
			}),
		);
		new Setting(groupEl)
			.setName("노트 속성 이름")
			.setDesc(
				"노트 속성(프런트매터) 중 이 목록의 주제어를 적어 두는 칸의 이름입니다(WORD의 D값이면 doctrine 또는 discipline). 쉼표로 여러 개. ‘tags’를 넣으면 태그도 함께 봅니다.",
			)
			.addText((t) =>
				t
					.setPlaceholder("doctrine")
					.setValue(lex.fields.join(", "))
					.onChange(async (v) => {
						lex.fields = v
							.split(",")
							.map((f) => f.trim())
							.filter((f) => f.length > 0);
						await this.plugin.saveSettings();
						renderStatus();
					}),
			);
		new Setting(groupEl)
			.setName("분야")
			.setDesc("동의어를 만들 때 AI에게 알려 줄 분야입니다.")
			.addText((t) =>
				t
					.setPlaceholder("한국 기독교 신학")
					.setValue(lex.domain)
					.onChange(async (v) => {
						lex.domain = v.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(groupEl)
			.setName("주제어")
			.setDesc(
				"분류표나 목록을 그대로 붙여 넣으세요. [[주제어]] 또는 \"주제어\" 모양을 알아보고, 앞에 붙은 이모지는 떼어 냅니다.",
			);
		const ta = groupEl.createEl("textarea", { cls: "wr-lexicon-raw" });
		ta.value = lex.raw;
		ta.rows = 6;
		ta.addEventListener("input", () => renderStatus());

		const statusEl = groupEl.createEl("p", { cls: "wr-lexicon-status" });
		let prepBtn: ButtonComponent | null = null;
		// 안내 문구와 버튼 강조를 같은 판정으로 — 할 일이 있을 때만 강조한다
		const renderStatus = () => {
			const db = this.plugin.db;
			const total = lex.keywords.length;
			const synDone = lex.keywords.filter(
				(k) => (lex.synonyms[k]?.length ?? 0) > 0,
			).length;
			const embedded = db
				? getEmbeddedKeys(db, lexScope(lex.id), EMBEDDING_MODEL).size
				: 0;
			const lastAt = db
				? getMaxEmbeddedAt(db, lexScope(lex.id), EMBEDDING_MODEL)
				: 0;
			const hasKey = s.openaiApiKey.trim().length > 0;
			const edited = ta.value !== lex.raw;
			const unlinked =
				!!db &&
				(getMeta(db, DOCTRINE_FP_KEY) ?? "") !== lexiconIndexFingerprint(s);
			const numbers = `주제어 ${count(total)}개 · 동의어 ${count(synDone)}/${count(total)} · 임베딩 ${count(Math.min(embedded, total))}/${count(total)}`;

			let text: string;
			let recommend = false;
			if (edited) {
				text =
					"✏️ 주제어가 바뀌었습니다 — [주제어 준비하기]를 눌러야 반영됩니다.";
				recommend = true;
			} else if (total === 0) {
				text = "주제어를 붙여 넣고 [주제어 준비하기]를 누르세요.";
			} else if (unlinked) {
				text = `⚠️ 바뀐 내용이 아직 노트에 연결되지 않았습니다 — [주제어 준비하기]를 누르세요. (${numbers})`;
				recommend = true;
			} else if (!hasKey && (synDone < total || embedded < total)) {
				text = `주제어 ${count(total)}개가 노트와 연결되어 있습니다. ‘기본’ 탭에 API 키를 넣고 [주제어 준비하기]를 누르면 비슷한 말로도 찾게 됩니다.`;
			} else if (embedded < total || synDone === 0) {
				text = `⚠️ 준비가 덜 됐습니다 — [주제어 준비하기]를 누르세요. (${numbers})`;
				recommend = true;
			} else {
				text = `✅ 준비 완료 — ${numbers}${lastAt ? ` (${agoText(lastAt)})` : ""}`;
			}
			if (
				total > 0 &&
				!s.profiles.some((p) => p.lexiconIds.includes(lex.id))
			) {
				text += " ⚠️ 이 목록을 쓰는 테마가 없습니다 — 아래에서 테마를 켜세요.";
			}
			statusEl.setText(text);
			if (prepBtn) {
				if (recommend) prepBtn.setCta();
				else prepBtn.removeCta();
			}
		};

		new Setting(groupEl)
			.setName("주제어 준비하기")
			.setDesc(
				"주제어 읽기 → 동의어 만들기(AI) → 임베딩 → 노트와 연결까지 한 번에 합니다. 동의어와 임베딩에 소액의 OpenAI 비용이 듭니다.",
			)
			.addButton((btn) => {
				prepBtn = btn;
				btn.setButtonText("주제어 준비하기").onClick(async () => {
					btn.setDisabled(true);
					await this.prepareLexicon(lex, ta.value, (label) =>
						btn.setButtonText(label),
					);
					this.refreshAfterWork();
				});
			});

		const themeSetting = new Setting(groupEl)
			.setName("이 목록을 쓰는 테마")
			.setDesc("켠 테마로 검색할 때만 이 목록을 씁니다.");
		for (const p of s.profiles) {
			const label = themeSetting.controlEl.createEl("label", {
				cls: "wr-check",
			});
			const cb = label.createEl("input", { type: "checkbox" });
			cb.checked = p.lexiconIds.includes(lex.id);
			label.appendText(p.name);
			cb.addEventListener("change", async () => {
				if (cb.checked) {
					if (!p.lexiconIds.includes(lex.id)) p.lexiconIds.push(lex.id);
				} else {
					p.lexiconIds = p.lexiconIds.filter((id) => id !== lex.id);
				}
				await this.plugin.saveSettings();
				this.plugin.rerunRecallViewsSearch();
				renderStatus();
			});
		}

		renderStatus();
	}

	/**
	 * [주제어 준비하기] — 키워드 읽기 → 동의어(없는 것만) → 키 임베딩(전체) → 노트 연결(색인 업데이트).
	 * API 키가 없으면 동의어·임베딩을 건너뛰고 키워드와 노트 연결까지만 한다.
	 */
	private async prepareLexicon(
		lex: Lexicon,
		raw: string,
		setLabel: (label: string) => void,
	): Promise<void> {
		const plugin = this.plugin;
		// 다른 작업(색인·임베딩)이 도는 중이면 시작하지 않는다 — 동의어 비용만 쓰고 뒤 단계가 건너뛰어지지 않게
		if (plugin.isBusy()) {
			new Notice(
				"A4P Sermon Desk: 다른 작업이 진행 중입니다. 잠시 후 다시 눌러 주세요.",
			);
			return;
		}
		lex.raw = raw;
		lex.keywords = parseDoctrineRaw(raw);
		await plugin.saveSettings();
		const total = lex.keywords.length;
		if (total === 0) {
			new Notice(
				"A4P Sermon Desk: 주제어를 찾지 못했습니다 — [[주제어]] 또는 \"주제어\" 모양으로 붙여 넣어 주세요.",
			);
			return;
		}

		const apiKey = plugin.settings.openaiApiKey.trim();
		if (apiKey) {
			try {
				lex.synonyms = await generateSynonyms(
					lex.keywords,
					apiKey,
					lex.synonyms,
					lex.domain,
					(p: SynonymProgress) =>
						setLabel(`동의어 만드는 중 ${p.done}/${p.total}`),
				);
				await plugin.saveSettings();
				// 재색인·압축과 겹치지 않게 DB 작업 잠금 안에서 돈다
				const ran = await plugin.withBusy(async () => {
					const db = await plugin.whenDbReady();
					if (!db) return;
					plugin.markDbDirty();
					try {
						await embedLexiconKeys(db, lex, apiKey, (p: LexiconProgress) =>
							setLabel(`임베딩 중 ${p.done}/${p.total}`),
						);
					} finally {
						// 중간에 실패해도 이미 받은 임베딩(비용을 낸 것)은 남긴다
						await plugin.persistDb();
					}
				});
				if (!ran) return;
			} catch (e) {
				console.error("[a4p-sermon-desk] lexicon prepare", e);
				new Notice(
					`A4P Sermon Desk: 주제어 준비가 중간에 멈췄습니다 — ${e instanceof Error ? e.message : String(e)}. 다시 누르면 이어서 합니다.`,
					10000,
				);
				return;
			}
		}

		setLabel("노트와 연결하는 중…");
		if (!(await plugin.runReindex())) return;
		new Notice(
			apiKey
				? `A4P Sermon Desk: ‘${lex.name}’ 주제어 준비 완료 — 주제어 ${count(total)}개`
				: `A4P Sermon Desk: ‘${lex.name}’ 주제어 ${count(total)}개를 노트와 연결했습니다. API 키를 넣고 다시 누르면 동의어·임베딩도 만듭니다.`,
		);
	}

	private renderTagEmbeddings(el: HTMLElement): void {
		this.heading(el, "🏷️ 태그");

		const computeCounts = () => {
			const db = this.plugin.db;
			if (!db)
				return { total: 0, embedded: 0, pending: 0, db: null, lastAt: 0 };
			const total = getDistinctTagKeys(db).length;
			const embedded = getEmbeddedKeys(db, TAG_SCOPE, EMBEDDING_MODEL).size;
			const lastAt = getMaxEmbeddedAt(db, TAG_SCOPE, EMBEDDING_MODEL);
			return {
				total,
				embedded,
				pending: Math.max(0, total - embedded),
				db,
				lastAt,
			};
		};

		const setting = new Setting(el)
			.setName("태그 임베딩")
			.setDesc(
				"노트의 태그를 뜻이 가까운 말로도 찾게 합니다. 새 태그를 달았다면 ‘기본’ 탭의 [색인 업데이트]를 한 뒤 여기서 눌러 주세요.",
			);
		const statusEl = setting.descEl.createDiv();
		let embedBtn: ButtonComponent | null = null;
		// 안내 문구와 버튼(이름·강조)을 같은 판정으로
		const refresh = () => {
			const { total, pending, db, lastAt } = computeCounts();
			let text: string;
			let label = "태그 임베딩하기";
			let enabled = false;
			if (!db) {
				text = "⏳ 색인을 불러오는 중입니다.";
			} else if (total === 0) {
				text = "아직 색인된 태그가 없습니다 — 먼저 [색인 업데이트]를 하세요.";
			} else if (pending === 0) {
				text = `✅ 태그 ${count(total)}개 완료${lastAt ? ` (${agoText(lastAt)})` : ""}`;
				label = "최신 상태";
			} else {
				text = `⚠️ 태그 ${count(total)}개 중 ${count(pending)}개가 아직 임베딩되지 않았습니다.`;
				label = `태그 임베딩하기 (${count(pending)}개)`;
				enabled = true;
			}
			statusEl.setText(text);
			if (embedBtn) {
				embedBtn.setButtonText(label).setDisabled(!enabled);
				if (enabled) embedBtn.setCta();
				else embedBtn.removeCta();
			}
		};

		setting.addButton((btn: ButtonComponent) => {
			embedBtn = btn;
			// 재색인·압축과 겹치지 않게 DB 작업 잠금 안에서 돈다
			btn.onClick(() => this.plugin.withBusy(async () => {
				const db = this.plugin.db;
				if (!db) return;
				const apiKey = this.plugin.settings.openaiApiKey;
				const startEmbedded = computeCounts().embedded;
				btn.setDisabled(true);
				try {
					this.plugin.markDbDirty();
					const res = await embedTagKeys(
						db,
						apiKey,
						(p: LexiconProgress) => {
							btn.setButtonText(
								`임베딩 중 ${startEmbedded + p.done}/${startEmbedded + p.total}`,
							);
						},
					);
					new Notice(
						`태그 임베딩 완료: ${res.embedded}개 신규 / ${res.skipped}개 기존`,
					);
				} catch (e) {
					if (e instanceof MissingApiKeyError) {
						new Notice(e.message);
					} else {
						console.error("[a4p-sermon-desk] tag embed", e);
						new Notice(
							`태그 임베딩 실패: ${e instanceof Error ? e.message : String(e)}`,
						);
					}
				} finally {
					// 중간에 실패해도 이미 받은 임베딩(비용을 낸 것)은 남긴다
					await this.plugin.persistDb().catch((e) =>
						console.error("[a4p-sermon-desk] tag embed save", e),
					);
					refresh();
				}
			}));
		});
		refresh();
	}

	/** 🔤 보호 단어 — garu 오분해 보완. 주제어 목록 키워드·동의어는 자동, 직접 추가 가능. */
	private renderProtectedTerms(el: HTMLElement): void {
		const s = this.plugin.settings;
		this.heading(
			el,
			"🔤 보호 단어",
			"한국어 분석기가 낱말을 잘못 쪼갤 때가 있습니다(예: ‘거룩해지는’에서 ‘거룩’이 사라짐). 여기 넣은 단어는 항상 검색어로 살립니다. 주제어 목록의 주제어·동의어는 자동으로 포함됩니다.",
		);
		const auto = deriveProtectedTerms({
			lexicons: s.lexicons,
			protectedTerms: [],
		}).length;

		const termsSetting = new Setting(el)
			.setName("직접 추가할 단어")
			.addTextArea((ta) => {
				ta.setPlaceholder("거룩\n회개\n십자가")
					.setValue(s.protectedTerms.join("\n"))
					.onChange(async (value) => {
						this.plugin.settings.protectedTerms = parseProtectedInput(value);
						await this.plugin.saveSettings();
						renderCount();
						renderStatus();
					});
				ta.inputEl.rows = 4;
			});
		const renderCount = () => {
			const total = deriveProtectedTerms(this.plugin.settings).length;
			termsSetting.setDesc(
				`줄바꿈이나 쉼표로 구분하고, 공백 없는 한 단어로 적습니다. 지금 보호 단어 ${count(total)}개(자동 ${count(auto)}개 + 직접 ${count(this.plugin.settings.protectedTerms.length)}개).`,
			);
		};
		renderCount();

		const recalc = new Setting(el).setName("보호 단어 반영");
		let retokenizeBtn: ButtonComponent | null = null;
		// 안내 문구와 버튼(이름·강조)을 같은 판정으로 — 반영이 필요할 때만 강조한다
		const renderStatus = () => {
			const db = this.plugin.db;
			const chunks = db ? dbNum(db, "SELECT COUNT(*) FROM chunks") : 0;
			let text: string;
			let label = "반영하기";
			let recommend = false;
			let running = false;
			if (!db || chunks === 0) {
				text = "색인이 아직 없습니다 — [색인 업데이트] 때 보호 단어가 함께 반영됩니다.";
			} else if (this.plugin.retokenizing) {
				// 진행 기록이 있어도 '멈춤'이 아니다 — 지금 도는 중
				text = "⏳ 반영하는 중입니다 — 진행은 오른쪽 위 알림에 보입니다.";
				label = "반영 중…";
				running = true;
			} else {
				const fp = this.plugin.protectedFp();
				const paused = readRetokenizeProgress(db, fp);
				if (getMeta(db, PROTECTED_FP_KEY) === fp) {
					text = "✅ 보호 단어가 색인에 반영되어 있습니다.";
				} else if (paused) {
					const left = Math.max(0, chunks - paused.done);
					text = `⏸ 중간에 멈췄습니다 — ${count(chunks)}개 중 ${count(paused.done)}개 완료. 버튼을 누르면 남은 ${count(left)}개만 이어서 합니다.`;
					label = `이어서 반영 (남은 ${count(left)}개)`;
					recommend = true;
				} else {
					text = "⚠️ 보호 단어가 바뀌었습니다 — [반영하기]를 누르거나 ‘기본’ 탭에서 [색인 업데이트]를 하면 함께 반영됩니다. API 비용은 없습니다. 단어를 더한 것은 몇 초면 끝나고, 뺀 단어가 있으면 그 단어가 든 조각만 다시 분석합니다.";
					recommend = true;
				}
			}
			recalc.setDesc(text);
			if (retokenizeBtn) {
				retokenizeBtn.setButtonText(label).setDisabled(running);
				if (recommend) retokenizeBtn.setCta();
				else retokenizeBtn.removeCta();
			}
		};
		recalc.addButton((btn) => {
			retokenizeBtn = btn;
			btn.onClick(async () => {
				btn.setButtonText("반영 중…").setDisabled(true);
				await this.plugin.runRetokenize();
				this.refreshAfterWork();
			});
		});
		renderStatus();
	}

	// ───────────────────────── 관리 ─────────────────────────

	/** 색인 현황 · 전체 재색인 · 색인 압축 — 평소에는 누를 일이 없는 것들. */
	private renderIndexAdmin(el: HTMLElement): void {
		const db = this.plugin.db;
		if (!db) {
			this.heading(
				el,
				"🗂 색인",
				this.plugin.dbStatus === "failed"
					? "⚠️ 색인 파일을 불러오지 못했습니다. 옵시디언을 다시 시작해 보세요."
					: "⏳ 색인 파일을 불러오는 중입니다. 다 불러오면 이 화면이 저절로 바뀝니다.",
			);
			return;
		}
		const pageSize = dbNum(db, "PRAGMA page_size");
		const sizeBytes = dbNum(db, "PRAGMA page_count") * pageSize;
		const freeBytes = dbNum(db, "PRAGMA freelist_count") * pageSize;
		this.heading(
			el,
			"🗂 색인",
			`지금 색인: ${mb(sizeBytes)}MB — 노트 ${count(dbNum(db, "SELECT COUNT(*) FROM notes"))}개 · 조각 ${count(dbNum(db, "SELECT COUNT(*) FROM chunks"))}개 · 임베딩 ${count(dbNum(db, "SELECT COUNT(*) FROM embeddings"))}개`,
		);

		new Setting(el)
			.setName("전체 재색인")
			.setDesc(
				"색인을 모두 지우고 처음부터 다시 만듭니다. 임베딩도 전부 새로 만들어 API 비용이 듭니다. 평소에는 ‘기본’ 탭의 [색인 업데이트]로 충분합니다.",
			)
			.addButton((btn) => {
				btn.setButtonText("전체 재색인")
					.setWarning()
					.onClick(async () => {
						// 실수로 눌러도 바로 돌지 않게 — 한 번 더 묻는다(임베딩을 전부 새로 만들어 비용이 든다).
						const embeddings = dbNum(db, "SELECT COUNT(*) FROM embeddings");
						const ok = await confirmModal(this.app, {
							title: "전체 재색인을 시작할까요?",
							body: `색인을 모두 지우고 처음부터 다시 만듭니다.${
								this.plugin.settings.openaiApiKey.trim()
									? ` 임베딩 ${count(embeddings)}개를 전부 새로 만들어 OpenAI API 비용이 듭니다.`
									: ""
							} 노트가 많으면 시간이 오래 걸립니다. 노트를 고친 뒤라면 ‘기본’ 탭의 [색인 업데이트]로 충분합니다.`,
							confirmText: "전체 재색인",
							warning: true,
						});
						if (!ok) return;
						btn.setButtonText("전체 재색인 중…").setDisabled(true);
						await this.plugin.runReindex(true);
						this.refreshAfterWork();
					});
			});

		// 압축을 권하는 조건 — 안내 문구와 버튼 강조가 같은 조건을 쓴다
		const worthCompacting =
			freeBytes >= COMPACT_MIN_FREE_BYTES &&
			freeBytes >= sizeBytes * COMPACT_MIN_FREE_RATIO;
		const compact = new Setting(el).setName("색인 압축");
		if (!isCompactAvailable()) {
			compact.setDesc(
				`${worthCompacting ? `비어 있는 공간이 ${mb(freeBytes)}MB 있습니다. ` : ""}색인 압축은 최신 옵시디언 설치 파일에서만 쓸 수 있습니다(obsidian.md에서 새로 내려받아 설치).`,
			);
			return;
		}
		compact
			.setDesc(
				`${worthCompacting ? `⚠️ 비어 있는 공간이 ${mb(freeBytes)}MB 있습니다 — 눌러서 줄이세요. ` : ""}폴더를 줄이거나 노트를 지운 뒤 남는 빈 공간을 걷어내 색인 파일을 줄입니다. 내용은 그대로이고 API 비용이 없으며, 직전 파일은 index.db.bak로 남습니다.`,
			)
			.addButton((btn) => {
				btn.setButtonText("색인 압축").onClick(async () => {
					btn.setButtonText("압축 중…").setDisabled(true);
					await this.plugin.runCompact();
					this.refreshAfterWork();
				});
				if (worthCompacting) btn.setCta();
			});
	}

	/**
	 * 📚 아주 긴 노트 — 책 한 권을 통째로 넣은 노트처럼 문단이 아주 많은 노트를 보여 주고, 골라서 검색에서 뺀다.
	 * 이런 노트 하나가 색인 시간의 큰 몫을 차지한다(실측: 846문단짜리 책 한 권이 전체 문단의 7%).
	 * 노트 파일은 건드리지 않는다 — 색인만 하지 않는다.
	 */
	private renderLongNotes(el: HTMLElement): void {
		const plugin = this.plugin;
		const db = plugin.db;
		if (!db) return;
		const s = plugin.settings;
		const totalChunks = dbNum(db, "SELECT COUNT(*) FROM chunks");
		const rows =
			db.exec(
				"SELECT note_path, COUNT(*) k FROM chunks GROUP BY note_path HAVING k >= ? ORDER BY k DESC LIMIT ?",
				[LONG_NOTE_CHUNKS, LONG_NOTE_LIST_MAX],
			)[0]?.values ?? [];
		const indexed = new Set(
			(db.exec("SELECT path FROM notes")[0]?.values ?? []).map((r) =>
				String(r[0]),
			),
		);
		// 아직 읽지 않은 큰 파일 — 색인에 들어가기 전에 뺄 수 있게 함께 보여 준다
		const waiting = scanVault(this.app, s)
			.filter((r) => !indexed.has(r.path) && r.size >= LONG_NOTE_BYTES)
			.sort((a, b) => b.size - a.size)
			.slice(0, LONG_NOTE_LIST_MAX);

		this.heading(
			el,
			"📚 아주 긴 노트",
			`책 한 권을 통째로 넣은 노트처럼 문단이 ${LONG_NOTE_CHUNKS}개가 넘는 노트입니다. 이런 노트는 색인에 오래 걸리고, 검색 결과에 같은 노트의 문단이 많이 올라옵니다. [검색에서 빼기]를 누르면 노트는 그대로 두고 검색에서만 뺍니다.`,
		);
		const nameOf = (path: string) =>
			path.replace(/\.md$/, "").split("/").pop() ?? path;
		const folderOf = (path: string) =>
			path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "(볼트 맨 위)";
		const open = (path: string) =>
			void this.app.workspace.openLinkText(path, "", "tab");
		const exclude = async (path: string, chunks: number | null) => {
			const ok = await confirmModal(this.app, {
				title: `‘${nameOf(path)}’를 검색에서 뺄까요?`,
				body: `노트 파일은 그대로 있고, 검색·채팅·이어진 노트에서만 빠집니다.${
					chunks
						? ` 색인에서 문단 ${count(chunks)}개(임베딩 포함)를 지웁니다 — 나중에 [다시 넣기]를 누르면 다시 읽고 임베딩합니다(약 ${Math.max(1, Math.round(chunks * 0.1))}원).`
						: ""
				}`,
				confirmText: "검색에서 빼기",
			});
			if (!ok) return;
			if (await plugin.excludeNote(path)) {
				new Notice(
					`A4P Sermon Desk: ‘${nameOf(path)}’를 검색에서 뺐습니다(노트는 그대로입니다).`,
				);
			}
			this.refreshAfterWork();
		};

		if (rows.length === 0 && waiting.length === 0 && s.excludedNotes.length === 0) {
			el.createDiv({
				cls: "setting-item-description",
				text: `문단이 ${LONG_NOTE_CHUNKS}개가 넘는 노트가 없습니다.`,
			});
			return;
		}
		for (const r of rows) {
			const path = String(r[0]);
			const k = Number(r[1]);
			const share =
				totalChunks > 0 ? Math.round((k / totalChunks) * 1000) / 10 : 0;
			new Setting(el)
				.setName(nameOf(path))
				.setDesc(
					`${folderOf(path)} · 문단 ${count(k)}개(색인 전체의 ${share}%)`,
				)
				.addButton((b) => b.setButtonText("열기").onClick(() => open(path)))
				.addButton((b) =>
					b.setButtonText("검색에서 빼기").onClick(() => exclude(path, k)),
				);
		}
		for (const rec of waiting) {
			new Setting(el)
				.setName(nameOf(rec.path))
				.setDesc(
					`${folderOf(rec.path)} · 아직 읽지 않음 · ${count(Math.round(rec.size / 1024))}KB — 색인하면 문단 약 ${count(Math.max(1, Math.round(rec.size / LONG_NOTE_BYTES_PER_CHUNK)))}개`,
				)
				.addButton((b) => b.setButtonText("열기").onClick(() => open(rec.path)))
				.addButton((b) =>
					b
						.setButtonText("검색에서 빼기")
						.onClick(() => exclude(rec.path, null)),
				);
		}
		if (s.excludedNotes.length > 0) {
			new Setting(el)
				.setName("검색에서 뺀 노트")
				.setDesc("[다시 넣기]를 누르면 다시 검색 대상이 됩니다.");
			for (const path of [...s.excludedNotes]) {
				new Setting(el)
					.setName(nameOf(path))
					.setDesc(`${folderOf(path)} · 검색에서 뺌`)
					.addButton((b) => b.setButtonText("열기").onClick(() => open(path)))
					.addButton((b) =>
						b.setButtonText("다시 넣기").onClick(async () => {
							await plugin.includeNote(path);
							new Notice(
								`A4P Sermon Desk: ‘${nameOf(path)}’를 다시 검색 대상에 넣었습니다 — 문단이 많으면 ‘기본’ 탭의 [색인 업데이트]를 눌러야 읽습니다.`,
								8000,
							);
							this.display();
						}),
					);
			}
		}
	}

	private renderReset(el: HTMLElement): void {
		this.heading(el, "초기화");
		new Setting(el)
			.setName("폴더 설정 초기화")
			.setDesc(
				"검색할 폴더·테마별 점수·제외 폴더만 처음 상태로 되돌립니다. API 키, 주제어 목록, 채팅·메모 설정은 그대로 둡니다.",
			)
			.addButton((btn: ButtonComponent) => {
				btn.setButtonText("초기화")
					.setWarning()
					.onClick(async () => {
						const ok = await confirmModal(this.app, {
							title: "폴더 설정을 초기화할까요?",
							body: `검색 대상 폴더 ${this.plugin.settings.folders.length}개와 테마 ${this.plugin.settings.profiles.length}개의 가중치, 제외 폴더 목록이 지워집니다. API 키·주제어 목록은 유지됩니다. 이 동작은 되돌릴 수 없습니다.`,
							confirmText: "초기화",
							warning: true,
						});
						if (!ok) return;
						const s = this.plugin.settings;
						s.folders = [];
						s.profiles = [];
						s.activeProfileId = "";
						s.excludedFolders = [...DEFAULT_SETTINGS.excludedFolders];
						// normalize가 기본 테마(설교·연구) 백필까지 보장.
						this.plugin.settings = normalizeSettings(s);
						await this.plugin.saveSettings();
						this.plugin.refreshRecallViewsUI();
						this.display();
					});
			});
	}
}
