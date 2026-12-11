import { randomUUID } from "node:crypto";
import {
	addReleaseCommentReaction,
	addReleaseLabel,
	createRelease,
	createReleaseComment,
	createReleaseStatusUpdate,
	db,
	deleteRelease,
	deleteReleaseComment,
	deleteReleaseStatusUpdate,
	getLabel,
	getRelease,
	getReleaseBySlug,
	getReleaseCommentReplies,
	getReleaseComments,
	getReleaseStatusUpdates,
	getReleaseWithTasks,
	isOrganizationMember,
	markReleaseAsReleased,
	removeReleaseCommentReaction,
	removeReleaseLabel,
	schema,
	updateRelease,
	updateReleaseComment,
	updateReleaseStatusUpdate,
} from "@repo/database";
import { canCreateResource, getLimitReachedMessage } from "@repo/edition";
import { createTraceAsync } from "@repo/opentelemetry/trace";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "@/index";
import { findClientBysseId, sseBroadcastPublic, sseBroadcastToRoom } from "@/routes/events";
import type { ServerEventBaseMessage } from "@/routes/events/types";
import { enforceLimit, traceOrgPermissionCheck } from "@/util";
import { broadcastReleaseLabelsChanged } from "../../../../lib/releases/broadcast";

export const apiRouteAdminRelease = new Hono<AppEnv>();

/**
 * Loads a release only if it belongs to the given organization. Every
 * `/:releaseId/*` route that is sent an `org_id` calls this after its permission
 * check (which is made against that caller-supplied `org_id`), so a sub-resource
 * is only ever read or changed through a release that lives in the organization
 * the caller was authorised against. The one route that isn't sent an `org_id`
 * (removing a comment reaction) takes the organization from the release row
 * instead.
 */
async function loadReleaseInOrg(releaseId: string, orgId: string) {
	const release = await getRelease(releaseId);
	return release && release.organizationId === orgId ? release : null;
}

/** The status update, only if it belongs to the given release. */
function findStatusUpdateInRelease(updateId: string, releaseId: string) {
	return db.query.releaseStatusUpdate.findFirst({
		where: and(eq(schema.releaseStatusUpdate.id, updateId), eq(schema.releaseStatusUpdate.releaseId, releaseId)),
	});
}

/** The comment, only if it belongs to the given release and organization. */
function findCommentInRelease(commentId: string, releaseId: string, orgId: string) {
	return db.query.releaseComment.findFirst({
		where: and(
			eq(schema.releaseComment.id, commentId),
			eq(schema.releaseComment.releaseId, releaseId),
			eq(schema.releaseComment.organizationId, orgId)
		),
	});
}

// Create a new release
apiRouteAdminRelease.post("/create", async (c) => {
	const traceAsync = createTraceAsync();
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");

	const { org_id: orgId, sseClientId, name, slug, description, status, targetDate, color, icon } = await c.req.json();

	// Only members with manageReleases can create releases
	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");

	if (!isAuthorized) {
		return c.json({ success: false, error: "You don't have permission to create releases." }, 401);
	}
	const releaseLimitRes = await enforceLimit({
		c,
		limitKey: "releases",
		table: schema.release,
		traceName: "release.count_all",
		entityName: "release",
		traceAsync,
		recordWideError,
	});
	if (releaseLimitRes) return releaseLimitRes;

	// Validate required fields
	if (!name || !slug) {
		await recordWideError({
			name: "release.create.validation",
			error: new Error("Missing required fields"),
			code: "INVALID_REQUEST",
			message: "Name and slug are required",
			contextData: { hasName: !!name, hasSlug: !!slug },
		});
		return c.json({ success: false, error: "Name and slug are required" }, 400);
	}

	// Check if slug is already taken
	const existingRelease = await traceAsync("release.create.check_slug", () => getReleaseBySlug(orgId, slug), {
		description: "Checking if slug is taken",
		data: { slug, orgId },
	});

	if (existingRelease) {
		await recordWideError({
			name: "release.create.slug_taken",
			error: new Error("Slug already taken"),
			code: "SLUG_TAKEN",
			message: "Release slug is already taken",
			contextData: { slug, orgId },
		});
		return c.json({ success: false, error: "Release slug is already taken" }, 400);
	}

	// Plan-level release limit
	const releaseOrg = await db.query.organization.findFirst({
		where: eq(schema.organization.id, orgId),
		columns: { plan: true },
	});
	const existingReleases = await db.query.release.findMany({
		where: eq(schema.release.organizationId, orgId),
		columns: { id: true },
	});
	if (!canCreateResource("releases", existingReleases.length, releaseOrg?.plan)) {
		return c.json({ success: false, error: getLimitReachedMessage("releases", releaseOrg?.plan) }, 403);
	}

	// Create the release
	const releaseId = randomUUID();
	const release = await traceAsync(
		"release.create.insert",
		() =>
			createRelease({
				id: releaseId,
				organizationId: orgId,
				name,
				slug,
				description,
				status: status || "planned",
				targetDate: targetDate ? new Date(targetDate) : undefined,
				color,
				icon,
				createdBy: session?.userId,
			}),
		{
			description: "Creating release record",
			data: { orgId, name, slug, status },
		}
	);

	if (!release) {
		await recordWideError({
			name: "release.create.failed",
			error: new Error("Release creation failed"),
			code: "RELEASE_CREATION_FAILED",
			message: "Failed to create release in database",
			contextData: { orgId, name, slug },
		});
		return c.json({ success: false, error: "Failed to create release" }, 500);
	}

	// Broadcast the update
	await traceAsync(
		"release.create.broadcast",
		async () => {
			const found = findClientBysseId(sseClientId);
			const data = {
				type: "UPDATE_RELEASES" as ServerEventBaseMessage["type"],
				data: release,
			};

			sseBroadcastToRoom(orgId, "releases", data, found?.id);
			sseBroadcastPublic(orgId, { ...data });
		},
		{ description: "Broadcasting new release to clients" }
	);

	return c.json({ success: true, data: release });
});

