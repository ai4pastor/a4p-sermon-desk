// 원고 속 「조각의 복사 문단」 합치기 — 검색 결과(foldFragmentCopies)와 지도 미리보기(fragmentOutline).
// 예시 이름은 모두 지어낸 것이다.
import { describe, it, expect } from "vitest";
import type { HybridHit } from "../src/search/hybrid";
import { dedupeHits, foldFragmentCopies } from "../src/search/dedupe";
import { fragmentOutline, headingLinkTarget } from "../src/related";
import { relatedFrame } from "../src/related-map";

function hit(partial: Partial<HybridHit>): HybridHit {
	return {
		chunkId: 1,
		notePath: "n.md",
		noteTitle: "n",
		heading: null,
		preview: "",
		fullText: "",
		categoryId: "internal",
		noteWeight: 1,
		rrfScore: 0,
		finalScore: 1,
		bm25Rank: null,
		vectorRank: null,
		bm25Score: null,
		vectorScore: null,
		headingMatched: false,
		matchedQueryTerms: 0,
		queryTermsTotal: 0,
		...partial,
	};
}

const SERMON = "Sermons/240101_청_새해의 약속.md";
const FRAG_A = "Fragments/약속은 기다림을 견디게 한다.md";
const FRAG_B = "Fragments/기다림은 버려진 시간이 아니다.md";

const TEXT_A =
	"- 약속을 받은 사람은 기다리는 시간을 다르게 산다\n- 기다림이 길어져도 약속하신 분을 보기 때문이다";

/** 원고 청크 — 기본은 조각 A와 같은 글(색인 태그 접두만 다르다). */
const sermonChunk = (
	id: number,
	heading: string | null,
	score: number,
	fullText = `[태그: 설교, 청소년부] ${TEXT_A}`,
) =>
	hit({
		chunkId: id,
		notePath: SERMON,
		noteTitle: "240101_청_새해의 약속",
		heading,
		finalScore: score,
		fullText,
	});
const fragA = hit({
	chunkId: 10,
	notePath: FRAG_A,
	noteTitle: "약속은 기다림을 견디게 한다",
	finalScore: 0.6,
	fullText: `[태그: 약속, 기다림] ${TEXT_A}`,
});

describe("headingLinkTarget", () => {
	it("위키링크 하나로만 된 머리글에서 노트 이름을 꺼낸다", () => {
		expect(headingLinkTarget("[[약속은 기다림을 견디게 한다]]")).toBe(
			"약속은 기다림을 견디게 한다",
		);
		expect(headingLinkTarget(" [[Fragments/조각 이름|보이는 이름]] ")).toBe(
			"조각 이름",
		);
		expect(headingLinkTarget("[[조각 이름#소제목]]")).toBe("조각 이름");
	});
	it("글이 섞였거나 링크가 아니면 null", () => {
		expect(headingLinkTarget("서론 [[조각 이름]]")).toBeNull();
		expect(headingLinkTarget("[[가]] [[나]]")).toBeNull();
		expect(headingLinkTarget("원본 설교문")).toBeNull();
		expect(headingLinkTarget(null)).toBeNull();
		expect(headingLinkTarget("[[]]")).toBeNull();
	});
});

