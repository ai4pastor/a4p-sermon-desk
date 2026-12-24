import { describe, it, expect } from "vitest";
import {
	DEFAULT_SETTINGS,
	DEFAULT_CHAT_MODEL,
	DEFAULT_CHAT_TOP_K,
	DEFAULT_IDEA_CALLOUT,
	normalizeIdeaCallout,
	clampChatTopK,
	clampWeight10,
	weightToInternal,
	internalToWeight10,
	parseDoctrineRaw,
	migrateToFlat,
	migrateLegacySettings,
	normalizeSettings,
	isUnderFolder,
	isPathExcluded,
	longestPrefixFolder,
	getFolderWeight,
	getActiveProfile,
	scopeWeight10,
	resolveWeight10,
	makeWeightResolver,
	mirrorActiveWeights,
	foldersFingerprint,
	getActiveLexicons,
	lexiconIndexFingerprint,
	DEFAULT_CHAT_ROLE_SERMON,
	DEFAULT_CHAT_ROLE_RESEARCH,
	SETTINGS_VERSION,
	type WeightedRecallSettings,
} from "../src/settings";

function settingsWith(
	partial: Partial<WeightedRecallSettings>,
): WeightedRecallSettings {
	return { ...DEFAULT_SETTINGS, ...partial };
}

describe("clampWeight10 / weight 변환", () => {
	it("0~10 정수로 클램프한다", () => {
		expect(clampWeight10(-3)).toBe(0);
		expect(clampWeight10(11)).toBe(10);
		expect(clampWeight10(5.6)).toBe(6);
		expect(clampWeight10(NaN)).toBe(0);
		expect(clampWeight10(Infinity)).toBe(0);
	});

	it("UI 점수 ↔ 내부 배율 왕복이 보존된다", () => {
		for (let w = 0; w <= 10; w++) {
			expect(internalToWeight10(weightToInternal(w))).toBe(w);
		}
		expect(weightToInternal(10)).toBeCloseTo(1.5);
	});
});

describe("isUnderFolder — 폴더 경계 매칭", () => {
	it("트레일링 슬래시가 없어도 형제 폴더에 오매칭되지 않는다", () => {
		expect(isUnderFolder("Sermons2/a.md", "Ser")).toBe(false);
		expect(isUnderFolder("Sermons2/a.md", "Sermons")).toBe(false);
		expect(isUnderFolder("Sermons/a.md", "Sermons")).toBe(true);
	});

	it("트레일링 슬래시 유무와 무관하게 하위 경로를 매칭한다", () => {
		expect(isUnderFolder("A/B/c.md", "A/")).toBe(true);
		expect(isUnderFolder("A/B/c.md", "A")).toBe(true);
		expect(isUnderFolder("A/B/c.md", "A/B/")).toBe(true);
		expect(isUnderFolder("A2/c.md", "A/")).toBe(false);
	});

	it("빈 폴더 문자열은 아무것도 매칭하지 않는다", () => {
		expect(isUnderFolder("A/b.md", "")).toBe(false);
	});
});

describe("isPathExcluded / longestPrefixFolder / getFolderWeight", () => {
	const s = settingsWith({
		excludedFolders: [".trash/", "Private"],
		folders: [
			{ path: "Notes/", groupId: "internal", weight: 5 },
			{ path: "Notes/Sermons/", groupId: "internal", weight: 10 },
			{ path: "External/", groupId: "external", weight: 3 },
		],
	});

	it("제외 폴더를 경계 기준으로 판정한다", () => {
		expect(isPathExcluded(s, ".trash/x.md")).toBe(true);
		expect(isPathExcluded(s, "Private/x.md")).toBe(true);
		expect(isPathExcluded(s, "Private2/x.md")).toBe(false);
	});

	it("가장 구체적인(긴) 폴더를 고른다", () => {
		expect(longestPrefixFolder(s, "Notes/Sermons/a.md")?.weight).toBe(10);
		expect(longestPrefixFolder(s, "Notes/a.md")?.weight).toBe(5);
		expect(longestPrefixFolder(s, "Elsewhere/a.md")).toBeUndefined();
	});

	it("weight 0 폴더·제외 경로는 null을 반환한다", () => {
		const z = settingsWith({
			folders: [{ path: "Zero/", groupId: "internal", weight: 0 }],
			excludedFolders: ["X/"],
		});
		expect(getFolderWeight(z, "Zero/a.md")).toBeNull();
		expect(getFolderWeight(z, "X/a.md")).toBeNull();
	});
});

