/**
 * AI Visit Summary (MCP Contract)
 *
 * This file defines the *contract only* for the "AI Visit Summary" use case:
 * - input shape (what the tool needs to run)
 * - output shape (what the tool returns)
 * - metadata (human/system-readable details about semantics and constraints)
 *
 * IMPORTANT:
 * - No data fetching here.
 * - No external API calls here.
 * - No model/provider (OpenAI, etc.) logic here.
 */

/**
 * The MCP contexts (data domains) required to generate the summary.
 *
 * These names are intentionally string literals so the rest of the repo can:
 * - map them to actual MCP resources later
 * - validate at runtime which contexts are available
 */
export const AI_VISIT_SUMMARY_REQUIRED_CONTEXTS = [
  "IndustryProfile",
  "VisitExecution",
  "ChecklistLibrary",
] as const;

export type AiVisitSummaryRequiredContext =
  (typeof AI_VISIT_SUMMARY_REQUIRED_CONTEXTS)[number];

export type AiVisitSummaryAudienceRole = "manager" | "admin";

export type AiVisitSummaryTone = "neutral" | "formal" | "supportive";

/**
 * Input for the use case.
 */
export interface AiVisitSummaryInput {
  /**
   * Serenity Service/Visit identifier. Used to locate the visit execution record,
   * related checklists, and supporting context.
   */
  serviceId: string;

  /**
   * The intended reader for the summary. Used to tune phrasing and level of detail.
   */
  audienceRole: AiVisitSummaryAudienceRole;

  /**
   * The desired tone of the written summary.
   */
  tone: AiVisitSummaryTone;
}

/**
 * Output for the use case.
 *
 * Notes:
 * - "keyFindings" should be short bullets (manager-friendly).
 * - "risksOrConcerns" and "recommendedActions" may be empty when none are appropriate.
 * - "confidenceNote" must clearly indicate the content is AI-generated and may be incomplete.
 */
export interface AiVisitSummaryOutput {
  /**
   * A short, manager-friendly headline for the visit.
   * Example: "Routine morning support completed; minor mobility concern noted"
   */
  headline: string;

  /**
   * A concise narrative overview in aged care terminology, readable by managers/admins
   * without access to raw checklist items.
   */
  overview: string;

  /**
   * Key factual findings (descriptive). Keep bullets short and actionable.
   */
  keyFindings: string[];

  /**
   * Potential risks/concerns observed or implied by the documented visit details.
   * Must avoid legal/regulatory claims and must not certify compliance.
   */
  risksOrConcerns: string[];

  /**
   * Suggested follow-ups for the care team/management based on the documented visit.
   * May be empty.
   */
  recommendedActions: string[];

  /**
   * A plain-language note explaining this summary is AI-generated from available documentation,
   * is descriptive, and should not be treated as a compliance or regulatory determination.
   */
  confidenceNote: string;
}

/**
 * Metadata describing this use case contract and its semantics.
 *
 * Downstream code can use this to:
 * - advertise capabilities
 * - drive validation and safety rails
 * - attach consistent disclaimers
 */
export const AI_VISIT_SUMMARY_USE_CASE = {
  /**
   * Stable identifier (folder name).
   */
  id: "aiVisitSummary",

  /**
   * Human-readable name.
   */
  name: "AI Visit Summary",

  /**
   * What this capability produces.
   */
  description:
    "Generates a manager-friendly, aged-care-appropriate summary of a care visit from available visit documentation.",

  /**
   * What data domains must be present (as MCP contexts) to generate the summary.
   */
  requiredContexts: AI_VISIT_SUMMARY_REQUIRED_CONTEXTS,

  /**
   * Safety/semantic rules that implementations MUST follow.
   *
   * These are contract-level constraints, not prompts.
   */
  rules: {
    /**
     * The summary is descriptive and informational, not a certification.
     */
    descriptiveNotCertifying: true,

    /**
     * Use aged care terminology; keep language suitable for an Aged Care environment.
     */
    useAgedCareTerminology: true,

    /**
     * Avoid legal or regulatory claims (e.g., do not assert compliance / non-compliance).
     */
    avoidLegalOrRegulatoryClaims: true,

    /**
     * Assume the reader does not have access to raw checklist data; summarize accordingly.
     */
    assumeNoRawChecklistVisibility: true,
  },
} as const;

