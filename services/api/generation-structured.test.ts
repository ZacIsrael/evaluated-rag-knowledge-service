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
  structuredMaxTokens,
} from "./generation-structured.js";
import { analyzeConditions, resultSupported } from "./conditions.js";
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
});

// ---- Which conditions must be explained: decided in code, from the question ----

const NAMES = ["VOLTFRAME", "Driftwood & Daughters"];

test("condition sentences are found generically; 'even if' is not a branch; relevance is a word-overlap heuristic", () => {
  assert.deepEqual(analyzeConditions(numberPassage(DRIFTWOOD), DQ, NAMES), { conditions: [4, 5, 6], relevant: [4, 6] });
  assert.deepEqual(analyzeConditions(numberPassage(VOLTFRAME), VQ, NAMES), { conditions: [4, 5], relevant: [] });
});

test("the same Voltframe exception becomes relevant when the question raises it", () => {
  const damaged = "My VOLTFRAME shirt arrived damaged. Can I get a replacement?";
  assert.deepEqual(analyzeConditions(numberPassage(VOLTFRAME), damaged, NAMES).relevant, [4, 5]);
});

test("known limit: relevance is word overlap, so a paraphrase with no shared word is missed", () => {
  // "a hole" means damage, but shares no word with sentence [4]. Code then lets
  // the model mark [4] inapplicable; only the screen and human review remain.
  const hole = "My VOLTFRAME shirt has a hole in it. What can I do?";
  assert.deepEqual(analyzeConditions(numberPassage(VOLTFRAME), hole, NAMES).relevant, []);
});

test("the message lists the condition sentences and the ones that need a case", () => {
  assert.match(buildStructuredMessage(DQ, DRIFTWOOD, "driftwood-daughters"),
    /\n\nCondition sentences: \[4\], \[5\], \[6\]\.\nCondition sentences matching the question \(each needs a case\): \[4\], \[6\]\.$/);
  assert.match(buildStructuredMessage(VQ, VOLTFRAME, "voltframe"),
    /Policy of VOLTFRAME \(numbered sentences\):\n\[1\] Ordinary sales are final\.\n[\s\S]*matching the question \(each needs a case\): none\.$/);
});

test("the output budget grows with the number of conditions", () => {
  assert.equal(structuredMaxTokens(VOLTFRAME), 700);
  assert.equal(structuredMaxTokens(DRIFTWOOD), 850);
});

// ---- Composed answers ----

const compose = (o: Record<string, unknown>, passage: string, question: string, tenant: string) =>
  composeStructuredAnswer(parseStructuredReply(JSON.stringify(o), numberPassage(passage).length), passage, question, tenant);

export const VOLTFRAME_DECISION = {
  outcome: "not_allowed",
  ruleSentences: [1, 2],
  because: "Dissatisfaction with the material is a preference, so you cannot return the shirts: ordinary sales are final [1], and returns because of a preference are not allowed [2].",
  cases: [],
  notApplicable: [
    { sentence: 4, why: "The shirts did not arrive damaged and were not the wrong item." },
    { sentence: 5, why: "There is no damaged-or-wrong-item claim to verify." },
  ],
  otherCompany: null,
};

export const VOLTFRAME_ANSWER = [
  "Under VOLTFRAME's policy, your request is not allowed. Dissatisfaction with the material is a preference, so you cannot return the shirts: ordinary sales are final [1], and returns because of a preference are not allowed [2].",
  "Policy:\n[1] Ordinary sales are final.\n[2] After an order is placed, customers cannot cancel it or return or exchange an item because of sizing, change of mind, or another preference.",
].join("\n\n");

test("Voltframe: no condition matches the question, so the answer has no cases", () => {
  const answer = compose(VOLTFRAME_DECISION, VOLTFRAME, VQ, "voltframe");
  assert.equal(answer, VOLTFRAME_ANSWER);
  assert.deepEqual(checkAnswer("voltframe_exact", answer!), { pass: true, failed: [] });
});