describe("parseDoctrineRaw", () => {
	it("위키링크·큰따옴표 형식을 인식하고 이모지/별칭을 제거한다", () => {
		const raw = '- [[🔖 칭의|의롭다하심]]\n- "성화"\n- [[구원]]';
		const keys = parseDoctrineRaw(raw);
		expect(keys).toContain("칭의");
		expect(keys).toContain("성화");
		expect(keys).toContain("구원");
	});

	it("작은따옴표는 인식하지 않는다", () => {
		expect(parseDoctrineRaw("'회개'")).toEqual([]);
	});
});

describe("마이그레이션", () => {
	it("migrateToFlat — 카테고리 모델을 평면 모델로 변환한다", () => {
		const legacy = {
			settingsVersion: 1,
			categories: [
				{ id: "sermon", isExternal: false },
				{ id: "raw", isExternal: true },
			],
			folders: [
				{ path: "Sermons/", categoryId: "sermon", weight: 0.75 },
				{ path: "Raw/", categoryId: "raw", weight: 1.5 },
			],
			excludedFolders: [".trash/"],
			openaiApiKey: "k",
		};
		const flat = migrateToFlat(legacy);
		expect(flat).not.toBeNull();
		expect(flat?.folders).toEqual([
			{ path: "Sermons/", groupId: "internal", weight: 5 },
			{ path: "Raw/", groupId: "external", weight: 10 },
		]);
		expect(flat?.autoSearch).toBe(false);
		expect(flat?.openaiApiKey).toBe("k");
	});

	it("migrateToFlat — 현재 버전 데이터는 null", () => {
		expect(migrateToFlat({ settingsVersion: 2, folders: [] })).toBeNull();
	});

	it("migrateLegacySettings — folderWeights 형식을 변환한다", () => {
		const legacy = {
			folderWeights: [{ path: "A/", weight: 0.75 }],
		};
		const out = migrateLegacySettings(legacy);
		expect(out?.folders).toEqual([
			{ path: "A/", groupId: "internal", weight: 5 },
		]);
		expect(out?.autoSearch).toBe(false);
	});

	it("마이그레이션 결과에 chatModel 기본값이 포함된다", () => {
		const flat = migrateToFlat({
			settingsVersion: 1,
			categories: [],
			folders: [],
		});
		expect(flat?.chatModel).toBe(DEFAULT_CHAT_MODEL);
		const legacy = migrateLegacySettings({ folderWeights: [] });
		expect(legacy?.chatModel).toBe(DEFAULT_CHAT_MODEL);
	});

	it("마이그레이션 결과에 insertMode 기본값(link)이 포함된다", () => {
		const flat = migrateToFlat({
			settingsVersion: 1,
			categories: [],
			folders: [],
		});
		expect(flat?.insertMode).toBe("link");
		const legacy = migrateLegacySettings({ folderWeights: [] });
		expect(legacy?.insertMode).toBe("link");
	});

	it("마이그레이션 결과에 아이디어 메모 3필드 기본값이 포함된다", () => {
		const flat = migrateToFlat({
			settingsVersion: 1,
			categories: [],
			folders: [],
		});
		expect(flat?.ideaMemoFolder).toBe("");
		expect(flat?.ideaMemoTemplate).toBe("");
		expect(flat?.ideaMemoCallout).toBe("quote");
		const legacy = migrateLegacySettings({ folderWeights: [] });
		expect(legacy?.ideaMemoFolder).toBe("");
		expect(legacy?.ideaMemoTemplate).toBe("");
		expect(legacy?.ideaMemoCallout).toBe("quote");
	});
});

