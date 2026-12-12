// SPDX-FileCopyrightText: 2026 metabolism contributors
//
// SPDX-License-Identifier: MIT

import { ComponentType, MessageFlags } from "discord-api-types/v10";
import { createReadStream } from "fs";
import { levels } from "pino";
import { prettyFactory } from "pino-pretty";
import { stdin } from "process";
import { createInterface } from "readline";

const args = process.argv.slice(2);
if (args.length < 1) {
	console.error("Usage: webhook-url [log-file]");
	process.exit(1);
}

const [webhookURL, inputFilename] = process.argv.slice(2);

const input = inputFilename ? createReadStream(inputFilename) : stdin;

const lines = createInterface({ input });

const providerResults = {};
const goalResults = {};
const allWarnings = [];

for await (const line of lines) {
	if (!inputFilename) {
		console.log(line);
	}

	let obj;
	try {
		obj = JSON.parse(line);
	} catch (err) {
		continue;
	}

	let entry;

	const providerPrefix = "provider:";
	const goalPrefix = "goal:";
	const defaultEntry = { warnings: [] };

	if (obj.name?.startsWith(providerPrefix)) {
		const providerName = obj.name.slice(providerPrefix.length);
		entry = providerResults[providerName] ??= defaultEntry;
	} else if (obj.name?.startsWith(goalPrefix)) {
		const goalName = obj.name.slice(goalPrefix.length);
		entry = goalResults[goalName] ??= defaultEntry;
	} else {
		continue;
	}

	if (obj.msg === "Provider completed!" || obj.msg === "Goal completed!") {
		entry.status = "success";
	} else if (obj.msg === "Provider failed!" || obj.msg === "Goal failed!") {
		entry.status = "failed";
	}

	if (obj.level >= levels.values.warn) {
		const warnings = (entry.warnings ??= []);
		warnings.push(obj);
		allWarnings.push(obj);
	}
}

function formatError(err) {
	return err.type + ": " + err.message;
}

function formatEntry(key, entry) {
	let emblem = "";
	if (entry.status === "success") {
		emblem = "✅";
	} else if (entry.status === "failed") {
		emblem = "❌";
	} else {
		emblem = "❓";
	}

	let result = `- ${emblem} **${key}**`;

	for (const warning of entry.warnings ?? []) {
		result += "\n  - ⚠️" + warning.msg;
		if (warning.err) {
			result += ` \`${formatError(warning.err)}\``;
		}
	}

	return result;
}

function formatResults(results) {
	return Object.entries(results)
		.sort(([keyA], [keyB]) => keyA.localeCompare(keyB, "en-US"))
		.filter(
			([_, entry]) =>
				entry.status !== "success"
				|| (entry.warnings && entry.warnings.length !== 0),
		)
		.map(([key, entry]) => formatEntry(key, entry))
		.join("\n");
}

const embed = {
	title: "Meta Generation Results",
	footer: {
		text: "Entries for tasks which ran successfully with no warnings are omitted for brevity.",
	},
	fields: [],
};

const providersMsg = formatResults(providerResults);
const goalsMsg = formatResults(goalResults);

if (!providersMsg && !goalsMsg) {
	process.exit(0);
}

const components = [
	{
		type: ComponentType.TextDisplay,
		content: "## Meta Generation Results",
	},
];

if (providersMsg) {
	components.push({
		type: ComponentType.TextDisplay,
		content: "**Providers**\n" + providersMsg,
	});
}

if (goalsMsg) {
	components.push({
		type: ComponentType.TextDisplay,
		content: "**Goals**\n" + goalsMsg,
	});
}

components.push({
	type: ComponentType.TextDisplay,
	content:
		"-# Entries for tasks which ran successfully with no warnings are not shown.",
});

const logFilename = `metabolism-${new Date().toISOString()}.log`;

components.push(
	{
		type: ComponentType.TextDisplay,
		content: "**Full Log**",
	},
	{
		type: ComponentType.File,
		file: { url: "attachment://" + logFilename },
	},
	{
		type: ComponentType.TextDisplay,
		content: "-# Contains only warnings and errors.",
	},
);

const message = {
	flags: MessageFlags.IsComponentsV2,
	components: [
		{
			type: ComponentType.Container,
			components,
		},
	],
};

const prettify = prettyFactory({
	ignore: "name,pid,hostname,time",
	messageFormat: "{name} - {msg}",
	colorize: false,
});

const fullLog = allWarnings.map(prettify).join("");

const formData = new FormData();
formData.append("payload_json", JSON.stringify(message));
formData.append(
	"files[0]",
	new Blob([fullLog], { type: "text/plain" }),
	logFilename,
);

const fullURL = new URL(webhookURL);
fullURL.search = "with_components=true";

const resp = await fetch(fullURL, {
	method: "POST",
	body: formData,
});

if (!resp.ok) {
	throw new Error(
		`Failed to post webhook to Discord with status ${resp.status} ${resp.statusText}`,
	);
}
