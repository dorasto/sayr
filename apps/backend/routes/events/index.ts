import type { auth } from "@repo/auth";
import { auth as authSchema, db } from "@repo/database";
import { ensureCdnUrl } from "@repo/util";
import { inArray } from "drizzle-orm";
import { Hono } from "hono";
import { safeGetApiKey } from "@/getApiKey";
import { safeGetSession } from "@/getSession";
import { safeGetOrganization, tracePublicOrgAccessCheck } from "@/util";
import { buildOrgRoomKeys, parseOrgIdsChannels } from "./channels";
import type { ServerEventBaseMessage } from "./types";

type SessionValue = Awaited<ReturnType<typeof auth.api.getSession>>;

export const sseRoute = new Hono();

type SSEClient = {
	id: string; // unique connection ID
	orgId: string;
	// The connection's primary channel. A multi-org subscription may join several channels
	// (see `roomKeys`), but this stays the FIRST one requested: the task broadcasters decide
	// whether to also push an update to a connection individually by comparing this against
	// "tasks" / `task:<id>`, so it must keep meaning "the tasks client" for a `tasks,releases` one.
	channel: string;
	send: (msg: unknown) => void;
	close: () => void;

	clientId: string; // logical user ID (can have multiple connections)
	authenticated: boolean;
	connectedAt: number; // timestamp (Date.now())
	device: string;

	// Every `sseRooms` key this client is registered under — one entry for a
	// normal single-org connection, one per (member org × channel) for a multi-org
	// subscribe (see the `orgIds` and `channel` query params below). Single source of
	// truth for cleanup, so sseUnsubscribe doesn't need to special-case either mode.
	roomKeys: string[];

	// Added fields
	ref?: string;

	// What this connection has open, for presence ("who else is here"), e.g. a knowledge base draft. Set through
	// `setClientViewing`; scoped to the connection's own room (`orgId:channel`), so only members of that room see it.
	viewing?: string;
	// The `seq` of the last presence update applied, so one that arrives late (leave overtaking re-enter) is ignored.
	viewingSeq?: number;
};

const systemRoom = new Set<SSEClient>();
const sseRooms = new Map<string, Set<SSEClient>>();
const clientsById = new Map<string, SSEClient>();

// Accepts `undefined` so callers with no SSE client to exclude (e.g. `/v1/me`
// API writes) can pass `sseClientId` straight through — `undefined` naturally
// finds nothing, so every connected client (including the caller's own future
// SSE connections) still receives the broadcast.
export function findClientBysseId(id: string | undefined): SSEClient | undefined {
	if (id === undefined) return undefined;
	return clientsById.get(id);
}

function sseUnsubscribe(client: SSEClient) {
	if (client.channel === "system") {
		systemRoom.delete(client);
		clientsById.delete(client.id);
		return;
	}

	for (const key of client.roomKeys) {
		const room = sseRooms.get(key);
		if (!room) continue;
		room.delete(client);
		if (room.size === 0) sseRooms.delete(key);
	}

	clientsById.delete(client.id);
	clearClientViewing(client);
}

// ─── Presence ────────────────────────────────────────────────────────────────

/** The users (deduplicated, so several tabs count once) whose connections in `orgId:channel` have `target` open. */
function listViewers(orgId: string, channel: string, target: string): string[] {
	const userIds = new Set<string>();
	for (const client of sseRooms.get(`${orgId}:${channel}`) ?? []) {
		if (client.viewing === target && client.clientId) userIds.add(client.clientId);
	}
	return [...userIds];
}

function broadcastViewers(orgId: string, channel: string, target: string) {
	sseBroadcastToRoom(orgId, channel, {
		type: "UPDATE_PRESENCE",
		data: { target, userIds: listViewers(orgId, channel, target) },
	});
}

/** Drops what a connection had open (it left, or lost access) and tells the rest of its room. */
function clearClientViewing(client: SSEClient) {
	const target = client.viewing;
	if (!target) return;
	client.viewing = undefined;
	broadcastViewers(client.orgId, client.channel, target);
}