describe("normalizeSettings", () => {
	it("잘못된 값을 기본값으로 보정하고 autoSearch를 boolean으로 강제한다", () => {
		const messy = {
			...DEFAULT_SETTINGS,
			relevanceThreshold: 99,
			autoSearch: "yes" as unknown as boolean,
			folders: [
				{ path: "A/", groupId: "external", weight: 22 },
				null as never,
			],
		};
		const out = normalizeSettings(messy);
		expect(out.relevanceThreshold).toBe(10);
		expect(out.autoSearch).toBe(false);
		expect(out.folders).toEqual([
			{ path: "A/", groupId: "external", weight: 10 },
		]);
	});

	it("chatTopK를 3~20 정수로 클램프한다", () => {
		expect(clampChatTopK(1)).toBe(3);
		expect(clampChatTopK(99)).toBe(20);
		expect(clampChatTopK(12.6)).toBe(13);
		expect(clampChatTopK(undefined)).toBe(DEFAULT_CHAT_TOP_K);
		expect(clampChatTopK(NaN)).toBe(DEFAULT_CHAT_TOP_K);
		const out = normalizeSettings(
			settingsWith({ chatTopK: 999 as never }),
		);
		expect(out.chatTopK).toBe(20);
	});

	it("유효하지 않은 chatModel은 기본값으로 보정한다", () => {
		const out = normalizeSettings(
			settingsWith({ chatModel: "gpt-99" as never }),
		);
		expect(out.chatModel).toBe(DEFAULT_CHAT_MODEL);
		const ok = normalizeSettings(settingsWith({ chatModel: "gpt-6.1-terra" }));
		expect(ok.chatModel).toBe("gpt-6.1-terra");
		// 종료된 모델을 골라 둔 설정은 기본 모델로 옮겨진다
		for (const gone of ["gpt-5-mini", "gpt-4o-mini", "gpt-4.1-mini"]) {
			const moved = normalizeSettings(
				settingsWith({ chatModel: gone as never }),
			);
			expect(moved.chatModel).toBe("gpt-6-luna");
		}
	});

	it("insertMode — 기본 link, 무효/누락 값은 link로, callout은 유지", () => {
		expect(DEFAULT_SETTINGS.insertMode).toBe("link");
		expect(
			normalizeSettings(settingsWith({ insertMode: "bogus" as never }))
				.insertMode,
		).toBe("link");
		// 0.7.0 이전 data.json에는 필드가 없다.
		expect(
			normalizeSettings(settingsWith({ insertMode: undefined as never }))
				.insertMode,
		).toBe("link");
		expect(
			normalizeSettings(settingsWith({ insertMode: "callout" })).insertMode,
		).toBe("callout");
	});

	it("아이디어 메모 — 기본 빈 폴더·빈 템플릿·quote, 누락·비문자열은 기본값, 콜아웃 종류는 허용 문자만", () => {
		expect(DEFAULT_SETTINGS.ideaMemoFolder).toBe("");
		expect(DEFAULT_SETTINGS.ideaMemoTemplate).toBe("");
		expect(DEFAULT_SETTINGS.ideaMemoCallout).toBe(DEFAULT_IDEA_CALLOUT);
		// 0.9.0 이전 data.json에는 필드가 없다.
		const missing = normalizeSettings(
			settingsWith({
				ideaMemoFolder: undefined as never,
				ideaMemoTemplate: undefined as never,
				ideaMemoCallout: undefined as never,
			}),
		);
		expect(missing.ideaMemoFolder).toBe("");
		expect(missing.ideaMemoTemplate).toBe("");
		expect(missing.ideaMemoCallout).toBe("quote");
		const set = normalizeSettings(
			settingsWith({
				ideaMemoFolder: " 100. notes/140. Ideas/ ",
				ideaMemoTemplate: "900. Settings/901. Templates/T.md",
				ideaMemoCallout: "확장필요",
			}),
		);
		expect(set.ideaMemoFolder).toBe("100. notes/140. Ideas/");
		expect(set.ideaMemoTemplate).toBe("900. Settings/901. Templates/T.md");
		expect(set.ideaMemoCallout).toBe("확장필요");
		expect(normalizeIdeaCallout("bad type!")).toBe("quote");
		expect(normalizeIdeaCallout("  note ")).toBe("note");
		expect(normalizeIdeaCallout(3)).toBe("quote");
		expect(normalizeIdeaCallout("")).toBe("quote");
	});

	it("showKeywordMarks — 기본 false, 누락/비불리언은 false, true만 유지", () => {
		expect(DEFAULT_SETTINGS.showKeywordMarks).toBe(false);
		expect(
			normalizeSettings(
				settingsWith({ showKeywordMarks: undefined as never }),
			).showKeywordMarks,
		).toBe(false);
		expect(
			normalizeSettings(settingsWith({ showKeywordMarks: 1 as never }))
				.showKeywordMarks,
		).toBe(false);
		expect(
			normalizeSettings(settingsWith({ showKeywordMarks: true }))
				.showKeywordMarks,
		).toBe(true);
	});

	it("showAnalysis — 기본 false, 누락/비불리언은 false, true만 유지 (마이그레이션 포함)", () => {
		expect(DEFAULT_SETTINGS.showAnalysis).toBe(false);
		expect(
			normalizeSettings(settingsWith({ showAnalysis: undefined as never }))
				.showAnalysis,
		).toBe(false);
		expect(
			normalizeSettings(settingsWith({ showAnalysis: "yes" as never }))
				.showAnalysis,
		).toBe(false);
		expect(
			normalizeSettings(settingsWith({ showAnalysis: true })).showAnalysis,
		).toBe(true);
		const flat = migrateToFlat({
			settingsVersion: 1,
			categories: [],
			folders: [],
		});
		expect(flat?.showAnalysis).toBe(false);
		const legacy = migrateLegacySettings({ folderWeights: [] });
		expect(legacy?.showAnalysis).toBe(false);
	});

	it("resultCount — 기본 10, 10/20/50만 허용, 그 외·누락은 10 (마이그레이션 포함)", () => {
		expect(DEFAULT_SETTINGS.resultCount).toBe(10);
		expect(
			normalizeSettings(settingsWith({ resultCount: 20 })).resultCount,
		).toBe(20);
		expect(
			normalizeSettings(settingsWith({ resultCount: 50 })).resultCount,
		).toBe(50);
		expect(
			normalizeSettings(settingsWith({ resultCount: 30 as never })).resultCount,
		).toBe(10);
		expect(
			normalizeSettings(settingsWith({ resultCount: "20" as never }))
				.resultCount,
		).toBe(10);
		expect(
			normalizeSettings(settingsWith({ resultCount: undefined as never }))
				.resultCount,
		).toBe(10);
		const flat = migrateToFlat({
			settingsVersion: 1,
			categories: [],
			folders: [],
		});
		expect(flat?.resultCount).toBe(10);
		const legacy = migrateLegacySettings({ folderWeights: [] });
		expect(legacy?.resultCount).toBe(10);
	});

	it("resultFontScale — 기본 100, 90~150의 10 단위만 허용, 그 외·누락은 100 (마이그레이션 포함)", () => {
		expect(DEFAULT_SETTINGS.resultFontScale).toBe(100);
		expect(
			normalizeSettings(settingsWith({ resultFontScale: 90 })).resultFontScale,
		).toBe(90);
		expect(
			normalizeSettings(settingsWith({ resultFontScale: 150 }))
				.resultFontScale,
		).toBe(150);
		for (const bad of [80, 115, 160, "120", undefined]) {
			expect(
				normalizeSettings(settingsWith({ resultFontScale: bad as never }))
					.resultFontScale,
			).toBe(100);
		}
		const flat = migrateToFlat({
			settingsVersion: 1,
			categories: [],
			folders: [],
		});
		expect(flat?.resultFontScale).toBe(100);
		const legacy = migrateLegacySettings({ folderWeights: [] });
		expect(legacy?.resultFontScale).toBe(100);
	});

	it("mapFontScale — 지도 창 글자 크기도 같은 규칙(기본 100, 90~150의 10 단위)", () => {
		expect(DEFAULT_SETTINGS.mapFontScale).toBe(100);
		expect(
			normalizeSettings(settingsWith({ mapFontScale: 130 })).mapFontScale,
		).toBe(130);
		expect(
			normalizeSettings(settingsWith({ mapFontScale: 200 as never }))
				.mapFontScale,
		).toBe(100);
		expect(
			normalizeSettings(settingsWith({ mapFontScale: undefined as never }))
				.mapFontScale,
		).toBe(100);
	});

	it("protectedTerms — 기본 [], 문자열 배열만 유지, 마이그레이션은 []", () => {
		expect(DEFAULT_SETTINGS.protectedTerms).toEqual([]);
		expect(
			normalizeSettings(settingsWith({ protectedTerms: ["거룩", 3 as never] }))
				.protectedTerms,
		).toEqual(["거룩"]);
		expect(
			normalizeSettings(settingsWith({ protectedTerms: undefined as never }))
				.protectedTerms,
		).toEqual([]);
		const flat = migrateToFlat({
			settingsVersion: 1,
			categories: [],
			folders: [],
		});
		expect(flat?.protectedTerms).toEqual([]);
	});
});

