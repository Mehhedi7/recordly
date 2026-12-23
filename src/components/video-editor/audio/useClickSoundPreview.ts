import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "@/components/ui/toast";
import {
	type CursorClickSoundSettings,
	createClickSoundVariation,
	getCachedClickSoundBuffer,
	getClickSoundEventsMs,
	loadClickSoundBuffer,
	preloadClickSoundBuffers,
} from "@/lib/audio/clickSounds";
import type { CursorTelemetryPoint } from "../types";
import type { VideoPlaybackRef } from "../VideoPlayback";

const MAX_PLAYBACK_STEP_MS = 450;
const MAX_SCRUB_STEP_MS = 250;

/**
 * Pure helper deciding which click timestamps should fire for a time transition.
 * Exported for unit tests so playback, scrubbing, paused, and seek edge cases
 * stay locked down without needing Web Audio hardware.
 */
export function selectClickTimesForStep(params: {
	clickTimesMs: number[];
	previousTimeMs: number | null;
	currentTimeMs: number;
	isPlaying: boolean;
	wasPlaying: boolean;
	lastScrubClickMs: number | null;
}): {
	toPlayMs: number[];
	nextLastScrubClickMs: number | null;
} {
	const {
		clickTimesMs,
		previousTimeMs,
		currentTimeMs,
		isPlaying,
		wasPlaying,
		lastScrubClickMs,
	} = params;

	if (previousTimeMs === null || clickTimesMs.length === 0) {
		return { toPlayMs: [], nextLastScrubClickMs: null };
	}

	const deltaMs = currentTimeMs - previousTimeMs;
	if (deltaMs === 0) {
		return { toPlayMs: [], nextLastScrubClickMs: lastScrubClickMs };
	}

	// Transitioning from playing -> paused must not trigger a scrub click.
	if (!isPlaying && wasPlaying) {
		return { toPlayMs: [], nextLastScrubClickMs: null };
	}

	if (isPlaying) {
		// Backward jump or large forward seek: reposition silently (no burst or duplicate).
		if (deltaMs < 0 || deltaMs > MAX_PLAYBACK_STEP_MS) {
			return { toPlayMs: [], nextLastScrubClickMs: null };
		}
		const toPlayMs = clickTimesMs.filter(
			(timeMs) => timeMs > previousTimeMs && timeMs <= currentTimeMs,
		);
		return { toPlayMs, nextLastScrubClickMs: null };
	}

	// Paused: only fire when actively scrubbing a small distance across a click.
	if (Math.abs(deltaMs) > MAX_SCRUB_STEP_MS) {
		return { toPlayMs: [], nextLastScrubClickMs: null };
	}

	const minMs = Math.min(previousTimeMs, currentTimeMs);
	const maxMs = Math.max(previousTimeMs, currentTimeMs);
	const crossed = clickTimesMs.filter((timeMs) =>
		deltaMs > 0 ? timeMs > minMs && timeMs <= maxMs : timeMs >= minMs && timeMs < maxMs,
	);
	if (crossed.length === 0) {
		return { toPlayMs: [], nextLastScrubClickMs: lastScrubClickMs };
	}

	// Pick the click closest to the playhead and avoid repeating the same one on hover/jitter.
	const target = deltaMs > 0 ? crossed[crossed.length - 1] : crossed[0];
	if (lastScrubClickMs === target) {
		return { toPlayMs: [], nextLastScrubClickMs: lastScrubClickMs };
	}
	return { toPlayMs: [target], nextLastScrubClickMs: target };
}

interface UseClickSoundPreviewParams {
	enabled: boolean;
	cursorTelemetry: CursorTelemetryPoint[];
	clickSound: CursorClickSoundSettings;
	currentTime: number;
	isPlaying: boolean;
	previewVolume: number;
	playbackRef?: RefObject<VideoPlaybackRef | null>;
}

