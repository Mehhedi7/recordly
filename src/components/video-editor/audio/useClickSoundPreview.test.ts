import { describe, expect, it } from "vitest";
import { selectClickTimesForStep } from "./useClickSoundPreview";

describe("selectClickTimesForStep", () => {
	const clickTimesMs = [500, 1200, 2000];

	it("fires clicks crossed during normal forward playback", () => {
		expect(
			selectClickTimesForStep({
				clickTimesMs,
				previousTimeMs: 480,
				currentTimeMs: 520,
				isPlaying: true,
				wasPlaying: true,
				lastScrubClickMs: null,
			}),
		).toEqual({ toPlayMs: [500], nextLastScrubClickMs: null });
	});

	it("does not fire clicks on initial mount, while paused static, or on play->pause", () => {
		expect(
			selectClickTimesForStep({
				clickTimesMs,
				previousTimeMs: null,
				currentTimeMs: 500,
				isPlaying: false,
				wasPlaying: false,
				lastScrubClickMs: null,
			}).toPlayMs,
		).toEqual([]);

		expect(
			selectClickTimesForStep({
				clickTimesMs,
				previousTimeMs: 500,
				currentTimeMs: 500,
				isPlaying: false,
				wasPlaying: false,
				lastScrubClickMs: null,
			}).toPlayMs,
		).toEqual([]);

		expect(
			selectClickTimesForStep({
				clickTimesMs,
				previousTimeMs: 490,
				currentTimeMs: 510,
				isPlaying: false,
				wasPlaying: true,
				lastScrubClickMs: null,
			}).toPlayMs,
		).toEqual([]);
	});

	it("does not burst or duplicate clicks on seeks", () => {
		expect(
			selectClickTimesForStep({
				clickTimesMs,
				previousTimeMs: 100,
				currentTimeMs: 2500,
				isPlaying: true,
				wasPlaying: true,
				lastScrubClickMs: null,
			}).toPlayMs,
		).toEqual([]);

		expect(
			selectClickTimesForStep({
				clickTimesMs,
				previousTimeMs: 2100,
				currentTimeMs: 400,
				isPlaying: true,
				wasPlaying: true,
				lastScrubClickMs: null,
			}).toPlayMs,
		).toEqual([]);

		expect(
			selectClickTimesForStep({
				clickTimesMs,
				previousTimeMs: 100,
				currentTimeMs: 1500,
				isPlaying: false,
				wasPlaying: false,
				lastScrubClickMs: null,
			}).toPlayMs,
		).toEqual([]);
	});

	it("plays once while scrubbing across a click without duplicating", () => {
		const first = selectClickTimesForStep({
			clickTimesMs,
			previousTimeMs: 1180,
			currentTimeMs: 1220,
			isPlaying: false,
			wasPlaying: false,
			lastScrubClickMs: null,
		});
		expect(first).toEqual({ toPlayMs: [1200], nextLastScrubClickMs: 1200 });

		const repeat = selectClickTimesForStep({
			clickTimesMs,
			previousTimeMs: 1220,
			currentTimeMs: 1190,
			isPlaying: false,
			wasPlaying: false,
			lastScrubClickMs: first.nextLastScrubClickMs,
		});
		expect(repeat.toPlayMs).toEqual([]);
	});
});