describe("테마 프로파일 — v2→v3 백필", () => {
	const V2_FOLDERS = [
		{ path: "Sermons/", groupId: "internal" as const, weight: 8 },
		{ path: "Papers/", groupId: "external" as const, weight: 3 },
	];

	it("profiles가 없으면 미러 weight로 '설교'+'연구'를 생성한다", () => {
		const out = normalizeSettings(
			settingsWith({ folders: [...V2_FOLDERS] }),
		);
		expect(out.profiles.map((p) => p.name)).toEqual(["설교", "연구"]);
		expect(out.profiles[0].id).toBe("default");
		expect(out.profiles[1].id).toBe("research");
		for (const p of out.profiles) {
			expect(p.weights).toEqual({ "Sermons/": 8, "Papers/": 3 });
		}
		expect(out.activeProfileId).toBe("default");
	});

	it("profiles가 이미 있으면 백필하지 않는다 (재생성 없음)", () => {
		const out = normalizeSettings(
			settingsWith({
				folders: [...V2_FOLDERS],
				profiles: [
					{ id: "only", name: "설교", weights: { "Sermons/": 8, "Papers/": 3 } },
				],
				activeProfileId: "only",
			}),
		);
		expect(out.profiles).toHaveLength(1);
	});

	it("weights의 잉여 키는 버리고 누락 키는 미러로 백필하며 범위를 클램프한다", () => {
		const out = normalizeSettings(
			settingsWith({
				folders: [...V2_FOLDERS],
				profiles: [
					{
						id: "a",
						name: "설교",
						weights: { "Sermons/": 22, "삭제된폴더/": 5 },
					},
				],
				activeProfileId: "a",
			}),
		);
		expect(out.profiles[0].weights).toEqual({
			"Sermons/": 10, // 22 → clamp
			"Papers/": 3, // 누락 → 미러 백필
		});
	});

	it("무효한 activeProfileId는 첫 프로파일로 복구하고, 중복 id·빈 이름을 보정한다", () => {
		const out = normalizeSettings(
			settingsWith({
				folders: [...V2_FOLDERS],
				profiles: [
					{ id: "a", name: "설교", weights: {} },
					{ id: "a", name: "중복", weights: {} },
					{ id: "b", name: "  ", weights: {} },
				],
				activeProfileId: "없는id",
			}),
		);
		expect(out.profiles.map((p) => p.id)).toEqual(["a", "b"]);
		expect(out.profiles[1].name).toBe("프로파일 2");
		expect(out.activeProfileId).toBe("a");
	});

	it("normalize 후 미러 weight = 활성 프로파일 값", () => {
		const out = normalizeSettings(
			settingsWith({
				folders: [...V2_FOLDERS],
				profiles: [
					{ id: "a", name: "설교", weights: { "Sermons/": 8, "Papers/": 3 } },
					{ id: "b", name: "연구", weights: { "Sermons/": 1, "Papers/": 9 } },
				],
				activeProfileId: "b",
			}),
		);
		expect(out.folders.find((f) => f.path === "Sermons/")?.weight).toBe(1);
		expect(out.folders.find((f) => f.path === "Papers/")?.weight).toBe(9);
	});
});

