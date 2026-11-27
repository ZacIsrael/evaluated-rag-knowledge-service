// Structured generation, tested without Bedrock against the real passages that
// ingestion produces. Whether Nova returns good JSON decisions is shown only by
// live runs (npm run eval:generation, smoke checks) and human review.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MixedAbstentionError } from "./generation.js";
import {
  StructuredOutputError,
  buildStructuredMessage,
  composeStructuredAnswer,
  numberPassage,
  otherCompanyNamed,
  parseStructuredReply,
  referencedSentences,
} from "./generation-structured.js";
import { checkAnswer } from "../client/semantic-checks.js";

const VOLTFRAME = "Ordinary sales are final. After an order is placed, customers cannot cancel it or return or exchange an item because of sizing, change of mind, or another preference. Customers should check the size chart before ordering.\n\nThere is one exception: if an item arrives damaged or the wrong item was shipped, the customer must contact support within **48 hours of delivery** and provide photo evidence. After support verifies the claim, offer a replacement if the correct item is available; otherwise issue a refund to the original payment method. Do not apply the ordinary all-sales-final rule to a verified claim under this exception.\n\nThese rules apply to this company only.";
const DRIFTWOOD = "Customers may return any Driftwood & Daughters garment at any time, even if it has been worn, washed, or owned for years. There is no time limit, return shipping is free, and no restocking fee applies. A receipt is not required to start a return.\n\nIf support can locate the original purchase using a receipt, order number, customer account, email address, or payment record, issue a full refund of the original purchase price to the original payment method. If that payment method is no longer available, arrange another refund method with the customer.\n\nIf support cannot verify the original transaction, accept the return and issue store credit equal to the item's current listed price, or its final listed price if it is discontinued. Do not promise a refund to an unverified original payment method.\n\nReturned garments may be repaired, resold, or recycled. These rules apply to this company only.";
const VQ = "I purchased two shirts from VOLTFRAME two weeks ago, but I'm not satisfied with the material and want to send them back. How can I do so?";
const DQ = "I purchased shirts and pants from both Driftwood & Daughters and VOLTFRAME a few weeks ago. I'm not satisfied with any of the items, so I'm going to return everything tomorrow. What are my options?";

test("passages are numbered sentence by sentence, without Markdown emphasis", () => {
  const v = numberPassage(VOLTFRAME);
  assert.equal(v.length, 7);
  assert.equal(v[0], "Ordinary sales are final.");
  assert.match(v[3]!, /within 48 hours of delivery/);
  assert.equal(v.some((s) => s.includes("**")), false);
  assert.equal(numberPassage(DRIFTWOOD).length, 9);
  const message = buildStructuredMessage(VQ, VOLTFRAME, "voltframe");
  assert.match(message, /Policy of VOLTFRAME \(numbered sentences\):\n\[1\] Ordinary sales are final\.\n\[2\] /);
});

const reply = (o: Record<string, unknown>, count: number) => parseStructuredReply(JSON.stringify(o), count);