/**
 * Records that the connection `sseClientId` has `target` open (or nothing, with null) and tells everyone in its
 * room. Only the connection's own user may set it, and only on a single-org connection to `orgId:channel`, which
 * the subscribe route has already membership-checked. `seq` goes up with each call from a tab; an older one than the
 * last applied is ignored. Returns who has `target` open now (or what's open, for an ignored call), or null if refused.
 */
export function setClientViewing(
	sseClientId: string,
	userId: string,
	orgId: string,
	channel: string,
	target: string | null,
	seq: number
): string[] | null {
	const client = clientsById.get(sseClientId);
	if (!client || !userId || client.clientId !== userId) return null;
	if (client.orgId !== orgId || client.channel !== channel || !client.roomKeys.includes(`${orgId}:${channel}`)) {
		return null;
	}
	if (client.viewingSeq !== undefined && seq <= client.viewingSeq) {
		return client.viewing ? listViewers(orgId, channel, client.viewing) : [];
	}
	client.viewingSeq = seq;
	if (client.viewing === (target ?? undefined)) return target ? listViewers(orgId, channel, target) : [];

	clearClientViewing(client);
	if (!target) return [];
	client.viewing = target;
	broadcastViewers(orgId, channel, target);
	return listViewers(orgId, channel, target);
}

export function sseBroadcastToRoom(
	orgId: string,
	channel: string,
	message: unknown,
	excludeId?: string,
	includeParent = false
) {
	const seen = new Set<string>(); // track client.id
	const targets: SSEClient[] = [];

	// helper: add all clients in a room (if not already added)
	const addRoom = (roomKey?: string) => {
		if (!roomKey) return;

		const clients = sseRooms.get(`${orgId}:${roomKey}`);
		if (!clients) return;

		for (const client of clients) {
			if (excludeId && client.id === excludeId) continue;
			if (seen.has(client.id)) continue;
			seen.add(client.id);
			targets.push(client);
		}
	};

	const parts = channel.split(";");

	// add each nested room
	for (const part of parts) {
		if (part === "admin" || part === "tasks") {
			for (const sysClient of systemRoom) {
				if (excludeId && sysClient.id === excludeId) continue;
				targets.push(sysClient);
			}
		}
		addRoom(part);
	}

	// optionally add root parent
	if (includeParent && parts.length > 1) {
		addRoom(parts[0]);
	}

	// send to all collected clients
	const ts = Date.now();
	for (const client of targets) {
		try {
			const msg =
				typeof message === "object" && message !== null
					? { ...message, meta: { ts, orgId, ...((message as any).meta || {}) } }
					: { data: message, meta: { ts, orgId } };
			client.send(msg);
		} catch {
			client.close();
			for (const key of client.roomKeys) {
				const room = sseRooms.get(key);
				if (room) {
					room.delete(client);
					if (room.size === 0) sseRooms.delete(key);
				}
			}
		}
	}
}

export function sseBroadcastPublic(orgId: string, message: Omit<any, "scope" | "meta">, excludeId?: string) {
	const fullMsg = { ...message, scope: "PUBLIC" };
	sseBroadcastToRoom(orgId, "public", fullMsg, excludeId);
}

