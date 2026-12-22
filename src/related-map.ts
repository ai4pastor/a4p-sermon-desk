// 이어진 노트 지도의 화면 스택 — 순수 모듈(obsidian 무의존, 모달은 이 결과를 DOM에 옮기기만 한다).
// Zotero 브릿지의 참고문헌·피인용 드릴다운과 같은 형태:
//   화면은 늘 "마지막 두 프레임"만 보여 준다 — 왼쪽은 맥락(기준 노트가 든 목록), 오른쪽은 그 노트와 이어진 노트.
//   오른쪽에서 타고 들어가면 오른쪽이 왼쪽으로 밀리고, 경로 칩·뒤로·Esc로 돌아온다.
import { linkBasename, type RelatedGroup, type RelatedKind } from "./related";

export interface MapNodeSpec {
	path: string;
	/** 미리보기·전체에서 찾아 표시할 근거(함께 가진 구절·키워드 / 링크한 노트면 기준 노트 이름). */
	terms: string[];
	/** 미리보기로 쓸 글이 이미 있으면(검색에 걸린 문단) 파일에서 고르지 않는다. */
	peekText: string | null;
	/** 카드에 보일 근거 칩. */
	shared: string[];
	/**
	 * 링크한 노트일 때 기준 노트 이름 — 이 노트가 기준 노트를 `## [[이름]]`으로 품은 원고면
	 * 미리보기에 같은 문단 대신 조각 목차를 보여 준다.
	 */
	originName?: string;
}

export interface MapSection {
	/** 뿌리 프레임(검색 결과 노트 하나)은 null. */
	kind: RelatedKind | null;
	items: MapNodeSpec[];
}

export interface MapFrame {
	id: number;
	/** 이 목록이 뻗어 나온 기준 노트. 뿌리 프레임은 null. */
	originPath: string | null;
	sections: MapSection[];
}

/** 스택 최대 깊이 — 넘으면 뿌리 다음의 가장 오래된 프레임부터 버린다. */
export const MAX_DEPTH = 12;

/** 뿌리 — 검색 결과 노트 하나만 든 목록. */
export function rootFrame(id: number, center: MapNodeSpec): MapFrame {
	return { id, originPath: null, sections: [{ kind: null, items: [center] }] };
}

/** originPath와 이어진 노트 목록. 링크한 노트는 기준 노트를 링크한 자리(기준 노트 이름)를 근거로 삼는다. */
export function relatedFrame(
	id: number,
	originPath: string,
	groups: RelatedGroup[],
): MapFrame {
	const originName = linkBasename(originPath);
	return {
		id,
		originPath,
		sections: groups.map((g) => ({
			kind: g.kind,
			items: g.items.map((it) => ({
				path: it.path,
				terms: g.kind === "source" ? [originName] : it.shared,
				peekText: null,
				shared: it.shared,
				...(g.kind === "source" ? { originName } : {}),
			})),
		})),
	};
}

export function frameCount(frame: MapFrame): number {
	return frame.sections.reduce((n, s) => n + s.items.length, 0);
}

/** 지금 화면에 놓을 두 프레임 — 좌(맥락)·우(현재). 깊이 1이면 우만. */
export function visiblePanes(stack: MapFrame[]): {
	left: MapFrame | null;
	right: MapFrame | null;
} {
	if (stack.length === 0) return { left: null, right: null };
	if (stack.length === 1) return { left: null, right: stack[0] };
	return { left: stack[stack.length - 2], right: stack[stack.length - 1] };
}

/** index번째부터 잘라낸다(앞의 index개만 남긴다). 제거된 프레임을 돌려준다 — 스택은 제자리에서 바뀐다. */
export function popTo(stack: MapFrame[], index: number): MapFrame[] {
	const at = Math.max(0, index);
	if (at >= stack.length) return [];
	return stack.splice(at);
}

/** 프레임 추가 — MAX_DEPTH를 넘으면 stack[1]부터 버린다(뿌리 보존). 버린 프레임을 돌려준다. */
export function pushFrame(stack: MapFrame[], frame: MapFrame): MapFrame[] {
	stack.push(frame);
	const dropped: MapFrame[] = [];
	while (stack.length > MAX_DEPTH && stack.length > 2) {
		dropped.push(...stack.splice(1, 1));
	}
	return dropped;
}

/**
 * fromFrame의 노트에서 타고 들어갈 때 스택을 어디까지 남길지.
 * 오른쪽(맨 위)에서 누르면 그대로 쌓고, 왼쪽(그 아래)에서 다른 노트를 누르면 맨 위를 갈아 끼운다(형제 교체).
 */
export function drillBase(stack: MapFrame[], fromFrame: MapFrame): number {
	const at = stack.indexOf(fromFrame);
	return at < 0 ? stack.length : at + 1;
}
