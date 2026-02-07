/**
 * AI Visit Summary - Context Assembler
 *
 * Builds the exact MCP context payload that will later be passed to an AI model.
 *
 * Constraints (intentional):
 * - No OpenAI/LLM calls.
 * - No prompt logic.
 * - No exposing raw backend responses; we aggressively minimize/sanitize.
 * - Only calls the whitelisted backend endpoints.
 */

type BuildAiVisitSummaryContextArgs = {
  serviceId: string
}

type IndustryProfileContext = {
  /**
   * Included so the summarizer can use consistent Aged Care terminology.
   * Excludes any internal config not needed for wording.
   */
  terminology: Record<string, string>

  /**
   * Included so roles can be referenced in plain language (no emails/IDs).
   */
  roleLabels: Record<string, string>

  /**
   * Included so the summary can label entities correctly (client/site/etc.).
   */
  entityLabels: Record<string, string>

  /**
   * Included to interpret the serviceType codes in a user-friendly way.
   */
  serviceTypes: string[]

  /**
   * Included to interpret the areaType codes in a user-friendly way.
   */
  areaTypes: string[]
}

type VisitExecutionContext = {
  /**
   * Included because the use case is keyed by serviceId.
   * This is the only required raw identifier in this context object.
   */
  serviceId: string

  /**
   * Included to help the summary describe the kind of care visit.
   */
  serviceType: string | null

  /**
   * Included for narrative context ("on <date> ...").
   * Minimized to a date-only string to avoid unnecessary timestamps.
   */
  date: string | null

  /**
   * Included so the summary can describe progress state descriptively.
   * NOTE: This must NOT be used to assert compliance.
   */
  serviceStatus: string | null

  /**
   * Included to contextualize terminology and checklist applicability.
   */
  areaType: string | null

  summaryStats: {
    /**
     * Included to provide high-level completeness/quality signals without raw item dumps.
     */
    totalItems: number
    passed: number
    failed: number
  }

  /**
   * Included because free-text notes often contain the key narrative for a visit.
   * Excludes signatures, emails, and any binary attachments.
   */
  notes: string[]

  /**
   * Included as a scalar count only.
   * Excludes actual images/signatures to comply with minimization and privacy.
   */
  imagesCount: number

  participants: {
    /**
     * Included as a display name only (no email, no internal IDs).
     */
    primary: string | null

    /**
     * Included as display names only (no email, no internal IDs).
     */
    additional: string[]
  }
}

type ChecklistLibraryContext = {
  /**
   * Included because we need to explain checklist results in plain language.
   * This is the only other raw Mongo ID we keep (strictly necessary to fetch the checklist).
   */
  checklistId: string | null

  /**
   * Included so the summary can refer to the checklist by name.
   */
  name: string | null

  /**
   * Included for consistency with visitExecution.
   */
  serviceType: string | null

  /**
   * Included for consistency with visitExecution.
   */
  areaType: string | null

  items: Array<{
    /**
     * Included to match responses to checklist items without needing raw DB IDs.
     */
    key: string

    /**
     * Included so the summary can cite activities in human-readable form.
     */
    label: string

    /**
     * Included to group findings (e.g., "Personal Care", "Medication").
     */
    group: string | null

    /**
     * Included because some checklists distinguish "activity" from label.
     */
    activity: string | null

    /**
     * Included as the normalized result only (e.g., Pass/Fail/Not recorded).
     * Excludes any raw answer payload, photos, or signatures.
     */
    response: string | null
  }>
}

export type AiVisitSummaryMcpContext = {
  industryProfile: IndustryProfileContext
  visitExecution: VisitExecutionContext
  checklistLibrary: ChecklistLibraryContext
}

const BASE_URL = 'http://localhost:5000'

function ensureFetch(): (input: string, init?: any) => Promise<any> {
  const fetchFn = (globalThis as any).fetch
  if (typeof fetchFn !== 'function') {
    // We avoid adding deps; callers can provide a runtime with global fetch (Node 18+).
    throw new Error('Global fetch is not available in this runtime.')
  }
  return fetchFn
}

