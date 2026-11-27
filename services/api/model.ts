// ConverseCommand invokes the selected generation model without streaming.
import {
  BedrockRuntimeClient,
  ConverseCommand,
} from "@aws-sdk/client-bedrock-runtime";
import type { Passage } from "./answer.js";
import { runtimeCredentials } from "../shared/runtime-credentials.js";
import { GROUNDING_PROMPT, buildUserMessage, interpretModelText } from "./generation.js";

// The credential helper assumes the scoped runtime role in app containers.
const client = new BedrockRuntimeClient({
  region: process.env.AWS_REGION ?? "us-east-1",
  ...runtimeCredentials(),
});

// This ID is already listed in the foundation module's allowed model IDs.
const modelId = process.env.GENERATION_MODEL_ID ?? "amazon.nova-micro-v1:0";

// Ask Bedrock to answer the question using only the authorized passage.
// Return null if the model says the passage cannot support an answer;
// otherwise, return its text. The API adds the citation separately.
export async function generateAnswer(
  question: string,
  passage: Passage
): Promise<string | null> {
  // Send exactly the authorized passage; no other tenant's index is in scope.
  const result = await client.send(
    new ConverseCommand({
      modelId,
      // Instruct the model to treat the source as data and decline unsupported claims.
      system: [
        {
          text: GROUNDING_PROMPT,
        },
      ],
      // The API, not the model, later attaches the trusted source reference.
      messages: [
        {
          role: "user",
          content: [
            {
              text: buildUserMessage(question, passage.text, passage.tenantId),
            },
          ],
        },
      ],
      // Bound answer length and make generation as deterministic as supported.
      inferenceConfig: { maxTokens: 300, temperature: 0 },
    })
  );

  // Converse can return several content blocks; retain only their text parts.
  const text = result.output?.message?.content
    ?.flatMap((part) => (part.text ? [part.text] : []))
    .join("\n")
    .trim();

  // Missing output is an error, distinct from an intentional abstention.
  if (!text) throw new Error("Bedrock returned no text");
  // A bare token is an abstention; a token mixed into an answer throws (API returns 502).
  return interpretModelText(text);
}
