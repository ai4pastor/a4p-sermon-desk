// 임베딩 API 재시도 간격 — 속도 제한(429)은 길게 여러 번, 그 밖의 일시 오류는 짧게 두 번.
import { describe, it, expect } from "vitest";
import { OpenAIEmbedError, retryDelayMs } from "../src/embedder/openai";

describe("retryDelayMs", () => {
	it("고칠 수 없는 오류(400·401)는 다시 시도하지 않는다", () => {
		expect(retryDelayMs(new OpenAIEmbedError(400, "bad"), 0)).toBeNull();
		expect(retryDelayMs(new OpenAIEmbedError(401, "key"), 0)).toBeNull();
	});
	it("429는 2초부터 두 배씩(최대 32초), 여섯 번째에서 그만둔다", () => {
		const e = new OpenAIEmbedError(429, "rate");
		expect([0, 1, 2, 3, 4].map((a) => retryDelayMs(e, a))).toEqual([
			2000, 4000, 8000, 16000, 32000,
		]);
		expect(retryDelayMs(e, 5)).toBeNull();
	});
	it("429에 서버가 알려 준 시간이 있으면 그만큼(60초 안에서) 기다린다", () => {
		expect(retryDelayMs(new OpenAIEmbedError(429, "rate", 7), 0)).toBe(7000);
		expect(retryDelayMs(new OpenAIEmbedError(429, "rate", 600), 0)).toBe(60000);
	});
	it("5xx·네트워크 오류는 0.5초·1초 뒤 두 번 더", () => {
		const e = new OpenAIEmbedError(503, "down");
		expect(retryDelayMs(e, 0)).toBe(500);
		expect(retryDelayMs(e, 1)).toBe(1000);
		expect(retryDelayMs(e, 2)).toBeNull();
		expect(retryDelayMs(new TypeError("Failed to fetch"), 0)).toBe(500);
		expect(retryDelayMs(new TypeError("Failed to fetch"), 2)).toBeNull();
	});
});
