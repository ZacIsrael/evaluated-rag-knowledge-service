// Test how model text becomes an answer, an abstention, or an error, without Bedrock.
// These tests cover deterministic output handling only. Whether Nova follows the
// prompt is shown by repeated live smoke runs and human review of the answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ABSTAIN_TOKEN,
  GROUNDING_PROMPT,
  MixedAbstentionError,
  failureCategory,
  interpretModelText,
} from "./generation.js";

// The model's decline signal is an abstention, with trivial formatting tolerated.
test("a reply that is only the abstention token is an abstention", () => {
  assert.equal(interpretModelText(ABSTAIN_TOKEN), null);
  assert.equal(interpretModelText(`  ${ABSTAIN_TOKEN}.\n`), null);
  assert.equal(interpretModelText(`"${ABSTAIN_TOKEN}"`), null);
});

// Regression: on Nov 25, two live Voltframe runs returned an answer followed by
// "Regarding any other company's policy, INSUFFICIENT_CONTEXT." The old check
// compared only the whole reply, so that text, token included, would have been
// returned with a citation. Mixed output now fails closed.
test("an answer that embeds the abstention token fails closed", () => {
  const reply = [
    "Dissatisfaction with the material is a preference. Ordinary sales are final, so you cannot return the shirts.",
    "",
    `Regarding any other company's policy, ${ABSTAIN_TOKEN}.`,
  ].join("\n");
  assert.throws(() => interpretModelText(reply), MixedAbstentionError);
});

// Stripping the token sentence here would delete the required statement about the
// other company and still return an answer with a citation. It must fail instead.
test("a token standing in for a required qualification is not silently removed", () => {
  const reply = `Driftwood accepts returns at any time. VOLTFRAME: ${ABSTAIN_TOKEN}.`;
  assert.throws(() => interpretModelText(reply), MixedAbstentionError);
});

// Ordinary answers, including a refusal, pass through unchanged.
test("an answer without the token is unchanged", () => {
  const reply = "Ordinary sales are final, so a return for preference is not allowed.\n\nThe 48-hour exception covers only damaged or wrong items.";
  assert.equal(interpretModelText(reply), reply);
});

// Guards against accidental deletion of the prompt rules these fixes depend on.
// It does not show that Nova follows them: only repeated live runs and human
// review of the Voltframe and Driftwood answers can show that.
test("grounding prompt still contains the refusal, scoping, and abstention rules", () => {
  assert.match(GROUNDING_PROMPT, /Apply it only to purchases from that company/);
  assert.match(GROUNDING_PROMPT, /That is a complete answer/);
  assert.match(GROUNDING_PROMPT, /do not say the passage allows or forbids them/);
  assert.match(GROUNDING_PROMPT, /cannot be determined from the available source/);
  assert.match(GROUNDING_PROMPT, /Do not mention other companies when the question does not name one/);
  assert.match(GROUNDING_PROMPT, /only when the passage does not address the question at all/);
});

// The API layer must not turn mixed output into a cited answer: the error
// propagates, and server.ts maps it to a 502 with no answer or citation.
test("mixed output rejects answerQuestion instead of returning a citation", async () => {
  const { answerQuestion } = await import("./answer.js");
  const passage = {
    tenantId: "voltframe",
    documentId: "voltframe-returns-v1",
    source: "voltframe-returns.md — Order and return policy",
    text: "Ordinary sales are final.",
  };
  await assert.rejects(
    answerQuestion("q", "voltframe", async () => passage, async () =>
      interpretModelText(`Sales are final. Other company: ${ABSTAIN_TOKEN}.`)
    ),
    MixedAbstentionError
  );
});

// Regression: on Nov 27 two Driftwood requests returned 502 and the API logged
// only "API request failed", so the cause could not be read from logs. Each
// failure now maps to a fixed label that never includes the error message.
test("failure categories distinguish 502 causes without exposing messages", () => {
  assert.equal(failureCategory(new MixedAbstentionError()), "model_mixed_abstention_token");
  assert.equal(failureCategory(new Error("Bedrock returned no text")), "model_empty_text");
  assert.equal(failureCategory(new Error("Retriever tenant mismatch")), "retriever_tenant_mismatch");
  assert.equal(failureCategory(new Error("Retriever failed")), "retriever_error");
  assert.equal(failureCategory(new Error("Retriever timed out")), "retriever_error");
  const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  assert.equal(failureCategory(refused), "network_ECONNREFUSED");

  const throttled = new Error("Rate exceeded for account 111122223333 on question: PRIVATE QUESTION");
  throttled.name = "ThrottlingException";
  const label = failureCategory(throttled);
  assert.equal(label, "aws_ThrottlingException");
  assert.equal(label.includes("111122223333") || label.includes("PRIVATE"), false);

  assert.equal(failureCategory(new Error("PRIVATE ANSWER TEXT")), "other_error");
  assert.equal(failureCategory("not an error"), "unknown");
});