describe("테마 프로파일 — 해석기", () => {
	const s = normalizeSettings(
		settingsWith({
			excludedFolders: ["Private/"],
			folders: [
				{ path: "Notes/", groupId: "internal", weight: 5 },
				{ path: "Notes/Sermons/", groupId: "internal", weight: 10 },
			],
			profiles: [
				{
					id: "sermon",
					name: "설교",
					weights: { "Notes/": 5, "Notes/Sermons/": 10 },
				},
				{
					id: "research",
					name: "연구",
					weights: { "Notes/": 7, "Notes/Sermons/": 0 },
				},
			],
			activeProfileId: "research",
		}),
	);

	it("resolveWeight10 — 활성 프로파일 값 + 최장 접두어 + 제외/미매칭 0", () => {
		expect(resolveWeight10(s, "Notes/a.md")).toBe(7);
		expect(resolveWeight10(s, "Notes/Sermons/a.md")).toBe(0); // 연구에서 0
		expect(resolveWeight10(s, "Private/a.md")).toBe(0);
		expect(resolveWeight10(s, "Elsewhere/a.md")).toBe(0);
	});

	it("makeWeightResolver — 내부 배율(×0.15)로 변환하고 메모이즈된다", () => {
		const resolve = makeWeightResolver(s);
		expect(resolve("Notes/a.md")).toBeCloseTo(7 * 0.15, 9);
		expect(resolve("Notes/a.md")).toBeCloseTo(7 * 0.15, 9);
		expect(resolve("Notes/Sermons/a.md")).toBe(0);
	});

	it("scopeWeight10 — 전 프로파일 최대값 (한쪽이 0이어도 다른 쪽이 살리면 >0)", () => {
		expect(scopeWeight10(s, "Notes/Sermons/a.md")).toBe(10); // 설교 10, 연구 0 → 10
		expect(scopeWeight10(s, "Notes/a.md")).toBe(7);
		expect(scopeWeight10(s, "Private/a.md")).toBe(0);
	});

	it("getActiveProfile — 미스매치·빈 목록에도 안전", () => {
		expect(getActiveProfile(s).id).toBe("research");
		const empty = { ...s, profiles: [], activeProfileId: "x" };
		expect(getActiveProfile(empty).weights).toEqual({});
	});

	it("mirrorActiveWeights — 같은 folders 배열을 in-place 갱신한다", () => {
		const copy = normalizeSettings(
			settingsWith({
				folders: [{ path: "A/", groupId: "internal", weight: 5 }],
				profiles: [
					{ id: "p1", name: "설교", weights: { "A/": 5 } },
					{ id: "p2", name: "연구", weights: { "A/": 9 } },
				],
				activeProfileId: "p1",
			}),
		);
		const foldersRef = copy.folders;
		copy.activeProfileId = "p2";
		mirrorActiveWeights(copy);
		expect(copy.folders).toBe(foldersRef);
		expect(copy.folders[0].weight).toBe(9);
	});
});

