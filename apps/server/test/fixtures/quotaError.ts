const FREE_REQUESTS = "generativelanguage.googleapis.com/generate_content_free_tier_requests";
const FREE_TOKENS = "generativelanguage.googleapis.com/generate_content_free_tier_input_token_count";

export const DAILY_REQUESTS = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";
export const MINUTE_REQUESTS = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier";
export const MINUTE_TOKENS = "GenerateContentInputTokensPerModelPerMinute-FreeTier";

/**
 * The body of a 429 as Google sends it, with a shortened message. Recorded from
 * https://discuss.ai.google.dev/t/facing-gemini-rate-limit-issue-from-1-day/106462
 * The delay is no sign of a daily limit: here it is seconds, but it may also be hours.
 */
export function quotaErrorBody(quotaIds: string[]): string {
  return JSON.stringify({
    error: {
      code: 429,
      message: "You exceeded your current quota, please check your plan and billing details.",
      status: "RESOURCE_EXHAUSTED",
      details: [
        {
          "@type": "type.googleapis.com/google.rpc.QuotaFailure",
          violations: quotaIds.map((quotaId) => ({
            quotaMetric: quotaId === MINUTE_TOKENS ? FREE_TOKENS : FREE_REQUESTS,
            quotaId,
            quotaDimensions: { location: "global", model: "gemini-2.5-flash-preview-image" },
          })),
        },
        {
          "@type": "type.googleapis.com/google.rpc.Help",
          links: [
            {
              description: "Learn more about Gemini API quotas",
              url: "https://ai.google.dev/gemini-api/docs/rate-limits",
            },
          ],
        },
        { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "16s" },
      ],
    },
  });
}
