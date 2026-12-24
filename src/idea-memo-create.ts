// 선택 텍스트 → 아이디어 메모 노트 생성(+ 선택적 Templater 템플릿 실행)의 Obsidian 측 오케스트레이터.
// 제목·경로·본문 조립은 순수 모듈 idea-memo.ts가 담당한다. 원본 노트는 건드리지 않는다.

import {
	type App,
	type Editor,
	MarkdownView,
	Notice,
	TFile,
	TFolder,
	normalizePath,
} from "obsidian";
import type WeightedRecallPlugin from "./main";
import {
	composeChatMemo,
	composeIdeaMemo,
	deriveIdeaTitle,
	uniqueIdeaPath,
} from "./idea-memo";
import { calloutAlias } from "./insert";
import { normalizeIdeaCallout } from "./settings";

/** 메모를 만드는 데 필요한 것만 — 플러그인 본체나 패널(뷰)이 넘긴다. */
export type MemoHost = Pick<WeightedRecallPlugin, "app" | "settings">;

/** Templater 내부 API 중 쓰는 부분만 — 단축키 "템플릿 삽입"이 호출하는 메서드와 같다. */
interface TemplaterApi {
	append_template_to_active_file(templateFile: TFile): Promise<void>;
}

interface TemplaterPluginLike {
	templater?: unknown;
	settings?: { templates_folder?: unknown };
}

function templaterPlugin(app: App): TemplaterPluginLike | undefined {
	const plugins = (
		app as unknown as { plugins?: { plugins?: Record<string, unknown> } }
	).plugins?.plugins;
	return plugins?.["templater-obsidian"] as TemplaterPluginLike | undefined;
}

function getTemplater(app: App): TemplaterApi | null {
	const tp = templaterPlugin(app)?.templater as Partial<TemplaterApi> | undefined;
	return typeof tp?.append_template_to_active_file === "function"
		? (tp as TemplaterApi)
		: null;
}

/** Templater가 켜져 있고 템플릿 삽입 API를 쓸 수 있는지(설정 탭 검증용). */
export function hasTemplater(app: App): boolean {
	return getTemplater(app) !== null;
}