export function sseBroadcastByUserId(
	userId: string,
	excludeClientId: string,
	orgId: string,
	message: unknown,
	excludeChannel?: string
) {
	const ts = Date.now();
	for (const client of clientsById.values()) {
		// must belong to that user
		if (client.clientId !== userId) continue;

		// skip excluded client
		if (client.id === excludeClientId) continue;

		// skip excluded channels
		if (client.channel === excludeChannel) continue;

		// skip public channel
		if (client.channel === "public") continue;

		try {
			const msg =
				typeof message === "object" && message !== null
					? { ...message, meta: { ts, orgId, ...((message as any).meta || {}) }, scope: "INDIVIDUAL" }
					: { data: message, meta: { ts, orgId }, scope: "INDIVIDUAL" };
			client.send(msg);
		} catch {
			client.close();
		}
	}
}
export function sseBroadcastIndividual(
	client: SSEClient,
	message: Omit<ServerEventBaseMessage, "scope">,
	orgId?: string
) {
	if (!client) return;

	// Fast-path templates (optional, matching WS behavior)
	switch (message.type) {
		case "PING":
			client.send({ type: "PING", scope: "INDIVIDUAL" });
			return;
		case "DISCONNECTED":
			client.send({ type: "DISCONNECTED", scope: "INDIVIDUAL" });
			return;
		case "WAITING_ROOM":
			client.send({ type: "WAITING_ROOM", scope: "INDIVIDUAL" });
			return;
	}

	const ts = Date.now();

	// Fast-path for plain string data
	if (typeof message.data === "string") {
		const payload = {
			type: message.type,
			scope: "INDIVIDUAL",
			data: message.data,
			meta: { ts, orgId },
		};

		try {
			client.send(payload);
		} catch {
			client.close();
		}

		return;
	}

	// General path for object data
	const payload = {
		...message,
		scope: "INDIVIDUAL",
		meta: { ts, orgId, ...(message.meta || {}) },
	};

	try {
		client.send(payload);
	} catch {
		client.close();
	}
}

export function findSSEClientsByUserId(userId: string): SSEClient[] {
	const results: SSEClient[] = [];

	for (const client of clientsById.values()) {
		if (client.clientId === userId) {
			results.push(client);
		}
	}

	return results;
}

/**
 * Removes every SSE connection of `userId` from `orgId`'s non-public rooms — call after the user
 * loses access to the org (e.g. member removal) so they stop receiving its private events. A
 * connection subscribed only to that org is closed; a multi-org connection just leaves that org's
 * rooms and keeps its others. The org's `public` room is left alone, since anyone may join it.
 * Returns how many connections were affected.
 */
