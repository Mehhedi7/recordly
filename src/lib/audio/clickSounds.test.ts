import { describe, expect, it } from "vitest";
import {
	CLICK_SOUND_STYLES,
	DEFAULT_CURSOR_CLICK_SOUND_SETTINGS,
	getClickSoundEventsMs,
	hasActiveClickSound,
	mapClickEventsToOutputTimesSec,
	normalizeCursorClickSoundSettings,
	synthesizeClickSamples,
} from "./clickSounds";

describe("clickSounds", () => {
	it("defaults click sound to OFF with valid style and volume", () => {
		expect(DEFAULT_CURSOR_CLICK_SOUND_SETTINGS.enabled).toBe(false);
		expect(normalizeCursorClickSoundSettings(undefined)).toEqual(
			DEFAULT_CURSOR_CLICK_SOUND_SETTINGS,
		);
		expect(
			normalizeCursorClickSoundSettings({
				enabled: true,
				style: "unknown" as never,
				volume: 5,
			}),
		).toEqual({
			enabled: true,
			style: "mouse-click",
			volume: 1,
		});
		expect(
			normalizeCursorClickSoundSettings({
				enabled: true,
				style: "soft-tap",
				volume: -2,
			}),
		).toEqual({
			enabled: true,
			style: "soft-tap",
			volume: 0,
		});
	});

	it("synthesizes short, finite, normalized PCM waveforms for all 4 styles", () => {
		expect(CLICK_SOUND_STYLES).toHaveLength(4);
		for (const { value } of CLICK_SOUND_STYLES) {
			const samples = synthesizeClickSamples(value, 48_000);
			expect(samples.length).toBeGreaterThan(200);
			expect(samples.length).toBeLessThan(4_000);
			let maxAbs = 0;
			for (const s of samples) {
				expect(Number.isFinite(s)).toBe(true);
				maxAbs = Math.max(maxAbs, Math.abs(s));
			}
			expect(maxAbs).toBeGreaterThan(0.8);
			expect(maxAbs).toBeLessThanOrEqual(0.91);
		}
	});

	it("extracts only mouse-down press timestamps and deduplicates near-identical entries", () => {
		const events = getClickSoundEventsMs([
			{ timeMs: 100, cx: 0.5, cy: 0.5, interactionType: "move" },
			{ timeMs: 500, cx: 0.5, cy: 0.5, interactionType: "click" },
			{ timeMs: 500.5, cx: 0.5, cy: 0.5, interactionType: "click" },
			{ timeMs: 650, cx: 0.5, cy: 0.5, interactionType: "mouseup" },
			{ timeMs: 900, cx: 0.5, cy: 0.5, interactionType: "right-click" },
			{ timeMs: 250, cx: 0.5, cy: 0.5, interactionType: "double-click" },
			{ timeMs: 1200, cx: 0.5, cy: 0.5, interactionType: "middle-click" },
		]);
		expect(events).toEqual([250, 500, 900, 1200]);
	});

	it("reports active click sound only when enabled, audible, and presses exist", () => {
		const telemetry = [{ timeMs: 500, cx: 0.5, cy: 0.5, interactionType: "click" as const }];
		expect(
			hasActiveClickSound({
				cursorClickSound: { enabled: false, style: "mouse-click", volume: 0.7 },
				cursorTelemetry: telemetry,
			}),
		).toBe(false);
		expect(
			hasActiveClickSound({
				cursorClickSound: { enabled: true, style: "mouse-click", volume: 0 },
				cursorTelemetry: telemetry,
			}),
		).toBe(false);
		expect(
			hasActiveClickSound({
				cursorClickSound: { enabled: true, style: "mouse-click", volume: 0.7 },
				cursorTelemetry: [],
			}),
		).toBe(false);
		expect(
			hasActiveClickSound({
				cursorClickSound: { enabled: true, style: "mouse-click", volume: 0.7 },
				cursorTelemetry: telemetry,
			}),
		).toBe(true);
	});

	it("drops clicks in trimmed sections and scales timing through speed regions", () => {
		const slices = [
			{ sourceStartMs: 0, sourceEndMs: 2000, speed: 1 }, // output 0..2s
			// 2000..4000 trimmed out
			{ sourceStartMs: 4000, sourceEndMs: 8000, speed: 2 }, // output 2..4s
		];
		const output = mapClickEventsToOutputTimesSec([500, 2500, 4000, 6000, 9000], slices);
		expect(output).toEqual([0.5, 2, 3]);
	});

	it("respects explicit clip timeline outputStartMs", () => {
		const slices = [
			{ outputStartMs: 0, sourceStartMs: 4000, sourceEndMs: 6000, speed: 2 }, // output 0..1s
			{ outputStartMs: 1000, sourceStartMs: 0, sourceEndMs: 2000, speed: 1 }, // output 1..3s
		];
		const output = mapClickEventsToOutputTimesSec([1000, 5000], slices);
		expect(output).toEqual([0.5, 2]);
	});
});
