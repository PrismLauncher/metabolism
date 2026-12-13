// SPDX-FileCopyrightText: 2026 metabolism contributors
//
// SPDX-License-Identifier: MIT

import { FORGE_MAVEN } from "#common/constants/urls.ts";
import { MavenArtifactRef } from "#common/maven.ts";
import {
	FORGEWRAPPER_LIBRARY,
	FORGEWRAPPER_MAIN_CLASS,
} from "#common/transformation/forge.ts";
import {
	transformArgs,
	transformPistonLibrary,
} from "#common/transformation/pistonMeta.ts";
import { defineGoal, type VersionOutput } from "#index.ts";
import forgeLoaderVersions, {
	type ForgeVersion,
	type LegacyForgeVersion,
	type ModernForgeVersion,
} from "#providers/forgeLoaderVersions.ts";
import gameVersions from "#providers/gameVersions/index.ts";
import { VersionFileTrait } from "#schemas/format/v1/versionFile.ts";
import type {
	PistonLibrary,
	PistonVersion,
} from "#schemas/pistonMeta/pistonVersion.ts";

export default defineGoal({
	id: "net.minecraftforge",
	name: "Forge",
	// FIXME: we should NOT depend on gameVersions, but we need to for the current format
	// We should support Mojang's new (not really) argument format in the launcher
	deps: [forgeLoaderVersions, gameVersions],
	generate(logger, [versions, mcVersions]) {
		const mcVersionsById = new Map(mcVersions.map((ver) => [ver.id, ver]));

		return versions.flatMap((version): VersionOutput | [] => {
			const mcVersionId = getGameVersion(version);
			const mcVersion = mcVersionsById.get(mcVersionId);
			if (!mcVersion) {
				logger.warn(
					`Forge ${version.version} depends on Minecraft ${mcVersionId} which cannot be found`,
				);
				return [];
			}

			const output =
				!version.legacy ?
					processModernVersion(version, mcVersion)
				:	processLegacyVersion(version);

			return {
				...output,
				version: version.bareVersion,
				requires: [{ uid: "net.minecraft", equals: mcVersionId }],
				recommended: version.recommended,
			};
		});
	},
});

function getGameVersion(version: ForgeVersion): string {
	if (version.legacy) {
		if (version.mavenGameVersion === "1.3.2") {
			// NOTE: refer to changelog for 4.0.0.188
            const buildNumber = parseInt(version.bareVersion.split(".").at(-1), 10);
            if (isNaN(buildNumber)) {
                throw new Error("Could not parse Forge version " + version.bareVersion);
            }
            if (buildNumber <= 187) {
                return "1.3.1";
            }
        }
		if (version.mavenGameVersion === "1.4.0") {
			// NOTE: this is a unique case...
			return "1.4";
		}
		return version.mavenGameVersion;
	}

	// NOTE: for modern versions, prefer the version specified in the installer
	// as it should be consistent with what the launcher uses -
	// and have nothing weird like -pre being replaced with _pre

	if (version.installerJARData.merged) {
		const { installProfile } = version.installerJARData;
		return installProfile.install.minecraft;
	} else {
		const { installProfile } = version.installerJARData;
		return installProfile.minecraft;
	}
}