// Update an existing release
apiRouteAdminRelease.patch("/update", async (c) => {
	const traceAsync = createTraceAsync();
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");

	const { org_id: orgId, sseClientId, release_id: releaseId, ...updates } = await c.req.json();

	// Only members with manageReleases can update releases
	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");

	if (!isAuthorized) {
		return c.json({ success: false, error: "You don't have permission to update releases." }, 401);
	}

	// Check if release exists
	const existingRelease = await traceAsync("release.update.lookup", () => getRelease(releaseId), {
		description: "Finding release to update",
		data: { orgId, releaseId },
	});

	if (!existingRelease || existingRelease.organizationId !== orgId) {
		await recordWideError({
			name: "release.update.notfound",
			error: new Error("Release not found"),
			code: "RELEASE_NOT_FOUND",
			message: "Release not found in database",
			contextData: { orgId, releaseId },
		});
		return c.json({ success: false, error: "Release not found" }, 404);
	}

	// If slug is being updated, check if it's available
	if (updates.slug && updates.slug !== existingRelease.slug) {
		const slugTaken = await traceAsync("release.update.check_slug", () => getReleaseBySlug(orgId, updates.slug), {
			description: "Checking if new slug is taken",
			data: { slug: updates.slug, orgId },
		});

		if (slugTaken) {
			await recordWideError({
				name: "release.update.slug_taken",
				error: new Error("Slug already taken"),
				code: "SLUG_TAKEN",
				message: "Release slug is already taken",
				contextData: { slug: updates.slug, orgId },
			});
			return c.json({ success: false, error: "Release slug is already taken" }, 400);
		}
	}

	// Prepare update data
	const updateData: Partial<{
		name: string;
		slug: string;
		description: schema.NodeJSON;
		status: "planned" | "in-progress" | "released" | "archived";
		targetDate: Date | null;
		releasedAt: Date | null;
		color: string;
		icon: string;
		leadId: string | null;
	}> = {};

	// Only include allowed fields
	if (updates.name !== undefined) updateData.name = updates.name;
	if (updates.slug !== undefined) updateData.slug = updates.slug;
	if (updates.description !== undefined) updateData.description = updates.description;
	if (updates.status !== undefined) updateData.status = updates.status;
	if (updates.targetDate !== undefined)
		updateData.targetDate = updates.targetDate ? new Date(updates.targetDate) : null;
	if (updates.releasedAt !== undefined)
		updateData.releasedAt = updates.releasedAt ? new Date(updates.releasedAt) : null;
	if (updates.color !== undefined) updateData.color = updates.color;
	if (updates.icon !== undefined) updateData.icon = updates.icon;
	if ("leadId" in updates) {
		// The lead must be a member of the organization (or null, to clear it).
		const leadId: string | null = updates.leadId ?? null;
		if (leadId !== null && (typeof leadId !== "string" || !(await isOrganizationMember(orgId, leadId)))) {
			return c.json({ success: false, error: "The release lead must be a member of this organization." }, 400);
		}
		updateData.leadId = leadId;
	}

	// Update the release
	const updatedRelease = await traceAsync("release.update.save", () => updateRelease(releaseId, updateData), {
		description: "Updating release record",
		data: { releaseId, updates: Object.keys(updateData) },
	});

	if (!updatedRelease) {
		await recordWideError({
			name: "release.update.failed",
			error: new Error("Release update failed"),
			code: "RELEASE_UPDATE_FAILED",
			message: "Failed to update release in database",
			contextData: { releaseId, updateData },
		});
		return c.json({ success: false, error: "Failed to update release" }, 500);
	}

	// Broadcast the update
	await traceAsync(
		"release.update.broadcast",
		async () => {
			const found = findClientBysseId(sseClientId);
			const data = {
				type: "UPDATE_RELEASES" as ServerEventBaseMessage["type"],
				data: updatedRelease,
			};

			sseBroadcastToRoom(orgId, "releases", data, found?.id);
			sseBroadcastPublic(orgId, { ...data });
		},
		{ description: "Broadcasting updated release to clients" }
	);

	return c.json({ success: true, data: updatedRelease });
});

