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

// Regression for 0/10: the composed Voltframe answer quotes the exception verbatim
// instead of letting the model paraphrase the policy as "for any reason".
test("a Voltframe decision composes a cited refusal that quotes the exception", () => {
  const reply = parseStructuredReply(JSON.stringify({
    decision: "answer", ruleSentences: [4, 1, 2, 2],
    conclusion: "You cannot return the shirts: dissatisfaction with the material is a preference, and the damaged-or-wrong-item exception does not apply.",
    otherCompany: "VOLTFRAME",
  }), 7);
  const answer = composeStructuredAnswer(reply, VOLTFRAME, VQ, "voltframe")!;
  // Sentences are quoted once, in passage order; the labeled company is never "other".
  assert.match(answer, /\n\nPolicy: Ordinary sales are final\. After an order is placed, .* There is one exception: /);
  assert.equal(answer.includes("cannot be determined"), false);
  assert.deepEqual(checkAnswer("voltframe_exact", answer), { pass: true, failed: [] });
});

test("a Driftwood decision applies only Driftwood's rules and adds the Voltframe sentence", () => {
  const reply = parseStructuredReply("```json\n" + JSON.stringify({
    decision: "answer", ruleSentences: [1, 2, 4, 6],
    conclusion: "You can return your Driftwood & Daughters items at any time; a verified purchase gets a full refund, otherwise store credit.",
    otherCompany: "VOLTFRAME",
  }) + "\n```", 9);
  const answer = composeStructuredAnswer(reply, DRIFTWOOD, DQ, "driftwood-daughters")!;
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

test("an explicit decline is an abstention", () => {
  const reply = parseStructuredReply('{"decision":"insufficient","ruleSentences":[],"conclusion":"","otherCompany":null}', 7);
  assert.equal(composeStructuredAnswer(reply, VOLTFRAME, "What are your store hours?", "voltframe"), null);
});

test("malformed or inconsistent replies fail closed", () => {
  const bad = [
    "The policy does not allow returns.",
    '{"decision":"answer","ruleSentences":[8],"conclusion":"x","otherCompany":null}',
    '{"decision":"answer","ruleSentences":[1.5],"conclusion":"x","otherCompany":null}',
    '{"decision":"answer","ruleSentences":[],"conclusion":"x","otherCompany":null}',
    '{"decision":"answer","ruleSentences":[1],"conclusion":"","otherCompany":null}',
    '{"decision":"maybe","ruleSentences":[1],"conclusion":"x","otherCompany":null}',
    '{"decision":"answer","ruleSentences":[1],"conclusion":"x","otherCompany":null,"answer":"extra"}',
  ];
  for (const text of bad) assert.throws(() => parseStructuredReply(text, 7), StructuredOutputError, text);
});

test("the abstention token inside a structured conclusion still fails closed", () => {
  const reply = parseStructuredReply('{"decision":"answer","ruleSentences":[1],"conclusion":"Sales are final. Other: INSUFFICIENT_CONTEXT.","otherCompany":null}', 7);
  assert.throws(() => composeStructuredAnswer(reply, VOLTFRAME, VQ, "voltframe"), MixedAbstentionError);
});