function processModernVersion(
	{
		bareVersion,
		installer,
		installerInfo,
		installerJARData,
		universal,
		universalInfo,
	}: ModernForgeVersion,
	mcVersion: PistonVersion,
): Omit<VersionOutput, "version"> {
	if (!installerJARData.merged) {
		const { installProfile, versionData } = installerJARData;
		if (
			installerJARData.versionData.mainClass
			=== "net.minecraft.launchwrapper.Launch"
		) {
			// it's using LaunchWrapper so we don't need ForgeWrapper

			if (!versionData.minecraftArguments) {
				throw new Error(
					`v${bareVersion}: Expected version.json to contain minecraftArguments (should be present on LaunchWrapper versions)`,
				);
			}

			if (!universal || !universalInfo) {
				throw new Error(
					`v${bareVersion}: Missing universal.jar (should be present on LaunchWrapper versions)`,
				);
			}

			return {
				releaseTime: versionData.releaseTime.toISOString(),

				mainClass: versionData.mainClass,
				"+tweakers": extractTweakClasses(
					versionData.minecraftArguments,
				),

				libraries: [
					...versionData.libraries
						.filter(
							(lib) =>
								!lib.downloads?.artifact
								|| lib.downloads.artifact.url.length !== 0,
						)
						.map(transformPistonLibrary),
					{
						name: universal.value,
						downloads: {
							artifact: {
								url: universal.url(FORGE_MAVEN, "jar").href,
								sha1: universalInfo.sha1,
								size: universalInfo.size,
							},
						},
					},
				],
			};
		} else {
			if (!versionData.arguments?.game) {
				throw new Error(
					`v${bareVersion}: Expected version.json to contain arguments.game (should be present on non-LaunchWrapper versions)`,
				);
			}

			const baseArgs = mcVersion.arguments?.game ?? [];

			let minecraftArguments = transformArgs([
				...baseArgs,
				...versionData.arguments.game,
			]);

			// FIXME: legacy arguments which Forge no longer uses but ForgeWrapper requires
			if (!minecraftArguments.includes("--fml.forgeGroup")) {
				minecraftArguments += " --fml.forgeGroup net.minecraftforge";
			}
			if (!minecraftArguments.includes("--fml.forgeVersion")) {
				minecraftArguments += " --fml.forgeVersion " + bareVersion;
			}
			if (!minecraftArguments.includes("--fml.mcVersion")) {
				// NOTE: we don't want to use the maven game version, but the version the launcher uses
				// since ForgeWrapper looks for the jar under com/mojang/minecraft/minecraft-{ver}-client.jar
				// and as mentioned Forge no longer cares about this
				minecraftArguments += " --fml.mcVersion " + mcVersion.id;
			}

			const fixUnobtainableLib = (
				lib: PistonLibrary,
			): PistonLibrary | [] => {
				if (
					!lib.downloads?.artifact
					|| lib.downloads.artifact.url.length !== 0
				) {
					return lib;
				}

				if (
					lib.name.group === "net.minecraftforge"
					&& lib.name.artifact === "forge"
					&& (!lib.name.classifier
						|| lib.name.classifier === "universal")
				) {
					const launcherName = new MavenArtifactRef({
						...lib.name,
						// NOTE: if the classifier is missing, there is a downloadable file with the same hash with the launcher classifier for some reason
						// if the classifier is universal we can just deduce the URL from the name, no problem
						classifier: lib.name.classifier ?? "launcher",
					});

					return {
						...lib,
						name: launcherName,
						downloads: {
							...lib.downloads,
							artifact: {
								...lib.downloads.artifact,
								url: launcherName.url(FORGE_MAVEN).href,
							},
						},
					};
				}

				return [];
			};

			return {
				releaseTime: versionData.releaseTime.toISOString(),

				mainClass: FORGEWRAPPER_MAIN_CLASS,
				minecraftArguments,

				libraries: [
					...versionData.libraries
						.flatMap(fixUnobtainableLib)
						.map(transformPistonLibrary),
					FORGEWRAPPER_LIBRARY,
				],
				mavenFiles: [
					{
						name: installer.value,
						downloads: {
							artifact: {
								url: installer.url(FORGE_MAVEN, "jar").href,
								sha1: installerInfo.sha1,
								size: installerInfo.size,
							},
						},
					},
					...installProfile.libraries
						.flatMap(fixUnobtainableLib)
						.map(transformPistonLibrary),
				],
			};
		}
	} else {
		// NOTE: merged format should imply pre-ForgeWrapper versions

		const { installProfile } = installerJARData;
		const { versionInfo } = installProfile;

		if (versionInfo.mainClass !== "net.minecraft.launchwrapper.Launch") {
			throw new Error(
				`v${bareVersion}: Expected LaunchWrapper as main class (missing version.json in installer implies LaunchWrapper)`,
			);
		}

		if (!universal) {
			throw new Error(
				`v${bareVersion}: Missing universal.jar (should be present on LaunchWrapper versions)`,
			);
		}

		const mcLibNames = new Set(
			mcVersion.libraries.map((lib) => lib.name.value),
		);
		const isUnobtainable = (name: MavenArtifactRef): boolean =>
			name.group === "net.minecraftforge"
			&& (name.artifact === "forge" || name.artifact === "minecraftforge")
			&& !name.classifier;

		return {
			releaseTime: versionInfo.time.toISOString(),

			mainClass: versionInfo.mainClass,
			"+tweakers": extractTweakClasses(versionInfo.minecraftArguments),

			libraries: [
				{
					name: universal.value,
					url: FORGE_MAVEN,
				},
				...versionInfo.libraries
					.filter(
						(lib) =>
							!isUnobtainable(lib.name)
							&& !mcLibNames.has(lib.name.value),
					)
					.map((lib) => ({ ...lib, name: lib.name.value })),
			],
		};
	}
}

function extractTweakClasses(mcArgs: string): string[] {
	const splitArgs = mcArgs.split(" ");
	const result: string[] = [];
	for (let i = 0; i < splitArgs.length - 1; ++i) {
		if (splitArgs[i] === "--tweakClass") {
			result.push(splitArgs[i + 1]!);
		}
	}

	return result;
}

function processLegacyVersion({
	jarMod,
	jarModInfo,
}: LegacyForgeVersion): Omit<VersionOutput, "version"> {
	return {
		"+traits": [VersionFileTrait.LegacyFML],
		releaseTime: jarModInfo.lastModified.toISOString(),
		jarMods: [
			{
				name: jarMod.value,
				downloads: {
					artifact: {
						url: jarMod.url(FORGE_MAVEN, "zip").href,
						sha1: jarModInfo.sha1,
						size: jarModInfo.size,
					},
				},
			},
		],
	};
}