// Delete a release
apiRouteAdminRelease.delete("/delete", async (c) => {
	const traceAsync = createTraceAsync();
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");

	const { org_id: orgId, sseClientId, release_id: releaseId } = await c.req.json();

	// Only members with manageReleases can delete releases
	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");

	if (!isAuthorized) {
		return c.json({ success: false, error: "You don't have permission to delete releases." }, 401);
	}

	// Check if release exists
	const existingRelease = await traceAsync("release.delete.lookup", () => getRelease(releaseId), {
		description: "Finding release to delete",
		data: { orgId, releaseId },
	});

	if (!existingRelease || existingRelease.organizationId !== orgId) {
		await recordWideError({
			name: "release.delete.notfound",
			error: new Error("Release not found"),
			code: "RELEASE_NOT_FOUND",
			message: "Release not found in database",
			contextData: { orgId, releaseId },
		});
		return c.json({ success: false, error: "Release not found" }, 404);
	}

	// Delete the release (this also nullifies tasks' releaseId)
	await traceAsync("release.delete.remove", () => deleteRelease(releaseId), {
		description: "Deleting release and nullifying task associations",
		data: { releaseId },
	});

	// Broadcast the deletion
	await traceAsync(
		"release.delete.broadcast",
		async () => {
			const found = findClientBysseId(sseClientId);
			const data = {
				type: "DELETE_RELEASE" as ServerEventBaseMessage["type"],
				data: { releaseId },
			};

			sseBroadcastToRoom(orgId, "releases", data, found?.id);
			sseBroadcastPublic(orgId, { ...data });

			// Also broadcast task updates since their releaseId was nullified
			const taskUpdateData = {
				type: "UPDATE_TASK" as ServerEventBaseMessage["type"],
				data: { releaseId: null },
			};
			sseBroadcastToRoom(orgId, "tasks", taskUpdateData, found?.id);
		},
		{ description: "Broadcasting release deletion to clients" }
	);

	return c.json({ success: true });
});

// Mark release as released (auto-closes incomplete tasks)
apiRouteAdminRelease.post("/mark-released", async (c) => {
	const traceAsync = createTraceAsync();
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");

	const { org_id: orgId, sseClientId, release_id: releaseId } = await c.req.json();

	// Only members with manageReleases can mark releases as released
	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");

	if (!isAuthorized) {
		return c.json({ success: false, error: "You don't have permission to mark releases as released." }, 401);
	}

	if (!session?.userId) {
		await recordWideError({
			name: "release.mark_released.auth",
			error: new Error("User not authenticated"),
			code: "UNAUTHORIZED",
			message: "User not authenticated",
			contextData: {},
		});
		return c.json({ success: false, error: "You must be authenticated to perform this action." }, 401);
	}

	// Check if release exists
	const existingRelease = await traceAsync("release.mark_released.lookup", () => getRelease(releaseId), {
		description: "Finding release to mark as released",
		data: { orgId, releaseId },
	});

	if (!existingRelease || existingRelease.organizationId !== orgId) {
		await recordWideError({
			name: "release.mark_released.notfound",
			error: new Error("Release not found"),
			code: "RELEASE_NOT_FOUND",
			message: "Release not found in database",
			contextData: { orgId, releaseId },
		});
		return c.json({ success: false, error: "Release not found" }, 404);
	}

	// Mark as released and auto-close tasks
	const result = await traceAsync(
		"release.mark_released.execute",
		() => markReleaseAsReleased(releaseId, session.userId),
		{
			description: "Marking release as released and closing incomplete tasks",
			data: { releaseId, actorId: session.userId },
		}
	);

	if (!result) {
		await recordWideError({
			name: "release.mark_released.failed",
			error: new Error("Failed to mark release as released"),
			code: "RELEASE_MARK_RELEASED_FAILED",
			message: "Failed to mark release as released",
			contextData: { releaseId },
		});
		return c.json({ success: false, error: "Failed to mark release as released" }, 500);
	}

	// Create timeline entries for auto-closed tasks
	await traceAsync(
		"release.mark_released.timeline",
		async () => {
			for (const taskId of result.updatedTaskIds) {
				await db.insert(schema.taskTimeline).values({
					taskId,
					organizationId: orgId,
					eventType: "status_change",
					actorId: session.userId,
					fromValue: null, // Previous status will vary
					toValue: "done",
					content: {
						type: "doc",
						content: [
							{
								type: "paragraph",
								content: [
									{
										type: "text",
										text: `Task auto-closed when release "${existingRelease.name}" was marked as released`,
									},
								],
							},
						],
					},
				});
			}
		},
		{
			description: "Creating timeline entries for auto-closed tasks",
			data: { taskCount: result.updatedTaskIds.length },
		}
	);

	// Broadcast the updates
	await traceAsync(
		"release.mark_released.broadcast",
		async () => {
			const found = findClientBysseId(sseClientId);

			// Broadcast release update
			const releaseData = {
				type: "UPDATE_RELEASES" as ServerEventBaseMessage["type"],
				data: result.release,
			};
			sseBroadcastToRoom(orgId, "releases", releaseData, found?.id);
			sseBroadcastPublic(orgId, { ...releaseData });

			// Broadcast task updates for auto-closed tasks
			if (result.updatedTaskIds.length > 0) {
				const taskData = {
					type: "UPDATE_TASK" as ServerEventBaseMessage["type"],
					data: { taskIds: result.updatedTaskIds, status: "done" },
				};
				sseBroadcastToRoom(orgId, "tasks", taskData, found?.id);
			}
		},
		{ description: "Broadcasting release and task updates to clients" }
	);

	return c.json({
		success: true,
		data: {
			release: result.release,
			updatedTaskCount: result.updatedTaskIds.length,
		},
	});
});

