// 지도 창 [링크 삽입]이 들어갈 자리(insert-place.ts).
import { describe, it, expect } from "vitest";
import {
	frontmatterEndLine,
	pickInsertPlace,
	type DocLines,
} from "../src/insert-place";

function doc(text: string): DocLines {
	const lines = text.split("\n");
	return { lineCount: () => lines.length, getLine: (n) => lines[n] ?? "" };
}

const NOTE = [
	"---", // 0
	"tags:", // 1
	"  - 설교", // 2
	"---", // 3
	"# 제목", // 4
	"", // 5
	"하나님은 사랑이시다. 그 사랑은 변하지 않는다.", // 6
	"", // 7
	"둘째 문단", // 8
].join("\n");

const at = (line: number, ch: number) => ({ line, ch });

describe("frontmatterEndLine", () => {
	it("속성 칸이 끝나는 줄 — 없으면 -1", () => {
		expect(frontmatterEndLine(doc(NOTE))).toBe(3);
		expect(frontmatterEndLine(doc("# 제목\n본문"))).toBe(-1);
		expect(frontmatterEndLine(doc("---\n닫히지 않은 속성"))).toBe(-1);
		expect(frontmatterEndLine(doc(""))).toBe(-1);
	});
});

describe("pickInsertPlace", () => {
	it("본문 커서 — 그 자리에, 커서 앞 글을 보여 준다", () => {
		const p = pickInsertPlace(doc(NOTE), at(6, 11), at(6, 11));
		expect(p).toMatchObject({ atEnd: false, pos: at(6, 11), prefix: "", lineNo: 7 });
		expect(p.label).toBe("7번째 줄 · 「하나님은 사랑이시다.」 뒤");
	});

	it("줄 맨 앞·빈 줄·긴 줄", () => {
		expect(pickInsertPlace(doc(NOTE), at(8, 0), at(8, 0)).label).toBe(
			"9번째 줄 맨 앞 · 「둘째 문단」 앞",
		);
		expect(pickInsertPlace(doc(NOTE), at(5, 0), at(5, 0)).label).toBe(
			"6번째 줄 · 빈 줄",
		);
		const long = "가".repeat(40);
		const p = pickInsertPlace(doc(`# 제목\n${long}`), at(1, 40), at(1, 40));
		expect(p.label).toBe(`2번째 줄 · 「…${"가".repeat(24)}」 뒤`);
	});

	it("한 번도 누르지 않은 노트(커서가 본문 첫 줄 맨 앞)는 노트 맨 끝 새 줄", () => {
		// 옵시디언은 새로 연 노트의 커서를 속성 칸 바로 아래 줄 맨 앞에 둔다(개발 볼트 실측 4:0).
		const p = pickInsertPlace(doc(NOTE), at(4, 0), at(4, 0));
		expect(p).toMatchObject({
			atEnd: true,
			pos: at(8, 5),
			prefix: "\n",
			lineNo: 10,
			label: "노트 맨 끝",
		});
		// 속성 칸이 없는 노트도 같다.
		expect(pickInsertPlace(doc("# 제목\n본문"), at(0, 0), at(0, 0)).atEnd).toBe(true);
	});

	it("사용자가 방금 직접 옮긴 커서(moved)는 본문 첫 줄 맨 앞이어도 그 자리 — 속성 칸은 여전히 맨 끝", () => {
		const p = pickInsertPlace(doc(NOTE), at(4, 0), at(4, 0), true);
		expect(p).toMatchObject({ atEnd: false, pos: at(4, 0) });
		expect(pickInsertPlace(doc(NOTE), at(2, 0), at(2, 0), true).atEnd).toBe(true);
	});

	it("커서가 속성 칸 안이면 노트 맨 끝 — 닫는 줄 포함", () => {
		for (const line of [1, 2, 3]) {
			expect(pickInsertPlace(doc(NOTE), at(line, 2), at(line, 2)).atEnd).toBe(true);
		}
		expect(pickInsertPlace(doc(NOTE), at(4, 3), at(4, 3)).atEnd).toBe(false);
		expect(pickInsertPlace(doc(NOTE), at(5, 0), at(5, 0)).atEnd).toBe(false);
	});

	it("맨 끝 줄이 비어 있으면 새 줄을 더 만들지 않는다", () => {
		const p = pickInsertPlace(doc("---\na: 1\n---\n본문\n"), at(1, 0), at(1, 0));
		expect(p).toMatchObject({ atEnd: true, pos: at(4, 0), prefix: "", lineNo: 5 });
		const empty = pickInsertPlace(doc(""), at(0, 0), at(0, 0));
		expect(empty).toMatchObject({ atEnd: true, pos: at(0, 0), prefix: "", lineNo: 1 });
	});

	it("선택한 글은 덮어쓰지 않고 그 끝에 한 칸 띄워 넣는다", () => {
		const p = pickInsertPlace(doc(NOTE), at(6, 0), at(6, 11));
		expect(p).toMatchObject({ atEnd: false, pos: at(6, 11), prefix: " " });
		// 줄바꿈까지 선택했으면 앞 줄 끝.
		const whole = pickInsertPlace(doc(NOTE), at(6, 0), at(7, 0));
		expect(whole.pos).toEqual(at(6, NOTE.split("\n")[6].length));
		expect(whole.prefix).toBe(" ");
	});

	it("방금 넣은 링크 바로 뒤에는 한 칸 띄운다 — 보통 글 뒤에는 붙인다", () => {
		const d = doc("# 제목\n보라 [[요3_16]]");
		expect(pickInsertPlace(d, at(1, 12), at(1, 12)).prefix).toBe(" ");
		expect(pickInsertPlace(d, at(1, 2), at(1, 2)).prefix).toBe("");
	});
});
