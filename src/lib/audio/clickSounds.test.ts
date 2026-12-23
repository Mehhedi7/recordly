import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	CLICK_SOUND_STYLES,
	createClickSoundVariation,
	DEFAULT_CURSOR_CLICK_SOUND_SETTINGS,
	getClickSoundEventsMs,
	getClickSoundFileName,
	getClickSoundFileUrl,
	hasActiveClickSound,
	mapClickEventsToOutputTimesSec,
	normalizeCursorClickSoundSettings,
} from "./clickSounds";

function parseMonoWav(fileName: string) {
	const bytes = readFileSync(path.resolve(process.cwd(), "public/sounds/click", fileName));
	expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
	expect(bytes.toString("ascii", 8, 12)).toBe("WAVE");
	let offset = 12;
	let channels = 0;
	let sampleRate = 0;
	let bitsPerSample = 0;
	let dataSize = 0;
	while (offset + 8 <= bytes.length) {
		const chunkId = bytes.toString("ascii", offset, offset + 4);
		const chunkSize = bytes.readUInt32LE(offset + 4);
		const dataOffset = offset + 8;
		if (chunkId === "fmt ") {
			channels = bytes.readUInt16LE(dataOffset + 2);
			sampleRate = bytes.readUInt32LE(dataOffset + 4);
			bitsPerSample = bytes.readUInt16LE(dataOffset + 14);
		} else if (chunkId === "data") {
			dataSize = chunkSize;
		}
		offset = dataOffset + chunkSize + (chunkSize % 2);
	}
	const byteRate = sampleRate * channels * (bitsPerSample / 8);
	return { channels, sampleRate, bitsPerSample, duration: dataSize / byteRate };
}

describe("clickSounds", () => {
	it("defaults click sound to OFF with valid style, volume, and natural variation", () => {
		expect(DEFAULT_CURSOR_CLICK_SOUND_SETTINGS.enabled).toBe(false);
		expect(DEFAULT_CURSOR_CLICK_SOUND_SETTINGS.naturalVariation).toBe(true);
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
			naturalVariation: true,
		});
		expect(
			normalizeCursorClickSoundSettings({
				enabled: true,
				style: "soft-click",
				volume: -2,
				naturalVariation: false,
			}),
		).toEqual({
			enabled: true,
			style: "soft-click",
			volume: 0,
			naturalVariation: false,
		});
		expect(
			normalizeCursorClickSoundSettings({
				enabled: false,
				style: "soft-tap" as never,
				volume: 0.5,
			}),
		).toEqual({
			enabled: false,
			style: "mouse-click",
			volume: 0.5,
			naturalVariation: true,
		});
	});

	it("ships four consistent, trimmed real click files in public/sounds/click", () => {
		expect(CLICK_SOUND_STYLES).toHaveLength(4);
		for (const { value, fileName, label } of CLICK_SOUND_STYLES) {
			expect(label.length).toBeGreaterThan(0);
			expect(getClickSoundFileName(value)).toBe(fileName);
			expect(getClickSoundFileUrl(value)).toBe(`/sounds/click/${fileName}`);
			const wav = parseMonoWav(fileName);
			expect(wav.channels).toBe(1);
			expect(wav.sampleRate).toBe(44_100);
			expect(wav.bitsPerSample).toBe(16);
			expect(wav.duration).toBeGreaterThan(0.2);
			expect(wav.duration).toBeLessThanOrEqual(1);
		}
	});

	it("creates tiny deterministic pitch and volume variations only when enabled", () => {
		expect(createClickSoundVariation({ naturalVariation: false })).toEqual({
			playbackRate: 1,
			gain: 1,
		});
		const low = createClickSoundVariation({
			naturalVariation: true,
			random: () => 0,
		});
		expect(low.playbackRate).toBeCloseTo(0.97);
		expect(low.gain).toBeCloseTo(0.95);
		const high = createClickSoundVariation({
			naturalVariation: true,
			random: () => 1,
		});
		expect(high.playbackRate).toBeCloseTo(1.03);
		expect(high.gain).toBeCloseTo(1.05);
		const neutral = createClickSoundVariation({
			naturalVariation: true,
			random: () => 0.5,
		});
		expect(neutral.playbackRate).toBeCloseTo(1);
		expect(neutral.gain).toBeCloseTo(1);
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
				cursorClickSound: {
					enabled: false,
					style: "mouse-click",
					volume: 0.7,
					naturalVariation: true,
				},
				cursorTelemetry: telemetry,
			}),
		).toBe(false);
		expect(
			hasActiveClickSound({
				cursorClickSound: {
					enabled: true,
					style: "mouse-click",
					volume: 0,
					naturalVariation: true,
				},
				cursorTelemetry: telemetry,
			}),
		).toBe(false);
		expect(
			hasActiveClickSound({
				cursorClickSound: {
					enabled: true,
					style: "mouse-click",
					volume: 0.7,
					naturalVariation: true,
				},
				cursorTelemetry: [],
			}),
		).toBe(false);
		expect(
			hasActiveClickSound({
				cursorClickSound: {
					enabled: true,
					style: "mouse-click",
					volume: 0.7,
					naturalVariation: true,
				},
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