// Get release with tasks
apiRouteAdminRelease.get("/:releaseId", async (c) => {
	const traceAsync = createTraceAsync();
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");

	const releaseId = c.req.param("releaseId");
	const orgId = c.req.query("org_id");

	if (!orgId) {
		return c.json({ success: false, error: "Organization ID is required" }, 400);
	}

	// Check if user has permission to view organization
	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "members");

	if (!isAuthorized) {
		return c.json({ success: false, error: "You don't have permission to view this release." }, 401);
	}

	// Fetch release with tasks
	const release = await traceAsync("release.get.fetch", () => getReleaseWithTasks(releaseId), {
		description: "Fetching release with tasks",
		data: { releaseId },
	});

	if (!release || release.organizationId !== orgId) {
		await recordWideError({
			name: "release.get.notfound",
			error: new Error("Release not found"),
			code: "RELEASE_NOT_FOUND",
			message: "Release not found in database",
			contextData: { orgId, releaseId },
		});
		return c.json({ success: false, error: "Release not found" }, 404);
	}

	return c.json({ success: true, data: release });
});

// ─── Release Labels ───────────────────────────────────────────────────────────

// POST /release/:releaseId/labels  — add a label
apiRouteAdminRelease.post("/:releaseId/labels", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const { org_id: orgId, sseClientId, labelId } = await c.req.json();

	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	// The label must belong to the same organization as the release.
	const label = typeof labelId === "string" ? await getLabel(orgId, labelId) : null;
	if (!label) return c.json({ success: false, error: "Label not found" }, 404);

	await addReleaseLabel(releaseId, orgId, labelId);

	broadcastReleaseLabelsChanged(orgId, releaseId, label.visible, findClientBysseId(sseClientId)?.id);

	return c.json({ success: true });
});

// DELETE /release/:releaseId/labels/:labelId — remove a label
apiRouteAdminRelease.delete("/:releaseId/labels/:labelId", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const labelId = c.req.param("labelId");
	const orgId = c.req.query("org_id") || "";

	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	const label = await getLabel(orgId, labelId);
	await removeReleaseLabel(releaseId, labelId);

	// Only the public room is told: the request carries no SSE client id, so the tab that made the change can't be
	// left out of the org room.
	if (label?.visible === "public") {
		sseBroadcastPublic(orgId, { type: "UPDATE_RELEASES" as ServerEventBaseMessage["type"], data: { releaseId } });
	}

	return c.json({ success: true });
});

// ─── Release Status Updates ───────────────────────────────────────────────────

// GET /release/:releaseId/status-updates
apiRouteAdminRelease.get("/:releaseId/status-updates", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const orgId = c.req.query("org_id") || "";

	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "members");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	const updates = await getReleaseStatusUpdates(releaseId, "all");
	return c.json({ success: true, data: updates });
});

