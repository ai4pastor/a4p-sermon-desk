const OPENAI_URL = "https://api.openai.com/v1/embeddings";
const MODEL = "text-embedding-3-large";
const DIMENSIONS = 1024;
const BATCH_SIZE = 100;
const MAX_RETRIES = 3;
const TIMEOUT_MS = 30000;
/** 속도 제한(429)에 걸렸을 때의 재시도 횟수 — 큰 볼트의 첫 임베딩이 분당 한도에서 포기하지 않게. */
const MAX_RETRIES_RATE_LIMIT = 6;
/** 429 재시도 대기 상한(초) — 서버가 알려 준 시간(Retry-After)도 이 안에서만 따른다. */
const MAX_RATE_LIMIT_WAIT_S = 60;
/** 검색어 임베딩(화면이 기다리는 호출)의 시간 제한 — 넘으면 어휘 검색 결과만 보여 준다. */
const INTERACTIVE_TIMEOUT_MS = 8000;
/** 임베딩 입력 한도(모델 8,191토큰)에 걸리지 않도록 자르는 글자 수 — 한글 한 글자가 1~2토큰쯤이다. */
export const MAX_EMBED_INPUT_CHARS = 6000;

export const EMBEDDING_MODEL = MODEL;
export const EMBEDDING_DIM = DIMENSIONS;

export class MissingApiKeyError extends Error {
	constructor() {
		super(
			"OpenAI API 키가 설정되지 않았습니다. 설정 → A4P Sermon Desk에서 입력해주세요.",
		);
		this.name = "MissingApiKeyError";
	}
}

export class OpenAIEmbedError extends Error {
	constructor(
		public status: number,
		public detail: string,
		/** 서버가 알려 준 재시도 대기 시간(초) — 429의 Retry-After. 없으면 null. */
		public retryAfterS: number | null = null,
	) {
		super(`OpenAI 임베딩 실패 (HTTP ${status}): ${detail}`);
		this.name = "OpenAIEmbedError";
	}
}

interface EmbeddingResponse {
	data: { embedding: number[]; index: number }[];
}

async function postBatch(
	texts: string[],
	apiKey: string,
	timeoutMs: number,
): Promise<Float32Array[]> {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	let res: Response;
	try {
		res = await fetch(OPENAI_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${apiKey}`,
			},
			body: JSON.stringify({
				model: MODEL,
				dimensions: DIMENSIONS,
				input: texts,
			}),
			signal: ctrl.signal,
		});
	} finally {
		clearTimeout(timer);
	}
	if (!res.ok) {
		const text = await res.text();
		const ra = Number(res.headers?.get?.("retry-after"));
		throw new OpenAIEmbedError(
			res.status,
			text.slice(0, 200),
			Number.isFinite(ra) && ra > 0 ? ra : null,
		);
	}
	const json = (await res.json()) as EmbeddingResponse;
	if (json.data.length !== texts.length) {
		throw new Error(
			`OpenAI 임베딩 응답 개수 불일치: 입력 ${texts.length}, 응답 ${json.data.length}`,
		);
	}
	json.data.sort((a, b) => a.index - b.index);
	return json.data.map((d) => Float32Array.from(d.embedding));
}

function isRetryable(status: number): boolean {
	return status === 429 || (status >= 500 && status < 600);
}

/**
 * 다음 재시도까지 기다릴 시간(ms). null이면 그만둔다.
 * 속도 제한(429)은 서버가 알려 준 시간(없으면 2초부터 두 배씩, 최대 32초)을 6번까지,
 * 그 밖의 일시 오류(5xx·네트워크)는 0.5초·1초 뒤 두 번 더.
 */
export function retryDelayMs(e: unknown, attempt: number): number | null {
	if (e instanceof OpenAIEmbedError) {
		if (!isRetryable(e.status)) return null;
		if (e.status === 429) {
			if (attempt >= MAX_RETRIES_RATE_LIMIT - 1) return null;
			const s = e.retryAfterS ?? Math.min(32, 2 * 2 ** attempt);
			return Math.min(MAX_RATE_LIMIT_WAIT_S, s) * 1000;
		}
	}
	if (attempt >= MAX_RETRIES - 1) return null;
	return 500 * 2 ** attempt;
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await fn();
		} catch (e) {
			const delayMs = retryDelayMs(e, attempt);
			if (delayMs === null) throw e;
			await new Promise((r) => setTimeout(r, delayMs));
		}
	}
}

export interface EmbedOptions {
	/**
	 * 화면이 기다리는 호출(검색어 임베딩) — 한 번만, 짧은 시간 제한으로 시도한다.
	 * 오프라인이거나 망이 느릴 때 재시도로 몇십 초씩 결과가 비어 있지 않게(실패하면 호출자가 어휘 검색만 쓴다).
	 */
	interactive?: boolean;
	/**
	 * 뒤에서 조용히 도는 호출(자동 반영) — 다시 시도하지 않되 시간 제한은 넉넉히 둔다. 작업 잠금을 쥔 채
	 * 속도 제한 재시도로 1분씩 기다리지 않게 하되, 묶음이 커서 몇 초 넘게 걸리는 정상 호출은 살린다.
	 */
	noRetry?: boolean;
}

export async function embedTexts(
	texts: string[],
	apiKey: string,
	opts: EmbedOptions = {},
): Promise<Float32Array[]> {
	if (!apiKey || !apiKey.trim()) throw new MissingApiKeyError();
	if (texts.length === 0) return [];
	const out: Float32Array[] = [];
	for (let i = 0; i < texts.length; i += BATCH_SIZE) {
		const batch = texts
			.slice(i, i + BATCH_SIZE)
			.map((t) =>
				t.length > MAX_EMBED_INPUT_CHARS
					? t.slice(0, MAX_EMBED_INPUT_CHARS)
					: t,
			);
		const vecs = opts.interactive
			? await postBatch(batch, apiKey, INTERACTIVE_TIMEOUT_MS)
			: opts.noRetry
				? await postBatch(batch, apiKey, TIMEOUT_MS)
				: await withRetry(() => postBatch(batch, apiKey, TIMEOUT_MS));
		out.push(...vecs);
	}
	return out;
}
