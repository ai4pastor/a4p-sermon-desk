import { describe, it, expect } from "vitest";
import {
	USAGES,
	USAGE_PRESETS,
	applyUsage,
	normalizeUsage,
	type Usage,
} from "../src/usage";
import {
	DEFAULT_SETTINGS,
	DEFAULT_CHAT_ROLE_RESEARCH,
	DEFAULT_CHAT_ROLE_SERMON,
	defaultChatRole,
	normalizeSettings,
} from "../src/settings";
import { chatSystemPrompt } from "../src/chat/rag";

describe("쓰임새 프리셋", () => {
	it("네 가지 모두 빈 칸 없이 채워져 있고, 예시 질문은 3개 넘게 있다", () => {
		for (const u of USAGES) {
			const p = USAGE_PRESETS[u];
			for (const v of [
				p.label,
				p.notes,
				p.purpose,
				p.lexiconNames,
				p.lexiconDomain,
				p.quoteRule,
				...p.themes,
				...p.chatRoles,
			]) {
				expect(v.trim().length).toBeGreaterThan(0);
			}
			expect(p.themes[0]).not.toBe(p.themes[1]);
			expect(p.examples.length).toBeGreaterThan(3);
			expect(new Set(p.examples).size).toBe(p.examples.length);
		}
	});

	it("「설교 준비」는 쓰임새가 생기기 전의 문구 그대로다", () => {
		const p = USAGE_PRESETS.sermon;
		expect(p.themes).toEqual(["설교", "연구"]);
		expect(DEFAULT_CHAT_ROLE_SERMON).toBe(
			"한국 개신교 목회자의 설교 준비를 돕는 조수",
		);
		expect(DEFAULT_CHAT_ROLE_RESEARCH).toBe(
			"목회자의 연구·논문·강의 준비를 돕는 조수",
		);
		expect(p.notes).toBe("설교·묵상");
		expect(chatSystemPrompt("x")).toContain(
			"- 성경 인용과 용어는 자료에 쓰인 표기를 따르세요.",
		);
	});

	it("다른 쓰임새의 문구에는 설교·성경 이야기가 없다", () => {
		for (const u of USAGES.filter((x) => x !== "sermon")) {
			const p = USAGE_PRESETS[u];
			const all = [
				p.label,
				p.notes,
				p.purpose,
				p.lexiconNames,
				p.lexiconDomain,
				p.quoteRule,
				...p.themes,
				...p.chatRoles,
				...p.examples,
			].join(" ");
			expect(all).not.toMatch(/설교|묵상|성경|목회|교리|신학/);
			expect(chatSystemPrompt("x", p.quoteRule)).not.toContain("성경");
		}
	});

	it("normalizeUsage — 모르는 값·없는 값은 「설교 준비」", () => {
		expect(normalizeUsage(undefined)).toBe("sermon");
		expect(normalizeUsage("blog")).toBe("sermon");
		expect(normalizeUsage(3)).toBe("sermon");
		expect(normalizeUsage("work")).toBe("work");
	});

	it("defaultChatRole — 쓰임새를 안 주면 예전과 같고, 주면 그 쓰임새의 역할", () => {
		expect(defaultChatRole("default")).toBe(DEFAULT_CHAT_ROLE_SERMON);
		expect(defaultChatRole("research")).toBe(DEFAULT_CHAT_ROLE_RESEARCH);
		expect(defaultChatRole("p123")).toBe(DEFAULT_CHAT_ROLE_SERMON);
		expect(defaultChatRole("research", "work")).toBe(
			USAGE_PRESETS.work.chatRoles[1],
		);
	});
});

describe("applyUsage", () => {
	const fresh = () => ({
		usage: "sermon" as Usage,
		profiles: [
			{ id: "default", name: "설교", chatRole: DEFAULT_CHAT_ROLE_SERMON },
			{ id: "research", name: "연구", chatRole: DEFAULT_CHAT_ROLE_RESEARCH },
		],
	});

	it("손대지 않은 기본 테마는 이름·역할이 새 쓰임새의 것으로 바뀐다", () => {
		const s = fresh();
		applyUsage(s, "writing");
		expect(s.usage).toBe("writing");
		expect(s.profiles.map((p) => p.name)).toEqual(["글쓰기", "자료 조사"]);
		expect(s.profiles.map((p) => p.chatRole)).toEqual(
			USAGE_PRESETS.writing.chatRoles,
		);
	});

	it("다시 「설교 준비」로 돌아오면 처음과 같다", () => {
		const s = fresh();
		applyUsage(s, "work");
		applyUsage(s, "sermon");
		expect(s).toEqual(fresh());
	});

	it("직접 고친 이름·역할과 직접 만든 테마는 그대로 둔다", () => {
		const s = fresh();
		s.profiles[0].name = "주일 설교";
		s.profiles[1].chatRole = "내가 적은 역할";
		s.profiles.push({ id: "p9", name: "설교", chatRole: "따로 만든 테마" });
		applyUsage(s, "study");
		expect(s.profiles[0].name).toBe("주일 설교");
		expect(s.profiles[0].chatRole).toBe(USAGE_PRESETS.study.chatRoles[0]);
		expect(s.profiles[1].name).toBe("연구");
		expect(s.profiles[1].chatRole).toBe("내가 적은 역할");
		expect(s.profiles[2]).toEqual({
			id: "p9",
			name: "설교",
			chatRole: "따로 만든 테마",
		});
	});

	it("같은 이름의 테마가 이미 있으면 이름은 바꾸지 않는다", () => {
		const s = fresh();
		s.profiles.push({ id: "p9", name: "업무", chatRole: "x" });
		applyUsage(s, "work");
		expect(s.profiles[0].name).toBe("설교");
		expect(s.profiles[1].name).toBe("기획");
	});
});

describe("normalizeSettings와 쓰임새", () => {
	it("쓰임새가 없는 예전 설정은 「설교 준비」 — 기본 테마도 예전 그대로", () => {
		const legacy = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
		delete legacy.usage;
		const out = normalizeSettings(legacy as never);
		expect(out.usage).toBe("sermon");
		expect(out.profiles.map((p) => p.name)).toEqual(["설교", "연구"]);
		expect(out.profiles[0].chatRole).toBe(DEFAULT_CHAT_ROLE_SERMON);
	});

	it("쓰임새를 고른 새 설정은 그 쓰임새의 기본 테마로 채워진다", () => {
		const out = normalizeSettings({ ...DEFAULT_SETTINGS, usage: "study" });
		expect(out.usage).toBe("study");
		expect(out.profiles.map((p) => p.name)).toEqual(["공부", "연구"]);
		expect(out.profiles.map((p) => p.chatRole)).toEqual(
			USAGE_PRESETS.study.chatRoles,
		);
	});

	it("이미 있는 테마는 쓰임새가 달라도 건드리지 않는다", () => {
		const out = normalizeSettings({
			...DEFAULT_SETTINGS,
			usage: "work",
			profiles: [
				{
					id: "default",
					name: "설교",
					weights: {},
					lexiconIds: [],
					chatRole: "내 역할",
				},
			],
		});
		expect(out.profiles[0].name).toBe("설교");
		expect(out.profiles[0].chatRole).toBe("내 역할");
	});
});