// POST /release/:releaseId/status-updates
apiRouteAdminRelease.post("/:releaseId/status-updates", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const { org_id: orgId, sseClientId, content, health, visibility } = await c.req.json();

	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	if (!session?.userId) return c.json({ success: false, error: "Unauthorized" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	const update = await createReleaseStatusUpdate({
		releaseId,
		organizationId: orgId,
		authorId: session.userId,
		content,
		health: health || "on_track",
		visibility: visibility || "public",
	});

	const found = findClientBysseId(sseClientId);
	const data = { type: "UPDATE_RELEASE_STATUS_UPDATES" as ServerEventBaseMessage["type"], data: { releaseId } };
	sseBroadcastToRoom(orgId, "releases", data, found?.id);
	sseBroadcastPublic(orgId, { ...data });

	return c.json({ success: true, data: update });
});

// PATCH /release/:releaseId/status-updates/:updateId
apiRouteAdminRelease.patch("/:releaseId/status-updates/:updateId", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const updateId = c.req.param("updateId");
	const { org_id: orgId, sseClientId, content, health, visibility } = await c.req.json();

	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	// The status update must belong to this release.
	const existingUpdate = await findStatusUpdateInRelease(updateId, releaseId);
	if (!existingUpdate) return c.json({ success: false, error: "Status update not found" }, 404);

	const updated = await updateReleaseStatusUpdate(updateId, { content, health, visibility });

	const found = findClientBysseId(sseClientId);
	const data = { type: "UPDATE_RELEASE_STATUS_UPDATES" as ServerEventBaseMessage["type"], data: { releaseId } };
	sseBroadcastToRoom(orgId, "releases", data, found?.id);
	sseBroadcastPublic(orgId, { ...data });

	return c.json({ success: true, data: updated });
});

// DELETE /release/:releaseId/status-updates/:updateId
apiRouteAdminRelease.delete("/:releaseId/status-updates/:updateId", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const updateId = c.req.param("updateId");
	const orgId = c.req.query("org_id") || "";

	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "content.manageReleases");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	// The status update must belong to this release.
	const existingUpdate = await findStatusUpdateInRelease(updateId, releaseId);
	if (!existingUpdate) return c.json({ success: false, error: "Status update not found" }, 404);

	await deleteReleaseStatusUpdate(updateId);

	const data = { type: "UPDATE_RELEASE_STATUS_UPDATES" as ServerEventBaseMessage["type"], data: { releaseId } };
	sseBroadcastToRoom(orgId, "releases", data);
	sseBroadcastPublic(orgId, { ...data });

	return c.json({ success: true });
});

// ─── Release Comments ─────────────────────────────────────────────────────────

// GET /release/:releaseId/comments
apiRouteAdminRelease.get("/:releaseId/comments", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const orgId = c.req.query("org_id") || "";
	const statusUpdateId = c.req.query("statusUpdateId");
	const limitParam = c.req.query("limit");
	const pageParam = c.req.query("page");
	const directionParam = c.req.query("direction");

	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "members");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	const limit = Math.min(Number(limitParam) || 10, 50);
	const page = Math.max(Number(pageParam) || 1, 1);
	const offset = (page - 1) * limit;

	const { comments, total } = await getReleaseComments(releaseId, {
		statusUpdateId: statusUpdateId === "null" ? null : statusUpdateId,
		visibility: "all",
		limit,
		offset,
		direction: directionParam === "desc" ? "desc" : directionParam === "asc" ? "asc" : undefined,
		topLevelOnly: true,
	});

	const totalPages = Math.max(Math.ceil(total / limit), 1);

	return c.json({
		success: true,
		data: comments,
		pagination: {
			page,
			limit,
			total,
			totalPages,
			hasMore: page < totalPages,
		},
	});
});

// GET /release/:releaseId/comments/:commentId/replies
apiRouteAdminRelease.get("/:releaseId/comments/:commentId/replies", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const commentId = c.req.param("commentId");
	const orgId = c.req.query("org_id") || "";

	const isAuthorized = await traceOrgPermissionCheck(session?.userId || "", orgId, "members");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	const replies = await getReleaseCommentReplies(releaseId, commentId);

	return c.json({ success: true, data: replies });
});