export function evictUserFromOrgRooms(userId: string, orgId: string): number {
	const prefix = `${orgId}:`;
	const publicKey = `${orgId}:public`;
	let affected = 0;

	for (const client of findSSEClientsByUserId(userId)) {
		const revoked = client.roomKeys.filter((key) => key.startsWith(prefix) && key !== publicKey);
		if (revoked.length === 0) continue;
		affected++;

		const remaining = client.roomKeys.filter((key) => !revoked.includes(key));
		if (remaining.length === 0) {
			// close() unsubscribes from every room and drops the client from clientsById.
			client.close();
			continue;
		}

		for (const key of revoked) {
			const room = sseRooms.get(key);
			if (!room) continue;
			room.delete(client);
			if (room.size === 0) sseRooms.delete(key);
		}
		client.roomKeys = remaining;
		if (revoked.includes(`${client.orgId}:${client.channel}`)) clearClientViewing(client);
	}

	return affected;
}
function getDeviceType(userAgent: string | undefined): string {
	if (!userAgent) return "unknown";
	const ua = userAgent.toLowerCase();
	const isMobile = ua.includes("iphone") || ua.includes("ipad") || ua.includes("android") || ua.includes("mobile");
	return isMobile ? "mobile" : "desktop";
}
async function authenticate(
	headers: Headers,
	channel: string,
	key?: string | null
): Promise<{
	userId: string | null;
	session: SessionValue | null;
	authenticated: boolean;
}> {
	let userId: string | null = null;

	// 1. system channel using API key
	if (channel === "system" && key) {
		const apiKeyResult = await safeGetApiKey(key);
		if (!apiKeyResult) {
			return {
				userId: null,
				session: null,
				authenticated: false,
			};
		}
		if (apiKeyResult.account.role !== "system") {
			return {
				userId: null,
				session: null,
				authenticated: false,
			};
		}
		userId = apiKeyResult.account.id;

		const authenticated = Boolean(userId);

		return {
			userId,
			session: null,
			authenticated,
		};
	}

	// 2. normal authentication via session
	const session = await safeGetSession(headers);

	const authenticated = Boolean(session?.session);

	return {
		userId,
		session,
		authenticated,
	};
}
sseRoute.get("/", async (c) => {
	const orgId = c.req.query("orgId");
	// Multi-org subscribe — one connection, many rooms at once. Used by the
	// cross-org board (/home), which needs live updates across every org the
	// user belongs to, not just one. Mutually exclusive with `orgId` — a caller
	// sends one or the other, never both. `channel` may then be a comma-separated
	// list (`tasks,releases`) to join several channels' rooms in every org over the
	// one connection; a single value behaves exactly as it always has.
	const orgIdsParam = c.req.query("orgIds");
	const requestedOrgIds = orgIdsParam
		? orgIdsParam
				.split(",")
				.map((value) => value.trim())
				.filter(Boolean)
		: [];
	let channel = c.req.query("channel");
	const ref = c.req.query("ref");
	const userAgent = c.req.raw.headers.get("user-agent");
	let device = getDeviceType(userAgent || "");
	if (userAgent?.startsWith("integration")) {
		device = `Sayr ${userAgent}`;
	}
	const id = crypto.randomUUID();
	const token = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? null;
	const { userId, session, authenticated } = await authenticate(c.req.raw.headers, channel || "", token);
	// Orgs the caller is actually a member of, out of the requested list —
	// populated only in the multi-org branch below. An org the user has lost
	// access to (or a stale id) is silently dropped rather than failing the
	// whole connection, since the whole point is aggregating many orgs and
	// one going stale shouldn't break live updates for the rest.
	let validOrgIds: string[] = [];
	// Channels joined in every valid org — just `[channel]` outside the multi-org branch's list form.
	let orgIdsChannels: string[] = [];
	// Set only when `orgId` passed the membership check below. The fallback room join further down
	// may use `orgId` for a non-public channel ONLY when this is true, so an unchecked `orgId` can
	// never land a connection in a private org room.
	let verifiedSingleOrg = false;
	if (requestedOrgIds.length > 0 && orgId) {
		// `orgIds` and `orgId` are mutually exclusive; accepting both would let one be checked and
		// the other used.
		return c.json({ error: "Specify either orgId or orgIds, not both" }, 400);
	}
	if (channel === "system" && userId && authenticated) {
		// no org required, no membership needed
	} else if (requestedOrgIds.length > 0) {
		const parsedChannels = parseOrgIdsChannels(channel);
		if (!parsedChannels.ok) {
			return c.json({ error: parsedChannels.error }, 400);
		}
		orgIdsChannels = parsedChannels.channels;
		// The primary channel is what `client.channel` (and the checks against it) sees.
		channel = parsedChannels.channels[0];
		const checks = await Promise.all(
			requestedOrgIds.map(async (checkOrgId) => ({
				id: checkOrgId,
				org: await safeGetOrganization(checkOrgId, session?.user.id || ""),
			}))
		);
		validOrgIds = checks.filter((check) => check.org).map((check) => check.id);
		if (validOrgIds.length === 0) {
			return c.json({ error: "Unauthorized or org does not exist" }, 403);
		}
	} else if (!channel || channel === "public") {
		// public channel allowed for everyone — unless the org turned its public page off,
		// in which case only its members may still listen.
		channel = "public";
		if (
			orgId &&
			!(await tracePublicOrgAccessCheck(orgId, "enablePublicPage")) &&
			!(await safeGetOrganization(orgId, session?.user.id || ""))
		) {
			return c.json({ error: "Organization not available" }, 403);
		}
	} else if (orgId) {
		// Non-public channel → must be a valid org and user member
		const org = await safeGetOrganization(orgId, session?.user.id || "");
		if (!org) {
			// block connection
			return c.json({ error: "Unauthorized or org does not exist" }, 403);
		}
		verifiedSingleOrg = true;
	} else {
		// no org provided for non-public channel → block

		return c.json({ error: "Organization required for this channel" }, 400);
	}
	if (channel === "public" && !orgId && authenticated) {
		channel = "user";
	}

	const stream = new ReadableStream({
		start(controller) {
			controller.enqueue(`retry: 2000\n\n`);

			const send = (msg: unknown) => {
				controller.enqueue(`data: ${JSON.stringify(msg)}\n\n`);
			};

			let heartbeat: NodeJS.Timeout;

			const close = () => {
				clearInterval(heartbeat);
				try {
					controller.close();
				} catch {}
				sseUnsubscribe(client);
			};

			const client: SSEClient = {
				id: id,
				orgId: orgId || "",
				channel,
				send,
				close,
				clientId: session?.user.id || userId || "",
				authenticated,
				connectedAt: Date.now(),
				ref: ref,
				device: device,
				roomKeys: [],
			};

			if (channel === "system" && userId && authenticated) {
				systemRoom.add(client);
			} else if (validOrgIds.length > 0) {
				// validOrgIds is membership-checked above (safeGetOrganization), so a non-member org's
				// room is never joined, whichever channels were asked for.
				client.roomKeys = buildOrgRoomKeys(validOrgIds, orgIdsChannels);
				for (const key of client.roomKeys) {
					if (!sseRooms.has(key)) sseRooms.set(key, new Set());
					sseRooms.get(key)!.add(client);
				}
			} else if (channel === "public" || (channel === "user" && !orgId) || verifiedSingleOrg) {
				// `public` (and its authenticated `user` variant) is open to everyone; any other
				// channel reaches here only after `orgId` passed the membership check above.
				const key = `${orgId || ""}:${channel}`;
				client.roomKeys = [key];
				if (!sseRooms.has(key)) sseRooms.set(key, new Set());
				sseRooms.get(key)!.add(client);
			} else {
				// Defensive: the checks above should make this unreachable. Never join an unverified room.
				close();
				return;
			}
			clientsById.set(id, client);

			// heartbeat ping
			heartbeat = setInterval(() => {
				try {
					controller.enqueue(": ping\n\n");
				} catch {
					close();
				}
			}, 25000);

			c.req.raw.signal.addEventListener("abort", () => close());

			const ts = Date.now();
			send({
				type: "CONNECTION_STATUS",
				data: {
					status: "connected",
					authenticated,
					clientId: id,
				},
				meta: { ts, orgId, channel },
			});
		},

		cancel() {},
	});

	return new Response(stream, {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache, no-transform",
			Connection: "keep-alive",
		},
	});
});

