// 「이어진 노트」(related.ts) — 링크한 노트·같은 구절·같은 주제.
// 그래프는 metadataCache.resolvedLinks/unresolvedLinks와 같은 모양의 평범한 객체.
import { describe, it, expect } from "vitest";
import { makeMiniDb } from "./helpers/mini-db";
import {
	HUB_MAX_LINKS,
	VERSE_NAME_RE,
	findRelated,
	linkBasename,
	pickPreviewBlock,
	relatedByLinks,
	relatedByTopics,
	type LinkGraph,
	type RelatedScope,
} from "../src/related";
import {
	MAX_DEPTH,
	drillBase,
	frameCount,
	popTo,
	pushFrame,
	relatedFrame,
	rootFrame,
	visiblePanes,
} from "../src/related-map";

const FRAG = "조각/";
const SERMON = "설교/";

/** 검색 폴더는 조각/ 뿐 — 설교 원고·성경 폴더는 범위 밖(원고 폴더를 검색 폴더에 넣지 않은 볼트). */
const scope: RelatedScope = {
	inScope: (p) => p.startsWith(FRAG),
	isExcluded: (p) => p.startsWith(".trash/"),
};

function links(...dests: string[]): Record<string, number> {
	return Object.fromEntries(dests.map((d) => [d, 1]));
}

/**
 * 설교A(고후13_13·요14_16) → 조각 a1·a2
 * 설교B(고후13_13)        → 조각 b1
 * 설교C(요3_16 — 구절 노트 없음)
 * 조각 c1은 본문에서 요14_16을 직접 인용
 */
function makeGraph(): LinkGraph {
	const resolved: LinkGraph["resolved"] = {
		[`${SERMON}설교A.md`]: links(
			`${FRAG}a1.md`,
			`${FRAG}a2.md`,
			"성경/고후13_13.md",
			"성경/요14_16.md",
		),
		[`${SERMON}설교B.md`]: links(`${FRAG}b1.md`, "성경/고후13_13.md"),
		[`${SERMON}설교C.md`]: links(`${FRAG}c1.md`),
		[`${FRAG}a1.md`]: {},
		[`${FRAG}a2.md`]: {},
		[`${FRAG}b1.md`]: {},
		[`${FRAG}c1.md`]: links("성경/요14_16.md"),
		// 구절 노트 자신 — 이웃 절을 링크하지만 후보가 되면 안 된다.
		"성경/고후13_12.md": links("성경/고후13_13.md"),
		"성경/고후13_13.md": {},
		"성경/요14_16.md": {},
		// 범위 밖이고 범위 안 노트도 링크하지 않는 노트 — 후보 아님.
		"기타/메모.md": links("성경/고후13_13.md"),
		// 휴지통·캔버스.
		".trash/옛 설교.md": links(`${FRAG}a1.md`, "성경/고후13_13.md"),
		"지도.canvas": links(`${FRAG}a1.md`),
	};
	const unresolved: LinkGraph["unresolved"] = {
		[`${SERMON}설교C.md`]: links("요3_16"),
	};
	return { resolved, unresolved };
}

/** a1이 구절 둘을 본문에서 직접 인용하는 그래프 — 조각이 자기 구절로 이어지는 경우. */
function makeGraphOwnVerses(): LinkGraph {
	const g = makeGraph();
	g.resolved[`${FRAG}a1.md`] = links("성경/고후13_13.md", "성경/요14_16.md");
	return g;
}

describe("linkBasename · VERSE_NAME_RE", () => {
	it("경로·확장자를 떼고 NFC로", () => {
		expect(linkBasename("성경/고후13_13.md")).toBe("고후13_13");
		expect(linkBasename("요3_16")).toBe("요3_16");
		expect(linkBasename("요3_16".normalize("NFD"))).toBe("요3_16");
	});
	it("구절 이름만 통과", () => {
		for (const ok of ["요3_16", "고후13_13", "요일4_8", "요14_16-18"]) {
			expect(VERSE_NAME_RE.test(ok)).toBe(true);
		}
		for (const no of ["요한복음 3장", "삼위일체", "260215_청_설교", "요3"]) {
			expect(VERSE_NAME_RE.test(no)).toBe(false);
		}
	});
});