export const DRIFTWOOD_DECISION = {
  outcome: "conditional",
  ruleSentences: [1, 3],
  because: "You can return your Driftwood & Daughters items at any time, even if they have been worn [1], and you do not need a receipt to start [3].",
  cases: [
    { sentence: 6, condition: "support cannot verify the original transaction", result: "you receive store credit equal to the item's current listed price" },
    { sentence: 4, condition: "support can locate your original purchase", result: "you receive a full refund of the original purchase price to the original payment method" },
    { sentence: 5, condition: "that payment method is no longer available", result: "another refund method will be arranged with you" },
  ],
  notApplicable: [],
  otherCompany: "VOLTFRAME",
};

export const DRIFTWOOD_ANSWER = [
  "Under Driftwood & Daughters' policy, your request is allowed, subject to the conditions below. You can return your Driftwood & Daughters items at any time, even if they have been worn [1], and you do not need a receipt to start [3].",
  "If support can locate your original purchase, you receive a full refund of the original purchase price to the original payment method [4].\n" +
    "If that payment method is no longer available, another refund method will be arranged with you [5].\n" +
    "If support cannot verify the original transaction, you receive store credit equal to the item's current listed price [6].",
  "Policy:\n[1] Customers may return any Driftwood & Daughters garment at any time, even if it has been worn, washed, or owned for years.\n" +
    "[3] A receipt is not required to start a return.\n" +
    "[4] If support can locate the original purchase using a receipt, order number, customer account, email address, or payment record, issue a full refund of the original purchase price to the original payment method.\n" +
    "[5] If that payment method is no longer available, arrange another refund method with the customer.\n" +
    "[6] If support cannot verify the original transaction, accept the return and issue store credit equal to the item's current listed price, or its final listed price if it is discontinued.",
  "VOLTFRAME's policy cannot be determined from the available source.",
].join("\n\n");

test("Driftwood: both relevant conditions are explained, in sentence order", () => {
  const answer = compose(DRIFTWOOD_DECISION, DRIFTWOOD, DQ, "driftwood-daughters");
  assert.equal(answer, DRIFTWOOD_ANSWER);
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer!), { pass: true, failed: [] });
});

test("a condition that does not match the question may be left out or marked inapplicable", () => {
  // [5] shares no word with the question, so code agrees it is optional.
  const without5 = { ...DRIFTWOOD_DECISION, cases: DRIFTWOOD_DECISION.cases.filter((c) => c.sentence !== 5) };
  assert.ok(compose(without5, DRIFTWOOD, DQ, "driftwood-daughters"));
  const marked5 = { ...without5, notApplicable: [{ sentence: 5, why: "Your original payment method has not been reported unavailable." }] };
  assert.ok(compose(marked5, DRIFTWOOD, DQ, "driftwood-daughters"));
});

test("there is no fixed limit on cases: a policy with six relevant conditions needs six", () => {
  const policy = ["Items can be returned under these rules."].concat(
    ["shoes", "hats", "belts", "scarves", "gloves", "socks"].map((x) => `If the return is for ${x}, issue ${x} credit.`)
  ).join(" ");
  const question = "I want to return shoes, hats, belts, scarves, gloves and socks. What happens?";
  assert.equal(analyzeConditions(numberPassage(policy), question, NAMES).relevant.length, 6);
  const cases = ["shoes", "hats", "belts", "scarves", "gloves", "socks"].map((x, i) => ({
    sentence: i + 2, condition: `the return is for ${x}`, result: `you receive ${x} credit`,
  }));
  const decision = { outcome: "conditional", ruleSentences: [1], because: "You can return these items [1].", cases, notApplicable: [], otherCompany: null };
  const answer = compose(decision, policy, question, "voltframe")!;
  assert.equal(answer.split("\n").filter((l) => l.startsWith("If ")).length, 6);
  assert.throws(() => compose({ ...decision, cases: cases.slice(0, 5) }, policy, question, "voltframe"), code("uncovered_condition"));
});

// ---- Rejected decisions ----

const code = (c: string) => (e: unknown) => e instanceof StructuredOutputError && e.reason === c;
const driftwood = (patch: Record<string, unknown>) => () => compose({ ...DRIFTWOOD_DECISION, ...patch }, DRIFTWOOD, DQ, "driftwood-daughters");
const caseFor = (n: number) => DRIFTWOOD_DECISION.cases.find((c) => c.sentence === n)!;

