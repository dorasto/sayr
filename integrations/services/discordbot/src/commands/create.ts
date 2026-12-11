import { getIntegrationConfigsByValue, getIntegrationStorage } from "@repo/database";

import {
	SlashCommandSubcommandBuilder,
	ChatInputCommandInteraction,
	ModalBuilder,
	TextInputBuilder,
	TextInputStyle,
	ActionRowBuilder,
	StringSelectMenuBuilder,
	StringSelectMenuOptionBuilder,
	Client,
	Events,
	MessageFlags,
	type StringSelectMenuInteraction,
} from "discord.js";
import type { DiscordTemplate } from "../../api/index";
import Sayr from "@sayrio/public";
import { integrationConfigValueType } from "../types";
const API_URL = process.env.API_SERVER ? process.env.API_SERVER : process.env.APP_ENV === "development" ? "http://localhost:5468/api/public" : "http://backend:5468/api/public";
Sayr.client.setToken(process.env.SAYR_API_KEY);
Sayr.client.setBaseUrl(API_URL);

export const data = (sub: SlashCommandSubcommandBuilder) =>
	sub.setName("create").setDescription("Create a new Sayr task");

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function getOrgAndTemplates(guildId: string | null) {
	if (!guildId) return [];

	const settingsList =
		await getIntegrationConfigsByValue<integrationConfigValueType>(
			"settings",
			"discordbot",
			"guildId",
			guildId
		);

	if (settingsList.length === 0) return [];

	const enabledSettings = settingsList.filter(
		(s) => s.value?.enabled
	);

	const results: Array<{
		settings: typeof enabledSettings[number];
		templates: DiscordTemplate[];
	}> = [];

	for (const settings of enabledSettings) {
		const storage = await getIntegrationStorage(
			settings.organizationId,
			"discordbot"
		);

		const storageData = (storage?.data ?? {}) as Record<string, unknown>;
		const templates = (storageData.templates ?? []) as DiscordTemplate[];

		results.push({ settings, templates });
	}

	return results;
}

function buildModal(template: DiscordTemplate) {
	const modal = new ModalBuilder()
		.setCustomId(`task-create-modal:${template.id}`)
		.setTitle(template.name);

	// Title is always first
	const titleInput = new TextInputBuilder()
		.setCustomId("title")
		.setLabel(template.titlePrefix ? `Title (prefix: ${template.titlePrefix})` : "Title")
		.setStyle(TextInputStyle.Short)
		.setRequired(true);

	if (template.titlePrefix) {
		titleInput.setPlaceholder(`${template.titlePrefix} `);
		titleInput.setValue(`${template.titlePrefix} `);
	}

	modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(titleInput));

	// Add enabled questions (non-empty label), up to 4 (Discord modal max is 5 total)
	const questionSlots = [
		{ id: "question_1", label: template.questions.question_1 },
		{ id: "question_2", label: template.questions.question_2 },
		{ id: "question_3", label: template.questions.question_3 },
		{ id: "question_4", label: template.questions.question_4 },
	].filter((q) => q.label.trim() !== "");

	for (const q of questionSlots) {
		const input = new TextInputBuilder()
			.setCustomId(q.id)
			.setLabel(q.label)
			.setStyle(TextInputStyle.Paragraph)
			.setRequired(false);

		modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
	}

	return modal;
}

// ─── Command Execute ──────────────────────────────────────────────────────────

