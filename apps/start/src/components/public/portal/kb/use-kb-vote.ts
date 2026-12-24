import { headlessToast } from "@repo/ui/components/headless-toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getKbReaderVote, type KbReaderVote, sendKbReaderVote } from "@/lib/fetches/kbFeedback";

export const kbReaderVoteKey = (orgId: string, articleId: string) => ["public-kb-vote", orgId, articleId] as const;

interface VoteInput {
	direction: KbReaderVote["direction"] | null;
	message?: string;
}

/**
 * The reader's vote on a public article ("Was this helpful?", SAY-128). `vote` is optimistic and rolls back with a
 * toast when the server refuses it. Works signed out: the server identifies the reader like task votes.
 */
export function useKbVote(orgId: string, articleId: string) {
	const queryClient = useQueryClient();
	const key = kbReaderVoteKey(orgId, articleId);

	const { data: current = null, isPending: loading } = useQuery({
		queryKey: key,
		queryFn: () => getKbReaderVote(orgId, articleId),
		enabled: !!orgId && !!articleId,
		staleTime: 60_000,
	});

	const mutation = useMutation({
		mutationFn: ({ direction, message }: VoteInput) => sendKbReaderVote(orgId, articleId, direction, message),
		onMutate: async ({ direction, message }: VoteInput) => {
			await queryClient.cancelQueries({ queryKey: key });
			const previous = queryClient.getQueryData<KbReaderVote | null>(key) ?? null;
			const optimistic: KbReaderVote | null = direction ? { direction, message: message?.trim() || null } : null;
			queryClient.setQueryData(key, () => optimistic);
			return { previous };
		},
		onError: (error, _input, context) => {
			queryClient.setQueryData(key, context?.previous ?? null);
			headlessToast.error({ title: "Couldn't save your vote", description: error.message });
		},
		onSuccess: (data) => queryClient.setQueryData(key, data),
	});

	return {
		current,
		loading,
		pending: mutation.isPending,
		vote: (input: VoteInput) => mutation.mutateAsync(input).catch(() => null),
	};
}