test("every sentence covered, but refund and store credit swapped between branches", () => {
  assert.throws(driftwood({ cases: [
    { ...caseFor(4), result: caseFor(6).result },
    { ...caseFor(6), result: caseFor(4).result },
  ] }), code("unsupported_result"));
});

test("every sentence covered, but the conditions swapped between branches", () => {
  assert.throws(driftwood({ cases: [
    { ...caseFor(4), condition: caseFor(6).condition },
    { ...caseFor(6), condition: caseFor(4).condition },
  ] }), code("condition_mismatch"));
});

test("a relevant condition marked inapplicable is rejected, whatever the reason given", () => {
  assert.throws(driftwood({
    cases: [caseFor(4)],
    notApplicable: [{ sentence: 6, why: "Your purchase can be verified." }],
  }), code("relevant_condition_excluded"));
  const damaged = "My VOLTFRAME shirt arrived damaged. Can I get a replacement?";
  assert.throws(() => compose(VOLTFRAME_DECISION, VOLTFRAME, damaged, "voltframe"), code("relevant_condition_excluded"));
});

test("a result the cited sentence does not state is rejected", () => {
  assert.throws(driftwood({ cases: [caseFor(4), { ...caseFor(6), result: "you receive store credit plus a 10% bonus" }] }), code("unsupported_result"));
  assert.throws(driftwood({ cases: [{ ...caseFor(4), result: "you receive a full refund within 5 days" }, caseFor(6)] }), code("unsupported_result"));
});

test("a result that reverses its cited sentence is rejected: 'no full refund'", () => {
  assert.throws(driftwood({ cases: [{ ...caseFor(4), result: "you receive no full refund" }, caseFor(6)] }), code("unsupported_result"));
  assert.throws(driftwood({ cases: [{ ...caseFor(4), result: "you do not receive a full refund" }, caseFor(6)] }), code("unsupported_result"));
});

test("a result that reverses its cited sentence is rejected: 'no store credit'", () => {
  // [6]'s condition says "cannot verify", but its result, store credit, is positive.
  assert.throws(driftwood({ cases: [caseFor(4), { ...caseFor(6), result: "you receive no store credit" }] }), code("unsupported_result"));
  assert.throws(driftwood({ cases: [caseFor(4), { ...caseFor(6), result: "you will not receive store credit" }] }), code("unsupported_result"));
});

test("result polarity follows the source in both directions", () => {
  const d = numberPassage(DRIFTWOOD);
  assert.equal(resultSupported("you receive a full refund", d[3]!), true);
  assert.equal(resultSupported("you receive store credit", d[5]!), true);
  // A source that denies a result: the denial may be repeated, not reversed.
  const denies = "If the tag has been removed, do not issue a refund.";
  assert.equal(resultSupported("you do not receive a refund", denies), true);
  assert.equal(resultSupported("you receive a refund", denies), false);
  // Driftwood [7] denies a refund to an unverified payment method.
  assert.equal(resultSupported("support will promise a refund to the original payment method", d[6]!), false);
});

// Live shape (Nov 27, eb60e9b..b3992ac, Nova Micro Driftwood runs 1-9): the refund
// branch explained, the store-credit branch quoted but never explained.
test("a relevant condition left out is rejected (Nova Micro omission)", () => {
  assert.throws(driftwood({ cases: [caseFor(4)] }), code("uncovered_condition"));
  assert.throws(driftwood({ cases: [] }), code("uncovered_condition"));
});

// Live shape (Nova Lite Driftwood runs 1-10): the whole policy copied into one field.
test("copying the policy into 'because' exceeds the field limit (Nova Lite restatement)", () => {
  const copied = numberPassage(DRIFTWOOD).slice(0, 6).map((s, i) => `${s.replace(/\.$/, "")} [${i + 1}].`).join(" ");
  assert.ok(copied.length > 400);
  assert.throws(driftwood({ because: copied }), code("field_too_long"));
});

test("cases must cite distinct condition sentences", () => {
  assert.throws(driftwood({ cases: [...DRIFTWOOD_DECISION.cases, { sentence: 2, condition: "there is no time limit", result: "shipping is free" }] }), code("not_a_condition"));
  assert.throws(driftwood({ notApplicable: [{ sentence: 5, why: "x" }] }), code("duplicate_condition"));
});

// ---- Unchanged behavior ----