export async function execute(interaction: ChatInputCommandInteraction) {
	const result = await getOrgAndTemplates(interaction.guildId);

	if (!result) {
		await interaction.reply({
			content: "This integration is not enabled.",
			flags: MessageFlags.Ephemeral,
		});
		return;
	}

	const templates = result.flatMap((r) => r.templates);

	if (templates.length === 0) {
		await interaction.reply({
			content: "No templates are configured. Ask an admin to create templates in the Sayr integration settings.",
			flags: MessageFlags.Ephemeral,
		});
		return;
	}

	// Single template — skip the select menu and go straight to modal
	if (templates.length === 1) {
		await interaction.showModal(buildModal(templates[0]!));
		return;
	}
	if (result.length > 1) {
		const orgSelect = new StringSelectMenuBuilder()
			.setCustomId("sayr-org-select")
			.setPlaceholder("Choose an organisation...")
			.addOptions(
				result.map((org) => {
					return new StringSelectMenuOptionBuilder()
						.setLabel(org.settings.value.orgName || "")
						.setValue(org.settings.organizationId)
						.setDescription("Select this organisation");
				})
			);

		const orgRow =
			new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(orgSelect);

		await interaction.reply({
			content: "Select an organisation:",
			components: [orgRow],
			flags: MessageFlags.Ephemeral,
		});
		return;
	}

	// Multiple templates — show a select menu first
	const select = new StringSelectMenuBuilder()
		.setCustomId("sayr-template-select")
		.setPlaceholder("Choose a template...")
		.addOptions(
			templates.map((t) => {
				return new StringSelectMenuOptionBuilder()
					.setLabel(`${t.name}`)
					.setValue(t.id)
					.setDescription(
						[
							t.description
								? t.description.slice(0, 100)
								: `Status: ${t.defaults.status} | Priority: ${t.defaults.priority}`
						]
							.filter(Boolean)
							.join(" • ")
					)
			}
			),
		);

	const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);

	await interaction.reply({
		content: "Select a template to use:",
		components: [row],
		flags: MessageFlags.Ephemeral,
	});
}

// ─── Interaction Handlers ─────────────────────────────────────────────────────

