// Gemini is called only from the server: the key lives in a Render env var and
// never reaches the browser bundle.
import { ENV } from "./env";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

type Part = { text: string };

async function generate(prompt: string, systemHint?: string): Promise<string> {
  const key = ENV.geminiKey;
  if (!key) throw new Error("GEMINI_API_KEY is not configured on the server.");
  const body: Record<string, unknown> = {
    contents: [{ parts: [{ text: prompt } satisfies Part] }],
    generationConfig: { temperature: 0.6, maxOutputTokens: 700 },
  };
  if (systemHint) body.systemInstruction = { parts: [{ text: systemHint }] };
  const response = await fetch(`${ENDPOINT}/${ENV.geminiModel}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    error?: { message?: string };
  };
  if (!response.ok || payload.error) {
    throw new Error(payload.error?.message ?? `Gemini returned ${response.status}`);
  }
  const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini returned an empty answer.");
  return text;
}

const TONE = `You write for an Egyptian online shop's customer service on WhatsApp.
Reply in the customer's language (Egyptian Arabic by default), warm and brief,
one to three short lines, no emoji spam, never invent a price, a stock level or a
delivery date that is not in the facts you were given.`;

export async function draftReply(input: { message: string; catalog?: string[]; shop: string }) {
  const catalog = (input.catalog ?? []).slice(0, 40).join(", ");
  const prompt = `Shop: ${input.shop}
Known products: ${catalog || "not provided"}
Customer message: """${input.message}"""
Write the reply the shop should send. If the message asks about something you cannot confirm, say you will check and come back.`;
  return generate(prompt, TONE);
}

export async function summariseThread(input: { messages: string[]; shop: string }) {
  const joined = input.messages.slice(-40).map((line, index) => `${index + 1}. ${line}`).join("\n");
  const prompt = `Shop: ${input.shop}
Conversation so far:
${joined}

Summarise for the shop owner in at most five short lines: what the customer wants, what was agreed, what is still open, and the next action.`;
  return generate(prompt, "You summarise customer conversations for a busy shop owner. Be factual and brief.");
}

export async function readIntent(input: { message: string; catalog?: string[]; shop: string }) {
  const catalog = (input.catalog ?? []).slice(0, 40).join(", ");
  const prompt = `Shop: ${input.shop}
Known products: ${catalog || "not provided"}
Customer message: """${input.message}"""

Answer with JSON only, no prose:
{"intent":"order|question|complaint|other","items":["product and variant mentioned"],"phone":null,"amount":null,"needsHuman":true|false,"why":"one short line"}`;
  const raw = await generate(prompt, "You read customer messages for a shop and return strict JSON.");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Gemini did not return JSON.");
  return JSON.parse(raw.slice(start, end + 1)) as {
    intent: string;
    items: string[];
    phone: string | null;
    amount: number | null;
    needsHuman: boolean;
    why: string;
  };
}
