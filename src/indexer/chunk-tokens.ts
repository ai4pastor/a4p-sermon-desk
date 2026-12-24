// 청크의 어휘 토큰 만들기 — 태그 접두와 본문을 따로 분석한다.
//
// 색인에 저장되는 청크 글은 `[태그: a, b] 본문` 모양이다(태그로도 검색에 걸리게). 예전에는 이 글을
// 통째로 분석했는데, 두 가지가 느렸다.
//  · 태그 하나만 바꿔도 그 노트의 모든 문단을 다시 분석했다(분석기는 문단 하나에 0.1~0.5초).
//  · 본문이 영어뿐인 노트도 한글 태그가 붙으면 문단 전체가 한국어 형태소 분석기를 탔다
//    (영어뿐이면 원래 정규식으로 바로 쪼갠다).
// 그래서 본문(머리글 + 글)과 태그 접두를 따로 분석해 이어 붙인다. 태그만 바뀐 문단은 본문 토큰을
// 그대로 두고 태그 부분만 갈아 끼울 수 있다(chunk-reuse.ts swapTagTerms).
import { TAG_PREFIX_RE } from "../markdown-text";
import { tokenize } from "../morpheme";

/** 저장된 청크 글을 태그 접두(`[태그: …]`, 뒤 공백 제외)와 본문으로 가른다. */
export function splitTagPrefix(text: string): { prefix: string; body: string } {
	const m = TAG_PREFIX_RE.exec(text);
	if (!m) return { prefix: "", body: text };
	return { prefix: m[0].trim(), body: text.slice(m[0].length) };
}

/** 태그 접두의 토큰(접두가 없으면 빈 배열). 같은 노트의 문단들은 접두가 같아 한 번만 분석된다(tokenize가 기억). */
export async function tokenizeTagPrefix(prefix: string): Promise<string[]> {
	return prefix ? tokenize(prefix) : [];
}

/**
 * 청크 하나의 토큰 = 본문(머리글 + 글) 토큰 + 태그 접두 토큰.
 * text는 저장된 그대로(접두 포함)를 받는다 — 색인(runIndex)과 재계산(retokenizeAllChunks)이 같은 함수를 쓴다.
 */
export async function tokenizeChunk(
	heading: string | null,
	text: string,
): Promise<string[]> {
	const { prefix, body } = splitTagPrefix(text);
	const main = await tokenize(heading ? `${heading}\n${body}` : body);
	if (!prefix) return main;
	return [...main, ...(await tokenizeTagPrefix(prefix))];
}
