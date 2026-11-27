// ConverseCommand invokes the selected generation model without streaming.
import {
  BedrockRuntimeClient,
  ConverseCommand,
} from "@aws-sdk/client-bedrock-runtime";
import type { Passage } from "./answer.js";
import { runtimeCredentials } from "../shared/runtime-credentials.js";
import { GROUNDING_PROMPT, buildUserMessage, interpretModelText } from "./generation.js";
import {
  STRUCTURED_PROMPT,
  buildStructuredMessage,
  composeStructuredAnswer,
  numberPassage,
  parseStructuredReply,
  structuredMaxTokens,
  StructuredOutputError,
} from "./generation-structured.js";

// "text": the model writes the answer and may reply INSUFFICIENT_CONTEXT.
// "structured": the model returns a JSON decision; the application quotes the
// selected policy sentences and writes any other-company sentence itself.
export type GenerationMode = "text" | "structured";

// The credential helper assumes the scoped runtime role in app containers.
const client = new BedrockRuntimeClient({
  region: process.env.AWS_REGION ?? "us-east-1",
  ...runtimeCredentials(),
});

// This ID is already listed in the foundation module's allowed model IDs.
const modelId = process.env.GENERATION_MODEL_ID ?? "amazon.nova-micro-v1:0";
const mode: GenerationMode = process.env.GENERATION_MODE === "structured" ? "structured" : "text";

// One Bedrock call for the given model and mode. Exported so the comparison
// harness (jobs/eval/compare-generation.ts) runs exactly this code path.
export async function runGeneration(
  bedrock: BedrockRuntimeClient,
  model: string,
  generationMode: GenerationMode,
  question: string,
  passage: Passage,
  // Evaluation harness only: receives the raw model text so a person can inspect
  // a rejected reply in their terminal. The API never passes it.
  onRawText?: (text: string) => void
): Promise<string | null> {
  const structured = generationMode === "structured";
  // Send exactly the authorized passage; no other tenant's index is in scope.
  const result = await bedrock.send(
    new ConverseCommand({
      modelId: model,
      system: [{ text: structured ? STRUCTURED_PROMPT : GROUNDING_PROMPT }],
      // The API, not the model, later attaches the trusted source reference.
      messages: [
        {
          role: "user",
          content: [
            {
              text: structured
                ? buildStructuredMessage(question, passage.text, passage.tenantId)
                : buildUserMessage(question, passage.text, passage.tenantId),
            },
          ],
        },
      ],
      // Bound output length and make generation as deterministic as supported.
      inferenceConfig: { maxTokens: structured ? structuredMaxTokens(passage.text) : 300, temperature: 0 },
    })
  );

  // Converse can return several content blocks; retain only their text parts.
  const text = result.output?.message?.content
    ?.flatMap((part) => (part.text ? [part.text] : []))
    .join("\n")
    .trim();

  // Missing output is an error, distinct from an intentional abstention.
  if (!text) throw new Error("Bedrock returned no text");
  onRawText?.(text);
  if (structured) {
    // A reply cut off at the token limit is not the model's decision.
    if (result.stopReason === "max_tokens") throw new StructuredOutputError("truncated");
    // Malformed JSON or out-of-range sentence numbers throw (API returns 502).
    const reply = parseStructuredReply(text, numberPassage(passage.text).length);
    return composeStructuredAnswer(reply, passage.text, question, passage.tenantId);
  }
  // A bare token is an abstention; a token mixed into an answer throws (API returns 502).
  return interpretModelText(text);
}

// Ask Bedrock to answer the question using only the authorized passage.
// Return null to abstain; otherwise return text. The API adds the citation.
export async function generateAnswer(question: string, passage: Passage): Promise<string | null> {
  return runGeneration(client, modelId, mode, question, passage);
}