describe("relatedByLinks", () => {
	it("조각 → 링크한 노트는 원래 설교(휴지통·캔버스 제외)", () => {
		const r = relatedByLinks(`${FRAG}a1.md`, makeGraph(), scope);
		expect(r.sources.map((s) => s.path)).toEqual([`${SERMON}설교A.md`]);
	});

	it("구절이 없는 조각은 원래 설교의 구절을 빌리지 않는다 — 같은 구절 없음", () => {
		const r = relatedByLinks(`${FRAG}a1.md`, makeGraph(), scope);
		expect(r.sources.map((s) => s.path)).toEqual([`${SERMON}설교A.md`]);
		expect(r.verses).toEqual([]);
	});

	it("원고를 기준 삼으면 원고의 구절로 같은 구절 노트를 찾는다", () => {
		const r = relatedByLinks(`${SERMON}설교A.md`, makeGraph(), scope);
		// 설교B: 범위 밖이지만 범위 안 조각을 링크한 원고 → 후보. c1: 범위 안 + 요14_16 인용.
		expect(r.verses.map((v) => v.path).sort()).toEqual(
			[`${FRAG}c1.md`, `${SERMON}설교B.md`].sort(),
		);
		const b = r.verses.find((v) => v.path === `${SERMON}설교B.md`);
		expect(b?.shared).toEqual(["고후13_13"]);
		// 구절 노트 자신·범위와 무관한 메모·형제 조각(a2)은 나오지 않는다.
		const paths = r.verses.map((v) => v.path);
		expect(paths).not.toContain("성경/고후13_12.md");
		expect(paths).not.toContain("기타/메모.md");
		expect(paths).not.toContain(`${FRAG}a2.md`);
	});

	it("자기 구절이 있으면 그 구절만 쓴다", () => {
		const r = relatedByLinks(`${FRAG}c1.md`, makeGraph(), scope);
		expect(r.verses.map((v) => v.path)).toEqual([`${SERMON}설교A.md`]);
		expect(r.verses[0].shared).toEqual(["요14_16"]);
	});

	it("구절 노트가 없는(빨간 링크) 구절도 이름으로 잇는다 — NFD 표기 포함", () => {
		const g = makeGraph();
		g.resolved[`${SERMON}설교D.md`] = links(`${FRAG}b1.md`);
		g.unresolved[`${SERMON}설교D.md`] = links("요3_16".normalize("NFD"));
		const r = relatedByLinks(`${SERMON}설교C.md`, g, scope);
		expect(r.verses.map((v) => v.path)).toEqual([`${SERMON}설교D.md`]);
		expect(r.verses[0].shared).toEqual(["요3_16"]);
	});

	it("링크가 아주 많은 모음 노트(허브)는 따라가지 않는다", () => {
		const g = makeGraph();
		const many = Array.from(
			{ length: HUB_MAX_LINKS + 1 },
			(_, i) => `기타/n${i}.md`,
		);
		g.resolved["모음/교리 위키.md"] = links(
			`${FRAG}a1.md`,
			"성경/고후13_13.md",
			...many,
		);
		const r = relatedByLinks(`${FRAG}a1.md`, g, scope);
		expect(r.sources.map((s) => s.path)).toEqual([`${SERMON}설교A.md`]);
		expect(r.verses.map((v) => v.path)).not.toContain("모음/교리 위키.md");
	});

	it("같은 폴더 노트를 많이 링크한 원고가 앞에 온다", () => {
		const g = makeGraph();
		g.resolved["아이디어/메모.md"] = links(`${FRAG}a1.md`);
		const r = relatedByLinks(`${FRAG}a1.md`, g, scope);
		expect(r.sources.map((s) => s.path)).toEqual([
			`${SERMON}설교A.md`,
			"아이디어/메모.md",
		]);
	});

	it("흔한 구절보다 드문 구절을 함께 가진 노트가 앞에 온다", () => {
		const g = makeGraph();
		// 요14_16은 c1만, 고후13_13은 설교B·E·F가 인용 → c1이 1위.
		for (const n of ["E", "F"]) {
			g.resolved[`${SERMON}설교${n}.md`] = links(
				`${FRAG}b1.md`,
				"성경/고후13_13.md",
			);
		}
		const r = relatedByLinks(`${SERMON}설교A.md`, g, scope);
		expect(r.verses[0].path).toBe(`${FRAG}c1.md`);
	});

	it("조각과 그 조각을 품은 원고가 같은 구절로 함께 걸리면 조각만 남긴다", () => {
		const g = makeGraph();
		g.resolved[`${FRAG}g1.md`] = links("성경/요14_16.md");
		g.resolved[`${SERMON}설교G.md`] = links(`${FRAG}g1.md`, "성경/요14_16.md");
		const r = relatedByLinks(`${FRAG}c1.md`, g, scope);
		const paths = r.verses.map((v) => v.path);
		expect(paths).toContain(`${FRAG}g1.md`);
		expect(paths).not.toContain(`${SERMON}설교G.md`);
		// 조각을 품지 않은 원고(설교A — 조각 a1·a2에는 구절이 없다)는 그대로.
		expect(paths).toContain(`${SERMON}설교A.md`);
	});

	it("원고를 기준 삼으면 자기 조각은 같은 구절에 나오지 않는다", () => {
		const g = makeGraph();
		g.resolved[`${FRAG}g1.md`] = links("성경/요14_16.md");
		g.resolved[`${SERMON}설교G.md`] = links(`${FRAG}g1.md`, "성경/요14_16.md");
		const r = relatedByLinks(`${SERMON}설교G.md`, g, scope);
		const paths = r.verses.map((v) => v.path);
		expect(paths).not.toContain(`${FRAG}g1.md`);
		expect(paths).toContain(`${FRAG}c1.md`);
	});

	it("원고에 조각에 없는 겹친 구절이 더 있으면 원고도 남긴다", () => {
		const g = makeGraph();
		g.resolved[`${FRAG}h1.md`] = links("성경/요14_16.md");
		g.resolved[`${SERMON}설교H.md`] = links(
			`${FRAG}h1.md`,
			"성경/요14_16.md",
			"성경/고후13_13.md",
		);
		const r = relatedByLinks(`${SERMON}설교A.md`, g, scope);
		const paths = r.verses.map((v) => v.path);
		expect(paths).toContain(`${FRAG}h1.md`);
		expect(paths).toContain(`${SERMON}설교H.md`);
	});
});

