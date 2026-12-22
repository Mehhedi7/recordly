import type { CursorTelemetryPoint } from "@/components/video-editor/types";
import { isCursorPress } from "@/components/video-editor/videoPlayback/cursorPress";

export type CursorClickSoundStyle =
	| "soft-tap"
	| "mouse-click"
	| "mechanical-click"
	| "crisp-tick";

export interface CursorClickSoundSettings {
	enabled: boolean;
	style: CursorClickSoundStyle;
	volume: number;
}

export const CLICK_SOUND_STYLES: ReadonlyArray<{
	value: CursorClickSoundStyle;
	label: string;
}> = [
	{ value: "soft-tap", label: "Soft tap" },
	{ value: "mouse-click", label: "Mouse click" },
	{ value: "mechanical-click", label: "Keyboard click" },
	{ value: "crisp-tick", label: "Crisp tick" },
];

export const DEFAULT_CURSOR_CLICK_SOUND_SETTINGS: CursorClickSoundSettings = {
	enabled: false,
	style: "mouse-click",
	volume: 0.7,
};

export interface ClickSoundTimelineSlice {
	outputStartMs?: number;
	sourceStartMs: number;
	sourceEndMs: number;
	speed: number;
}

const CLICK_SOUND_DEDUPE_MS = 1;

function isClickSoundStyle(value: unknown): value is CursorClickSoundStyle {
	return (
		value === "soft-tap" ||
		value === "mouse-click" ||
		value === "mechanical-click" ||
		value === "crisp-tick"
	);
}

export function normalizeCursorClickSoundSettings(
	value: unknown,
	fallback: CursorClickSoundSettings = DEFAULT_CURSOR_CLICK_SOUND_SETTINGS,
): CursorClickSoundSettings {
	if (!value || typeof value !== "object") {
		return { ...fallback };
	}
	const raw = value as Partial<CursorClickSoundSettings>;
	const volume =
		typeof raw.volume === "number" && Number.isFinite(raw.volume)
			? Math.min(1, Math.max(0, raw.volume))
			: fallback.volume;
	return {
		enabled: typeof raw.enabled === "boolean" ? raw.enabled : fallback.enabled,
		style: isClickSoundStyle(raw.style) ? raw.style : fallback.style,
		volume,
	};
}

/** Reuse recorded mouse-down press samples only (no new tracking). */
export function getClickSoundEventsMs(samples?: CursorTelemetryPoint[]): number[] {
	if (!samples || samples.length === 0) return [];
	const times: number[] = [];
	for (const sample of samples) {
		if (!isCursorPress(sample)) continue;
		if (typeof sample.timeMs !== "number" || !Number.isFinite(sample.timeMs)) continue;
		if (sample.timeMs < 0) continue;
		times.push(sample.timeMs);
	}
	if (times.length <= 1) return times;
	times.sort((a, b) => a - b);
	const deduped: number[] = [times[0]];
	for (let i = 1; i < times.length; i += 1) {
		if (times[i] - deduped[deduped.length - 1] > CLICK_SOUND_DEDUPE_MS) {
			deduped.push(times[i]);
		}
	}
	return deduped;
}

export function hasActiveClickSound(options?: {
	cursorClickSound?: CursorClickSoundSettings;
	cursorTelemetry?: CursorTelemetryPoint[];
}): boolean {
	if (!options?.cursorClickSound?.enabled) return false;
	if (!(options.cursorClickSound.volume > 0)) return false;
	return getClickSoundEventsMs(options.cursorTelemetry).length > 0;
}

/**
 * Map source-timeline click timestamps through the kept (non-trimmed) slices
 * and speed multipliers. Clicks inside cut/trimmed regions are dropped.
 */
export function mapClickEventsToOutputTimesSec(
	clickTimesMs: number[],
	slices: ClickSoundTimelineSlice[],
): number[] {
	if (clickTimesMs.length === 0 || slices.length === 0) return [];
	const outputTimesSec: number[] = [];
	let runningOutputMs = 0;

	for (const slice of slices) {
		const sliceOutputStartMs =
			slice.outputStartMs !== undefined ? slice.outputStartMs : runningOutputMs;
		const speed = slice.speed > 0 && Number.isFinite(slice.speed) ? slice.speed : 1;
		const sliceSourceDurationMs = Math.max(0, slice.sourceEndMs - slice.sourceStartMs);
		const sliceOutputDurationMs = sliceSourceDurationMs / speed;

		for (const clickMs of clickTimesMs) {
			if (clickMs >= slice.sourceStartMs && clickMs < slice.sourceEndMs) {
				const outputMs = sliceOutputStartMs + (clickMs - slice.sourceStartMs) / speed;
				if (outputMs >= 0) {
					outputTimesSec.push(outputMs / 1000);
				}
			}
		}

		runningOutputMs = sliceOutputStartMs + sliceOutputDurationMs;
	}

	outputTimesSec.sort((a, b) => a - b);
	return outputTimesSec;
}

// Deterministic xorshift32 PRNG so synthesized noise transients are repeatable.
function createNoiseGenerator(seed: number) {
	let state = seed >>> 0;
	return () => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		return (state >>> 0) / 0x80000000 - 1;
	};
}

/**
 * Procedurally synthesize short, original CC0 click sound waveforms (mono PCM).
 * No external copyrighted audio files are used.
 */
