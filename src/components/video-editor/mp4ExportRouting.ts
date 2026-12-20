import type { ExportBackendPreference, ExportPipelineModel, ExportSettings } from "@/lib/exporter";
import type { SmokeExportConfig } from "./smokeExportConfig";

export type Mp4ExportRouting = {
	pipelineModel: ExportPipelineModel;
	useExperimentalNativeExport: boolean;
	useExperimentalNvidiaCudaExport: boolean;
	backendPreference: ExportBackendPreference;
};

export function resolveMp4ExportRouting({
	smokeExportConfig,
	settings,
	exportPipelineModel,
	exportBackendPreference,
	experimentalNvidiaCudaExport,
	nvidiaCudaExportAvailable,
	safeExport = true,
}: {
	smokeExportConfig: Pick<
		SmokeExportConfig,
		"enabled" | "pipelineModel" | "useNativeExport" | "backendPreference"
	>;
	settings: Pick<ExportSettings, "pipelineModel" | "backendPreference">;
	exportPipelineModel: ExportPipelineModel;
	exportBackendPreference: ExportBackendPreference;
	experimentalNvidiaCudaExport: boolean;
	nvidiaCudaExportAvailable: boolean;
	safeExport?: boolean;
}): Mp4ExportRouting {
	const pipelineModel = smokeExportConfig.enabled
		? (smokeExportConfig.pipelineModel ?? "modern")
		: (settings.pipelineModel ?? exportPipelineModel);
	const useExperimentalNativeExport =
		!safeExport &&
		pipelineModel === "modern" &&
		(smokeExportConfig.enabled ? smokeExportConfig.useNativeExport : true);
	const useExperimentalNvidiaCudaExport =
		useExperimentalNativeExport && experimentalNvidiaCudaExport && nvidiaCudaExportAvailable;
	const backendPreference =
		pipelineModel === "legacy"
			? "webcodecs"
			: smokeExportConfig.enabled
				? (smokeExportConfig.backendPreference ??
					(smokeExportConfig.useNativeExport ? "breeze" : "webcodecs"))
				: safeExport || useExperimentalNativeExport
					? "auto"
					: (settings.backendPreference ?? exportBackendPreference);

	return {
		pipelineModel,
		useExperimentalNativeExport,
		useExperimentalNvidiaCudaExport,
		backendPreference,
	};
}
