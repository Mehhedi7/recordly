import type { CursorTelemetryPoint } from "@/components/video-editor/types";
import { isCursorPress } from "@/components/video-editor/videoPlayback/cursorPress";

export type CursorClickSoundStyle =
	| "classic-click"
	| "deep-click"
	| "soft-click"
	| "mouse-click";

export interface CursorClickSoundSettings {
	enabled: boolean;
	style: CursorClickSoundStyle;
	volume: number;
	naturalVariation: boolean;
}

export const CLICK_SOUND_STYLES: ReadonlyArray<{
	value: CursorClickSoundStyle;
	label: string;
	fileName: string;
}> = [
	{ value: "classic-click", label: "Classic click", fileName: "classic-click.wav" },
	{ value: "deep-click", label: "Deep click", fileName: "deep-click.wav" },
	{ value: "soft-click", label: "Soft click", fileName: "soft-click.wav" },
	{ value: "mouse-click", label: "Mouse click", fileName: "mouse-click.wav" },
];

export const DEFAULT_CURSOR_CLICK_SOUND_SETTINGS: CursorClickSoundSettings = {
	enabled: false,
	style: "mouse-click",
	volume: 0.7,
	naturalVariation: true,
};

export interface ClickSoundTimelineSlice {
	outputStartMs?: number;
	sourceStartMs: number;
	sourceEndMs: number;
	speed: number;
}

export interface ClickSoundVariation {
	playbackRate: number;
	gain: number;
}

const CLICK_SOUND_DEDUPE_MS = 1;
const CLICK_SOUND_BASE_URL = "/sounds/click";
const NATURAL_PITCH_VARIATION = 0.03;
const NATURAL_VOLUME_VARIATION = 0.05;

function isClickSoundStyle(value: unknown): value is CursorClickSoundStyle {
	return (
		value === "classic-click" ||
		value === "deep-click" ||
		value === "soft-click" ||
		value === "mouse-click"
	);
}

export function getClickSoundFileName(style: CursorClickSoundStyle): string {
	return CLICK_SOUND_STYLES.find((option) => option.value === style)?.fileName ?? "mouse-click.wav";
}

export function getClickSoundFileUrl(style: CursorClickSoundStyle): string {
	return `${CLICK_SOUND_BASE_URL}/${getClickSoundFileName(style)}`;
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
		naturalVariation:
			typeof raw.naturalVariation === "boolean"
				? raw.naturalVariation
				: fallback.naturalVariation,
	};
}

export function createClickSoundVariation(options?: {
	naturalVariation?: boolean;
	random?: () => number;
}): ClickSoundVariation {
	if (options?.naturalVariation === false) {
		return { playbackRate: 1, gain: 1 };
	}
	const random = options?.random ?? Math.random;
	const nextUnit = () => Math.min(1, Math.max(0, random()));
	const pitchUnit = nextUnit();
	const volumeUnit = nextUnit();
	return {
		playbackRate: 1 + (pitchUnit * 2 - 1) * NATURAL_PITCH_VARIATION,
		gain: 1 + (volumeUnit * 2 - 1) * NATURAL_VOLUME_VARIATION,
	};
}

export class ClickSoundLoadError extends Error {
	readonly style: CursorClickSoundStyle;
	readonly fileName: string;

	constructor(style: CursorClickSoundStyle, cause?: unknown) {
		const fileName = getClickSoundFileName(style);
		super(
			`Click sound file "${fileName}" is missing or could not be loaded. Restore public/sounds/click/${fileName} and try again.`,
		);
		this.name = "ClickSoundLoadError";
		this.style = style;
		this.fileName = fileName;
		if (cause !== undefined) {
			(this as Error & { cause?: unknown }).cause = cause;
		}
	}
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

const clickSoundDataCache = new Map<CursorClickSoundStyle, Promise<ArrayBuffer>>();
const decodedClickSoundCache = new Map<CursorClickSoundStyle, Promise<AudioBuffer>>();
const resolvedClickSoundCache = new Map<CursorClickSoundStyle, AudioBuffer>();
let decodeContext: OfflineAudioContext | null = null;

function getDecodeContext(): OfflineAudioContext {
	if (typeof OfflineAudioContext === "undefined") {
		throw new ClickSoundLoadError("mouse-click");
	}
	if (!decodeContext) {
		decodeContext = new OfflineAudioContext(1, 1, 48_000);
	}
	return decodeContext;
}

async function fetchClickSoundData(style: CursorClickSoundStyle): Promise<ArrayBuffer> {
	const cached = clickSoundDataCache.get(style);
	if (cached) return cached;
	const request = (async () => {
		let response: Response;
		try {
			response = await fetch(getClickSoundFileUrl(style));
		} catch (error) {
			throw new ClickSoundLoadError(style, error);
		}
		if (!response.ok) {
			throw new ClickSoundLoadError(style);
		}
		try {
			return await response.arrayBuffer();
		} catch (error) {
			throw new ClickSoundLoadError(style, error);
		}
	})().catch((error) => {
		clickSoundDataCache.delete(style);
		throw error;
	});
	clickSoundDataCache.set(style, request);
	return request;
}

/** Decode a bundled click sound once and reuse it for instant preview playback. */
export function loadClickSoundBuffer(style: CursorClickSoundStyle): Promise<AudioBuffer> {
	const cached = decodedClickSoundCache.get(style);
	if (cached) return cached;
	const request = (async () => {
		const data = await fetchClickSoundData(style);
		try {
			const buffer = await getDecodeContext().decodeAudioData(data.slice(0));
			resolvedClickSoundCache.set(style, buffer);
			return buffer;
		} catch (error) {
			throw new ClickSoundLoadError(style, error);
		}
	})().catch((error) => {
		decodedClickSoundCache.delete(style);
		throw error;
	});
	decodedClickSoundCache.set(style, request);
	return request;
}

export function getCachedClickSoundBuffer(style: CursorClickSoundStyle): AudioBuffer | undefined {
	return resolvedClickSoundCache.get(style);
}

export async function preloadClickSoundBuffers(
	styles: CursorClickSoundStyle[] = CLICK_SOUND_STYLES.map((option) => option.value),
): Promise<void> {
	await Promise.all(styles.map((style) => loadClickSoundBuffer(style)));
}

let sharedPreviewContext: AudioContext | null = null;

/** Play one real click sample immediately (used when picking a sound style in the UI). */
export async function previewClickSound(
	style: CursorClickSoundStyle,
	volume: number,
	naturalVariation = true,
): Promise<void> {
	if (typeof window === "undefined" || typeof AudioContext === "undefined") return;
	const gainValue = Math.max(0, Math.min(1, volume));
	if (gainValue <= 0) return;
	const buffer = await loadClickSoundBuffer(style);
	if (!sharedPreviewContext || sharedPreviewContext.state === "closed") {
		sharedPreviewContext = new AudioContext({ latencyHint: "interactive" });
	}
	const ctx = sharedPreviewContext;
	if (ctx.state === "suspended") {
		await ctx.resume();
	}
	const variation = createClickSoundVariation({ naturalVariation });
	const source = ctx.createBufferSource();
	source.buffer = buffer;
	source.playbackRate.value = variation.playbackRate;
	const gain = ctx.createGain();
	gain.gain.value = gainValue * variation.gain;
	source.connect(gain);
	gain.connect(ctx.destination);
	source.start();
}