// POST /release/:releaseId/comments
apiRouteAdminRelease.post("/:releaseId/comments", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const { org_id: orgId, sseClientId, content, visibility, statusUpdateId, parentId } = await c.req.json();

	if (!session?.userId) return c.json({ success: false, error: "Unauthorized" }, 401);

	const isAuthorized = await traceOrgPermissionCheck(session.userId, orgId, "members");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	// A status update or parent comment referenced by the new comment must belong to this release.
	if (statusUpdateId) {
		const statusUpdate = await findStatusUpdateInRelease(statusUpdateId, releaseId);
		if (!statusUpdate) return c.json({ success: false, error: "Status update not found" }, 404);
	}
	if (parentId) {
		const parentComment = await db.query.releaseComment.findFirst({
			where: and(eq(schema.releaseComment.id, parentId), eq(schema.releaseComment.releaseId, releaseId)),
		});
		if (!parentComment) return c.json({ success: false, error: "Comment not found" }, 404);
	}

	const comment = await createReleaseComment({
		releaseId,
		organizationId: orgId,
		createdBy: session.userId,
		content,
		visibility: visibility || "public",
		statusUpdateId: statusUpdateId || undefined,
		parentId: parentId || undefined,
	});

	const found = findClientBysseId(sseClientId);
	const data = { type: "UPDATE_RELEASE_COMMENTS" as ServerEventBaseMessage["type"], data: { releaseId } };
	sseBroadcastToRoom(orgId, "releases", data, found?.id);
	if (visibility === "public") {
		sseBroadcastPublic(orgId, { ...data });
	}

	return c.json({ success: true, data: comment });
});