async function getJson<T>(path: string): Promise<T> {
  const fetchFn = ensureFetch()
  const token =
    // Preferred name for this repo.
    (typeof process !== 'undefined' && process.env && (process.env.SERENITY_AUTH_TOKEN || process.env.SERENITY_JWT)) || ''
  const authHeader = token ? { Authorization: `Bearer ${token}` } : {}
  const res = await fetchFn(`${BASE_URL}${path}`, {
    method: 'GET',
    headers: { Accept: 'application/json', ...authHeader },
  })

  if (!res.ok) {
    // Intentionally do NOT include response body here; it may contain sensitive fields.
    const hint =
      res.status === 401 || res.status === 403
        ? ' (auth required: set SERENITY_AUTH_TOKEN)'
        : ''
    throw new Error(`Backend request failed: GET ${path} -> ${res.status}${hint}`)
  }

  return (await res.json()) as T
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function toDateOnly(value: unknown): string | null {
  // Minimization: keep only YYYY-MM-DD for summarization.
  const raw = asString(value)
  if (!raw) return null
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function normalizePassFail(value: unknown): string | null {
  // Backend stores "Pass"/"Fail" in some places; other flows may store booleans or lowercase strings.
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value ? 'Pass' : 'Fail'
  if (typeof value === 'number') return value === 1 ? 'Pass' : value === 0 ? 'Fail' : null
  if (typeof value !== 'string') return null

  const v = value.trim().toLowerCase()
  if (!v) return null
  if (v === 'pass' || v === 'passed' || v === 'ok' || v === 'yes') return 'Pass'
  if (v === 'fail' || v === 'failed' || v === 'no') return 'Fail'

  // If the backend stores other discrete responses, keep the string but minimize it.
  // This avoids leaking structured payloads while still giving the summarizer a hint.
  return value.trim().slice(0, 120)
}

function extractNotes(service: any): string[] {
  // We only keep plain-text notes. Intentionally excluded:
  // - emails (privacy)
  // - signatures (biometric)
  // - images / binary attachments
  const candidates: unknown[] = []

  // Common fields seen in service apps.
  candidates.push(service?.notes)
  candidates.push(service?.note)
  candidates.push(service?.comments)
  candidates.push(service?.reviewComment)

  const notes: string[] = []
  for (const c of candidates) {
    if (Array.isArray(c)) {
      for (const entry of c) {
        const s = asString(entry)
        if (s) notes.push(s)
      }
      continue
    }
    const s = asString(c)
    if (s) notes.push(s)
  }

  // Very small hygiene: strip obvious emails if they appear inside notes.
  // (We do not attempt full PII scrubbing; we just prevent accidental obvious leaks.)
  return notes.map((n) => n.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]'))
}

function extractParticipants(service: any): { primary: string | null; additional: string[] } {
  // We keep display names only. Intentionally excluded:
  // - user IDs
  // - emails
  // - phone numbers
  const primary =
    asString(service?.user?.name)
    || asString(service?.user?.fullName)
    || asString(service?.engineer?.name)
    || asString(service?.createdBy?.name)
    || null

  const additionalEngineers = Array.isArray(service?.additionalEngineers) ? service.additionalEngineers : []
  const additional = additionalEngineers
    .map((u: any) => asString(u?.name) || asString(u?.fullName))
    .filter((v: string | null): v is string => Boolean(v))

  return { primary, additional }
}

function safeStringRecord(value: any): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(value)) {
    const key = asString(k)
    const val = asString(v)
    if (!key || !val) continue
    out[key] = val
  }
  return out
}

function safeStringArray(value: any): string[] {
  if (!Array.isArray(value)) return []
  return value.map(asString).filter((v: string | null): v is string => Boolean(v))
}

function extractIndustryProfile(profile: any): IndustryProfileContext {
  // We include only terminology/labels/options used for writing the summary.
  // Intentionally excluded: any internal config, IDs, permissions, or other metadata.
  return {
    terminology: safeStringRecord(profile?.terminology),
    roleLabels: safeStringRecord(profile?.roleLabels),
    entityLabels: safeStringRecord(profile?.entityLabels),
    serviceTypes: safeStringArray(profile?.serviceTypes),
    areaTypes: safeStringArray(profile?.areaTypes),
  }
}

function extractChecklistId(service: any): string | null {
  // service.checklist is populated by the backend and may be either:
  // - an ObjectId string
  // - a populated document with _id
  const raw = service?.checklist
  return asString(raw) || asString(raw?._id) || null
}

function extractServiceType(service: any): string | null {
  return asString(service?.serviceType) || asString(service?.type) || null
}