test("the application states the outcome and quotes numbered rules", () => {
  const answer = composeStructuredAnswer(reply({
    outcome: "not_allowed", ruleSentences: [4, 1, 2, 2],
    reason: "Dissatisfaction with the material is a preference, so you cannot return the shirts; the damaged-or-wrong-item exception [4] does not apply.",
    otherCompany: "VOLTFRAME",
  }, 7), VOLTFRAME, VQ, "voltframe")!;
  assert.match(answer, /^Under VOLTFRAME's policy, your request is not allowed\. Dissatisfaction/);
  assert.match(answer, /\n\nPolicy:\n\[1\] Ordinary sales are final\.\n\[2\] After an order is placed, .*\n\[4\] There is one exception: /);
  // The labeled company is never treated as "another company".
  assert.equal(answer.includes("cannot be determined"), false);
  assert.deepEqual(checkAnswer("voltframe_exact", answer), { pass: true, failed: [] });
});

// Regression (Nov 27, Nova Lite structured): the reason cited "Sentence 5 and 6"
// but sentence 5 was not among the quoted rules. Every cited sentence is now quoted.
test("every sentence the reason cites is quoted", () => {
  const live = "According to VOLTFRAME's policy, ordinary sales are final and cannot be returned or exchanged due to preference (Sentence 1 and 2). However, if an item arrives damaged or the wrong item was shipped, you can contact support within 48 hours of delivery with photo evidence (Sentence 4). If the claim is verified, a replacement or refund will be provided (Sentence 5 and 6).";
  assert.deepEqual(referencedSentences(live, 7).sort(), [1, 2, 4, 5, 6]);
  const answer = composeStructuredAnswer(reply({
    outcome: "not_allowed", ruleSentences: [1, 2, 4, 6, 7], reason: live, otherCompany: null,
  }, 7), VOLTFRAME, VQ, "voltframe")!;
  for (const n of [1, 2, 4, 5, 6, 7]) assert.match(answer, new RegExp(`\\n\\[${n}\\] `));
  // The outcome sentence now refuses this customer directly, but the reason still
  // never maps the material to "preference", so the live screen still fails it.
  assert.deepEqual(checkAnswer("voltframe_exact", answer).failed, ["material_is_preference"]);
});

test("references in several forms are parsed; a sentence that does not exist fails closed", () => {
  assert.deepEqual(referencedSentences("See [2] and sentences 4-6, and Sentence 7.", 7).sort(), [2, 4, 5, 6, 7]);
  assert.deepEqual(referencedSentences("No references here.", 7), []);
  assert.throws(() => referencedSentences("As sentence 9 says", 7), StructuredOutputError);
  assert.throws(() => referencedSentences("See [0].", 7), StructuredOutputError);
});

test("a Driftwood reply applies only Driftwood's rules and adds the Voltframe sentence", () => {
  const answer = composeStructuredAnswer(parseStructuredReply("```json\n" + JSON.stringify({
    outcome: "conditional", ruleSentences: [1, 2, 4, 6],
    reason: "You can return your Driftwood & Daughters items at any time; a verified purchase gets a full refund [4], otherwise store credit [6].",
    otherCompany: "VOLTFRAME",
  }) + "\n```", 9), DRIFTWOOD, DQ, "driftwood-daughters")!;
  assert.match(answer, /^Under Driftwood & Daughters' policy, your request is allowed, subject to the conditions quoted below\./);
  assert.match(answer, /\n\nVOLTFRAME's policy cannot be determined from the available source\.$/);
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer), { pass: true, failed: [] });
});

test("the other-company sentence requires a different company named in the question", () => {
  assert.equal(otherCompanyNamed("VOLTFRAME", VQ, "voltframe"), null);
  assert.equal(otherCompanyNamed("Voltframe", DQ, "driftwood-daughters"), "Voltframe");
  assert.equal(otherCompanyNamed("Driftwood and Daughters", DQ, "driftwood-daughters"), null);
  assert.equal(otherCompanyNamed("Acme", DQ, "driftwood-daughters"), null);
  assert.equal(otherCompanyNamed(null, DQ, "driftwood-daughters"), null);
});

test("an insufficient outcome is an abstention", () => {
  const r = parseStructuredReply('{"outcome":"insufficient","ruleSentences":[],"reason":"","otherCompany":null}', 7);
  assert.equal(composeStructuredAnswer(r, VOLTFRAME, "What are your store hours?", "voltframe"), null);
});

test("malformed or inconsistent replies fail closed", () => {
  // Each rejection carries a fixed code naming the check that failed.
  const bad: Array<[string, string]> = [
    ["The policy does not allow returns.", "not_json"],
    ['{"outcome":"not_allowed","ruleSentences":[1],"reason":"cut off', "not_json"],
    ["[1, 2]", "not_object"],
    ['{"outcome":"not_allowed","ruleSentences":[8],"reason":"x","otherCompany":null}', "bad_rule_sentences"],
    ['{"outcome":"not_allowed","ruleSentences":[1.5],"reason":"x","otherCompany":null}', "bad_rule_sentences"],
    ['{"outcome":"not_allowed","ruleSentences":[],"reason":"x","otherCompany":null}', "missing_rules_or_reason"],
    ['{"outcome":"not_allowed","ruleSentences":[1],"reason":"","otherCompany":null}', "missing_rules_or_reason"],
    ['{"outcome":"maybe","ruleSentences":[1],"reason":"x","otherCompany":null}', "bad_outcome"],
    ['{"decision":"answer","ruleSentences":[1],"conclusion":"x","otherCompany":null}', "wrong_keys"],
    ['{"outcome":"not_allowed","ruleSentences":[1],"reason":"x","otherCompany":null,"answer":"extra"}', "wrong_keys"],
    ['{"outcome":"not_allowed","ruleSentences":[1],"reason":7,"otherCompany":null}', "bad_reason"],
    [`{"outcome":"not_allowed","ruleSentences":[1],"reason":"${"x".repeat(801)}","otherCompany":null}`, "reason_too_long"],
    ['{"outcome":"not_allowed","ruleSentences":[1],"reason":"x","otherCompany":["VOLTFRAME"]}', "bad_other_company"],
  ];
  for (const [text, code] of bad) {
    assert.throws(() => parseStructuredReply(text, 7),
      (e: unknown) => e instanceof StructuredOutputError && e.reason === code, text);
  }
});

test("a reason citing a sentence outside the passage is rejected as bad_reference", () => {
  assert.throws(() => referencedSentences("As sentence 9 says", 7),
    (e: unknown) => e instanceof StructuredOutputError && e.reason === "bad_reference");
});

test("the abstention token inside a structured reason still fails closed", () => {
  const r = parseStructuredReply('{"outcome":"not_allowed","ruleSentences":[1],"reason":"Sales are final. Other: INSUFFICIENT_CONTEXT.","otherCompany":null}', 7);
  assert.throws(() => composeStructuredAnswer(r, VOLTFRAME, VQ, "voltframe"), MixedAbstentionError);
});
