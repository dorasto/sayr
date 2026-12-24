export type ServerEventBaseMessage = {
	type:
		| "CONNECTION_STATUS"
		| "SERVER_MESSAGE"
		| "ERROR"
		| "PING"
		| "PONG"
		| "MESSAGE"
		| "SUBSCRIBED"
		| "SUBSCRIBE"
		| "UNSUBSCRIBE"
		| "USER_UNSUBSCRIBED"
		| "USER_SUBSCRIBED"
		| "UPDATE_ORG"
		| "CREATE_PROJECT"
		| "CREATE_TASK"
		| "UPDATE_TASK"
		| "UPDATE_LABELS"
		| "FIREHOSE"
		| "CONNECTIONS_SNAPSHOT"
		| "WAITING_ROOM"
		| "DISCONNECTED"
		| "UPDATE_VIEWS"
		| "UPDATE_CATEGORIES"
		| "UPDATE_ISSUE_TEMPLATES"
		| "UPDATE_RELEASES"
		| "DELETE_RELEASE"
		| "UPDATE_KB_COLLECTIONS"
		| "UPDATE_KB_ARTICLES"
		| "DELETE_KB_ARTICLE"
		| "UPDATE_KB_TAGS"
		| "UPDATE_KB_DRAFT"
		| "UPDATE_KB_FEEDBACK"
		| "UPDATE_KB_PUBLIC_ARTICLE"
		| "UPDATE_KB_PUBLIC_INDEX"
		| "UPDATE_PRESENCE"
		| "UPDATE_RELEASE_STATUS_UPDATES"
		| "UPDATE_RELEASE_COMMENTS"
		| "MEMBER_ACTIONS"
		| "NEW_NOTIFICATION"
		| "NOTIFICATION_READ";
	// biome-ignore lint/suspicious/noExplicitAny: <any>
	data?: any;
	orgId?: string;
	channel?: string;
	scope: "INDIVIDUAL" | "CHANNEL" | "PUBLIC";
	meta?: {
		ts: number;
		channel?: string;
		orgId?: string;
		[key: string]: string | number | undefined | null;
	};
};
