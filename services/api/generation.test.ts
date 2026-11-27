// Test how model text becomes an answer, an abstention, or an error, without Bedrock.
// These tests cover deterministic output handling only. Whether Nova follows the
// prompt is shown by repeated live smoke runs and human review of the answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ABSTAIN_TOKEN,
  GROUNDING_PROMPT,
  MixedAbstentionError,
  buildUserMessage,
  failureCategory,
  interpretModelText,
} from "./generation.js";
import { companyNameByTenant, tenantByCallerId } from "./identity.js";
import { StructuredOutputError } from "./generation-structured.js";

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
test("grounding prompt still contains the labeling, scoping, refusal, and abstention rules", () => {
  assert.match(GROUNDING_PROMPT, /policy of the company named in its label/);
  assert.match(GROUNDING_PROMPT, /Apply the policy to ordinary paraphrases of its terms: dissatisfaction/);
  assert.match(GROUNDING_PROMPT, /mention only rules and terms that appear in the passage/);
  assert.match(GROUNDING_PROMPT, /do not describe the rule as applying for any reason/);
  assert.match(GROUNDING_PROMPT, /That is a complete answer/);
  assert.match(GROUNDING_PROMPT, /names only the labeled company is not about any other company/);
  assert.match(GROUNDING_PROMPT, /do not say the passage allows or forbids its purchases/);
  assert.match(GROUNDING_PROMPT, /only when the passage does not address the question at all/);
});

// Regression: on Nov 27 three of five Voltframe runs answered only "The other
// company's policy cannot be determined." The Voltframe passage never names
// VOLTFRAME, so the model treated the company in the question as a different
// one. The passage label now comes from trusted tenant metadata.
test("the passage is labeled with its own company's name", () => {
  const voltframe = buildUserMessage("Q about VOLTFRAME", "Ordinary sales are final.", "voltframe");
  assert.match(voltframe, /Authorized source passage \(policy of VOLTFRAME\):\nOrdinary sales are final\.$/);
  assert.match(voltframe, /^Question:\nQ about VOLTFRAME\n/);
  const driftwood = buildUserMessage("Q", "Return any garment.", "driftwood-daughters");
  assert.match(driftwood, /\(policy of Driftwood & Daughters\)/);
});

// An unlabeled passage would recreate the ambiguity, so an unknown tenant fails closed.
test("an unknown tenant cannot be labeled and fails closed", () => {
  assert.throws(() => buildUserMessage("Q", "text", "unknown-tenant"), /Unknown tenant/);
  assert.equal(failureCategory(new Error("Unknown tenant for passage label")), "unknown_tenant_label");
});

// Every tenant the API can authorize must have a company label.
test("every authorized tenant has a company name", () => {
  for (const tenant of Object.values(tenantByCallerId)) {
    assert.ok(companyNameByTenant[tenant], tenant);
  }
});

// Driftwood answers on Nov 27 arrived wrapped in quotation marks.
test("one pair of quotation marks wrapping the answer is removed", () => {
  assert.equal(interpretModelText('"Return any garment at any time."'), "Return any garment at any time.");
  assert.equal(interpretModelText("\u201CReturn any garment.\u201D"), "Return any garment.");
  const inner = 'The policy says "no time limit" applies.';
  assert.equal(interpretModelText(inner), inner);
  const oneSided = '"Return any garment.';
  assert.equal(interpretModelText(oneSided), oneSided);
  const twoQuotes = '"No time limit" and "free shipping"';
  assert.equal(interpretModelText(twoQuotes), twoQuotes);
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
  assert.equal(failureCategory(new StructuredOutputError("not_json")), "model_invalid_structure:not_json");
  assert.equal(failureCategory(new StructuredOutputError("truncated")), "model_invalid_structure:truncated");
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