sseRoute.get("/connections", async (c) => {
	const session = await safeGetSession(c.req.raw.headers);

	if (!session?.session || !session?.user?.id) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	if (session.user.role !== "admin") {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const userTable = authSchema.user;

	const snapshot: Array<{
		sseClientId: string;
		clientId: string;
		orgId: string;
		channel: string;
		connectedAt: number;
		authenticated: boolean;
		account?: {
			name: string;
			image: string;
			role: string;
		};
		device: string;
		ref?: string;
	}> = [];

	const clientIds = [...new Set([...clientsById.values()].map((c) => c.clientId).filter(Boolean))];
	const usersById = new Map<string, { name: string; image: string; role: string }>();

	if (clientIds.length > 0) {
		const users = await db
			.select({
				id: userTable.id,
				name: userTable.name,
				image: userTable.image,
				role: userTable.role,
			})
			.from(userTable)
			.where(inArray(userTable.id, clientIds));

		for (const user of users) {
			usersById.set(user.id, {
				name: user.name || user.id,
				image: ensureCdnUrl(user.image || "") || "",
				role: user.role || "",
			});
		}
	}

	for (const client of clientsById.values()) {
		const account = client.clientId ? usersById.get(client.clientId) : undefined;
		snapshot.push({
			sseClientId: client.id,
			clientId: client.clientId,
			orgId: client.orgId,
			channel: client.channel,
			connectedAt: client.connectedAt,
			authenticated: client.authenticated,
			account,
			device: client.device,
			ref: client.ref,
		});
	}

	return c.json({ success: true, data: snapshot });
});
export default sseRoute;
