// 쓰임새 — 무엇에 쓰는지에 따라 기본 테마 이름·채팅 역할·예시 질문·안내 문구를 바꾼다.
// 순수 모듈(obsidian 무의존). 검색·색인은 쓰임새와 무관하다.
// 「설교 준비」 값은 쓰임새가 생기기 전의 문구와 글자 하나까지 같다(기존 사용자 화면 불변).

export type Usage = "sermon" | "writing" | "study" | "work";

export const USAGES: Usage[] = ["sermon", "writing", "study", "work"];

export interface UsagePreset {
	/** 고르는 칸에 보이는 이름. */
	label: string;
	/** 기본 테마 두 개(id `default` · `research`)의 이름. */
	themes: [string, string];
	/** 그 두 테마의 기본 채팅 역할("당신은 ○○입니다"). */
	chatRoles: [string, string];
	/** 내가 쓴 글을 가리키는 말 — 「○○ 폴더를 넣으면」 · 「직접 쓴 ○○·메모」. */
	notes: string;
	/** 「○○에 쓰는 폴더만 남기고」. */
	purpose: string;
	/** 어휘 사전 이름 예시. */
	lexiconNames: string;
	/** 어휘 사전 분야 칸의 예시. */
	lexiconDomain: string;
	/** 채팅 인용 규칙 한 줄. */
	quoteRule: string;
	/** 빈 채팅 화면의 예시 질문(열 때마다 3개를 뽑는다). */
	examples: string[];
}

const NEUTRAL_QUOTE_RULE = "인용과 용어는 자료에 쓰인 표기를 따르세요.";

export const USAGE_PRESETS: Record<Usage, UsagePreset> = {
	sermon: {
		label: "설교 준비",
		themes: ["설교", "연구"],
		chatRoles: [
			"한국 개신교 목회자의 설교 준비를 돕는 조수",
			"목회자의 연구·논문·강의 준비를 돕는 조수",
		],
		notes: "설교·묵상",
		purpose: "설교 준비",
		lexiconNames: "교리, 개념",
		lexiconDomain: "한국 기독교 신학",
		quoteRule: "성경 인용과 용어는 자료에 쓰인 표기를 따르세요.",
		examples: [
			"'은혜'를 내 설교에서 어떻게 정의했었지?",
			"시편 23편 관련 내 묵상을 요약해줘",
			"청소년 설교에 쓸 만한 십자가 예화가 있을까?",
			"'회개'를 다룬 설교 예화 모아줘",
			"요한복음 3장 본문으로 설교한 적 있나?",
			"어린이 설교에 쓸 만한 감사 이야기 찾아줘",
			"최근 묵상에서 반복된 주제가 뭐야?",
			"'믿음과 행함'에 대해 내가 정리한 내용 알려줘",
			"성탄절 설교에서 내가 강조했던 포인트는?",
			"'기도'에 관한 내 노트들을 요약해줘",
		],
	},
	writing: {
		label: "글쓰기",
		themes: ["글쓰기", "자료 조사"],
		chatRoles: [
			"글을 쓰는 사람의 초고 작성을 돕는 조수",
			"글감과 자료 조사를 돕는 조수",
		],
		notes: "글·초고",
		purpose: "글쓰기",
		lexiconNames: "주제, 개념",
		lexiconDomain: "글쓰기·인문 교양",
		quoteRule: NEUTRAL_QUOTE_RULE,
		examples: [
			"'습관'에 대해 내가 쓴 글을 요약해줘",
			"여행 메모 중에 글감으로 쓸 만한 이야기가 있을까?",
			"지난 글에서 내가 자주 쓴 비유를 모아줘",
			"'실패'를 다룬 내 메모들을 정리해줘",
			"이번 글 첫머리에 쓸 만한 인용문을 찾아줘",
			"독서 메모에서 '행복'에 관한 문장 찾아줘",
			"예전에 쓴 글 중에 가족 이야기가 나온 것은?",
			"최근 메모에서 반복되는 주제가 뭐야?",
		],
	},
	study: {
		label: "공부·연구",
		themes: ["공부", "연구"],
		chatRoles: [
			"공부한 내용을 정리하고 복습하도록 돕는 조수",
			"연구·논문·보고서 준비를 돕는 조수",
		],
		notes: "강의 노트·독서 노트",
		purpose: "공부·연구",
		lexiconNames: "개념, 용어",
		lexiconDomain: "전공 분야(예: 교육학)",
		quoteRule: NEUTRAL_QUOTE_RULE,
		examples: [
			"'인지 부조화'를 내 노트에서 어떻게 정리했었지?",
			"지난 강의 노트에서 중요한 개념을 모아줘",
			"이 주제로 읽은 논문 메모를 요약해줘",
			"두 이론의 차이를 내 노트 기준으로 비교해줘",
			"독서 노트에서 '동기'에 관한 문장 찾아줘",
			"보고서 서론에 쓸 만한 근거가 내 노트에 있을까?",
			"최근 공부한 내용에서 반복되는 주제가 뭐야?",
			"내가 아직 답을 적지 않은 질문이 있었나?",
		],
	},
	work: {
		label: "업무 기록",
		themes: ["업무", "기획"],
		chatRoles: [
			"업무 기록과 회의록에서 필요한 내용을 찾아 주는 조수",
			"기획서·보고서 작성을 돕는 조수",
		],
		notes: "회의록·업무 일지",
		purpose: "업무",
		lexiconNames: "프로젝트, 용어",
		lexiconDomain: "업무 분야(예: 마케팅)",
		quoteRule: NEUTRAL_QUOTE_RULE,
		examples: [
			"지난 회의에서 정한 일정이 뭐였지?",
			"'예산' 이야기가 나온 회의록을 모아줘",
			"이 고객과 나눈 이야기를 요약해줘",
			"지난 분기 회고에서 나온 개선점을 정리해줘",
			"비슷한 문제를 예전에 어떻게 해결했었지?",
			"기획서에 쓸 만한 근거 자료가 내 노트에 있을까?",
			"최근 업무 메모에서 반복되는 문제가 뭐야?",
			"담당자가 정해지지 않은 일이 있었나?",
		],
	},
};

/** 저장된 값 정제 — 모르는 값·없는 값은 「설교 준비」(쓰임새가 생기기 전 사용자). */
export function normalizeUsage(v: unknown): Usage {
	return USAGES.includes(v as Usage) ? (v as Usage) : "sermon";
}

/** 기본 테마 두 개의 id — 이름·역할을 쓰임새에 맞춰 바꾸는 대상. */
const PRESET_PROFILE_IDS = ["default", "research"] as const;

/**
 * 쓰임새를 바꾼다. 기본 테마 두 개의 이름·채팅 역할은 **손대지 않은 것만**(지금 쓰임새의 기본값과
 * 같은 것만) 새 쓰임새의 기본값으로 바꾼다 — 직접 고친 이름·역할, 직접 만든 테마는 그대로.
 */
export function applyUsage(
	s: {
		usage: Usage;
		profiles: { id: string; name: string; chatRole: string }[];
	},
	next: Usage,
): void {
	const from = USAGE_PRESETS[s.usage];
	const to = USAGE_PRESETS[next];
	PRESET_PROFILE_IDS.forEach((id, i) => {
		const p = s.profiles.find((x) => x.id === id);
		if (!p) return;
		const nameTaken = s.profiles.some(
			(x) => x !== p && x.name === to.themes[i],
		);
		if (p.name === from.themes[i] && !nameTaken) p.name = to.themes[i];
		if (p.chatRole === from.chatRoles[i]) p.chatRole = to.chatRoles[i];
	});
	s.usage = next;
}