export function useClickSoundPreview({
	enabled,
	cursorTelemetry,
	clickSound,
	currentTime,
	isPlaying,
	previewVolume,
	playbackRef,
}: UseClickSoundPreviewParams): void {
	const clickTimesMs = useMemo(() => getClickSoundEventsMs(cursorTelemetry), [cursorTelemetry]);
	const audioCtxRef = useRef<AudioContext | null>(null);
	const lastTimeMsRef = useRef<number | null>(null);
	const wasPlayingRef = useRef(isPlaying);
	const lastScrubClickMsRef = useRef<number | null>(null);
	const settingsRef = useRef({
		enabled,
		clickSound,
		previewVolume,
		clickTimesMs,
	});
	settingsRef.current = { enabled, clickSound, previewVolume, clickTimesMs };

	const lastReportedErrorRef = useRef<string | null>(null);
	const reportError = useCallback((error: unknown) => {
		const message =
			error instanceof Error && error.message
				? error.message
				: "Click sound could not be loaded.";
		if (lastReportedErrorRef.current === message) return;
		lastReportedErrorRef.current = message;
		toast.error("Click sound unavailable", { description: message });
	}, []);

	const playOne = useCallback(
		(
			gainValue: number,
			style: CursorClickSoundSettings["style"],
			naturalVariation: boolean,
		) => {
			if (gainValue <= 0 || typeof AudioContext === "undefined") return;
			let ctx: AudioContext;
			try {
				if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
					audioCtxRef.current = new AudioContext({ latencyHint: "interactive" });
				}
				ctx = audioCtxRef.current;
			} catch {
				return;
			}
			const playBuffer = (buffer: AudioBuffer) => {
				try {
					if (ctx.state === "closed") return;
					const variation = createClickSoundVariation({ naturalVariation });
					const source = ctx.createBufferSource();
					source.buffer = buffer;
					source.playbackRate.value = variation.playbackRate;
					const gain = ctx.createGain();
					gain.gain.value = gainValue * variation.gain;
					source.connect(gain);
					gain.connect(ctx.destination);
					source.start();
				} catch (error) {
					reportError(error);
				}
			};
			const start = (buffer: AudioBuffer) => {
				if (ctx.state === "suspended") {
					void ctx
						.resume()
						.then(() => playBuffer(buffer))
						.catch(reportError);
				} else {
					playBuffer(buffer);
				}
			};
			const cached = getCachedClickSoundBuffer(style);
			if (cached) {
				start(cached);
				return;
			}
			void loadClickSoundBuffer(style).then(start).catch(reportError);
		},
		[reportError],
	);

	const processTime = useCallback(
		(nextTimeMs: number, playing: boolean) => {
			const current = settingsRef.current;
			const effectiveGain = Math.max(
				0,
				Math.min(1, current.clickSound.volume * current.previewVolume),
			);
			if (!current.enabled || !current.clickSound.enabled || effectiveGain <= 0) {
				lastTimeMsRef.current = nextTimeMs;
				wasPlayingRef.current = playing;
				lastScrubClickMsRef.current = null;
				return;
			}
			const { toPlayMs, nextLastScrubClickMs } = selectClickTimesForStep({
				clickTimesMs: current.clickTimesMs,
				previousTimeMs: lastTimeMsRef.current,
				currentTimeMs: nextTimeMs,
				isPlaying: playing,
				wasPlaying: wasPlayingRef.current,
				lastScrubClickMs: lastScrubClickMsRef.current,
			});
			lastTimeMsRef.current = nextTimeMs;
			wasPlayingRef.current = playing;
			lastScrubClickMsRef.current = nextLastScrubClickMs;

			for (let i = 0; i < toPlayMs.length; i += 1) {
				playOne(
					effectiveGain,
					current.clickSound.style,
					current.clickSound.naturalVariation,
				);
			}
		},
		[playOne],
	);

	// Decode the bundled sounds ahead of playback so the first click has no load delay.
	useEffect(() => {
		if (!enabled) return;
		void preloadClickSoundBuffers().catch(() => undefined);
	}, [enabled]);

	useEffect(() => {
		if (!enabled || !clickSound.enabled) return;
		void loadClickSoundBuffer(clickSound.style).catch(reportError);
	}, [enabled, clickSound.enabled, clickSound.style, reportError]);

	// Reset tracking when switching videos or toggling click sound on/off so no stale click fires.
	const prevEnabledKeyRef = useRef(`${enabled}:${clickSound.enabled}`);
	useEffect(() => {
		const nextKey = `${enabled}:${clickSound.enabled}`;
		if (prevEnabledKeyRef.current !== nextKey) {
			prevEnabledKeyRef.current = nextKey;
			lastTimeMsRef.current = null;
			lastScrubClickMsRef.current = null;
			wasPlayingRef.current = isPlaying;
		}
	}, [enabled, clickSound.enabled, isPlaying]);

	// Scrubbing / paused time updates.
	useEffect(() => {
		processTime(currentTime * 1000, isPlaying);
	}, [currentTime, isPlaying, processTime]);

	// Sub-frame polling during active playback for tight click sync.
	useEffect(() => {
		if (!enabled || !isPlaying || !clickSound.enabled || clickSound.volume <= 0) return;
		let rafId = 0;
		const tick = () => {
			const videoTime = playbackRef?.current?.video?.currentTime;
			if (typeof videoTime === "number" && Number.isFinite(videoTime)) {
				processTime(videoTime * 1000, true);
			}
			rafId = window.requestAnimationFrame(tick);
		};
		rafId = window.requestAnimationFrame(tick);
		return () => window.cancelAnimationFrame(rafId);
	}, [enabled, isPlaying, clickSound.enabled, clickSound.volume, playbackRef, processTime]);

	// Clean up AudioContext on unmount.
	useEffect(() => {
		return () => {
			const ctx = audioCtxRef.current;
			audioCtxRef.current = null;
			if (ctx && ctx.state !== "closed") {
				void ctx.close().catch(() => undefined);
			}
		};
	}, []);
}
