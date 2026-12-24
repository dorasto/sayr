import { db } from "@repo/database";
import { createTraceAsync } from "@repo/opentelemetry/trace";
import { removeObject } from "@repo/storage";
import { extractIdsFromUrl, getFileNameFromUrl } from "@repo/util";
import { eq } from "drizzle-orm";
import { traceOrgPermissionCheck } from "@/util";

/*
 * Rules for deleting an uploaded file (`PUT /file` stores them), shared by `DELETE /file` and anything that cleans up
 * files on the server (knowledge base articles, SAY-122). Call these; don't re-implement them.
 */

/** An uploaded file, from its URL. `privateId` is set for org-private files (`files/<privateId>/<userId>/<name>`). */
export interface StoredFile {
	privateId: string | null;
	/** Who uploaded it. */
	userId: string;
	storagePath: string;
}

// Only well-formed ids / generated file names, so the rebuilt key can't be steered outside the uploader's folder.
const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;
const SAFE_FILE_NAME = /^[A-Za-z0-9]+\.[A-Za-z0-9]+$/;

/** The stored file a URL points at, or null if it isn't a well-formed upload URL. */
export function parseStoredFileUrl(url: string): StoredFile | null {
	const { hasPrivateId, privateId, userId } = extractIdsFromUrl(url);
	const fileName = getFileNameFromUrl(url);
	if (
		!userId ||
		!SAFE_SEGMENT.test(userId) ||
		!SAFE_FILE_NAME.test(fileName) ||
		(hasPrivateId && (!privateId || !SAFE_SEGMENT.test(privateId)))
	) {
		return null;
	}
	const orgPrivateId = hasPrivateId ? privateId : null;
	return {
		privateId: orgPrivateId,
		userId,
		storagePath: orgPrivateId ? `files/${orgPrivateId}/${userId}/${fileName}` : `files/${userId}/${fileName}`,
	};
}

/**
 * Whether `userId` may delete `file`. Org-private: they must be a member of the org that owns it, and an org admin
 * if someone else uploaded it. Public: only the uploader. `orgId` is the org that owns an org-private file.
 */
export async function canDeleteStoredFile(
	userId: string,
	file: StoredFile
): Promise<{ allowed: boolean; orgId: string | null }> {
	const isOwnFile = file.userId === userId;
	if (!file.privateId) return { allowed: isOwnFile, orgId: null };

	const traceAsync = createTraceAsync();
	const privateId = file.privateId;
	const organization = await traceAsync(
		"file.delete.org_lookup",
		() =>
			db.query.organization.findFirst({
				where: (org) => eq(org.privateId, privateId),
				columns: { id: true },
			}),
		{
			description: "Finding organization by private id",
			data: { user: { id: userId } },
		}
	);
	if (!organization) return { allowed: false, orgId: null };
	const allowed = await traceOrgPermissionCheck(
		userId,
		organization.id,
		isOwnFile ? "members" : "admin.administrator"
	);
	return { allowed, orgId: organization.id };
}

/** Removes the file from storage. Check `canDeleteStoredFile` first. */
export async function removeStoredFile(file: StoredFile, userId: string) {
	const traceAsync = createTraceAsync();
	await traceAsync("file.delete.storage", () => removeObject(file.storagePath), {
		description: "Deleting file from storage",
		data: {
			user: { id: userId },
			file: { path: file.storagePath },
		},
		onSuccess: () => ({
			outcome: "File deleted",
		}),
	});
}