describe("foldFragmentCopies — 원고의 복사 문단을 조각 하나로", () => {
	it("조각이 결과에 있으면 원고의 그 문단을 빼고 조각에 원고를 적는다", () => {
		const out = foldFragmentCopies([
			sermonChunk(1, "[[약속은 기다림을 견디게 한다]]", 0.9),
			fragA,
		]);
		expect(out.map((h) => h.chunkId)).toEqual([10]);
		expect(out[0].copiedIn).toEqual([
			{ path: SERMON, title: "240101_청_새해의 약속" },
		]);
	});

	it("원고의 다른 글(원본 설교문)은 따로 남는다", () => {
		const out = dedupeHits(
			foldFragmentCopies([
				sermonChunk(1, "[[약속은 기다림을 견디게 한다]]", 0.9),
				sermonChunk(2, "원본 설교문", 0.4, "원고에만 있는 긴 글."),
				fragA,
			]),
		);
		const sermon = out.find((h) => h.notePath === SERMON)!;
		expect(sermon.chunkId).toBe(2);
		expect(sermon.noteHitCount).toBe(1);
		expect(sermon.copiedIn).toBeUndefined();
		expect(out.find((h) => h.notePath === FRAG_A)!.copiedIn).toHaveLength(1);
	});

	it("조각 노트가 결과에 없으면 원고 문단을 그대로 둔다", () => {
		const input = [
			sermonChunk(1, "[[기다림은 버려진 시간이 아니다]]", 0.9),
			fragA,
		];
		const out = foldFragmentCopies(input);
		expect(out.map((h) => h.chunkId)).toEqual([1, 10]);
		expect(out.every((h) => h.copiedIn === undefined)).toBe(true);
	});

	it("머리글만 조각을 가리키고 글이 다르면 합치지 않는다(목차 머리글 아래 `---` 등)", () => {
		for (const text of ["---", "조각을 풀어 쓴 전혀 다른 원문 녹취 문단이 여기에 길게 이어진다."]) {
			const input = [
				sermonChunk(1, "[[약속은 기다림을 견디게 한다]]", 0.9, text),
				fragA,
			];
			expect(foldFragmentCopies(input)).toBe(input);
		}
	});

	it("조각이 원고 문단의 일부(또는 그 반대)로 통째 들어 있으면 같은 글로 본다", () => {
		const out = foldFragmentCopies([
			sermonChunk(
				1,
				"[[약속은 기다림을 견디게 한다]]",
				0.9,
				`${TEXT_A}\n- 원고에서 한 줄 덧붙임`,
			),
			fragA,
		]);
		expect(out.map((h) => h.chunkId)).toEqual([10]);
	});

	it("같은 이름의 노트가 둘이면 어느 쪽인지 모르므로 합치지 않는다", () => {
		const twin = hit({
			chunkId: 11,
			notePath: "Other/약속은 기다림을 견디게 한다.md",
			noteTitle: "약속은 기다림을 견디게 한다",
			fullText: TEXT_A,
		});
		const out = foldFragmentCopies([
			sermonChunk(1, "[[약속은 기다림을 견디게 한다]]", 0.9),
			fragA,
			twin,
		]);
		expect(out).toHaveLength(3);
	});

	it("조각 하나가 원고 둘에 들어 있으면 둘 다 적고, 같은 원고는 한 번만", () => {
		const other = hit({
			chunkId: 5,
			notePath: "Sermons/250105_대_다시 약속.md",
			noteTitle: "250105_대_다시 약속",
			heading: "[[약속은 기다림을 견디게 한다]]",
			fullText: TEXT_A,
		});
		const out = foldFragmentCopies([
			sermonChunk(1, "[[약속은 기다림을 견디게 한다]]", 0.9),
			sermonChunk(3, "[[약속은 기다림을 견디게 한다|같은 조각]]", 0.2),
			other,
			fragA,
		]);
		expect(out).toHaveLength(1);
		expect(out[0].copiedIn?.map((s) => s.path)).toEqual([
			SERMON,
			"Sermons/250105_대_다시 약속.md",
		]);
	});

	it("자기 자신을 가리키는 머리글·보통 머리글은 건드리지 않고, 합칠 것이 없으면 같은 배열", () => {
		const self = hit({
			chunkId: 20,
			notePath: FRAG_B,
			noteTitle: "기다림은 버려진 시간이 아니다",
			heading: "[[기다림은 버려진 시간이 아니다]]",
		});
		const input = [self, sermonChunk(2, "적용", 0.3, "적용 글")];
		expect(foldFragmentCopies(input)).toBe(input);
	});

	it("한글 자모 분리(NFD) 경로도 같은 이름으로 본다", () => {
		const nfd = hit({
			chunkId: 30,
			notePath: FRAG_A.normalize("NFD"),
			noteTitle: "약속은 기다림을 견디게 한다".normalize("NFD"),
			fullText: TEXT_A.normalize("NFD"),
		});
		const out = foldFragmentCopies([
			sermonChunk(1, "[[약속은 기다림을 견디게 한다]]", 0.9),
			nfd,
		]);
		expect(out.map((h) => h.chunkId)).toEqual([30]);
	});
});

describe("fragmentOutline — 지도에서 원고 미리보기", () => {
	const md = [
		"---",
		"created: 2024-01-01",
		"---",
		"## [[약속은 기다림을 견디게 한다]]",
		"",
		"조각과 글자까지 같은 문단.",
		"",
		"## [[기다림은 버려진 시간이 아니다]]",
		"",
		"둘째 조각.",
		"",
		"# 원본 설교문",
		"",
		"원고 글.",
	].join("\n");

	it("기준 조각을 품은 원고면 조각 목차를 돌려주고 지금 조각에 표시한다", () => {
		const out = fragmentOutline(md, "약속은 기다림을 견디게 한다")!;
		expect(out.split("\n")).toEqual([
			"이 노트에 든 조각 2개",
			"",
			"- **[[약속은 기다림을 견디게 한다]]** ← 지금 보는 조각",
			"- [[기다림은 버려진 시간이 아니다]]",
		]);
		expect(out).not.toContain("조각과 글자까지 같은 문단");
	});

	it("그 조각을 머리글로 품지 않았으면 null(본문에서 링크만 한 노트)", () => {
		expect(fragmentOutline(md, "다른 조각")).toBeNull();
		expect(
			fragmentOutline("본문에서 [[약속은 기다림을 견디게 한다]]를 언급", "약속은 기다림을 견디게 한다"),
		).toBeNull();
	});
});

describe("relatedFrame — 링크한 노트에만 기준 노트 이름을 싣는다", () => {
	it("source는 originName, 나머지는 없음", () => {
		const f = relatedFrame(2, FRAG_A, [
			{ kind: "source", items: [{ path: SERMON, shared: [] }] },
			{ kind: "topic", items: [{ path: FRAG_B, shared: ["약속"] }] },
		] as never);
		expect(f.sections[0].items[0].originName).toBe(
			"약속은 기다림을 견디게 한다",
		);
		expect(f.sections[1].items[0].originName).toBeUndefined();
	});
});