describe("relatedByTopics", () => {
	const all = () => true;

	async function makeDb() {
		const m = await makeMiniDb();
		for (const p of ["a1", "a2", "b1", "c1", "d1"]) m.addNote(`${FRAG}${p}.md`);
		// 흔한 키 "하나님"이 허브로 걸러지도록 노트를 넉넉히(5% 초과이면서 30개 초과).
		for (let i = 0; i < 40; i++) {
			m.addNote(`${FRAG}x${i}.md`);
			m.addTag(`${FRAG}x${i}.md`, "하나님");
		}
		m.addLexiconKey(`${FRAG}a1.md`, "doctrine", "삼위일체");
		m.addLexiconKey(`${FRAG}a1.md`, "doctrine", "성령님");
		m.addTag(`${FRAG}a1.md`, "하나님");
		m.addTag(`${FRAG}a1.md`, "고후13_13");
		// b1: 키워드 둘 다 공유 / c1: 하나만 / d1: 흔한 키와 구절 키만
		m.addLexiconKey(`${FRAG}b1.md`, "doctrine", "삼위일체");
		m.addLexiconKey(`${FRAG}b1.md`, "doctrine", "성령님");
		m.addLexiconKey(`${FRAG}c1.md`, "doctrine", "삼위일체");
		m.addTag(`${FRAG}d1.md`, "하나님");
		m.addTag(`${FRAG}d1.md`, "고후13_13");
		// a2: 둘 다 공유하지만 형제라 skip으로 빠진다.
		m.addLexiconKey(`${FRAG}a2.md`, "doctrine", "삼위일체");
		m.addLexiconKey(`${FRAG}a2.md`, "doctrine", "성령님");
		return m;
	}

	it("키워드를 둘 이상 함께 가진 노트만 — 흔한 키·구절 키·형제는 근거가 아니다", async () => {
		const m = await makeDb();
		const skip = new Set([`${FRAG}a1.md`, `${FRAG}a2.md`]);
		const r = relatedByTopics(m.db, `${FRAG}a1.md`, ["doctrine"], all, skip);
		expect(r.map((x) => x.path)).toEqual([`${FRAG}b1.md`]);
		expect(r[0].shared.sort()).toEqual(["삼위일체", "성령님"]);
		m.close();
	});

	it("활성 테마가 쓰지 않는 사전의 키워드는 보지 않는다", async () => {
		const m = await makeDb();
		const r = relatedByTopics(
			m.db,
			`${FRAG}a1.md`,
			[],
			all,
			new Set([`${FRAG}a1.md`]),
		);
		expect(r).toEqual([]);
		m.close();
	});

	it("범위 밖(테마 0점) 노트는 빠진다", async () => {
		const m = await makeDb();
		const r = relatedByTopics(
			m.db,
			`${FRAG}a1.md`,
			["doctrine"],
			(p) => p !== `${FRAG}b1.md`,
			new Set([`${FRAG}a1.md`, `${FRAG}a2.md`]),
		);
		expect(r).toEqual([]);
		m.close();
	});
});

