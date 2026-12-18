import { describe, it, expect } from "vitest";
import { folderLabel, formatVerse, parseNoteName } from "../src/related-label";

describe("formatVerse", () => {
	it("구절 이름을 읽는 표기로", () => {
		expect(formatVerse("시25_5")).toBe("시 25:5");
		expect(formatVerse("요14_16-18")).toBe("요 14:16-18");
		expect(formatVerse("고후13_13")).toBe("고후 13:13");
	});
	it("구절이 아니면 그대로", () => {
		expect(formatVerse("삼위일체")).toBe("삼위일체");
		expect(formatVerse("요3")).toBe("요3");
	});
});

describe("parseNoteName", () => {
	it("설교 원고 이름 — 제목과 날짜·구분·본문으로 나눈다", () => {
		expect(parseNoteName("241027_청_기도의 자리1_시25_4-5")).toEqual({
			title: "기도의 자리1",
			date: "24.10.27",
			kind: "청",
			passage: "시 25:4-5",
		});
	});
	it("제목 안의 밑줄은 띄어쓰기로, 끝의 작성 표시는 버린다", () => {
		expect(
			parseNoteName("260215_청_신앙고백 강해12_한 분이신 하나님_고후13_13"),
		).toMatchObject({
			title: "신앙고백 강해12 한 분이신 하나님",
			passage: "고후 13:13",
		});
		expect(
			parseNoteName("261129_청_말씀과 삶2 거울 앞에서_삼하12_1-13_hm"),
		).toMatchObject({ title: "말씀과 삶2 거울 앞에서", passage: "삼하 12:1-13" });
	});
	it("본문이 없는 원고 이름도 날짜·구분은 뗀다", () => {
		expect(parseNoteName("200111_청_겨울 수련회 1")).toEqual({
			title: "겨울 수련회 1",
			date: "20.01.11",
			kind: "청",
			passage: null,
		});
	});
	it("규칙에 맞지 않는 이름은 통째로 제목", () => {
		for (const name of [
			"빛은 어둠 속에서 더 또렷하다",
			"묵상_아침에 드리는 기도",
			"보이지 않는 것을 바라봄_260501_oc",
			"999999_청_날짜가 아닌 숫자",
		]) {
			expect(parseNoteName(name)).toEqual({
				title: name,
				date: null,
				kind: null,
				passage: null,
			});
		}
	});
});

describe("folderLabel", () => {
	it("번호 접두와 연도 폴더를 뗀 가장 가까운 폴더 이름", () => {
		expect(folderLabel("10. 노트/18. 설교조각/a.md")).toBe("설교조각");
		expect(folderLabel("30. 설교/31. 주일예배/2024/b.md")).toBe("주일예배");
		expect(folderLabel("70. 자료/71. 읽을거리/c.md")).toBe("읽을거리");
		expect(folderLabel("맨위.md")).toBe("");
	});
});