describe("테마 프로파일 — scope 지문", () => {
	const base = normalizeSettings(
		settingsWith({
			folders: [
				{ path: "A/", groupId: "internal", weight: 5 },
				{ path: "B/", groupId: "external", weight: 3 },
			],
		}),
	);

	it("scope가 유지되는 가중치 조정·프로파일 전환은 지문을 바꾸지 않는다", () => {
		const fp = foldersFingerprint(base);
		expect(fp.startsWith("v3|")).toBe(true);
		const tweaked = normalizeSettings(
			settingsWith({
				folders: [
					{ path: "A/", groupId: "internal", weight: 9 },
					{ path: "B/", groupId: "external", weight: 1 },
				],
			}),
		);
		expect(foldersFingerprint(tweaked)).toBe(fp);
		const switched = { ...base, activeProfileId: "research" };
		expect(foldersFingerprint(switched)).toBe(fp);
	});

	it("0↔N 전환·폴더 추가·그룹 이동·제외 변경은 지문을 바꾼다", () => {
		const fp = foldersFingerprint(base);
		const zeroed = normalizeSettings(
			settingsWith({
				folders: [
					{ path: "A/", groupId: "internal", weight: 0 },
					{ path: "B/", groupId: "external", weight: 3 },
				],
			}),
		);
		expect(foldersFingerprint(zeroed)).not.toBe(fp);
		const added = normalizeSettings(
			settingsWith({
				folders: [...base.folders, { path: "C/", groupId: "internal", weight: 5 }],
			}),
		);
		expect(foldersFingerprint(added)).not.toBe(fp);
		const regrouped = normalizeSettings(
			settingsWith({
				folders: [
					{ path: "A/", groupId: "external", weight: 5 },
					{ path: "B/", groupId: "external", weight: 3 },
				],
			}),
		);
		expect(foldersFingerprint(regrouped)).not.toBe(fp);
		const excluded = normalizeSettings(
			settingsWith({
				folders: [...base.folders],
				excludedFolders: [".trash/", "X/"],
			}),
		);
		expect(foldersFingerprint(excluded)).not.toBe(fp);
	});

	it("한 프로파일에서만 0이어도 다른 프로파일이 살리면 scope는 유지된다", () => {
		const s = normalizeSettings(
			settingsWith({
				folders: [{ path: "A/", groupId: "internal", weight: 5 }],
				profiles: [
					{ id: "p1", name: "설교", weights: { "A/": 5 } },
					{ id: "p2", name: "연구", weights: { "A/": 0 } },
				],
				activeProfileId: "p2",
			}),
		);
		const solo = normalizeSettings(
			settingsWith({
				folders: [{ path: "A/", groupId: "internal", weight: 5 }],
			}),
		);
		expect(foldersFingerprint(s)).toBe(foldersFingerprint(solo));
	});
});

