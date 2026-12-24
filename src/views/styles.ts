export const WR_STYLES = `
.wr-root {
	padding: 0;
	display: flex;
	flex-direction: column;
	height: 100%;
	min-height: 0;
}
.wr-mount {
	flex: 1;
	min-height: 0;
	display: flex;
	flex-direction: column;
}
.wr-status {
	margin: 0;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
}
/* ── 헤더: 모드 세그먼트(전폭 3등분) + 툴바(테마 | 삽입) ──
   글자 위계: 모드 13px/500(활성 700) › 칩 12px/500(활성 700) › 라벨 11px/700 muted › 상태 12px muted.
   구분선: 구역 사이는 --background-modifier-border-hover(진함), 카드 안쪽은 --background-modifier-border(연함). */
.wr-header {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 0 0 10px;
	padding: 0 0 10px;
	flex: 0 0 auto;
	border-bottom: 1px solid var(--background-modifier-border-hover);
}
.wr-seg {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: var(--radius-m, 8px);
	overflow: hidden;
	background: var(--background-primary-alt);
}
/* 삽입·결과 소형 세그먼트 — 내용 폭만큼 */
.wr-seg-sm {
	display: inline-grid;
	grid-template-columns: none;
	grid-auto-flow: column;
	grid-auto-columns: auto;
	background: var(--background-primary);
}
/* .wr-root 접두: Obsidian 기본 button(높이·그림자) 규칙보다 우선하도록 */
.wr-root .wr-seg-btn {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 5px;
	min-width: 0;
	padding: 6px 6px;
	height: auto;
	box-shadow: none;
	border: 0;
	border-radius: 0;
	background: transparent;
	color: var(--text-normal);
	font-size: var(--font-ui-small);
	font-weight: 500;
	white-space: nowrap;
	cursor: pointer;
	transition: background-color 0.12s ease, color 0.12s ease;
}
.wr-seg-btn + .wr-seg-btn {
	border-left: 1px solid var(--background-modifier-border-hover);
}
.wr-root .wr-seg-btn:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
.wr-root .wr-seg > .wr-seg-btn.is-active {
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	font-weight: 700;
}
.wr-root .wr-seg-sm > .wr-seg-btn {
	padding: 2px 9px;
	font-size: var(--font-ui-smaller);
	font-weight: 500;
	line-height: 18px;
	color: var(--text-muted);
}
/* 2차 컨트롤(삽입·결과)은 채움 대신 외곽선 강조 — 1차(모드)와 위계 구분 */
.wr-root .wr-seg-sm > .wr-seg-btn.is-active {
	background: var(--background-modifier-hover);
	color: var(--text-accent);
	box-shadow: inset 0 0 0 1.5px var(--interactive-accent);
	font-weight: 700;
}
.wr-seg-btn svg, .wr-chip svg, .wr-btn-pause svg {
	width: 14px;
	height: 14px;
	flex: 0 0 auto;
}
.wr-seg-sm .wr-seg-btn svg {
	width: 12px;
	height: 12px;
}
.wr-toolbar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px 10px;
}
/* 채팅 모드 + 프로파일 1개 → 그룹이 모두 숨겨진 빈 툴바 줄 제거 */
.wr-toolbar:not(:has(> :not(.wr-hidden))) {
	display: none;
}
.wr-tb-group {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px;
	min-width: 0;
}
.wr-tb-group-insert {
	flex: 0 0 auto;
	flex-wrap: nowrap;
	margin-left: auto;
}
.wr-tb-group-theme.wr-hidden + .wr-tb-group-insert {
	margin-left: 0;
}
.wr-row-label {
	font-size: 11px;
	font-weight: 700;
	letter-spacing: 0.2px;
	color: var(--text-muted);
	white-space: nowrap;
	margin-right: 3px;
}
.wr-root .wr-chip {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 10px;
	height: auto;
	box-shadow: none;
	font-size: var(--font-ui-smaller);
	font-weight: 500;
	background: var(--background-primary);
	color: var(--text-normal);
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 999px;
	cursor: pointer;
	transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.wr-root .wr-chip:hover {
	background: var(--background-modifier-hover);
	border-color: var(--background-modifier-border-focus);
}
.wr-root .wr-chip.is-active {
	border-color: var(--interactive-accent);
	box-shadow: inset 0 0 0 1px var(--interactive-accent);
	color: var(--text-accent);
	background: var(--background-modifier-hover);
	font-weight: 700;
}
/* on/off 토글(🔬 분석)은 라디오형 칩과 구분되게 채움으로 강조 */
.wr-root .wr-chip-toggle.is-active {
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	border-color: var(--interactive-accent);
	box-shadow: none;
}
/* ── 결과 보기 카드: 관련도 슬라이더 + (결과 개수 | 분석) — 테두리 있는 카드, 안쪽은 연한 선으로 2단 ── */
.wr-filter {
	display: grid;
	gap: 0;
	padding: 8px 10px;
	margin: 0 0 10px;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: var(--radius-m, 8px);
	background: var(--background-secondary);
}
.wr-filter-view {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	padding-top: 8px;
	border-top: 1px solid var(--background-modifier-border);
}
.wr-filter-view .wr-chip-toggle {
	margin-left: auto;
}
/* 「최근」(다시 찾기) 칩 — 분석 칩과 함께 오른쪽에 붙는다 */
.wr-filter-view .wr-chip-history {
	margin-left: auto;
}
.wr-filter-view .wr-chip-history + .wr-chip-toggle {
	margin-left: 0;
}
.wr-root .wr-chip:disabled {
	opacity: 0.45;
	cursor: default;
}
.wr-root .wr-chip:disabled:hover {
	background: var(--background-primary);
	border-color: var(--background-modifier-border-hover);
}
/* 글자 크기(− 100% +) — 좁으면 통째로 다음 줄로 */
.wr-tb-group-font {
	flex: 0 0 auto;
	flex-wrap: nowrap;
}
.wr-root .wr-seg-sm > .wr-seg-btn.wr-font-value {
	min-width: 50px;
	font-variant-numeric: tabular-nums;
}
.wr-root .wr-seg-sm > .wr-seg-btn:disabled,
.wr-root .wr-seg-sm > .wr-seg-btn:disabled:hover {
	background: transparent;
	color: var(--text-faint);
	opacity: 0.5;
	cursor: default;
}
/* 안내 한 줄(찾는 중·결과 없음·오류) + 일시정지 버튼 — 둘 다 없으면 줄째 사라진다 */
.wr-status-row {
	display: flex;
	align-items: center;
	gap: 8px;
	margin: 0 0 8px;
	padding: 0 2px;
}
.wr-status-row.is-empty {
	display: none;
}
.wr-status-line {
	flex: 1;
	min-width: 0;
	margin: 0;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	line-height: 1.5;
}
.wr-root .wr-btn-pause {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 8px;
	height: auto;
	box-shadow: none;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 999px;
	background: var(--background-primary);
	color: var(--text-muted);
	font-size: 11px;
	font-weight: 600;
	white-space: nowrap;
	cursor: pointer;
}
.wr-root .wr-btn-pause:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
.wr-root .wr-btn-pause.is-paused {
	color: var(--text-accent);
	border-color: var(--interactive-accent);
}
/* 관련도 슬라이더 — 카드 안 첫 줄. 색은 테마 변수만(라이트·다크 공통) */
.wr-relevance {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 0 0 8px;
	font-size: var(--font-ui-smaller);
	color: var(--text-muted);
}
.wr-relevance-end {
	font-size: 10px;
	font-weight: 700;
	letter-spacing: 0.3px;
	color: var(--text-muted);
}
.wr-relevance-slider {
	flex: 1;
	min-width: 0;
	cursor: pointer;
	-webkit-appearance: none;
	appearance: none;
	height: 6px;
	background: linear-gradient(to right, var(--color-red) 0%, var(--color-yellow) 100%);
	border-radius: 3px;
	outline: none;
	opacity: 0.9;
}
.wr-relevance-slider::-webkit-slider-thumb {
	-webkit-appearance: none;
	width: 16px;
	height: 16px;
	border-radius: 50%;
	background: var(--background-primary);
	border: 2px solid var(--text-normal);
	cursor: pointer;
	box-shadow: var(--shadow-s);
	transition: transform 0.12s ease, border-color 0.12s ease;
}
.wr-relevance-slider::-webkit-slider-thumb:hover {
	transform: scale(1.15);
	border-color: var(--interactive-accent);
}
.wr-relevance-slider::-moz-range-thumb {
	width: 16px;
	height: 16px;
	border-radius: 50%;
	background: var(--background-primary);
	border: 2px solid var(--text-normal);
	cursor: pointer;
	box-shadow: var(--shadow-s);
}
.wr-relevance-value {
	font-family: var(--font-monospace);
	min-width: 24px;
	text-align: center;
	font-weight: 700;
	font-size: 11px;
	padding: 2px 7px;
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	border-radius: 999px;
}
.wr-list {
	flex: 1;
	min-height: 0;
	display: flex;
	flex-direction: column;
	gap: 8px;
}
/* 내 메모 | 외부 자료 — 밑줄 탭(아이콘 · 이름 · 개수 알약). 종류 색(--wr-kind)은 카드 왼쪽 띠와 같다.
   설정 창의 .wr-tabs · 옵시디언 기본 button과 섞이지 않게 이름과 접두를 따로 쓴다. */
.wr-tab-internal,
.wr-card-internal {
	--wr-kind: var(--interactive-accent);
}
.wr-tab-external,
.wr-card-external {
	--wr-kind: var(--color-red, #e05c5c);
}
.wr-list-tabs {
	flex: 0 0 auto;
	display: flex;
	gap: 4px;
	margin-bottom: 8px;
	border-bottom: 1px solid var(--background-modifier-border-hover);
}
.wr-root .wr-tab-btn {
	flex: 1;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	min-width: 0;
	height: auto;
	padding: 7px 8px;
	box-shadow: none;
	background: transparent;
	color: var(--text-muted);
	border: 0;
	border-bottom: 2px solid transparent;
	border-radius: 0;
	cursor: pointer;
	font-size: var(--font-ui-small);
	font-weight: 500;
	white-space: nowrap;
	transition: color 0.12s ease, border-color 0.12s ease;
	margin-bottom: -1px;
}
.wr-root .wr-tab-btn:hover {
	background: transparent;
	color: var(--text-normal);
}
.wr-root .wr-tab-btn.is-active {
	color: var(--text-normal);
	font-weight: 700;
	border-bottom-color: var(--wr-kind);
}
/* 키워드(형광 표시) 토글 — 탭 줄 오른쪽 끝의 작은 칩 */
.wr-root .wr-marks-toggle {
	flex: 0 0 auto;
	align-self: center;
	margin: 0 0 4px 4px;
}
.wr-tab-icon {
	display: inline-flex;
}
.wr-tab-icon svg {
	width: 14px;
	height: 14px;
}
.wr-tab-btn.is-active .wr-tab-icon {
	color: var(--wr-kind);
}
.wr-tab-count {
	min-width: 20px;
	padding: 0 6px;
	border-radius: 999px;
	background: var(--background-modifier-border);
	color: var(--text-muted);
	font-size: 11px;
	font-weight: 700;
	font-variant-numeric: tabular-nums;
	line-height: 1.6;
}
.wr-tab-btn.is-active .wr-tab-count {
	background: var(--wr-kind);
	color: var(--text-on-accent);
}
.wr-tab-content {
	flex: 1;
	min-height: 0;
	overflow-y: auto;
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding-right: 4px;
}
.wr-empty-section {
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	padding: 12px;
	text-align: center;
	font-style: italic;
}
.wr-hidden { display: none !important; }
.wr-card {
	/* 패널 '글자' 배율(RecallView가 .wr-mount에 건다) — 카드만 키워 목록 틀·고정 칸 손잡이 계산은 그대로 */
	zoom: var(--wr-result-zoom, 1);
	position: relative;
	padding: 10px 12px 10px 16px;
	border: 1px solid var(--background-modifier-border);
	border-radius: 8px;
	background: var(--background-primary);
	cursor: pointer;
	transition: border-color 0.12s ease, box-shadow 0.12s ease;
	display: flex;
	gap: 10px;
	align-items: flex-start;
}
.wr-card::before {
	content: '';
	position: absolute;
	left: 5px;
	top: 8px;
	bottom: 8px;
	width: 3px;
	border-radius: 2px;
	background: var(--wr-kind, var(--text-faint));
}
.wr-card.wr-card-pinned,
.wr-card.wr-card-pinned:hover {
	border-color: var(--color-red, #e05c5c);
}
.wr-pin-section {
	min-height: 0;
	overflow-y: auto;
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding-right: 4px;
}
.wr-tabs-wrap {
	min-height: 0;
	display: flex;
	flex-direction: column;
}
.wr-resize-handle {
	flex: 0 0 auto;
	height: 8px;
	cursor: row-resize;
	background: var(--background-modifier-border);
	border-radius: 2px;
	margin: 4px 0;
	position: relative;
	transition: background-color 0.15s ease;
}
.wr-resize-handle:hover,
.wr-resize-handle.is-dragging {
	background: var(--interactive-accent);
}
.wr-resize-handle::before {
	content: '';
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	width: 32px;
	height: 2px;
	background: var(--text-faint);
	border-radius: 1px;
}
.wr-noselect { user-select: none !important; }
.wr-pin-header {
	font-size: var(--font-ui-smaller);
	color: var(--text-muted);
	font-weight: 600;
	margin: 0 0 2px;
	letter-spacing: 0.02em;
}
.wr-pin-divider {
	border-top: 1px solid var(--background-modifier-border);
	margin: 0 0 8px;
}
.wr-pin-marker {
	position: absolute;
	top: 6px;
	right: 8px;
	font-size: 11px;
	color: var(--color-red, #e05c5c);
	pointer-events: none;
	line-height: 1;
}
.wr-rank-pin {
	background: var(--color-red, #e05c5c);
	border-color: var(--color-red, #e05c5c);
	color: var(--text-on-accent);
	font-size: 11px;
}
.wr-actions {
	display: flex;
	gap: 6px;
	flex-wrap: wrap;
	align-items: center;
	margin-top: 4px;
}
/* 펼친 카드의 버튼 — 옵시디언 기본 button(높이·그림자)을 눌러 같은 높이·같은 모양으로.
   [노트 열기]만 채움, 나머지는 외곽선. */
.wr-root .wr-actions button {
	height: auto;
	margin: 0;
	padding: 4px 10px;
	box-shadow: none;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 6px;
	background: var(--background-primary);
	color: var(--text-normal);
	font-size: 11px;
	line-height: 1.5;
}
.wr-root .wr-actions button:hover {
	border-color: var(--interactive-accent);
	color: var(--text-accent);
}
.wr-root .wr-actions button {
	display: inline-flex;
	align-items: center;
	gap: 4px;
}
.wr-btn-icon {
	display: inline-flex;
}
.wr-btn-icon svg {
	width: 13px;
	height: 13px;
}
.wr-popup-actions .wr-btn-icon {
	margin-right: 4px;
}
.wr-root .wr-actions .wr-open-btn,
.wr-root .wr-actions .wr-open-btn:hover {
	border-color: var(--interactive-accent);
	background: var(--interactive-accent);
	color: var(--text-on-accent);
}
.wr-root .wr-actions .wr-pin-btn.is-pinned {
	border-color: var(--color-red, #e05c5c);
	color: var(--color-red, #e05c5c);
}
.wr-pin-btn,
.wr-link-btn {
	padding: 4px 10px;
	font-size: 11px;
	background: var(--background-secondary);
	color: var(--text-normal);
	border: 1px solid var(--background-modifier-border);
	border-radius: 4px;
	cursor: pointer;
	transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.wr-pin-btn:hover,
.wr-link-btn:hover {
	background: var(--background-modifier-hover);
	border-color: var(--background-modifier-border-hover);
}
.wr-pin-btn.is-pinned {
	border-color: var(--color-red, #e05c5c);
	color: var(--color-red, #e05c5c);
}
/* 마우스를 올리면 바탕은 그대로 두고 테두리 전체에 종류 색이 들어온다. 펼친 카드는 그 테두리가 두 겹(굵게). */
.wr-card:hover {
	border-color: var(--wr-kind, var(--background-modifier-border-hover));
}
.wr-card-expanded,
.wr-card-expanded:hover {
	border-color: var(--wr-kind, var(--interactive-accent));
	box-shadow: inset 0 0 0 1px var(--wr-kind, var(--interactive-accent));
}
/* 펼친 카드는 굵은 테두리가 종류 색을 맡는다 — 왼쪽 띠까지 있으면 줄이 두 겹으로 보인다 */
.wr-card-expanded::before {
	display: none;
}
/* 번호 + 제목 한 줄 — 번호는 테두리 있는 꼬리표로 제목과 분명히 가른다 */
.wr-head {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}
.wr-rank {
	flex: 0 0 auto;
	min-width: 22px;
	height: 20px;
	padding: 0 5px;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 6px;
	background: var(--background-modifier-border);
	color: var(--text-normal);
	font-size: 11px;
	font-weight: 700;
	font-variant-numeric: tabular-nums;
	display: flex;
	align-items: center;
	justify-content: center;
}
.wr-card-expanded .wr-rank {
	background: var(--wr-kind, var(--interactive-accent));
	border-color: var(--wr-kind, var(--interactive-accent));
	color: var(--text-on-accent);
}
.wr-body {
	flex: 1 1 auto;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 4px;
}
.wr-title {
	flex: 1 1 auto;
	min-width: 0;
	font-weight: 600;
	color: var(--text-normal);
	font-size: var(--font-ui-small);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.wr-subhead {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px;
	min-width: 0;
}
.wr-heading {
	display: inline-block;
	align-self: flex-start;
	min-width: 0;
	padding: 1px 6px;
	border-radius: 4px;
	background: var(--background-modifier-border);
	color: var(--text-muted);
	font-size: 10px;
	line-height: 1.5;
}
.wr-path {
	color: var(--text-faint);
	font-size: 10px;
	line-height: 1.4;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.wr-keychips {
	display: flex;
	flex-wrap: wrap;
	gap: 3px;
	margin-top: 2px;
}
.wr-keychip {
	display: inline-flex;
	align-items: center;
	padding: 0 6px;
	border-radius: 8px;
	font-size: 10px;
	line-height: 1.6;
	background: var(--background-modifier-border);
	color: var(--text-muted);
}
.wr-keychip-dExact, .wr-keychip-dSyn {
	color: var(--interactive-accent);
	background: var(--background-modifier-hover);
	border: 1px solid var(--interactive-accent);
}
.wr-keychip-tExact {
	color: var(--color-cyan, #5fb3b3);
	background: var(--background-modifier-hover);
	border: 1px solid var(--color-cyan, #5fb3b3);
}
/* 벡터 발견 키 — 텍스트에 없는데 의미로 찾아낸 키임을 점선으로 구분 */
.wr-keychip.is-vec {
	border-style: dashed;
}
.wr-keychip-dVec {
	color: var(--interactive-accent);
	background: transparent;
	border: 1px dashed var(--interactive-accent);
}
.wr-keychip-tVec {
	color: var(--color-cyan, #5fb3b3);
	background: transparent;
	border: 1px dashed var(--color-cyan, #5fb3b3);
}
.wr-keychip-more {
	font-size: 10px;
	color: var(--text-faint);
	align-self: center;
}
/* 노트 태그(색인 접두에서) — 매칭 근거 칩과 구분되게 무채색·테두리 없음 */
.wr-tagchips {
	display: flex;
	flex-wrap: wrap;
	gap: 3px;
	margin-top: 2px;
}
.wr-tagchip {
	font-size: 10px;
	line-height: 1.6;
	padding: 0 4px;
	color: var(--text-faint);
	background: transparent;
}
.wr-preview {
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	line-height: 1.45;
	display: -webkit-box;
	-webkit-line-clamp: 3;
	-webkit-box-orient: vertical;
	overflow: hidden;
}
.wr-fulltext {
	color: var(--text-normal);
	font-size: var(--font-ui-smaller);
	line-height: 1.55;
	padding: 8px 10px;
	background: var(--background-primary);
	border: 1px solid var(--background-modifier-border);
	border-radius: 6px;
}
.wr-md p { margin: 0 0 6px; }
.wr-md p:last-child { margin-bottom: 0; }
/* 펼침 본문의 첨부 이미지는 그리되 높이를 제한 */
.wr-fulltext img {
	display: block;
	max-width: 100%;
	max-height: 160px;
	object-fit: contain;
}
.wr-md ul, .wr-md ol { margin: 4px 0 6px; padding-left: 20px; }
.wr-md li { margin: 2px 0; }
.wr-md blockquote {
	margin: 4px 0;
	padding-left: 8px;
	border-left: 2px solid var(--background-modifier-border);
	color: var(--text-muted);
}
.wr-md code {
	font-size: 0.9em;
	background: var(--background-modifier-border);
	padding: 1px 4px;
	border-radius: 3px;
}
.wr-md a.internal-link {
	color: var(--text-accent);
	text-decoration: none;
}
.wr-md a.internal-link:hover {
	text-decoration: underline;
}
/* ── 이어진 노트(펼친 카드): 링크한 노트 · 같은 구절 · 같은 주제 ── */
.wr-related {
	display: grid;
	gap: 4px;
	padding: 6px 0 2px;
	font-size: 11px;
	border-top: 1px solid var(--background-modifier-border);
	cursor: default;
}
.wr-related-head {
	font-size: 11px;
	font-weight: 700;
	letter-spacing: 0.2px;
	color: var(--text-muted);
}
/* 관계 종류마다 상자 하나 — 머리 띠(아이콘·이름·개수) + 노트 줄. 색은 종류별 한 가지(테마 변수) */
.wr-related-group,
.wr-map-section {
	--wr-rel-color: var(--interactive-accent);
	--wr-rel-rgb: var(--interactive-accent-rgb, 120, 120, 200);
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 8px;
	background: var(--background-primary);
	overflow: hidden;
}
.wr-related-group-source,
.wr-map-section-source {
	--wr-rel-color: var(--color-green);
	--wr-rel-rgb: var(--color-green-rgb);
}
.wr-related-group-verse,
.wr-map-section-verse {
	--wr-rel-color: var(--color-orange);
	--wr-rel-rgb: var(--color-orange-rgb);
}
.wr-related-group-topic,
.wr-map-section-topic {
	--wr-rel-color: var(--color-purple);
	--wr-rel-rgb: var(--color-purple-rgb);
}
.wr-related-kind,
.wr-map-kind {
	display: flex;
	align-items: center;
	gap: 5px;
	padding: 4px 8px;
	border-bottom: 1px solid var(--background-modifier-border);
	border-left: 3px solid var(--wr-rel-color);
	background: rgba(var(--wr-rel-rgb), 0.1);
	color: var(--text-normal);
	font-size: 11px;
	font-weight: 700;
	white-space: nowrap;
}
.wr-related-icon,
.wr-map-kind-icon {
	display: inline-flex;
	color: var(--wr-rel-color);
}
.wr-related-icon svg,
.wr-map-kind-icon svg {
	width: 13px;
	height: 13px;
}
.wr-related-count,
.wr-map-count {
	margin-left: auto;
	padding: 0 7px;
	border-radius: 999px;
	background: rgba(var(--wr-rel-rgb), 0.18);
	color: var(--wr-rel-color);
	font-size: 10px;
	font-weight: 700;
	line-height: 1.7;
}
.wr-related-items {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: 1px;
	padding: 3px;
}
/* 근거 칩 — 성경 구절은 각진 채움, 키워드는 둥근 외곽선(모양으로도 구분) */
.wr-rel-chip {
	display: inline-flex;
	align-items: center;
	padding: 0 6px;
	font-size: 10px;
	font-weight: 600;
	line-height: 1.7;
	white-space: nowrap;
}
.wr-rel-chip-verse {
	border: 1px solid rgba(var(--color-orange-rgb), 0.45);
	border-radius: 4px;
	background: rgba(var(--color-orange-rgb), 0.16);
	color: var(--color-orange);
	font-variant-numeric: tabular-nums;
}
.wr-rel-chip-topic {
	border: 1px solid var(--color-purple);
	border-radius: 999px;
	background: transparent;
	color: var(--color-purple);
}
.wr-rel-chip-more {
	font-size: 10px;
	color: var(--text-faint);
	white-space: nowrap;
}
.wr-root .wr-related-item {
	display: flex;
	align-items: baseline;
	justify-content: flex-start;
	gap: 6px;
	width: 100%;
	min-width: 0;
	height: auto;
	padding: 2px 4px;
	border: 0;
	border-radius: 4px;
	box-shadow: none;
	background: transparent;
	color: var(--text-normal);
	font-size: var(--font-ui-smaller);
	text-align: left;
	cursor: pointer;
}
.wr-root .wr-related-item:hover {
	background: var(--background-modifier-hover);
}
.wr-related-title {
	flex: 0 1 auto;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.wr-related-shared {
	display: inline-flex;
	align-items: center;
	gap: 3px;
	flex: 0 0 auto;
	margin-left: auto;
}
.wr-related-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}
/* 지도로 보기 — 이어진 노트의 주된 다음 동작이라 강조색 채움 + 아이콘으로 눈에 띄게(밝은·어두운 테마 모두 대비가 난다) */
.wr-root .wr-related-map {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	height: auto;
	padding: 3px 10px;
	border: 1px solid var(--interactive-accent);
	border-radius: 999px;
	box-shadow: none;
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	font-size: 12px;
	font-weight: 700;
	white-space: nowrap;
	cursor: pointer;
	transition: opacity 0.12s ease;
}
.wr-root .wr-related-map:hover {
	background: var(--interactive-accent-hover, var(--interactive-accent));
	color: var(--text-on-accent);
	opacity: 0.9;
}
/* ── 이어진 노트 지도(모달): 두 칸 드릴다운 — 왼쪽 맥락 · 오른쪽 이어진 노트 ── */
.modal.wr-map {
	width: min(1100px, 94vw);
	max-width: min(1100px, 94vw);
}
.wr-map-title-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding-right: 28px;
}
.wr-map-font {
	display: inline-flex;
	align-items: center;
	gap: 0;
	flex: 0 0 auto;
}
.wr-map-font-label {
	margin-right: 6px;
	font-size: 11px;
	font-weight: 700;
	color: var(--text-muted);
}
.wr-map .wr-map-font-btn {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	height: auto;
	padding: 2px 9px;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 0;
	box-shadow: none;
	background: var(--background-primary);
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	line-height: 18px;
	cursor: pointer;
}
.wr-map .wr-map-font-btn + .wr-map-font-btn {
	border-left: 0;
}
.wr-map .wr-map-font-btn:first-of-type {
	border-radius: 8px 0 0 8px;
}
.wr-map .wr-map-font-btn:last-of-type {
	border-radius: 0 8px 8px 0;
}
.wr-map .wr-map-font-btn svg {
	width: 12px;
	height: 12px;
}
.wr-map .wr-map-font-btn:hover:not(:disabled) {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
.wr-map .wr-map-font-btn:disabled {
	opacity: 0.45;
	cursor: default;
}
.wr-map .wr-map-font-value {
	min-width: 50px;
	font-variant-numeric: tabular-nums;
}
/* 지도 글자 배율 — 칸(스크롤 틀)은 그대로 두고 안의 내용만 키운다.
   flex: 0 0 auto — 칸은 세로 flex라, 줄어들게 두면 상자(overflow: hidden)가 칸 높이에 맞춰 눌려
   펼친 노트가 잘리고 칸이 스크롤되지 않는다. 내용 높이를 그대로 두어 칸이 스크롤하게 한다 */
.wr-map-pane > * {
	flex: 0 0 auto;
	zoom: var(--wr-map-zoom, 1);
}
/* ── 지도에서 [링크 삽입] → 넣을 노트의 그 자리에 뜨는 확인 띠(InsertConfirmBar) ──
   창의 body에 붙는다(.wr-root 밖) — 좌표는 화면 기준(fixed)으로 스크립트가 넣는다 */
.wr-insert-bar {
	position: fixed;
	z-index: var(--layer-popover);
	display: flex;
	align-items: center;
	gap: 10px;
	/* 오른쪽 가장자리 가까이에서도 좁아지지 않게 — 내용 너비를 그대로 쓰고 스크립트가 안쪽으로 당긴다 */
	width: max-content;
	max-width: min(560px, calc(100vw - 32px));
	padding: 8px 10px 8px 12px;
	border: 1px solid var(--interactive-accent);
	border-radius: 10px;
	background: var(--background-primary);
	box-shadow: var(--shadow-s);
	font-size: var(--font-ui-small);
	color: var(--text-normal);
}
.wr-insert-bar.is-done {
	border-color: var(--text-success);
}
.wr-insert-bar-icon {
	display: inline-flex;
	flex: 0 0 auto;
	color: var(--text-accent);
}
.wr-insert-bar.is-done .wr-insert-bar-icon {
	color: var(--text-success);
}
.wr-insert-bar-icon svg {
	width: 16px;
	height: 16px;
}
.wr-insert-bar-text {
	min-width: 0;
}
.wr-insert-bar-ask {
	font-weight: 600;
}
.wr-insert-bar-name {
	padding: 1px 6px;
	border-radius: 4px;
	background: var(--background-modifier-hover);
}
.wr-insert-bar-place {
	margin-top: 2px;
	font-size: var(--font-ui-smaller);
}
.wr-insert-bar-hint {
	color: var(--text-faint);
	font-size: var(--font-ui-smaller);
}
.wr-insert-bar-btns {
	display: inline-flex;
	flex: 0 0 auto;
	gap: 6px;
}
.wr-insert-bar-btns button {
	height: auto;
	padding: 4px 12px;
	font-size: var(--font-ui-small);
	cursor: pointer;
}
/* 넣을 자리 표시 — 깜박이는 굵은 세로줄 */
.wr-insert-mark {
	position: fixed;
	z-index: var(--layer-popover);
	width: 3px;
	border-radius: 2px;
	background: var(--interactive-accent);
	box-shadow: 0 0 0 3px rgba(var(--interactive-accent-rgb, 124, 58, 237), 0.25);
	pointer-events: none;
	animation: wr-insert-mark-pulse 1s ease-in-out infinite;
}
@keyframes wr-insert-mark-pulse {
	50% {
		opacity: 0.35;
	}
}
/* 머리말의 「링크가 들어갈 곳」 — 지도 창이 화면을 덮어 넣은 자리가 안 보이므로 글로 알려 준다 */
.wr-map-target {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 6px;
	margin-top: 6px;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
}
.wr-map-target-icon {
	display: inline-flex;
	color: var(--text-accent);
}
.wr-map-target-icon svg {
	width: 14px;
	height: 14px;
}
.wr-map-target-note {
	padding: 1px 8px;
	border-radius: 999px;
	background: var(--background-modifier-hover);
	color: var(--text-normal);
	font-weight: 600;
}
.wr-map-target-place {
	color: var(--text-normal);
}
.wr-map-target.is-none,
.wr-map-target.is-none .wr-map-target-icon {
	color: var(--text-warning);
}
.wr-map-crumbs {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 6px;
	margin: 0 0 8px;
}
.wr-map .wr-map-back,
.wr-map .wr-map-crumb {
	height: auto;
	padding: 2px 9px;
	border: 1px solid transparent;
	border-radius: 999px;
	box-shadow: none;
	background: var(--background-modifier-hover);
	color: var(--text-normal);
	font-size: var(--font-ui-smaller);
	cursor: pointer;
}
.wr-map .wr-map-back {
	background: transparent;
	border-color: var(--background-modifier-border-hover);
	color: var(--text-muted);
}
.wr-map .wr-map-back:disabled {
	opacity: 0.4;
	cursor: default;
}
/* 옵시디언 기본 button은 가운데 정렬 flex라 긴 이름이 양쪽에서 잘린다 → 블록으로 바꿔 끝만 …으로 */
.wr-map .wr-map-crumb {
	display: inline-block;
	max-width: min(320px, 100%);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	text-align: left;
}
.wr-map .wr-map-crumb.is-current {
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	cursor: default;
}
.wr-map-crumb-sep {
	color: var(--text-faint);
}
.wr-map-panes {
	display: flex;
	gap: 12px;
	height: 66vh;
	overflow: hidden;
}
.wr-map-pane {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
	overflow-x: hidden;
	overflow-y: auto;
	padding-bottom: 12px;
}
.wr-map-pane.is-left {
	flex: 0 0 40%;
	/* 기준 노트의 넙(글자 배율만큼 커진다)이 잘리지 않게 자리를 남긴다 */
	padding-right: 18px;
}
.wr-map-pane.is-right {
	flex: 1 1 auto;
	border-left: 1px solid var(--background-modifier-border);
	padding-left: 12px;
	padding-right: 6px;
}
@keyframes wr-map-pane-in {
	from { opacity: 0; transform: translateX(-14px); }
	to { opacity: 1; transform: none; }
}
.wr-map-pane.is-entering {
	animation: wr-map-pane-in 180ms cubic-bezier(0.2, 0, 0, 1) both;
}
@media (prefers-reduced-motion: reduce) {
	.wr-map-pane.is-entering { animation-duration: 0.01ms; }
}
.wr-map-caption {
	font-size: 11px;
	font-weight: 700;
	letter-spacing: 0.2px;
	color: var(--text-muted);
	padding: 2px 2px 4px;
}
/* 기준 노트 띠 — 오른쪽 칸 머리: 이 목록이 무엇에서 뻗었는지. 왼쪽으로 밀리면 한 줄로 줄인다 */
.wr-map-strip {
	display: grid;
	gap: 2px;
	padding: 8px 10px;
	margin-bottom: 4px;
	border: 1px solid var(--background-modifier-border);
	border-left: 3px solid var(--interactive-accent);
	border-radius: 6px;
	background: var(--background-secondary);
}
.wr-map-badge {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	font-size: 11px;
	font-weight: 700;
	color: var(--text-accent);
}
.wr-map-badge svg {
	width: 12px;
	height: 12px;
}
.wr-map-origin-title {
	font-weight: 700;
	font-size: var(--font-ui-small);
	color: var(--text-normal);
	word-break: keep-all;
}
.wr-map-sentence {
	font-size: var(--font-ui-smaller);
	color: var(--text-muted);
}
.wr-map-pane.is-left .wr-map-strip {
	padding: 4px 8px;
	border-left-width: 1px;
	background: transparent;
}
.wr-map-pane.is-left .wr-map-badge,
.wr-map-pane.is-left .wr-map-sentence {
	display: none;
}
.wr-map-pane.is-left .wr-map-origin-title {
	font-weight: 500;
	font-size: var(--font-ui-smaller);
	color: var(--text-muted);
}
.wr-map-empty {
	padding: 16px 8px;
	color: var(--text-muted);
	font-size: var(--font-ui-small);
}
.wr-map-section {
	margin-top: 8px;
	overflow: visible;
}
/* 그룹 머리는 스크롤해도 칸 위에 붙는다 — 지금 어느 묶음을 보는지 놓치지 않게.
   붙었을 때 아래 글이 비치지 않도록 바탕을 깔고 그 위에 종류 색을 얹는다 */
.wr-map-section .wr-map-kind {
	position: sticky;
	top: 0;
	z-index: 2;
	padding: 6px 10px;
	border-radius: 7px 7px 0 0;
	background:
		linear-gradient(rgba(var(--wr-rel-rgb), 0.13), rgba(var(--wr-rel-rgb), 0.13)),
		var(--background-primary);
	font-size: var(--font-ui-smaller);
}
.wr-map-section .wr-map-count {
	font-size: 11px;
}
.wr-map-section .wr-map-list {
	padding: 6px;
}
.wr-map-list {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: 4px;
}
.wr-map-node {
	position: relative;
	border: 1px solid var(--background-modifier-border);
	border-radius: 6px;
	background: var(--background-primary);
}
.wr-map-node.is-peek,
.wr-map-node.is-full {
	border-color: var(--interactive-accent);
	background: var(--background-secondary);
}
/* 왼쪽 칸의 기준 노트 — 오른쪽 목록이 여기서 뻗어 나왔다 */
.wr-map-node.is-origin {
	border-left: 3px solid var(--interactive-accent);
	background: color-mix(in srgb, var(--interactive-accent) 14%, var(--background-primary));
}
.wr-map-pane.is-left .wr-map-node.is-origin::after {
	content: "";
	position: absolute;
	right: -11px;
	top: 16px;
	border: 7px solid transparent;
	border-left-color: var(--interactive-accent);
}
.wr-map-row {
	display: flex;
	align-items: center;
	gap: 6px;
	padding: 6px 8px;
	cursor: pointer;
}
.wr-map-row:hover {
	background: var(--background-modifier-hover);
}
.wr-map-chev {
	display: inline-flex;
	flex: 0 0 auto;
	color: var(--text-faint);
}
.wr-map-chev svg {
	width: 14px;
	height: 14px;
}
.wr-map-main {
	flex: 1 1 auto;
	min-width: 0;
}
.wr-map-title {
	font-size: var(--font-ui-small);
	font-weight: 600;
	color: var(--text-normal);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.wr-map-node.is-peek .wr-map-title,
.wr-map-node.is-full .wr-map-title {
	white-space: normal;
	word-break: keep-all;
}
/* 꼬리표 줄 — 폴더 · 날짜·구분 · 본문 · 근거 칩 */
.wr-map-meta {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 6px;
	margin-top: 3px;
	font-size: 11px;
	color: var(--text-faint);
}
.wr-map-meta:empty {
	display: none;
}
.wr-map-folder {
	padding: 0 6px;
	border-radius: 4px;
	background: var(--background-modifier-border);
	color: var(--text-muted);
	line-height: 1.7;
	white-space: nowrap;
}
.wr-map-when {
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}
.wr-map-passage {
	padding: 0 6px;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 4px;
	color: var(--text-muted);
	line-height: 1.6;
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}
.wr-map-meta .wr-rel-chip {
	padding: 0 7px;
	font-size: 11px;
}
.wr-map .wr-map-drill {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	flex: 0 0 auto;
	height: auto;
	padding: 4px 6px;
	border: 1px solid transparent;
	border-radius: 999px;
	box-shadow: none;
	background: transparent;
	color: var(--text-faint);
	font-size: 11px;
	white-space: nowrap;
	cursor: pointer;
}
.wr-map .wr-map-drill svg {
	width: 13px;
	height: 13px;
}
/* 타고 들어가는 단추는 평소엔 작은 아이콘 — 줄에 마우스를 올리거나 기준 노트일 때만 글자를 보인다 */
.wr-map .wr-map-drill span {
	display: none;
}
.wr-map-row:hover .wr-map-drill,
.wr-map-node.is-peek .wr-map-drill,
.wr-map-node.is-full .wr-map-drill {
	padding: 2px 9px;
	border-color: var(--background-modifier-border-hover);
	background: var(--background-primary);
	color: var(--text-muted);
}
.wr-map-row:hover .wr-map-drill span,
.wr-map-node.is-peek .wr-map-drill span,
.wr-map-node.is-full .wr-map-drill span,
.wr-map-node.is-origin .wr-map-drill span {
	display: inline;
}
.wr-map .wr-map-drill:hover {
	color: var(--text-accent);
	border-color: var(--interactive-accent);
}
.wr-map .wr-map-node.is-origin .wr-map-drill,
.wr-map .wr-map-node.is-origin .wr-map-row:hover .wr-map-drill {
	padding: 2px 9px;
	background: var(--interactive-accent);
	border-color: var(--interactive-accent);
	color: var(--text-on-accent);
}
.wr-map-content {
	padding: 0 10px 10px 28px;
}
/* 펼친 카드의 얇은 도구 줄 — 왼쪽 다음 단계, 오른쪽 작은 단추 */
.wr-map-bar {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	margin: 0 0 6px;
}
.wr-map-tools {
	display: inline-flex;
	gap: 4px;
}
.wr-map .wr-map-next,
.wr-map .wr-map-tools button {
	height: auto;
	padding: 2px 9px;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 999px;
	box-shadow: none;
	background: var(--background-primary);
	color: var(--text-muted);
	font-size: 11px;
	cursor: pointer;
}
.wr-map .wr-map-next {
	border-color: var(--interactive-accent);
	color: var(--text-accent);
	font-weight: 600;
}
.wr-map .wr-map-next:hover,
.wr-map .wr-map-tools button:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
.wr-map .wr-map-tools button:disabled {
	opacity: 0.45;
	cursor: not-allowed;
}
/* ── 한눈에 보기: 기준 노트에서 종류별 가지가 뻗는 작은 지도(왼쪽 칸 아래) ── */
.wr-map-tree {
	margin-top: 12px;
	padding: 10px 10px 4px;
	border: 1px dashed var(--background-modifier-border-hover);
	border-radius: 8px;
}
.wr-map-tree-title {
	margin-bottom: 8px;
	font-size: 11px;
	font-weight: 700;
	letter-spacing: 0.2px;
	color: var(--text-muted);
}
.wr-map-tree-branch {
	position: relative;
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	justify-items: start;
	gap: 2px;
	margin-left: 8px;
	padding: 0 0 10px 24px;
	border: 0;
	border-radius: 0;
	background: transparent;
	overflow: visible;
}
/* 굽은 가지(종류 색) + 아래로 이어지는 줄기(마지막 가지 제외) */
.wr-map-tree-branch::before {
	content: "";
	position: absolute;
	left: 0;
	top: 0;
	width: 18px;
	height: 13px;
	border-left: 2px solid var(--wr-rel-color);
	border-bottom: 2px solid var(--wr-rel-color);
	border-bottom-left-radius: 9px;
}
.wr-map-tree-branch:not(:last-child)::after {
	content: "";
	position: absolute;
	left: 0;
	top: 0;
	bottom: 0;
	border-left: 2px solid var(--background-modifier-border-hover);
}
.wr-map .wr-map-tree-kind {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	height: auto;
	padding: 2px 8px 2px 6px;
	border: 1px solid rgba(var(--wr-rel-rgb), 0.5);
	border-radius: 999px;
	box-shadow: none;
	background: rgba(var(--wr-rel-rgb), 0.12);
	color: var(--text-normal);
	font-size: 11px;
	font-weight: 700;
	cursor: pointer;
}
.wr-map .wr-map-tree-kind .wr-map-count {
	margin-left: 2px;
}
.wr-map .wr-map-tree-kind:hover {
	background: rgba(var(--wr-rel-rgb), 0.24);
}
.wr-map .wr-map-tree-leaf {
	display: block;
	max-width: 100%;
	height: auto;
	padding: 1px 6px 1px 10px;
	border: 0;
	border-left: 2px solid rgba(var(--wr-rel-rgb), 0.45);
	border-radius: 0 4px 4px 0;
	box-shadow: none;
	background: transparent;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	text-align: left;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	cursor: pointer;
}
.wr-map .wr-map-tree-leaf:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
/* 오른쪽에서 지금 펼쳐진 노트 — 가지 색으로 칠하고 굵게 */
.wr-map .wr-map-tree-leaf.is-active,
.wr-map .wr-map-tree-leaf.is-active:hover {
	border-left: 3px solid var(--wr-rel-color);
	background: rgba(var(--wr-rel-rgb), 0.2);
	color: var(--text-normal);
	font-weight: 700;
}
.wr-map .wr-map-tree-rest {
	display: block;
	height: auto;
	padding: 1px 8px 1px 12px;
	border: 0;
	border-radius: 4px;
	box-shadow: none;
	background: transparent;
	color: var(--wr-rel-color);
	font-size: 11px;
	font-weight: 600;
	cursor: pointer;
}
.wr-map .wr-map-tree-rest:hover {
	text-decoration: underline;
}
.wr-map-md {
	font-size: var(--font-ui-small);
	line-height: 1.6;
	color: var(--text-normal);
}
.wr-map-node.is-peek .wr-map-md {
	padding: 6px 10px;
	border: 1px solid var(--background-modifier-border);
	border-radius: 6px;
	background: var(--background-primary);
}
.wr-map-md img {
	max-width: 100%;
	max-height: 200px;
	object-fit: contain;
}
.wr-root .wr-related-more {
	justify-self: start;
	height: auto;
	padding: 1px 6px;
	border: 0;
	box-shadow: none;
	background: transparent;
	color: var(--text-muted);
	font-size: 11px;
	cursor: pointer;
}
.wr-root .wr-related-more:hover {
	color: var(--text-normal);
	text-decoration: underline;
}
.wr-mark {
	background: var(--text-highlight-bg, rgba(255, 208, 0, 0.35));
	color: var(--text-normal);
	font-weight: 600;
	border-radius: 2px;
	padding: 0 1px;
}
.wr-open-btn {
	margin-top: 4px;
	align-self: flex-start;
	padding: 4px 10px;
	font-size: 11px;
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	border: none;
	border-radius: 4px;
	cursor: pointer;
	transition: opacity 0.12s ease;
}
.wr-open-btn:hover {
	opacity: 0.85;
}
.wr-meta {
	display: flex;
	justify-content: space-between;
	align-items: center;
	margin-top: 2px;
	color: var(--text-faint);
	font-size: 11px;
}
.wr-category {
	color: var(--text-muted);
}
.wr-weight {
	color: var(--text-accent);
	font-weight: 500;
}
.wr-flags {
	font-family: var(--font-monospace);
	color: var(--text-faint);
	letter-spacing: 0.02em;
}
/* ── 🔬 분석: 점수 막대 ── */
.wr-score {
	margin: 5px 0 2px;
	font-size: 10px;
	color: var(--text-faint);
	cursor: default;
}
.wr-score-row {
	display: flex;
	align-items: center;
	gap: 6px;
}
.wr-score-track {
	flex: 1;
	display: flex;
	height: 6px;
	border-radius: 3px;
	background: var(--background-modifier-border);
	overflow: hidden;
}
.wr-score-seg {
	display: block;
	height: 100%;
	transition: width 0.25s ease;
}
.wr-score-seg-lex {
	background: var(--interactive-accent);
}
.wr-score-seg-sem {
	background: var(--color-cyan, #5fb3b3);
}
.wr-score-pct {
	min-width: 3.2ch;
	text-align: right;
	font-family: var(--font-monospace);
	color: var(--text-muted);
}
.wr-score-mults {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 3px 6px;
	margin-top: 3px;
}
.wr-score-legend {
	display: inline-flex;
	align-items: center;
	gap: 3px;
}
.wr-score-dot {
	display: inline-block;
	width: 7px;
	height: 7px;
	border-radius: 2px;
}
.wr-score-mult {
	font-family: var(--font-monospace);
	padding: 0 4px;
	border: 1px solid var(--background-modifier-border);
	border-radius: 6px;
	line-height: 1.5;
	color: var(--text-muted);
}
/* ── 🔬 분석: 왜 이 결과? ── */
.wr-why {
	margin: 2px 0 0;
	font-size: 11px;
	color: var(--text-muted);
	cursor: default;
}
.wr-why > summary {
	cursor: pointer;
	list-style: none;
	color: var(--text-accent);
	font-size: 11px;
	user-select: none;
}
.wr-why > summary::-webkit-details-marker {
	display: none;
}
.wr-why > summary::before {
	content: "▸ ";
	color: var(--text-faint);
}
.wr-why[open] > summary::before {
	content: "▾ ";
}
.wr-why-body {
	margin: 4px 0 2px;
	padding: 6px 8px;
	border-left: 2px solid var(--background-modifier-border);
	display: grid;
	gap: 4px;
}
.wr-why-row {
	display: grid;
	grid-template-columns: 7.5em 1fr;
	gap: 0 8px;
	align-items: baseline;
}
.wr-why-label {
	color: var(--text-faint);
	white-space: nowrap;
}
.wr-why-value {
	color: var(--text-normal);
	word-break: keep-all;
	overflow-wrap: anywhere;
}
.wr-why-muted {
	color: var(--text-faint);
}
.wr-why-note {
	color: var(--text-faint);
	font-style: italic;
}
.wr-why-terms {
	display: inline-flex;
	flex-wrap: wrap;
	gap: 3px;
	vertical-align: middle;
}
.wr-why-term {
	display: inline-flex;
	padding: 0 6px;
	border-radius: 8px;
	font-size: 10px;
	line-height: 1.6;
	background: var(--background-modifier-hover);
	color: var(--interactive-accent);
	border: 1px solid var(--interactive-accent);
}
.wr-why-meter {
	display: inline-block;
	width: 64px;
	height: 4px;
	margin-left: 6px;
	vertical-align: middle;
	border-radius: 2px;
	background: var(--background-modifier-border);
	overflow: hidden;
}
.wr-why-meter > span {
	display: block;
	height: 100%;
	background: var(--color-cyan, #5fb3b3);
}
.wr-why-keys {
	display: grid;
	gap: 2px;
}
.wr-why-key b {
	font-weight: 600;
	color: var(--text-normal);
}
.wr-why-w {
	font-family: var(--font-monospace);
	color: var(--text-accent);
}
/* ── 🔬 분석: 쿼리 요약 헤더 ── */
.wr-query-summary {
	margin: 0 0 6px;
	padding: 6px 8px;
	border-radius: 6px;
	background: var(--background-secondary);
	font-size: 11px;
	color: var(--text-muted);
	display: grid;
	gap: 3px;
}
.wr-qs-row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 3px 6px;
}
.wr-qs-label {
	color: var(--text-faint);
	white-space: nowrap;
	min-width: 4.5em;
}
.wr-qs-text {
	color: var(--text-normal);
	word-break: keep-all;
	overflow-wrap: anywhere;
}
.wr-qs-muted {
	color: var(--text-faint);
}
/* ── 채팅 출처 카드 보강 ── */
.wr-chat-source-snippet {
	margin-top: 2px;
	font-size: 11px;
	line-height: 1.45;
	color: var(--text-muted);
	word-break: keep-all;
	overflow-wrap: anywhere;
}
.wr-chat-source-actions {
	display: flex;
	flex-direction: column;
	gap: 2px;
	align-self: flex-start;
}
.wr-chat-source-insert {
	background: transparent;
	border: none;
	box-shadow: none;
	padding: 0 4px;
	cursor: pointer;
	color: var(--text-faint);
	font-size: 12px;
}
.wr-chat-source-insert:hover {
	color: var(--text-accent);
}
/* 이 조각이 들어 있는 원고 — 원고의 같은 문단을 합쳤다는 표시 */
.wr-origin-chip {
	display: inline-flex;
	align-items: center;
	flex: 0 1 auto;
	min-width: 0;
	max-width: 100%;
	padding: 0 6px;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 8px;
	font-size: 10px;
	line-height: 1.6;
	color: var(--text-muted);
	background: transparent;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.wr-sibling-chip {
	display: inline-flex;
	align-items: center;
	flex: 0 0 auto;
	padding: 0 6px;
	border-radius: 8px;
	font-size: 10px;
	line-height: 1.6;
	color: var(--text-muted);
	background: var(--background-modifier-border);
}
.wr-empty {
	margin: 24px 0;
	padding: 24px 12px;
	text-align: center;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	border: 1px dashed var(--background-modifier-border);
	border-radius: 8px;
}

/* === Settings tab — internal/external groups === */
.wr-group {
	margin-top: 24px;
	padding: 16px 20px 18px;
	border-radius: 12px;
	background: var(--background-secondary);
	border-left: 3px solid var(--background-modifier-border);
}
.wr-group-internal {
	border-left-color: var(--interactive-accent);
}
.wr-group-external {
	border-left-color: var(--color-red, #e05c5c);
}
.wr-group-excluded {
	border-left-color: var(--text-muted);
}
.wr-group-lexicon {
	border-left-color: var(--color-purple, #a882ff);
}
.wr-group-lexicon .wr-lexicon-del {
	margin-left: auto;
	font-size: var(--font-ui-smaller);
	font-weight: 500;
	padding: 2px 10px;
}
.wr-group-header {
	display: flex;
	align-items: center;
	gap: 8px;
	font-size: 1.2em;
	font-weight: 700;
	color: var(--text-normal);
	margin-bottom: 4px;
}
.wr-group-icon {
	font-size: 1.3em;
	line-height: 1;
}
.wr-group-desc {
	margin: 0 0 14px;
	color: var(--text-muted);
	font-size: 0.88em;
	line-height: 1.5;
}
.wr-cat-list {
	display: flex;
	flex-direction: column;
	gap: 6px;
}
.wr-cat-list .setting-item {
	padding-top: 8px;
	padding-bottom: 8px;
}
/* 옵시디언 1.16부터 슬라이더가 값을 따로 보여 준다 — 점수는 '0 · 제외'까지 적는 우리 표시 하나만 둔다 */
.wr-cat-list .slider-value {
	display: none;
}
.wr-group-internal .wr-cat-add {
	border-color: var(--interactive-accent);
}
.wr-group-external .wr-cat-add {
	border-color: var(--color-red, #e05c5c);
}
.wr-cat-add {
	margin-top: 12px;
	padding: 10px 14px;
	border: 1px dashed;
	border-radius: 10px;
	background: transparent;
	transition: background-color 0.15s ease;
}
.wr-cat-add:hover {
	background: var(--background-modifier-hover);
}
.wr-cat-add .setting-item {
	border-top: none;
	padding: 4px 0;
}
.wr-group-move-btn {
	font-size: 11px !important;
	padding: 3px 8px !important;
}

/* ── 설정 「테마」: 칩으로 고르고, 고른 테마를 바로 아래 줄에서 고친다 ── */
.wr-theme-pick .setting-item-control {
	display: none;
}
.wr-theme-chips {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-top: 10px;
}
.wr-theme-chips .wr-theme-chip {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	height: auto;
	padding: 5px 14px;
	border: 1px solid var(--background-modifier-border-hover);
	border-radius: 999px;
	box-shadow: none;
	background: var(--background-primary);
	color: var(--text-muted);
	font-size: var(--font-ui-small);
	cursor: pointer;
}
.wr-theme-chips .wr-theme-chip:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
.wr-theme-chips .wr-theme-chip.is-active {
	border-color: var(--interactive-accent);
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	font-weight: 600;
}
.wr-theme-chips .wr-theme-chip-add {
	border-style: dashed;
}
.wr-theme-chips .wr-theme-chip-add.is-active {
	border-style: solid;
}
.wr-theme-chip-icon {
	display: inline-flex;
}
.wr-theme-chip-icon svg {
	width: 13px;
	height: 13px;
}
/* 고른 테마(또는 새 테마)를 고치는 줄 — 위 칩과 이어져 보이게 왼쪽에 강조색 줄 */
.wr-theme-edit.setting-item {
	border-left: 3px solid var(--interactive-accent);
}
.wr-tabs {
	display: flex;
	gap: 4px;
	margin: 4px 0 18px;
	padding: 4px;
	border: 1px solid var(--background-modifier-border);
	border-radius: 10px;
	background: var(--background-secondary);
}
.wr-tabs .wr-tab {
	flex: 1;
	height: auto;
	padding: 8px 10px;
	border: none;
	border-radius: 7px;
	box-shadow: none;
	background: transparent;
	color: var(--text-muted);
	font-size: var(--font-ui-medium);
	cursor: pointer;
}
.wr-tabs .wr-tab:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
.wr-tabs .wr-tab.is-active {
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	font-weight: 600;
}
.wr-status {
	display: flex;
	align-items: center;
	gap: 16px;
	margin-bottom: 18px;
	padding: 14px 16px;
	border: 1px solid var(--background-modifier-border);
	border-left: 4px solid var(--text-muted);
	border-radius: 10px;
	background: var(--background-secondary);
}
.wr-status.is-ok {
	border-left-color: var(--color-green, #2eb88a);
}
.wr-status.is-todo {
	border-left-color: var(--interactive-accent);
}
.wr-status.is-warn {
	border-left-color: var(--color-yellow, #d4a72c);
}
.wr-status-text {
	flex: 1;
	min-width: 0;
}
.wr-status-title {
	font-size: var(--font-ui-medium);
	font-weight: 700;
	margin-bottom: 4px;
}
.wr-status-detail {
	color: var(--text-muted);
	font-size: var(--font-ui-small);
	line-height: 1.5;
}
.wr-status-detail + .wr-status-detail {
	margin-top: 6px;
}
.wr-status button {
	flex-shrink: 0;
}
.wr-lexicon-raw {
	width: 100%;
	margin-bottom: 8px;
	padding: 8px;
	font-family: var(--font-monospace);
	font-size: var(--font-ui-smaller);
}
.wr-lexicon-status {
	margin: 4px 0 8px;
	color: var(--text-muted);
	font-size: var(--font-ui-small);
	line-height: 1.5;
}
.wr-check {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	margin-left: 12px;
	white-space: nowrap;
}
.wr-syn-list {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 8px 0 12px;
}
.wr-syn-row {
	display: flex;
	align-items: baseline;
	gap: 8px;
	flex-wrap: wrap;
}
.wr-syn-key {
	font-weight: 600;
	color: var(--text-accent);
	min-width: 4em;
}

/* ===== 팝업 보기 (Modal) ===== */
.wr-popup-btn {
	padding: 4px 10px;
	font-size: 11px;
	background: var(--background-secondary);
	color: var(--text-normal);
	border: 1px solid var(--background-modifier-border);
	border-radius: 4px;
	cursor: pointer;
	transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.wr-popup-btn:hover {
	background: var(--background-modifier-hover);
	border-color: var(--background-modifier-border-hover);
}
.wr-popup {
	max-width: 760px;
	width: 90vw;
}
.wr-popup-header {
	margin-bottom: 8px;
}
.wr-popup-title-row {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-wrap: wrap;
}
.wr-popup-title {
	font-weight: 700;
	font-size: var(--font-ui-large);
	color: var(--text-normal);
}
.wr-popup-chip {
	padding: 1px 8px;
	font-size: var(--font-ui-smaller);
	color: var(--text-muted);
	background: var(--background-modifier-hover);
	border: 1px solid var(--background-modifier-border);
	border-radius: 12px;
}
.wr-popup-path {
	margin-top: 2px;
	font-size: var(--font-ui-smaller);
	color: var(--text-faint);
}
.wr-popup-actions {
	display: flex;
	gap: 6px;
	flex-wrap: wrap;
	align-items: center;
	padding-bottom: 8px;
	border-bottom: 1px solid var(--background-modifier-border);
}
.wr-popup-actions button {
	padding: 4px 10px;
	font-size: var(--font-ui-smaller);
	background: var(--background-secondary);
	color: var(--text-normal);
	border: 1px solid var(--background-modifier-border);
	border-radius: 4px;
	cursor: pointer;
	transition: background-color 0.12s ease, border-color 0.12s ease;
}
.wr-popup-actions button:hover {
	background: var(--background-modifier-hover);
	border-color: var(--background-modifier-border-hover);
}
.wr-popup-actions button.wr-open-btn {
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	border: none;
	transition: opacity 0.12s ease;
}
.wr-popup-actions button.wr-open-btn:hover {
	opacity: 0.85;
	background: var(--interactive-accent);
}
.wr-popup-body {
	max-height: 68vh;
	overflow-y: auto;
	margin-top: 8px;
	padding: 4px 8px 12px 2px;
	font-size: var(--font-ui-small);
	line-height: 1.6;
}
.wr-popup-anchor {
	background: var(--text-highlight-bg, rgba(255, 208, 0, 0.35));
	border-radius: 2px;
}
@keyframes wr-flash-anim {
	0% {
		box-shadow: 0 0 0 4px var(--interactive-accent);
	}
	100% {
		box-shadow: 0 0 0 4px transparent;
	}
}
.wr-flash {
	animation: wr-flash-anim 1.5s ease-out 1;
}

/* ── 채팅 탭 ── */
.wr-chat-mount {
	flex: 1;
	min-height: 0;
	display: flex;
	flex-direction: column;
}
.wr-chat {
	flex: 1;
	min-height: 0;
	display: flex;
	flex-direction: column;
}
.wr-chat-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	margin: 0 0 6px;
}
.wr-chat-header-title {
	font-size: var(--font-ui-smaller);
	font-weight: 600;
	color: var(--text-muted);
}
.wr-chat-new-btn {
	padding: 2px 10px;
	font-size: var(--font-ui-smaller);
	background: var(--background-secondary);
	color: var(--text-normal);
	border: 1px solid var(--background-modifier-border);
	border-radius: 4px;
	cursor: pointer;
}
.wr-chat-new-btn:hover:not(:disabled) {
	background: var(--background-modifier-hover);
}
.wr-chat-new-btn:disabled {
	opacity: 0.4;
	cursor: default;
}
.wr-chat-messages {
	flex: 1;
	min-height: 0;
	overflow-y: auto;
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 4px 4px 10px 2px;
}
.wr-chat-empty {
	margin: auto;
	text-align: center;
	color: var(--text-faint);
	font-size: var(--font-ui-smaller);
	line-height: 1.7;
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 6px;
	padding: 0 12px;
}
.wr-chat-empty-icon {
	font-size: 28px;
	opacity: 0.7;
}
.wr-chat-empty-title {
	font-weight: 600;
	color: var(--text-muted);
	font-size: var(--font-ui-small);
}
.wr-chat-empty-desc {
	color: var(--text-faint);
}
.wr-chat-cite-demo,
.wr-chat-cite {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 20px;
	height: 20px;
	padding: 0 6px;
	margin: 0 2px;
	font-size: 12px;
	font-weight: 700;
	line-height: 1;
	vertical-align: baseline;
	transform: translateY(3px);
	background: var(--background-modifier-hover);
	color: var(--text-accent);
	border: 1px solid var(--background-modifier-border);
	border-radius: 10px;
	cursor: pointer;
	transition: background-color 0.12s ease, border-color 0.12s ease;
}
.wr-chat-cite:hover {
	background: var(--interactive-accent);
	border-color: var(--interactive-accent);
	color: var(--text-on-accent);
}
.wr-chat-examples-label {
	margin-top: 14px;
	font-size: var(--font-ui-smaller);
	color: var(--text-faint);
}
.wr-chat-examples {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin-top: 8px;
	width: 100%;
	max-width: 260px;
}
.wr-chat-example-btn {
	padding: 7px 12px;
	font-size: var(--font-ui-smaller);
	text-align: left;
	background: var(--background-secondary);
	color: var(--text-muted);
	border: 1px solid var(--background-modifier-border);
	border-radius: 8px;
	cursor: pointer;
	transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}
.wr-chat-example-btn:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
	border-color: var(--interactive-accent);
}
/* 문답 턴 (집중 리딩형): 최신 턴은 문서형으로 펼침, 과거 턴은 한 줄로 접힘 */
.wr-chat-turn {
	display: flex;
	flex-direction: column;
	padding-bottom: 14px;
	border-bottom: 1px solid var(--background-modifier-border);
}
.wr-chat-turn.is-latest {
	border-bottom: none;
}
.wr-chat-q {
	display: flex;
	gap: 8px;
	align-items: baseline;
	padding: 9px 12px;
	border-radius: 8px;
	background: var(--background-secondary);
	border-left: 3px solid var(--interactive-accent);
	font-size: var(--font-ui-small);
	line-height: 1.55;
	color: var(--text-muted);
	word-break: keep-all;
	overflow-wrap: anywhere;
}
.wr-chat-q b {
	color: var(--text-accent);
	flex-shrink: 0;
}
.wr-chat-q.is-collapsible {
	cursor: pointer;
}
.wr-chat-q.is-collapsible:hover {
	background: var(--background-modifier-hover);
}
.wr-chat-turn-collapsed {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	padding: 9px 12px;
	border: none;
	border-radius: 8px;
	background: var(--background-secondary);
	color: var(--text-muted);
	font-size: var(--font-ui-small);
	text-align: left;
	cursor: pointer;
}
.wr-chat-turn-collapsed:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
.wr-chat-turn-collapsed b {
	color: var(--text-accent);
	flex-shrink: 0;
}
.wr-chat-collapsed-text {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.wr-chat-collapsed-chevron {
	flex-shrink: 0;
	color: var(--text-faint);
	font-size: 10px;
}
.wr-chat-answer {
	margin-top: 14px;
	padding: 0 2px;
}
/* 답변 본문 — 노트 본문과 동일한 읽기 경험 (사용자 글자 크기 설정 존중) */
.wr-chat-md {
	font-family: var(--font-text);
	font-size: var(--font-text-size, 16px);
	line-height: 1.75;
	color: var(--text-normal);
	word-break: keep-all;
	overflow-wrap: anywhere;
}
.wr-chat-md p:first-child { margin-top: 0; }
.wr-chat-md p:last-child { margin-bottom: 0; }
.wr-chat-md p { margin: 0.8em 0; }
.wr-chat-md ul, .wr-chat-md ol {
	margin: 0.6em 0;
	padding-inline-start: 1.3em;
}
.wr-chat-md li { margin: 0.35em 0; }
/* 제목 위계: 장식은 h4 왼쪽 막대 하나만 — 크기·굵기·여백으로 구분 */
.wr-chat-md h1, .wr-chat-md h2, .wr-chat-md h3, .wr-chat-md h4, .wr-chat-md h5, .wr-chat-md h6 {
	margin: 1.3em 0 0.45em;
	line-height: 1.4;
	font-weight: 700;
	color: var(--text-normal);
	border: none;
}
.wr-chat-md h1:first-child, .wr-chat-md h2:first-child,
.wr-chat-md h3:first-child, .wr-chat-md h4:first-child {
	margin-top: 0.15em;
}
.wr-chat-md h1 { font-size: 1.25em; margin-top: 1.4em; }
.wr-chat-md h2 { font-size: 1.15em; }
.wr-chat-md h3 { font-size: 1.15em; }
.wr-chat-md h4 {
	font-size: 1.02em;
	margin-top: 1.1em;
	padding-left: 9px;
	border-left: 3px solid var(--interactive-accent);
}
.wr-chat-md h5, .wr-chat-md h6 {
	font-size: 0.95em;
	font-weight: 600;
	color: var(--text-muted);
}
/* 성경구절 인용 — 답변의 주인공: 크기 유지, accent 막대만 */
.wr-chat-md blockquote {
	margin: 0.9em 0;
	padding: 2px 0 2px 12px;
	border-left: 3px solid var(--interactive-accent);
	background: transparent;
	color: var(--text-normal);
	line-height: 1.8;
}
.wr-chat-md blockquote p { margin: 0.3em 0; }
.wr-chat-answer-footer {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	margin-top: 12px;
	padding-top: 8px;
	border-top: 1px solid var(--background-modifier-border);
}
/* 크게 보기 팝업 본문 — 읽기 폭 제한 */
.wr-chat-md-popup {
	max-width: 72ch;
	margin: 0 auto;
}
.wr-chat-sources-toggle {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 4px 8px;
	min-height: 24px;
	font-size: var(--font-ui-small);
	font-weight: 600;
	background: transparent;
	color: var(--text-muted);
	border: none;
	border-radius: 5px;
	cursor: pointer;
}
.wr-chat-sources-toggle:hover,
.wr-chat-sources-toggle.is-open {
	color: var(--text-accent);
	background: var(--background-modifier-hover);
}
.wr-chat-sources-chevron {
	font-size: 9px;
}
.wr-chat-answer-actions {
	display: flex;
	gap: 4px;
}
.wr-card:focus-visible {
	outline: 2px solid var(--interactive-accent);
	outline-offset: -2px;
}
.wr-empty-other {
	display: block;
	margin: 8px auto 0;
	font-size: var(--font-ui-small);
	cursor: pointer;
}
.wr-chat-action-btn {
	padding: 4px 10px;
	min-height: 24px;
	font-size: var(--font-ui-small);
	background: transparent;
	color: var(--text-muted);
	border: 1px solid var(--background-modifier-border);
	border-radius: 6px;
	cursor: pointer;
}
.wr-chat-action-btn:hover {
	color: var(--text-normal);
	background: var(--background-modifier-hover);
	border-color: var(--background-modifier-border-hover);
}
.wr-chat-sources {
	display: flex;
	flex-direction: column;
	gap: 4px;
	margin-top: 6px;
}
.wr-chat-source-card {
	position: relative;
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 5px 8px 5px 12px;
	background: var(--background-primary);
	border: 1px solid var(--background-modifier-border);
	border-radius: 6px;
	cursor: pointer;
	transition: background-color 0.12s ease, border-color 0.12s ease;
}
.wr-chat-source-card::before {
	content: '';
	position: absolute;
	left: 4px;
	top: 6px;
	bottom: 6px;
	width: 3px;
	border-radius: 2px;
	background: var(--text-faint);
}
.wr-chat-source-internal::before {
	background: var(--interactive-accent);
}
.wr-chat-source-external::before {
	background: var(--color-red, #e05c5c);
}
.wr-chat-source-card:hover {
	background: var(--background-modifier-hover);
	border-color: var(--background-modifier-border-hover);
}
.wr-chat-source-num {
	flex-shrink: 0;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 17px;
	height: 17px;
	font-size: 10px;
	font-weight: 700;
	background: var(--background-modifier-hover);
	color: var(--text-accent);
	border-radius: 9px;
}
.wr-chat-source-body {
	flex: 1;
	min-width: 0;
}
.wr-chat-source-title {
	font-size: var(--font-ui-smaller);
	font-weight: 600;
	color: var(--text-normal);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.wr-chat-source-heading {
	font-size: var(--font-ui-smaller);
	color: var(--text-muted);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.wr-chat-source-open {
	flex-shrink: 0;
	width: 22px;
	height: 22px;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	font-size: 12px;
	background: transparent;
	color: var(--text-faint);
	border: none;
	border-radius: 4px;
	cursor: pointer;
}
.wr-chat-source-open:hover {
	color: var(--text-accent);
	background: var(--background-modifier-border);
}
.wr-chat-loading {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	padding: 6px 4px;
	font-size: var(--font-ui-small);
	color: var(--text-muted);
}
.wr-chat-spinner {
	width: 12px;
	height: 12px;
	flex-shrink: 0;
	border: 2px solid var(--background-modifier-border);
	border-top-color: var(--interactive-accent);
	border-radius: 50%;
	animation: wr-chat-spin 0.8s linear infinite;
}
@keyframes wr-chat-spin {
	to { transform: rotate(360deg); }
}
.wr-chat-dots::after {
	content: "…";
	display: inline-block;
	animation: wr-chat-dots-anim 1.2s steps(4, end) infinite;
	width: 1.2em;
	overflow: hidden;
	vertical-align: bottom;
}
@keyframes wr-chat-dots-anim {
	0% { width: 0; }
	100% { width: 1.2em; }
}
.wr-chat-error {
	align-self: stretch;
	padding: 10px 12px;
	border-radius: 8px;
	font-size: var(--font-ui-small);
	line-height: 1.55;
	background: var(--background-secondary);
	border: 1px solid var(--text-error);
	color: var(--text-error);
	word-break: keep-all;
	overflow-wrap: anywhere;
}
.wr-chat-input-row {
	display: flex;
	align-items: flex-end;
	gap: 6px;
	padding-top: 8px;
	border-top: 1px solid var(--background-modifier-border);
}
.wr-chat-input {
	flex: 1;
	resize: none;
	min-height: 32px;
	max-height: 120px;
	padding: 6px 10px;
	font-size: var(--font-ui-small);
	font-family: inherit;
	line-height: 1.5;
	background: var(--background-modifier-form-field);
	color: var(--text-normal);
	border: 1px solid var(--background-modifier-border);
	border-radius: 8px;
}
.wr-chat-input:focus {
	border-color: var(--interactive-accent);
	outline: none;
}
.wr-chat-send-btn {
	width: 32px;
	height: 32px;
	flex-shrink: 0;
	font-size: 16px;
	font-weight: 700;
	background: var(--interactive-accent);
	color: var(--text-on-accent);
	border: none;
	border-radius: 8px;
	cursor: pointer;
}
.wr-chat-send-btn:hover:not(:disabled) {
	background: var(--interactive-accent-hover);
}
.wr-chat-send-btn:disabled {
	opacity: 0.4;
	cursor: default;
}
`;