// PATCH /release/:releaseId/comments/:commentId
apiRouteAdminRelease.patch("/:releaseId/comments/:commentId", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const commentId = c.req.param("commentId");
	const { org_id: orgId, sseClientId, content, visibility } = await c.req.json();

	if (!session?.userId) return c.json({ success: false, error: "Unauthorized" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	// The comment must belong to this release (and organization) before ownership is considered.
	const existingComment = await findCommentInRelease(commentId, releaseId, orgId);
	if (!existingComment) return c.json({ success: false, error: "Comment not found" }, 404);

	// Authorship alone isn't enough: a former member must not keep editing/deleting their comments.
	const isMember = await traceOrgPermissionCheck(session.userId, orgId, "members");
	if (!isMember) return c.json({ success: false, error: "Permission denied" }, 401);

	const isOwner = existingComment.createdBy === session.userId;
	const canManage = await traceOrgPermissionCheck(session.userId, orgId, "moderation.manageComments");
	if (!isOwner && !canManage) return c.json({ success: false, error: "Permission denied" }, 401);

	const updated = await updateReleaseComment(commentId, { content, visibility });

	const found = findClientBysseId(sseClientId);
	const data = { type: "UPDATE_RELEASE_COMMENTS" as ServerEventBaseMessage["type"], data: { releaseId } };
	sseBroadcastToRoom(orgId, "releases", data, found?.id);
	if (updated.visibility === "public") {
		sseBroadcastPublic(orgId, { ...data });
	}

	return c.json({ success: true, data: updated });
});

// DELETE /release/:releaseId/comments/:commentId
apiRouteAdminRelease.delete("/:releaseId/comments/:commentId", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const commentId = c.req.param("commentId");
	const orgId = c.req.query("org_id") || "";

	if (!session?.userId) return c.json({ success: false, error: "Unauthorized" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	// The comment must belong to this release (and organization) before ownership is considered.
	const existingComment = await findCommentInRelease(commentId, releaseId, orgId);
	if (!existingComment) return c.json({ success: false, error: "Comment not found" }, 404);

	// Authorship alone isn't enough: a former member must not keep editing/deleting their comments.
	const isMember = await traceOrgPermissionCheck(session.userId, orgId, "members");
	if (!isMember) return c.json({ success: false, error: "Permission denied" }, 401);

	const isOwner = existingComment.createdBy === session.userId;
	const canManage = await traceOrgPermissionCheck(session.userId, orgId, "moderation.manageComments");
	if (!isOwner && !canManage) return c.json({ success: false, error: "Permission denied" }, 401);

	await deleteReleaseComment(commentId);

	const data = { type: "UPDATE_RELEASE_COMMENTS" as ServerEventBaseMessage["type"], data: { releaseId } };
	sseBroadcastToRoom(orgId, "releases", data);
	if (existingComment.visibility === "public") {
		sseBroadcastPublic(orgId, { ...data });
	}

	return c.json({ success: true });
});

// ─── Release Comment Reactions ────────────────────────────────────────────────

// POST /release/:releaseId/comments/:commentId/reactions
apiRouteAdminRelease.post("/:releaseId/comments/:commentId/reactions", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const commentId = c.req.param("commentId");
	const { org_id: orgId, sseClientId, emoji } = await c.req.json();

	if (!session?.userId) return c.json({ success: false, error: "Unauthorized" }, 401);
	const isAuthorized = await traceOrgPermissionCheck(session.userId, orgId, "members");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existing = await loadReleaseInOrg(releaseId, orgId);
	if (!existing) return c.json({ success: false, error: "Release not found" }, 404);

	// The comment must belong to this release (and organization).
	const existingComment = await findCommentInRelease(commentId, releaseId, orgId);
	if (!existingComment) return c.json({ success: false, error: "Comment not found" }, 404);

	await addReleaseCommentReaction(orgId, commentId, session.userId, emoji);

	const found = findClientBysseId(sseClientId);
	const data = { type: "UPDATE_RELEASE_COMMENTS" as ServerEventBaseMessage["type"], data: { releaseId } };
	sseBroadcastToRoom(orgId, "releases", data, found?.id);

	return c.json({ success: true });
});

// DELETE /release/:releaseId/comments/:commentId/reactions/:emoji
apiRouteAdminRelease.delete("/:releaseId/comments/:commentId/reactions/:emoji", async (c) => {
	const session = c.get("session");
	const releaseId = c.req.param("releaseId");
	const commentId = c.req.param("commentId");
	const emoji = c.req.param("emoji");

	if (!session?.userId) return c.json({ success: false, error: "Unauthorized" }, 401);

	// This route is not sent an `org_id`, so authorise against the organization the release belongs to.
	const release = await getRelease(releaseId);
	if (!release) return c.json({ success: false, error: "Release not found" }, 404);
	const isAuthorized = await traceOrgPermissionCheck(session.userId, release.organizationId, "members");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	// The comment must belong to this release.
	const existingComment = await db.query.releaseComment.findFirst({
		where: and(eq(schema.releaseComment.id, commentId), eq(schema.releaseComment.releaseId, releaseId)),
	});
	if (!existingComment) return c.json({ success: false, error: "Comment not found" }, 404);

	await removeReleaseCommentReaction(commentId, session.userId, emoji);

	return c.json({ success: true });
});

// Link a GitHub PR to a release
apiRouteAdminRelease.post("/:releaseId/github_prs/link", async (c) => {
	const traceAsync = createTraceAsync();
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const orgId = c.req.query("org_id") || "";
	const releaseId = c.req.param("releaseId");

	// Auth checks
	if (!session?.userId) return c.json({ success: false, error: "Unauthorized" }, 401);
	const isAuthorized = await traceOrgPermissionCheck(session.userId, orgId, "content.manageReleases");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existingRelease = await loadReleaseInOrg(releaseId, orgId);
	if (!existingRelease) return c.json({ success: false, error: "Release not found" }, 404);

	const body = await c.req.json();
	const {
		prNumber,
		prUrl,
		title,
		body: prBody,
		headSha,
		baseBranch,
		headBranch,
		state,
		merged,
		mergeCommitSha,
		repositoryId,
	} = body;

	// The repository must belong to the same organization as the release.
	const repository =
		typeof repositoryId === "string"
			? await db.query.githubRepository.findFirst({
					where: and(
						eq(schema.githubRepository.id, repositoryId),
						eq(schema.githubRepository.organizationId, orgId)
					),
				})
			: undefined;
	if (!repository) return c.json({ success: false, error: "Repository not found" }, 404);

	try {
		// Create or update the GitHub PR record
		const existingPR = await traceAsync(
			"release.link.github-pr-check",
			async () =>
				db.query.githubPullRequest.findFirst({
					where: and(
						eq(schema.githubPullRequest.repositoryId, repositoryId),
						eq(schema.githubPullRequest.prNumber, prNumber)
					),
				}),
			{
				description: "Checking for existing GitHub PR link",
				data: { repositoryId, prNumber, releaseId },
				onSuccess: (result) => ({
					description: result ? "Existing GitHub PR link found" : "No existing GitHub PR link",
					data: { repositoryId, prNumber, releaseId, existingPRId: result?.id },
				}),
			}
		);

		let githubPR: (typeof schema.githubPullRequest.$inferSelect)[];
		if (existingPR) {
			// A PR row that belongs to another organization is never reused or overwritten.
			if (existingPR.organizationId !== orgId) {
				return c.json({ success: false, error: "GitHub PR not found" }, 404);
			}
			if (existingPR.releaseId && existingPR.releaseId !== releaseId) {
				recordWideError({
					name: "release.link.github-pr-conflict",
					error: new Error("GitHub PR already linked to a different release"),
					code: "GITHUB_PR_LINK_CONFLICT",
					message: "GitHub PR is already linked to a different release",
					contextData: {
						repositoryId,
						prNumber,
						existingReleaseId: existingPR.releaseId,
						attemptedReleaseId: releaseId,
					},
				});
				return c.json({ success: false, error: "GitHub PR is already linked to a different release" }, 400);
			}
			// Update existing PR
			githubPR = await traceAsync(
				"release.link.github-pr-update",
				async () =>
					db
						.update(schema.githubPullRequest)
						.set({ releaseId: releaseId })
						.where(eq(schema.githubPullRequest.id, existingPR.id))
						.returning(),
				{
					description: "Linking existing GitHub PR to release",
					data: { repositoryId, prNumber, releaseId },
					onSuccess: () => ({
						description: "GitHub PR linked to release successfully",
						data: {
							organization: { id: orgId },
							user: { id: session?.userId },
							repositoryId,
							prNumber,
							releaseId,
						},
					}),
				}
			);
		} else {
			// Create new PR record
			githubPR = await traceAsync(
				"release.link.github-pr-create",
				async () =>
					db
						.insert(schema.githubPullRequest)
						.values({
							repositoryId: repositoryId,
							organizationId: orgId,
							prNumber: prNumber,
							prUrl: prUrl,
							title,
							body: prBody,
							headSha,
							headBranch,
							baseBranch,
							state: state,
							merged: merged,
							mergeCommitSha: mergeCommitSha,
							releaseId: releaseId,
						})
						.returning(),
				{
					description: "Creating new GitHub PR link to release",
					data: { repositoryId, prNumber, releaseId },
					onSuccess: () => ({
						description: "GitHub PR linked to release successfully",
						data: {
							organization: { id: orgId },
							user: { id: session?.userId },
							repositoryId,
							prNumber,
							releaseId,
						},
					}),
				}
			);
		}
		const data = { type: "UPDATE_RELEASES" as ServerEventBaseMessage["type"], data: { releaseId } };
		sseBroadcastToRoom(orgId, "releases", data);
		sseBroadcastPublic(orgId, { ...data });
		return c.json({ success: true, data: githubPR[0] });
	} catch (error) {
		console.error("Failed to link GitHub PR to release:", error);
		recordWideError({
			name: "release.link.github-pr-failed",
			error: error instanceof Error ? error : new Error("Unknown error"),
			code: "GITHUB_PR_LINK_FAILED",
			message: "Failed to link GitHub PR to release",
			contextData: { repositoryId, prNumber, releaseId },
		});
		return c.json({ success: false, error: "Failed to link GitHub PR" }, 500);
	}
});

// Unlink a GitHub PR from a release
apiRouteAdminRelease.delete("/:releaseId/github_prs/:githubPRId/unlink", async (c) => {
	const traceAsync = createTraceAsync();
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const orgId = c.req.query("org_id") || "";
	const releaseId = c.req.param("releaseId");
	const githubPRId = c.req.param("githubPRId");

	// Auth checks
	if (!session?.userId) return c.json({ success: false, error: "Unauthorized" }, 401);
	const isAuthorized = await traceOrgPermissionCheck(session.userId, orgId, "content.manageReleases");
	if (!isAuthorized) return c.json({ success: false, error: "Permission denied" }, 401);

	const existingRelease = await loadReleaseInOrg(releaseId, orgId);
	if (!existingRelease) return c.json({ success: false, error: "Release not found" }, 404);

	try {
		// Update the GitHub PR to remove the release association
		const result = await traceAsync(
			"release.unlink.github-pr",
			async () =>
				db
					.update(schema.githubPullRequest)
					.set({ releaseId: null })
					.where(
						and(
							eq(schema.githubPullRequest.id, githubPRId),
							eq(schema.githubPullRequest.organizationId, orgId),
							eq(schema.githubPullRequest.releaseId, releaseId)
						)
					)
					.returning(),
			{
				description: "Unlinking GitHub PR from release",
				data: { githubPRId, releaseId },
				onSuccess: (result) => ({
					description:
						result.length > 0
							? "GitHub PR unlinked from release successfully"
							: "GitHub PR not found or not linked to this release",
					data: { organization: { id: orgId }, user: { id: session?.userId }, githubPRId, releaseId },
				}),
			}
		);
		if (result.length === 0) {
			recordWideError({
				name: "release.unlink.github-pr-notfound",
				error: new Error("GitHub PR not found or not linked to this release"),
				code: "GITHUB_PR_UNLINK_NOT_FOUND",
				message: "GitHub PR not found or not linked to this release",
				contextData: { githubPRId, releaseId },
			});
			return c.json({ success: false, error: "GitHub PR not found or not linked to this release" }, 404);
		}
		const data = { type: "UPDATE_RELEASES" as ServerEventBaseMessage["type"], data: { releaseId } };
		sseBroadcastToRoom(orgId, "releases", data);
		sseBroadcastPublic(orgId, { ...data });
		return c.json({ success: true });
	} catch (error) {
		console.error("Failed to unlink GitHub PR from release:", error);
		recordWideError({
			name: "release.unlink.github-pr-failed",
			error: error instanceof Error ? error : new Error("Unknown error"),
			code: "GITHUB_PR_UNLINK_FAILED",
			message: "Failed to unlink GitHub PR from release",
			contextData: { githubPRId, releaseId },
		});
		return c.json({ success: false, error: "Failed to unlink GitHub PR" }, 500);
	}
});