export function synthesizeClickSamples(
	style: CursorClickSoundStyle,
	sampleRate = 48_000,
): Float32Array {
	const safeRate = Math.max(8_000, Math.round(sampleRate));
	const durationSec =
		style === "soft-tap"
			? 0.042
			: style === "mechanical-click"
				? 0.038
				: style === "crisp-tick"
					? 0.018
					: 0.028;
	const length = Math.max(1, Math.round(durationSec * safeRate));
	const samples = new Float32Array(length);
	const noise = createNoiseGenerator(
		style === "soft-tap"
			? 0x1047a2d1
			: style === "mechanical-click"
				? 0x5c3e91b7
				: style === "crisp-tick"
					? 0x2f8d44a3
					: 0x3b72c9e5,
	);

	let prevNoise = 0;
	let lpState = 0;
	let phase = 0;
	let phase2 = 0;
	let peak = 0;

	for (let i = 0; i < length; i += 1) {
		const t = i / safeRate;
		const n = noise();
		const hpNoise = n - prevNoise;
		prevNoise = n;
		lpState += 0.28 * (n - lpState);

		let sample = 0;
		if (style === "soft-tap") {
			// Gentle damped pitch-drop tap with a soft attack.
			const freq = 135 + 220 * Math.exp(-t * 95);
			phase += (2 * Math.PI * freq) / safeRate;
			const env = (1 - Math.exp(-t * 1400)) * Math.exp(-t * 85);
			sample = Math.sin(phase) * env * 0.92 + lpState * Math.exp(-t * 280) * 0.16;
		} else if (style === "mechanical-click") {
			// Snappy key switch transient plus resonant keycap body.
			const freq1 = 520 + 480 * Math.exp(-t * 190);
			const freq2 = 2950 * Math.exp(-t * 90);
			phase += (2 * Math.PI * freq1) / safeRate;
			phase2 += (2 * Math.PI * Math.max(900, freq2)) / safeRate;
			const attack = 1 - Math.exp(-t * 3200);
			const transient = hpNoise * Math.exp(-t * 520) * 0.55;
			const body = Math.sin(phase) * Math.exp(-t * 135) * 0.52;
			const snap = Math.sin(phase2) * Math.exp(-t * 420) * 0.35;
			sample = attack * (transient + body + snap);
		} else if (style === "crisp-tick") {
			// Minimal short high-frequency tick.
			const freq = 1950 + 950 * Math.exp(-t * 320);
			phase += (2 * Math.PI * freq) / safeRate;
			const attack = 1 - Math.exp(-t * 4500);
			const transient = hpNoise * Math.exp(-t * 780) * 0.35;
			const tone = Math.sin(phase) * Math.exp(-t * 290) * 0.72;
			sample = attack * (tone + transient);
		} else {
			// Classic crisp mouse microswitch click.
			const bodyFreq = 260 + 210 * Math.exp(-t * 160);
			const snapFreq = 2150;
			phase += (2 * Math.PI * bodyFreq) / safeRate;
			phase2 += (2 * Math.PI * snapFreq) / safeRate;
			const attack = 1 - Math.exp(-t * 4000);
			const transient = hpNoise * Math.exp(-t * 620) * 0.6;
			const snap = Math.sin(phase2) * Math.exp(-t * 480) * 0.34;
			const body = Math.sin(phase) * Math.exp(-t * 185) * 0.45;
			sample = attack * (transient + snap + body);
		}

		// Tiny fade-out at the tail to avoid DC clicks.
		const fadeSamples = Math.min(32, Math.floor(length * 0.15));
		if (i >= length - fadeSamples) {
			sample *= (length - 1 - i) / Math.max(1, fadeSamples);
		}

		samples[i] = sample;
		const abs = Math.abs(sample);
		if (abs > peak) peak = abs;
	}

	if (peak > 0) {
		const scale = 0.9 / peak;
		for (let i = 0; i < length; i += 1) {
			samples[i] *= scale;
		}
	}

	return samples;
}

const audioBufferCache = new WeakMap<
	BaseAudioContext,
	Partial<Record<CursorClickSoundStyle, AudioBuffer>>
>();

export function createClickSoundBuffer(
	ctx: BaseAudioContext,
	style: CursorClickSoundStyle,
): AudioBuffer {
	let cached = audioBufferCache.get(ctx);
	if (!cached) {
		cached = {};
		audioBufferCache.set(ctx, cached);
	}
	const existing = cached[style];
	if (existing) return existing;

	const samples = synthesizeClickSamples(style, ctx.sampleRate);
	const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
	buffer.getChannelData(0).set(samples);
	cached[style] = buffer;
	return buffer;
}

let sharedPreviewContext: AudioContext | null = null;

/** Play one click sample immediately (used when picking a sound style in the UI). */
export function previewClickSound(style: CursorClickSoundStyle, volume: number): void {
	if (typeof window === "undefined" || typeof AudioContext === "undefined") return;
	const gainValue = Math.max(0, Math.min(1, volume));
	if (gainValue <= 0) return;
	try {
		if (!sharedPreviewContext || sharedPreviewContext.state === "closed") {
			sharedPreviewContext = new AudioContext({ latencyHint: "interactive" });
		}
		const ctx = sharedPreviewContext;
		const play = () => {
			const source = ctx.createBufferSource();
			source.buffer = createClickSoundBuffer(ctx, style);
			const gain = ctx.createGain();
			gain.gain.value = gainValue;
			source.connect(gain);
			gain.connect(ctx.destination);
			source.start();
		};
		if (ctx.state === "suspended") {
			void ctx.resume().then(play).catch(() => undefined);
		} else {
			play();
		}
	} catch {
		// Ignore audio autoplay / hardware errors in preview.
	}
}
