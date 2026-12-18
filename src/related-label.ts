// 이어진 노트 표시용 이름 다듬기 — 순수 모듈(obsidian 무의존).
// 파일 이름 그대로(`241027_청_기도의 자리1_시25_4-5` · `시25_5`)는 읽기 어렵다.
// 제목만 크게 두고 날짜·구분·본문은 꼬리표로 떼어 내며, 구절은 「시 25:5」로 보여 준다.

const VERSE_RE = /^([가-힣]{1,3})(\d{1,3})_(\d{1,3}(?:-\d{1,3})?)$/;

/** 구절 노트 이름 → 읽는 표기. `시25_5` → `시 25:5`, `요14_16-18` → `요 14:16-18`. 구절이 아니면 그대로. */
export function formatVerse(name: string): string {
	const m = VERSE_RE.exec(name);
	return m ? `${m[1]} ${m[2]}:${m[3]}` : name;
}

export interface NoteLabel {
	/** 크게 보일 제목. */
	title: string;
	/** `24.10.27` — 설교 원고 이름(날짜_구분_제목_본문)일 때만. */
	date: string | null;
	/** `청` 같은 구분. */
	kind: string | null;
	/** 읽는 표기의 본문(`시 25:4-5`). */
	passage: string | null;
}

/**
 * 설교 원고 이름 규칙(날짜_구분_제목_본문[_꼬리])을 풀어 제목과 꼬리표로 나눈다.
 * 규칙에 맞지 않는 이름은 통째로 제목.
 */
export function parseNoteName(basename: string): NoteLabel {
	const plain: NoteLabel = {
		title: basename,
		date: null,
		kind: null,
		passage: null,
	};
	const m = /^(\d{2})(\d{2})(\d{2})_([^_\d]{1,6})_(.+)$/.exec(basename);
	if (!m) return plain;
	const [, yy, mm, dd, kind] = m;
	const month = Number(mm);
	const day = Number(dd);
	if (month < 1 || month > 12 || day < 1 || day > 31) return plain;
	// 끝의 작성 표시(_hm · _oc 등)는 버린다.
	let rest = m[5].replace(/_[a-z]{2,8}$/, "");
	let passage: string | null = null;
	const p = /^(.+)_([가-힣]{1,3}\d{1,3}_\d{1,3}(?:-\d{1,3})?)$/.exec(rest);
	if (p) {
		rest = p[1];
		passage = formatVerse(p[2]);
	}
	const title = rest.replace(/_/g, " ").trim();
	if (!title) return plain;
	return { title, date: `${yy}.${mm}.${dd}`, kind, passage };
}

/** 노트가 든 폴더의 짧은 이름 — 번호 접두(`180. `)와 연도 폴더(`2024`)는 뗀다. 맨 위면 빈 문자열. */
export function folderLabel(path: string): string {
	const parts = path.split("/").slice(0, -1);
	for (let i = parts.length - 1; i >= 0; i--) {
		if (/^\d{4}$/.test(parts[i])) continue;
		const name = parts[i].replace(/^\d+\.\s*/, "").trim();
		if (name) return name;
	}
	return "";
}