function extractAreaType(service: any): string | null {
  // Service may store areaType directly, or it can be inferred from system.
  return (
    asString(service?.areaType)
    || asString(service?.system?.areaType)
    || asString(service?.system?.type)
    || null
  )
}

function extractServiceStatus(service: any): string | null {
  return asString(service?.serviceStatus) || asString(service?.status) || null
}

function countImages(service: any): number {
  // We only keep the count. Excludes actual image payloads/signatures.
  const images = service?.images
  if (Array.isArray(images)) return images.length
  return 0
}

function extractResponseMap(service: any): Record<string, unknown> {
  // The backend sometimes stores responses as a map (e.g., for PM services).
  // We keep it only in-memory to compute stats / annotate checklist items,
  // but we do NOT expose it in the returned context.
  const responses = service?.responses
  if (!responses || typeof responses !== 'object' || Array.isArray(responses)) return {}
  return responses as Record<string, unknown>
}

function computeSummaryStats(checklistItems: Array<{ key: string }> | null, responseMap: Record<string, unknown>) {
  // Stats are derived without exposing raw response payloads.
  const keys = checklistItems ? checklistItems.map((it) => it.key) : Object.keys(responseMap)
  const totalItems = keys.length

  let passed = 0
  let failed = 0
  for (const key of keys) {
    const normalized = normalizePassFail(responseMap[key])
    if (normalized === 'Pass') passed += 1
    else if (normalized === 'Fail') failed += 1
  }

  return { totalItems, passed, failed }
}

/**
 * Builds the sanitized MCP context for "AI Visit Summary".
 *
 * Only allowed backend calls:
 * - GET /api/services/:id
 * - GET /api/industry-profile (optional)
 * - GET /api/checklists/:id (only if needed)
 */
export async function buildAiVisitSummaryContext(
  args: BuildAiVisitSummaryContextArgs,
): Promise<AiVisitSummaryMcpContext> {
  const { serviceId } = args

  // 1) Fetch the visit/service execution record (primary source of truth).
  const service = await getJson<any>(`/api/services/${encodeURIComponent(serviceId)}`)

  // 2) Fetch terminology/labels (optional). If it fails, we still return empty maps/arrays.
  let industryProfile: IndustryProfileContext = {
    terminology: {},
    roleLabels: {},
    entityLabels: {},
    serviceTypes: [],
    areaTypes: [],
  }
  try {
    const profile = await getJson<any>('/api/industry-profile')
    industryProfile = extractIndustryProfile(profile)
  } catch {
    // Intentionally ignore: context can be built without this endpoint.
  }

  const checklistId = extractChecklistId(service)
  const responseMap = extractResponseMap(service)

  // 3) Fetch checklist library only when we have a checklistId.
  // This is required to translate response keys into human-readable items (labels/groups/activities).
  let checklistDoc: any = null
  if (checklistId) {
    checklistDoc = await getJson<any>(`/api/checklists/${encodeURIComponent(checklistId)}`)
  }

  const checklistItems: Array<{ key: string; label: string; group: string | null; activity: string | null }> = Array.isArray(checklistDoc?.items)
    ? checklistDoc.items
        .map((it: any) => ({
          key: asString(it?.key) || '',
          label: asString(it?.label) || '',
          group: asString(it?.group) || asString(it?.category) || null,
          activity: asString(it?.activity) || null,
        }))
        .filter((it) => it.key && it.label)
    : []

  const summaryStats = computeSummaryStats(checklistItems.length ? checklistItems : null, responseMap)

  return {
    industryProfile,
    visitExecution: {
      serviceId: asString(service?._id) || serviceId,
      serviceType: extractServiceType(service),
      date: toDateOnly(service?.date),
      serviceStatus: extractServiceStatus(service),
      areaType: extractAreaType(service),
      summaryStats,
      notes: extractNotes(service),
      imagesCount: countImages(service),
      participants: extractParticipants(service),
    },
    checklistLibrary: {
      checklistId,
      name: asString(checklistDoc?.name) || asString(service?.checklist?.name) || null,
      serviceType: asString(checklistDoc?.serviceType) || extractServiceType(service),
      areaType: asString(checklistDoc?.areaType) || extractAreaType(service),
      items: checklistItems.map((it) => ({
        key: it.key,
        label: it.label,
        group: it.group,
        activity: it.activity,
        response: normalizePassFail(responseMap[it.key]),
      })),
    },
  }
}