describe("어휘 사전(렉시콘) — v3→v4 백필·정제", () => {
	const legacyDoctrine = {
		doctrineRaw: "- [[칭의]]\n- [[성화]]",
		doctrineKeywords: ["칭의", "성화"],
		doctrineSynonyms: { 성화: ["거룩해짐", "거룩한삶"], 칭의: ["의롭다 하심"] },
	};
	const v3 = {
		...DEFAULT_SETTINGS,
		folders: [{ path: "A/", groupId: "internal", weight: 5 }],
		profiles: [
			{ id: "default", name: "설교", weights: { "A/": 5 } },
			{ id: "research", name: "연구", weights: { "A/": 8 } },
		],
		...legacyDoctrine,
	} as unknown as WeightedRecallSettings;

	it("(a) v3 교리 필드 → id 'doctrine' 렉시콘 1개, 값 무손실, 전 프로파일 바인딩, 기본 채팅 역할", () => {
		const out = normalizeSettings(v3);
		expect(out.settingsVersion).toBe(SETTINGS_VERSION);
		expect(out.lexicons).toEqual([
			{
				id: "doctrine",
				name: "교리",
				fields: ["doctrine"],
				domain: "한국 기독교 신학",
				raw: legacyDoctrine.doctrineRaw,
				keywords: legacyDoctrine.doctrineKeywords,
				synonyms: legacyDoctrine.doctrineSynonyms,
			},
		]);
		expect((out as unknown as Record<string, unknown>).doctrineKeywords).toBeUndefined();
		for (const p of out.profiles) expect(p.lexiconIds).toEqual(["doctrine"]);
		expect(out.profiles.find((p) => p.id === "default")?.chatRole).toBe(DEFAULT_CHAT_ROLE_SERMON);
		expect(out.profiles.find((p) => p.id === "research")?.chatRole).toBe(DEFAULT_CHAT_ROLE_RESEARCH);
		// 재정규화해도 동일(멱등)
		expect(normalizeSettings(out)).toEqual(out);
	});

	it("(a') profiles까지 없는 v2 데이터도 백필 프로파일 2개가 렉시콘을 받는다", () => {
		const out = normalizeSettings({ ...v3, profiles: [] } as WeightedRecallSettings);
		expect(out.profiles.map((p) => [p.id, p.lexiconIds, p.chatRole])).toEqual([
			["default", ["doctrine"], DEFAULT_CHAT_ROLE_SERMON],
			["research", ["doctrine"], DEFAULT_CHAT_ROLE_RESEARCH],
		]);
	});

	it("(b) v4: 없는 id 제거·중복 제거, 빈 배열 유지, 사용자 chatRole 유지, lexiconIds 없으면 전 렉시콘", () => {
		const out = normalizeSettings({
			...DEFAULT_SETTINGS,
			lexicons: [
				{ id: "doctrine", name: "교리", fields: ["doctrine"], domain: "신학", raw: "", keywords: ["칭의"], synonyms: {} },
				{ id: "concept", name: "", fields: [" concept ", "tags", "concept"], domain: " AI 윤리 ", raw: "", keywords: [" 정렬", "정렬", ""], synonyms: { 정렬: ["얼라인먼트", "x"] } },
				{ id: "concept", name: "중복", fields: [], domain: "", raw: "", keywords: [], synonyms: {} },
			],
			profiles: [
				{ id: "p1", name: "a", weights: {}, lexiconIds: ["concept", "없는id", "concept"], chatRole: "  나만의 조수 " },
				{ id: "p2", name: "b", weights: {}, lexiconIds: [], chatRole: "" },
				{ id: "p3", name: "c", weights: {} },
			],
		} as unknown as WeightedRecallSettings);
		expect(out.lexicons.map((l) => l.id)).toEqual(["doctrine", "concept"]);
		const concept = out.lexicons[1];
		expect(concept.name).toBe("주제어 목록 2");
		expect(concept.fields).toEqual(["concept", "tags"]);
		expect(concept.domain).toBe("AI 윤리");
		expect(concept.keywords).toEqual(["정렬"]);
		expect(concept.synonyms).toEqual({ 정렬: ["얼라인먼트"] });
		expect(out.profiles[0].lexiconIds).toEqual(["concept"]);
		expect(out.profiles[0].chatRole).toBe("나만의 조수");
		expect(out.profiles[1].lexiconIds).toEqual([]);
		expect(out.profiles[1].chatRole).toBe(DEFAULT_CHAT_ROLE_SERMON);
		expect(out.profiles[2].lexiconIds).toEqual(["doctrine", "concept"]);
	});

	it("(c) 렉시콘도 교리 필드도 없으면 [] 이고 프로파일 lexiconIds도 []", () => {
		const out = normalizeSettings({ ...DEFAULT_SETTINGS } as WeightedRecallSettings);
		expect(out.lexicons).toEqual([]);
		for (const p of out.profiles) expect(p.lexiconIds).toEqual([]);
	});

	it("(d) getActiveLexicons는 활성 프로파일의 lexiconIds 순서로 돌려준다", () => {
		const out = normalizeSettings({
			...DEFAULT_SETTINGS,
			lexicons: [
				{ id: "doctrine", name: "교리", fields: ["doctrine"], domain: "", raw: "", keywords: [], synonyms: {} },
				{ id: "concept", name: "개념", fields: ["concept"], domain: "", raw: "", keywords: [], synonyms: {} },
			],
			profiles: [{ id: "r", name: "연구", weights: {}, lexiconIds: ["concept", "doctrine"], chatRole: "x" }],
			activeProfileId: "r",
		} as unknown as WeightedRecallSettings);
		expect(getActiveLexicons(out).map((l) => l.name)).toEqual(["개념", "교리"]);
		expect(getActiveLexicons({ ...out, profiles: [{ ...out.profiles[0], lexiconIds: [] }] }).length).toBe(0);
	});

	it("(e) lexiconIndexFingerprint — 동의어·raw·이름·분야·키워드 순서·NFC·렉시콘 순서는 불변, 필드·키워드 변경은 변함", () => {
		const base = normalizeSettings({
			...DEFAULT_SETTINGS,
			lexicons: [
				{ id: "a", name: "A", fields: ["doctrine"], domain: "d", raw: "r", keywords: ["칭의", "성화"], synonyms: { 성화: ["거룩"] } },
				{ id: "b", name: "B", fields: ["concept", "tags"], domain: "", raw: "", keywords: ["정렬"], synonyms: {} },
			],
		} as unknown as WeightedRecallSettings);
		const fp = lexiconIndexFingerprint(base);
		const withLex = (patch: (l: WeightedRecallSettings["lexicons"]) => WeightedRecallSettings["lexicons"]) =>
			lexiconIndexFingerprint({ ...base, lexicons: patch(base.lexicons.map((l) => ({ ...l, fields: [...l.fields], keywords: [...l.keywords], synonyms: { ...l.synonyms } }))) });
		expect(withLex((ls) => { ls[0].synonyms = {}; ls[0].raw = "다른"; ls[0].name = "다른"; ls[0].domain = "다른"; return ls; })).toBe(fp);
		expect(withLex((ls) => { ls[0].keywords = ["성화".normalize("NFD"), "✝️ 칭의"]; return ls; })).toBe(fp);
		expect(withLex((ls) => [ls[1], ls[0]])).toBe(fp);
		expect(withLex((ls) => { ls[0].fields = ["doctrine", "tags"]; return ls; })).not.toBe(fp);
		expect(withLex((ls) => { ls[1].keywords = ["정렬", "편향"]; return ls; })).not.toBe(fp);
		expect(withLex(() => [])).toBe("");
	});

	it("(f) getActiveProfile 폴백은 전 렉시콘 id와 설교 채팅 역할", () => {
		const out = normalizeSettings(v3);
		const fb = getActiveProfile({ ...out, profiles: [], activeProfileId: "x" });
		expect(fb.lexiconIds).toEqual(["doctrine"]);
		expect(fb.chatRole).toBe(DEFAULT_CHAT_ROLE_SERMON);
	});
});