test("references in several forms are parsed; a sentence that does not exist fails closed", () => {
  assert.deepEqual(referencedSentences("See [2] and sentences 4-6, and Sentence 7.", 7).sort(), [2, 4, 5, 6, 7]);
  assert.deepEqual(referencedSentences("No references here.", 7), []);
  assert.throws(() => referencedSentences("As sentence 9 says", 7), code("bad_reference"));
  assert.throws(() => referencedSentences("See [0].", 7), code("bad_reference"));
});

test("every sentence cited in 'because' is quoted", () => {
  const answer = compose({ ...VOLTFRAME_DECISION, ruleSentences: [2], because: "Material is a preference [2]; also see [7]." }, VOLTFRAME, VQ, "voltframe")!;
  assert.match(answer, /\n\[2\] /);
  assert.match(answer, /\n\[7\] These rules apply to this company only\.$/);
});

test("the other-company sentence requires a different company named in the question", () => {
  assert.equal(otherCompanyNamed("VOLTFRAME", VQ, "voltframe"), null);
  assert.equal(otherCompanyNamed("Voltframe", DQ, "driftwood-daughters"), "Voltframe");
  assert.equal(otherCompanyNamed("Driftwood and Daughters", DQ, "driftwood-daughters"), null);
  assert.equal(otherCompanyNamed("Acme", DQ, "driftwood-daughters"), null);
  assert.equal(otherCompanyNamed(null, DQ, "driftwood-daughters"), null);
});

test("an insufficient outcome is an abstention", () => {
  const r = parseStructuredReply('{"outcome":"insufficient","ruleSentences":[],"because":"","cases":[],"notApplicable":[],"otherCompany":null}', 7);
  assert.equal(composeStructuredAnswer(r, VOLTFRAME, "What are your store hours?", "voltframe"), null);
});

test("malformed replies fail closed with a fixed code", () => {
  const ok = { outcome: "not_allowed", ruleSentences: [1], because: "x", cases: [], notApplicable: [], otherCompany: null };
  const j = (patch: Record<string, unknown>) => JSON.stringify({ ...ok, ...patch });
  const bad: Array<[string, string]> = [
    ["The policy does not allow returns.", "not_json"],
    ['{"outcome":"not_allowed","ruleSentences":[1],"because":"cut off', "not_json"],
    ["[1, 2]", "not_object"],
    ['{"outcome":"not_allowed","ruleSentences":[1],"reason":"x","otherCompany":null}', "wrong_keys"],
    [j({ answer: "extra" }), "wrong_keys"],
    [j({ outcome: "maybe" }), "bad_outcome"],
    [j({ ruleSentences: [8] }), "bad_rule_sentences"],
    [j({ ruleSentences: [1.5] }), "bad_rule_sentences"],
    [j({ ruleSentences: [] }), "missing_rules_or_because"],
    [j({ because: "" }), "missing_rules_or_because"],
    [j({ because: 7 }), "bad_because"],
    [j({ because: "x".repeat(401) }), "field_too_long"],
    [j({ cases: {} }), "bad_cases"],
    [j({ cases: [{ sentence: 4, condition: "x" }] }), "bad_cases"],
    [j({ cases: [{ sentence: 9, condition: "x", result: "y" }] }), "bad_cases"],
    [j({ cases: [{ sentence: 4, condition: "x", result: "y".repeat(241) }] }), "field_too_long"],
    [j({ notApplicable: [{ sentence: 4 }] }), "bad_not_applicable"],
    [j({ outcome: "insufficient", ruleSentences: [], because: "", cases: [{ sentence: 4, condition: "x", result: "y" }] }), "bad_cases"],
    [j({ otherCompany: ["VOLTFRAME"] }), "bad_other_company"],
  ];
  for (const [text, c] of bad) assert.throws(() => parseStructuredReply(text, 7), code(c), text);
});

test("the abstention token anywhere the model writes still fails closed", () => {
  assert.throws(() => compose({ ...VOLTFRAME_DECISION, because: "Sales are final. INSUFFICIENT_CONTEXT." }, VOLTFRAME, VQ, "voltframe"), MixedAbstentionError);
  assert.throws(driftwood({ cases: [caseFor(4), { ...caseFor(6), result: "INSUFFICIENT_CONTEXT" }] }), MixedAbstentionError);
});