describe("findRelated", () => {
	it("세 그룹을 차례로 — 앞 그룹에 나온 노트는 뒤에서 빼고, 빈 그룹은 없다", async () => {
		const m = await makeMiniDb();
		for (const p of ["a1", "b1", "c1"]) m.addNote(`${FRAG}${p}.md`);
		for (const p of ["a1", "b1", "c1"]) {
			m.addLexiconKey(`${FRAG}${p}.md`, "doctrine", "삼위일체");
			m.addLexiconKey(`${FRAG}${p}.md`, "doctrine", "성령님");
		}
		const groups = findRelated(
			`${FRAG}a1.md`,
			makeGraphOwnVerses(),
			scope,
			m.db,
			["doctrine"],
		);
		expect(groups.map((g) => g.kind)).toEqual(["source", "verse", "topic"]);
		// c1은 같은 구절에 이미 나왔으므로 같은 주제에는 b1만.
		expect(groups[2].items.map((i) => i.path)).toEqual([`${FRAG}b1.md`]);
		m.close();
	});

	it("DB가 없으면 링크 그룹만, 관계가 없으면 빈 배열", () => {
		const g = makeGraphOwnVerses();
		expect(
			findRelated(`${FRAG}a1.md`, g, scope, null, []).map((x) => x.kind),
		).toEqual(["source", "verse"]);
		expect(findRelated("기타/메모.md", { resolved: { "기타/메모.md": {} }, unresolved: {} }, scope, null, [])).toEqual([]);
	});
});

describe("pickPreviewBlock", () => {
	const note = [
		"---",
		'성경구절: ["[[히9_14]]"]',
		"---",
		"# 제목",
		"",
		"첫 문단입니다.",
		"",
		"## [[흠 없는 제물]]",
		"",
		"- 그리스도의 피가 [[히9_14]] 양심을 깨끗하게 한다",
		"- 둘째 줄",
		"",
		"마지막 문단 [[롬5_8]] 과 [[히9_14]] 를 함께 인용.",
	].join("\n");

	it("근거가 가장 많이 든 문단을 고른다(속성은 보지 않는다)", () => {
		expect(pickPreviewBlock(note, ["히9_14", "롬5_8"])).toBe(
			"마지막 문단 [[롬5_8]] 과 [[히9_14]] 를 함께 인용.",
		);
		expect(pickPreviewBlock(note, ["히9_14"])).toContain("그리스도의 피가");
	});

	it("고른 것이 제목 줄뿐이면 다음 문단을 붙인다", () => {
		const out = pickPreviewBlock(note, ["흠 없는 제물"]);
		expect(out.startsWith("## [[흠 없는 제물]]")).toBe(true);
		expect(out).toContain("그리스도의 피가");
	});

	it("근거가 본문에 없으면 첫 문단, 길면 자른다", () => {
		expect(pickPreviewBlock(note, ["요3_16"])).toBe("첫 문단입니다.");
		expect(pickPreviewBlock(note, [])).toBe("첫 문단입니다.");
		const long = pickPreviewBlock("가".repeat(2000), []);
		expect(long.length).toBe(701);
		// 노트에 인용해 넣을 때는 자르지 않는다.
		expect(pickPreviewBlock("가".repeat(2000), [], Infinity).length).toBe(2000);
		expect(pickPreviewBlock("---\na: 1\n---\n", ["x"])).toBe("");
	});
});