/** Templater 설정의 템플릿 폴더 — 템플릿 자동완성 우선 정렬용. 없으면 "". */
export function templaterTemplatesFolder(app: App): string {
	const folder = templaterPlugin(app)?.settings?.templates_folder;
	return typeof folder === "string" ? folder : "";
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Templater가 새 파일을 확인하는 시점(생성 300ms 뒤)을 넉넉히 넘기는 시간. */
const TEMPLATER_HOLD_MS = 800;

/**
 * Templater의 「새 파일이 만들어질 때 실행」이 메모 본문을 훑지 않게 한다.
 * 그 기능은 만든 지 300ms 뒤 노트 전체에서 `<% %>`를 찾아 실행하는데, 메모 본문은 사용자가 고른
 * 남의 글(인용)이라 그 안의 명령이 실행되면 안 된다. Templater는 자기가 처리 중인 경로
 * (`files_with_pending_templates`)는 건너뛰므로, 그 시점이 지날 때까지 이 경로를 넣어 둔다.
 * 우리 템플릿 실행이 일찍 끝나며 경로를 빼 갈 수 있어 짧은 간격으로 다시 넣는다.
 * Templater가 없거나 내부 구조가 다르면 아무것도 하지 않는다.
 */
function holdTemplaterOffNewFile(app: App, path: string): void {
	const pending = (
		templaterPlugin(app)?.templater as
			| { files_with_pending_templates?: Partial<Set<string>> }
			| undefined
	)?.files_with_pending_templates;
	if (
		typeof pending?.add !== "function" ||
		typeof pending.delete !== "function"
	) {
		return;
	}
	const set = pending as Set<string>;
	set.add(path);
	const until = Date.now() + TEMPLATER_HOLD_MS;
	const id = window.setInterval(() => {
		if (Date.now() < until) {
			set.add(path);
			return;
		}
		window.clearInterval(id);
		set.delete(path);
	}, 50);
}

/** openFile 직후 새 노트가 활성 에디터가 될 때까지 잠깐 기다린다(레이스 방지). */
async function waitForActiveEditor(
	app: App,
	file: TFile,
	tries = 10,
	delayMs = 50,
): Promise<MarkdownView | null> {
	for (let i = 0; i < tries; i++) {
		const view = app.workspace.getActiveViewOfType(MarkdownView);
		const ae = app.workspace.activeEditor;
		if (
			view?.file?.path === file.path &&
			ae?.file?.path === file.path &&
			ae.editor
		) {
			return view;
		}
		await sleep(delayMs);
	}
	return null;
}

/**
 * 선택 텍스트로 아이디어 메모를 만든다: 지정 폴더에 새 노트(frontmatter + 인용 콜아웃 + 원본 링크)
 * → 새 탭(소스 모드)에서 열기 → 설정된 템플릿이 있으면 Templater로 실행.
 * 폴더가 없으면 만들지 않고 안내만 한다(플러그인은 메모 노트 외 아무것도 만들지 않는다).
 */
export async function createIdeaMemo(
	plugin: WeightedRecallPlugin,
	editor: Editor,
	sourceFile: TFile | null,
): Promise<void> {
	const { app, settings } = plugin;
	const selection = editor.getSelection();
	if (!selection.trim()) {
		new Notice("A4P Sermon Desk: 아이디어 메모로 만들 텍스트를 먼저 선택하세요");
		return;
	}
	const folder = memoFolder(plugin);
	if (!folder) return;

	const now = new Date();
	const title = deriveIdeaTitle(selection, now);
	const path = uniqueIdeaPath(
		folder.path,
		title,
		(p) => app.vault.getAbstractFileByPath(p) !== null,
	);

	let sourceLink = "";
	if (sourceFile) {
		try {
			sourceLink = app.fileManager.generateMarkdownLink(sourceFile, path);
		} catch {
			sourceLink = `[[${sourceFile.basename}]]`;
		}
	} else {
		new Notice("A4P Sermon Desk: 원본을 알 수 없어 출처 링크 없이 생성합니다");
	}

	await createAndOpenMemo(
		plugin,
		path,
		composeIdeaMemo({
			selection,
			sourceLink,
			calloutType: normalizeIdeaCallout(settings.ideaMemoCallout),
			now,
		}),
		"아이디어 메모",
	);
}

/**
 * 채팅 문답 하나를 노트로 남긴다 — 아이디어 메모와 같은 폴더·같은 템플릿.
 * 질문 콜아웃 + 답 + 근거 문단 링크(답 속 번호와 같은 차례) + `## 내 생각`. 채팅 대화는 저장되지 않으므로
 * 남길 답은 이렇게 노트로 옮긴다.
 */
export async function createChatMemo(
	plugin: MemoHost,
	question: string,
	answer: string,
	sources: { notePath: string; noteTitle: string; heading: string | null }[],
): Promise<void> {
	const { app } = plugin;
	const folder = memoFolder(plugin);
	if (!folder) return;
	const now = new Date();
	const path = uniqueIdeaPath(
		folder.path,
		deriveIdeaTitle(question, now),
		(p) => app.vault.getAbstractFileByPath(p) !== null,
	);
	const sourceLinks = sources.map((s) => {
		const file = app.vault.getAbstractFileByPath(s.notePath);
		const alias = calloutAlias(s.noteTitle, s.heading);
		if (file instanceof TFile) {
			try {
				return app.fileManager.generateMarkdownLink(
					file,
					path,
					s.heading ? `#${s.heading}` : "",
					alias,
				);
			} catch {
				// 아래 기본 모양으로
			}
		}
		return s.heading
			? `[[${s.noteTitle}#${s.heading}|${alias ?? s.noteTitle}]]`
			: `[[${s.noteTitle}]]`;
	});
	await createAndOpenMemo(
		plugin,
		path,
		composeChatMemo({ question, answer, sourceLinks, now }),
		"채팅 문답 노트",
	);
}

/** 메모를 둘 폴더(설정 › 💡 아이디어 메모). 설정이 비었거나 폴더가 없으면 안내하고 null — 폴더는 만들지 않는다. */
function memoFolder(plugin: MemoHost): TFolder | null {
	const folderSetting = plugin.settings.ideaMemoFolder.trim();
	if (!folderSetting) {
		new Notice(
			"A4P Sermon Desk: 메모를 둘 폴더가 설정되지 않았습니다 — 설정 › 기능 › 💡 아이디어 메모의 저장 폴더",
		);
		return null;
	}
	const folderPath = normalizePath(folderSetting);
	const folder = plugin.app.vault.getAbstractFileByPath(folderPath);
	if (!(folder instanceof TFolder)) {
		new Notice(
			`A4P Sermon Desk: 아이디어 메모 폴더를 찾을 수 없습니다: ${folderPath} — 옵시디언에서 먼저 만들어 주세요`,
		);
		return null;
	}
	return folder;
}

/** 메모 노트를 만들어 새 탭에 열고(커서는 `## 내 생각` 아래), 설정된 템플릿이 있으면 Templater로 실행한다. */
async function createAndOpenMemo(
	plugin: MemoHost,
	path: string,
	content: string,
	label: string,
): Promise<void> {
	const { app, settings } = plugin;
	holdTemplaterOffNewFile(app, path);
	let file: TFile;
	try {
		file = await app.vault.create(path, content);
	} catch (e) {
		console.error("[a4p-sermon-desk] memo create failed", e);
		new Notice(
			`A4P Sermon Desk: ${label} 생성 실패 — ${(e as Error).message}`,
		);
		return;
	}

	// 새 탭 + 소스 모드: 새 탭 기본 보기가 읽기 모드면 Templater가 에디터를 찾지 못한다.
	const leaf = app.workspace.getLeaf("tab");
	await leaf.openFile(file, { active: true, state: { mode: "source" } });
	new Notice(`A4P Sermon Desk: ${label} 생성 — ${file.basename}`);

	// 커서를 본문 끝(## 내 생각 아래 빈 줄)에 — 바로 생각을 적을 수 있고,
	// 템플릿을 실행할 때는 그 출력이 콜아웃을 쪼개지 않는다.
	const view = await waitForActiveEditor(app, file);
	if (view) {
		const ed = view.editor;
		const last = ed.lastLine();
		ed.setCursor({ line: last, ch: ed.getLine(last).length });
	}

	const templatePath = settings.ideaMemoTemplate.trim();
	if (!templatePath) return;
	const templater = getTemplater(app);
	if (!templater) {
		new Notice("A4P Sermon Desk: Templater 플러그인이 없어 템플릿을 건너뜁니다");
		return;
	}
	const template = app.vault.getAbstractFileByPath(normalizePath(templatePath));
	if (!(template instanceof TFile)) {
		new Notice(
			`A4P Sermon Desk: 템플릿 파일을 찾을 수 없어 건너뜁니다: ${templatePath}`,
		);
		return;
	}
	if (!view) {
		new Notice(
			"A4P Sermon Desk: 에디터가 준비되지 않아 템플릿을 건너뜁니다 — 메모에서 템플릿 단축키를 직접 누르세요",
		);
		return;
	}
	try {
		await templater.append_template_to_active_file(template);
	} catch (e) {
		console.error("[a4p-sermon-desk] idea memo template failed", e);
		new Notice(
			`A4P Sermon Desk: 템플릿 실행 실패 — ${(e as Error).message}`,
		);
	}
}