export function registerModalHandler(client: Client) {
	// Handle template select menu
	client.on(Events.InteractionCreate, async (interaction) => {
		if (!interaction.isStringSelectMenu()) return;
		if (interaction.customId !== "sayr-template-select") return;

		const menuInteraction = interaction as StringSelectMenuInteraction;
		const templateId = menuInteraction.values[0];
		if (!templateId) return;

		const result = await getOrgAndTemplates(menuInteraction.guildId);
		if (!result) {
			await menuInteraction.reply({
				content: "This integration is not enabled.",
				flags: MessageFlags.Ephemeral,
			});
			return;
		}
		const allTemplates = result.flatMap((r) => r.templates);

		const template = allTemplates.find((t) => t.id === templateId);
		if (!template) {
			await menuInteraction.reply({
				content: "Template not found. It may have been deleted.",
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		await menuInteraction.showModal(buildModal(template));
	});

	client.on(Events.InteractionCreate, async (interaction) => {
		if (!interaction.isStringSelectMenu()) return;
		if (interaction.customId !== "sayr-org-select") return;

		const menuInteraction = interaction as StringSelectMenuInteraction;
		const orgId = menuInteraction.values[0];
		if (!orgId) return;

		const result = await getOrgAndTemplates(menuInteraction.guildId);
		if (!result) {
			await menuInteraction.reply({
				content: "This integration is not enabled.",
				flags: MessageFlags.Ephemeral
			});
			return;
		}

		// find org entry
		const orgEntry = result.find((r) => r.settings.organizationId === orgId);
		if (!orgEntry) {
			await menuInteraction.reply({
				content: "Org not found.",
				flags: MessageFlags.Ephemeral
			});
			return;
		}

		const templates = orgEntry.templates;

		// If only one template → jump straight to modal
		if (templates.length === 1) {
			await menuInteraction.showModal(buildModal(templates[0]!));
			return;
		}

		// Build template select for this org
		const select = new StringSelectMenuBuilder()
			.setCustomId("sayr-template-select")
			.setPlaceholder("Choose a template...")
			.addOptions(
				templates.map((t) => {
					return new StringSelectMenuOptionBuilder()
						.setLabel(t.name)
						.setValue(t.id)
						.setDescription(
							[
								orgEntry.settings.value.orgName
									? `Org: ${orgEntry.settings.value.orgName}`
									: null,
								t.description
									? t.description.slice(0, 100)
									: `Status: ${t.defaults.status} | Priority: ${t.defaults.priority}`
							]
								.filter(Boolean)
								.join(" • ")
						);
				})
			);

		const row =
			new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);

		await menuInteraction.reply({
			content: "Select a template to use:",
			components: [row],
			flags: MessageFlags.Ephemeral
		});
	});

	// Handle modal submit
	client.on(Events.InteractionCreate, async (interaction) => {
		if (!interaction.isModalSubmit()) return;
		if (!interaction.customId.startsWith("task-create-modal:")) return;

		const templateId = interaction.customId.slice("task-create-modal:".length);

		const result = await getOrgAndTemplates(interaction.guildId);
		if (!result) {
			await interaction.reply({
				content: "This integration is not enabled.",
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		const match = result.find((r) =>
			r.templates.some((t) => t.id === templateId)
		);

		const template = match?.templates.find((t) => t.id === templateId);
		const settings = match?.settings;

		if (!template || !settings) {
			await interaction.reply({
				content: "Template not found. It may have been deleted. Please run /sayr create again.",
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		// Collect field values
		const modalFields = interaction.fields;
		const titleRaw = modalFields.getTextInputValue("title") || "Untitled Task";
		const title =
			template.titlePrefix && !titleRaw.startsWith(template.titlePrefix)
				? `${template.titlePrefix} ${titleRaw}`
				: titleRaw;

		// Build markdown description from answered questions
		const questionSlots = [
			{ id: "question_1", label: template.questions.question_1 },
			{ id: "question_2", label: template.questions.question_2 },
			{ id: "question_3", label: template.questions.question_3 },
			{ id: "question_4", label: template.questions.question_4 },
		].filter((q) => q.label.trim() !== "");

		let description = "";
		for (const q of questionSlots) {
			let answer = "";
			try {
				answer = modalFields.getTextInputValue(q.id);
			} catch {
				// Field wasn't in the modal — skip
			}
			if (answer) {
				description += `### ${q.label}\n${answer}\n\n`;
			}
		}

		// Only the person who submitted the form sees this. Removing the deferred public reply first is what lets the
		// follow-up be ephemeral.
		const replyPrivately = async (content: string) => {
			if (interaction.deferred) {
				await interaction.deleteReply();
				await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
				return;
			}
			await interaction.reply({ content, flags: MessageFlags.Ephemeral });
		};

		const categoryId = template.defaults.categoryId;
		try {
			// Discord drops an interaction that isn't acknowledged within 3 seconds, and creating a task can also wait on
			// GitHub.
			await interaction.deferReply();
			const input = {
				title,
				description,
				status: template.defaults.status as "backlog" | "todo" | "in-progress" | "done" | "canceled",
				priority: template.defaults.priority as "none" | "low" | "medium" | "high" | "urgent",
				category: categoryId === "" || categoryId === "_none_" ? undefined : categoryId,
				orgId: settings.organizationId,
				// The bot replies in the channel with the task's public link and only posts updates for public tasks.
				// Tasks are private by default, so ask for public. (Kept in a variable because the installed SDK's
				// types don't have `visible` yet; it's sent as is.)
				visible: "public" as const,
				integration: {
					id: settings.integrationId,
					name: "discordbot",
					platform: "first-party",
				},
				createdBy: {
					type: "discord" as const,
					userId: interaction.user.id,
					name: interaction.user.username,
				}
			};
			const res = await Sayr.me.createTask(input);

			if (res.success !== true) {
				console.error(
					JSON.stringify({
						level: "error",
						event: "task_creation_failed",
						guildId: interaction.guildId,
						userId: interaction.user.id,
						error: res.error,
					})
				);
				await replyPrivately(
					"Oops! Something went wrong while creating your task. Try again, and if it keeps happening, let a server admin know."
				);
				return;
			}

			// `in`, because the installed SDK's types don't have `visible` yet.
			if (res.data && "visible" in res.data && res.data.visible === "private") {
				await replyPrivately(
					"Your task has been created, but this organization's public page is turned off, so it's private and has no public link."
				);
				return;
			}

			if (res.data) {
				await interaction.editReply({
					content:
						`Your task has been created!\n\n` +
						`Title: **${res.data.title}**\n` +
						`View it here: ${res.data.publicPortalUrl}`,
				});
				const msg = await interaction.fetchReply();
				if (msg) {
					Sayr.me.createTimelineEvent({
						id: "discordbot",
						taskId: res.data.id,
						orgId: settings.organizationId,
						type: "sidebar",
						name: "discordbot",
						data: {
							messageId: msg.id,
							channelId: interaction.channelId,
							guildId: interaction.guildId,
							url: msg.url,
						}
					});
				}
			}
		} catch (err) {
			console.error(
				JSON.stringify({
					level: "error",
					event: "task_creation_exception",
					guildId: interaction.guildId,
					userId: interaction.user.id,
					error: err instanceof Error ? err.stack : String(err),
				})
			);
			// The success message is already out: the task exists, so don't replace it with a failure.
			if (interaction.replied) return;
			await replyPrivately(
				"Oops! Something went wrong while creating your task. Try again, and if it keeps happening, let a server admin know."
			);
		}
	});
}