describe("related-map 스택", () => {
	const center = { path: `${FRAG}a1.md`, terms: ["삼위일체"], peekText: "본문", shared: [] };
	const groupsOf = (path: string) => findRelated(path, makeGraphOwnVerses(), scope, null, []);

	it("relatedFrame — 링크한 노트의 근거는 기준 노트 이름, 나머지는 함께 가진 구절", () => {
		const f = relatedFrame(2, `${FRAG}a1.md`, groupsOf(`${FRAG}a1.md`));
		expect(f.originPath).toBe(`${FRAG}a1.md`);
		expect(f.sections.map((s) => s.kind)).toEqual(["source", "verse"]);
		expect(f.sections[0].items[0].terms).toEqual(["a1"]);
		const b = f.sections[1].items.find((i) => i.path === `${SERMON}설교B.md`);
		expect(b?.terms).toEqual(["고후13_13"]);
		expect(frameCount(f)).toBe(3);
	});

	it("화면은 마지막 두 프레임 — 타고 들어가면 오른쪽이 왼쪽으로 밀린다", () => {
		const stack = [rootFrame(1, center)];
		expect(visiblePanes(stack)).toEqual({ left: null, right: stack[0] });
		pushFrame(stack, relatedFrame(2, center.path, groupsOf(center.path)));
		pushFrame(stack, relatedFrame(3, `${SERMON}설교B.md`, groupsOf(`${SERMON}설교B.md`)));
		const { left, right } = visiblePanes(stack);
		expect(left?.id).toBe(2);
		expect(right?.originPath).toBe(`${SERMON}설교B.md`);
	});

	it("뒤로·경로 칩 — popTo는 잘라낸 프레임을 돌려준다", () => {
		const stack = [rootFrame(1, center)];
		for (let i = 2; i <= 4; i++) pushFrame(stack, relatedFrame(i, `n${i}.md`, []));
		expect(popTo(stack, 2).map((f) => f.id)).toEqual([3, 4]);
		expect(stack.map((f) => f.id)).toEqual([1, 2]);
		expect(popTo(stack, 9)).toEqual([]);
	});

	it("왼쪽 칸에서 다른 노트를 누르면 맨 위를 갈아 끼운다(형제 교체)", () => {
		const stack = [rootFrame(1, center)];
		pushFrame(stack, relatedFrame(2, center.path, []));
		pushFrame(stack, relatedFrame(3, "x.md", []));
		expect(drillBase(stack, stack[2])).toBe(3); // 오른쪽에서 → 그대로 쌓기
		expect(drillBase(stack, stack[1])).toBe(2); // 왼쪽에서 → 프레임 3을 버리고 쌓기
	});

	it("깊이 상한을 넘으면 뿌리는 남기고 가장 오래된 프레임부터 버린다", () => {
		const stack = [rootFrame(1, center)];
		let dropped: number[] = [];
		for (let i = 2; i <= MAX_DEPTH + 3; i++) {
			dropped = dropped.concat(
				pushFrame(stack, relatedFrame(i, `n${i}.md`, [])).map((f) => f.id),
			);
		}
		expect(stack.length).toBe(MAX_DEPTH);
		expect(stack[0].id).toBe(1);
		expect(dropped).toEqual([2, 3, 4]);
	});
});
