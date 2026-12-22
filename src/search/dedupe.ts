import type { HybridHit } from "./hybrid";
import { headingLinkTarget, linkBasename } from "../related";
import { stripTagPrefix } from "../markdown-text";

/** 글 비교용 — 색인이 붙인 태그 접두와 공백 차이를 지운다. */
function comparableText(t: string): string {
	return stripTagPrefix(t).replace(/\s+/g, " ").trim().normalize("NFC");
}

/** 한쪽이 다른 쪽을 통째로 품을 때 이보다 짧으면 같은 글로 보지 않는다(`---` 같은 조각글 방지). */
const COPY_MIN_CHARS = 30;

function sameText(a: string, b: string): boolean {
	if (!a || !b) return false;
	if (a === b) return true;
	const [short, long] = a.length <= b.length ? [a, b] : [b, a];
	return short.length >= COPY_MIN_CHARS && long.includes(short);
}

/**
 * 원고 속 「조각의 복사 문단」을 조각 카드 하나로 합친다.
 * 설교 원고는 조각 노트와 글자까지 같은 문단을 `## [[조각 이름]]` 머리글 아래에 품는다. 그 조각 노트가
 * 같은 결과에 있고 **글이 실제로 같으면** 원고 쪽 문단은 빼고, 조각 히트에 어느 원고에 들어 있는지
 * (copiedIn)를 적는다. 머리글만 조각을 가리키고 글은 다른 경우(참고 자료의 목차 머리글 등),
 * 조각 노트가 결과에 없는 경우(검색 폴더 밖 등), 같은 이름의 노트가 둘 이상인 경우는 그대로 둔다.
 * 색인을 고치지 않고 질의 때 판정한다(chunks.heading에 이미 있다).
 */
export function foldFragmentCopies(hits: HybridHit[]): HybridHit[] {
	const pathsByName = new Map<string, Set<string>>();
	const textsByPath = new Map<string, string[]>();
	for (const h of hits) {
		const name = linkBasename(h.notePath);
		const set = pathsByName.get(name) ?? new Set<string>();
		set.add(h.notePath);
		pathsByName.set(name, set);
		const texts = textsByPath.get(h.notePath) ?? [];
		texts.push(comparableText(h.fullText));
		textsByPath.set(h.notePath, texts);
	}
	const copiedIn = new Map<string, { path: string; title: string }[]>();
	const kept: HybridHit[] = [];
	for (const h of hits) {
		const target = headingLinkTarget(h.heading);
		const owners = target ? pathsByName.get(target) : undefined;
		const fragment =
			owners && owners.size === 1 ? [...owners][0] : undefined;
		const mine = fragment ? comparableText(h.fullText) : "";
		if (
			!fragment ||
			fragment === h.notePath ||
			!(textsByPath.get(fragment) ?? []).some((t) => sameText(mine, t))
		) {
			kept.push(h);
			continue;
		}
		const list = copiedIn.get(fragment) ?? [];
		if (!list.some((s) => s.path === h.notePath)) {
			list.push({ path: h.notePath, title: h.noteTitle });
		}
		copiedIn.set(fragment, list);
	}
	if (copiedIn.size === 0) return hits;
	return kept.map((h) => {
		const list = copiedIn.get(h.notePath);
		return list ? { ...h, copiedIn: list } : h;
	});
}

export function canonicalTitle(t: string): string {
	// 사본 접미어만 접는다. 단순 "공백+숫자"를 접으면
	// "시편 23"/"시편 100" 같은 정당한 시리즈 노트가 하나로 합쳐진다.
	return t
		.replace(/\s+복사본(\s+\d+)?$/, "")
		.replace(/\s+copy(\s+\d+)?$/i, "")
		.trim();
}

export function dedupeHits(hits: HybridHit[]): HybridHit[] {
	const byPath = new Map<string, HybridHit>();
	const countByPath = new Map<string, number>();
	for (const h of hits) {
		countByPath.set(h.notePath, (countByPath.get(h.notePath) ?? 0) + 1);
		const cur = byPath.get(h.notePath);
		if (!cur || h.finalScore > cur.finalScore) byPath.set(h.notePath, h);
	}
	// 같은 노트의 다른 매칭 청크 수를 대표 히트에 실어 "+N 문단" 표시에 쓴다.
	for (const [p, best] of byPath) {
		byPath.set(p, { ...best, noteHitCount: countByPath.get(p) ?? 1 });
	}
	const byTitle = new Map<string, HybridHit>();
	for (const h of byPath.values()) {
		const titleKey = canonicalTitle(h.noteTitle);
		const cur = byTitle.get(titleKey);
		const better =
			!cur ||
			h.noteWeight > cur.noteWeight ||
			(h.noteWeight === cur.noteWeight && h.finalScore > cur.finalScore);
		if (better) byTitle.set(titleKey, h);
	}
	return [...byTitle.values()].sort((a, b) => b.finalScore - a.finalScore);
}