describe("salvageSettings — 알아볼 수 없는 data.json에서 살릴 수 있는 값 살리기", () => {
	it("folders가 깨져도 API 키·주제어 목록·자동 반영 설정은 남는다", async () => {
		const { salvageSettings } = await import("../src/settings");
		const s = salvageSettings({
			folders: "깨짐",
			openaiApiKey: "sk-test",
			autoIndex: false,
			lexicons: [
				{
					id: "doctrine",
					name: "교리",
					fields: ["doctrine"],
					domain: "신학",
					raw: "[[칭의]]",
					keywords: ["칭의"],
					synonyms: { 칭의: ["의롭다 하심"] },
				},
			],
		});
		expect(s).not.toBeNull();
		expect(s!.folders).toEqual([]);
		expect(s!.excludedFolders).toEqual([".trash/"]);
		expect(s!.openaiApiKey).toBe("sk-test");
		expect(s!.autoIndex).toBe(false);
		expect(s!.lexicons[0].synonyms).toEqual({ 칭의: ["의롭다 하심"] });
		// 정규화를 거쳐 기본 테마가 생긴다
		expect(s!.profiles.length).toBeGreaterThan(0);
		expect(s!.profiles.some((p) => p.id === s!.activeProfileId)).toBe(true);
	});
	it("객체가 아니면 null", async () => {
		const { salvageSettings } = await import("../src/settings");
		expect(salvageSettings("문자열")).toBeNull();
		expect(salvageSettings([1, 2])).toBeNull();
		expect(salvageSettings(null)).toBeNull();
	});
	it("자동 반영은 값이 없으면 켜짐(기본)", async () => {
		const { normalizeSettings, DEFAULT_SETTINGS } = await import(
			"../src/settings"
		);
		const raw = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
		delete raw.autoIndex;
		expect(normalizeSettings(raw as never).autoIndex).toBe(true);
		expect(
			normalizeSettings({ ...DEFAULT_SETTINGS, autoIndex: false }).autoIndex,
		).toBe(false);
	});
});

describe("excludedNotes — 검색에서 뺀 노트(아주 긴 노트)", () => {
	it("뺀 노트는 범위 폴더 안에 있어도 색인 대상이 아니다(폴더 지문은 그대로)", async () => {
		const { normalizeSettings, DEFAULT_SETTINGS, isPathExcluded, scopeWeight10, foldersFingerprint } =
			await import("../src/settings");
		const base = normalizeSettings({
			...DEFAULT_SETTINGS,
			folders: [{ path: "ref/", weight: 5, groupId: "external" as const }],
			profiles: [],
			excludedFolders: [],
		});
		const s = normalizeSettings({ ...base, excludedNotes: ["ref/book.md", "ref/book.md", 3 as never] });
		expect(s.excludedNotes).toEqual(["ref/book.md"]);
		expect(isPathExcluded(s, "ref/book.md")).toBe(true);
		expect(scopeWeight10(s, "ref/book.md")).toBe(0);
		expect(isPathExcluded(s, "ref/book 2.md")).toBe(false);
		expect(scopeWeight10(s, "ref/other.md")).toBeGreaterThan(0);
		expect(foldersFingerprint(s)).toBe(foldersFingerprint(base));
	});
	it("값이 없던 설정(옛 판)은 빈 목록", async () => {
		const { normalizeSettings, DEFAULT_SETTINGS } = await import("../src/settings");
		const raw = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
		delete raw.excludedNotes;
		expect(normalizeSettings(raw as never).excludedNotes).toEqual([]);
	});
});
