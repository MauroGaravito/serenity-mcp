/**
 * LOCAL-ONLY MANUAL TEST RUNNER (NOT PRODUCTION CODE)
 *
 * Generates an AI Visit Summary using OpenAI Chat Completions for a hardcoded serviceId.
 *
 * Constraints:
 * - Does NOT write to DB.
 * - Does NOT modify any existing files.
 * - Prints ONLY the raw model response to stdout.
 */

import { buildAiVisitSummaryContext } from "./buildContext";
import { AI_VISIT_SUMMARY_PROMPT } from "./prompt";

// TODO: replace with a real Service/Visit ID from your local Serenity backend.
const SERVICE_ID = "6986a8b9c67268f7b459019c";

const MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const TEMPERATURE = 0.1;
const MAX_TOKENS = 600;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

async function main() {
  // Keep secrets out of source control. Provide via env var instead:
  // PowerShell: $env:OPENAI_API_KEY="..."
  const apiKey = requireEnv("OPENAI_API_KEY");

  // Backend auth (required for GET /api/services/:id).
  // PowerShell: $env:SERENITY_AUTH_TOKEN="..."
  requireEnv("SERENITY_AUTH_TOKEN");

  const context = await buildAiVisitSummaryContext({ serviceId: SERVICE_ID });
  const prompt = AI_VISIT_SUMMARY_PROMPT.replace(
    "{{AI_VISIT_SUMMARY_CONTEXT}}",
    JSON.stringify(context, null, 2),
  );

  // Use the HTTP API directly to avoid requiring the `openai` npm package.
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: TEMPERATURE,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: "system", content: prompt },
        { role: "user", content: "Generate the JSON now." },
      ],
    }),
  });

  if (!res.ok) {
    // Keep stdout clean (only model output). Errors go to stderr.
    const text = await res.text().catch(() => "");
    throw new Error(`OpenAI request failed: ${res.status} ${res.statusText}${text ? ` - ${text}` : ""}`);
  }

  const completion = (await res.json()) as any;
  const content = completion?.choices?.[0]?.message?.content ?? "";
  process.stdout.write(content);
}

main().catch((err) => {
  // Keep stdout clean (only model output); errors go to stderr.
  console.error(err?.message || err);
  process.exitCode = 1;
});
