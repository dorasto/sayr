import {
    Pagination,
    ApiSuccess,
    Release,
    ReleaseDetail,
} from "../../../types";
import {
    ApiResult,
    request,
    type RequestOptions,
} from "../../../client";
import {
    type ReleaseListParams,
    buildReleaseListParams,
} from "../../../shared";

/**
 * `GET /v1/organization/:slug/releases` nests both the releases and the pagination in `data`. A bare array with a
 * top-level `pagination` (the tasks list's shape) is accepted too, so the SDK keeps working if the endpoint is
 * aligned with the other list endpoints.
 */
type ReleasesListResponse = ApiSuccess<
    { releases: Release[]; pagination: Pagination } | Release[]
> & { pagination?: Pagination };

/** The `message` of a thrown `Error` or `ApiError`, else `fallback`. */
function errorMessage(err: unknown, fallback: string): string {
    return err && typeof err === "object" && "message" in err && typeof err.message === "string"
        ? err.message
        : fallback;
}

/**
 * Organization releases.
 */
export default {
    /**
     * Lists public releases for an organization.
     *
     * Without `order`, releases come in the API's default order for the status filter (upcoming by target date;
     * newest first for `status: "released"`). Pass `order: "desc"` to sort by release date, newest first.
     *
     * @example
     * // Changelog: everything except archived releases, newest first
     * await Sayr.org.release.list("acme", {
     *     status: ["planned", "in-progress", "released"],
     *     order: "desc",
     *     limit: 50,
     * });
     *
     * @since v1.0.0
     */
    async list(
        slug: string,
        params?: ReleaseListParams,
        opts?: RequestOptions,
    ): Promise<
        ApiResult<{
            items: Release[];
            pagination: Pagination;
        }>
    > {
        try {
            const q = buildReleaseListParams(params);

            const r = await request<ReleasesListResponse>(
                `/v1/organization/${slug}/releases?${q}`,
                opts,
            );

            const page = Array.isArray(r.data)
                ? { items: r.data, pagination: r.pagination }
                : { items: r.data.releases, pagination: r.data.pagination };
            if (!page.pagination) {
                throw new Error("Malformed releases response: missing pagination");
            }

            return {
                success: true,
                data: { items: page.items, pagination: page.pagination },
                error: null,
            };
        } catch (err) {
            return {
                success: false,
                data: null,
                error: errorMessage(err, "Failed to fetch releases"),
            };
        }
    },

    /**
     * Fetches a single public release by slug, with its linked pull requests and its public tasks.
     *
     * @since v1.0.0
     */
    async get(
        slug: string,
        releaseSlug: string,
        opts?: RequestOptions,
    ): Promise<ApiResult<ReleaseDetail>> {
        try {
            const r = await request<ApiSuccess<ReleaseDetail>>(
                `/v1/organization/${slug}/releases/${encodeURIComponent(releaseSlug)}`,
                opts,
            );

            return {
                success: true,
                data: r.data,
                error: null,
            };
        } catch (err) {
            return {
                success: false,
                data: null,
                error: errorMessage(err, "Failed to fetch release"),
            };
        }
    },
};
