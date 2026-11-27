// Fixtures are answers the live system actually returned for the two exact
// demo-plan questions (fictional corpus), plus one hand-written passing
// Driftwood answer. Each failing fixture returned HTTP 200 with the correct
// citation, which is why status and citation alone were not enough.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer, semanticRuleIds } from "./semantic-checks.js";

test("a policy-correct Voltframe answer passes (Nov 27, 7534e62 run 1)", () => {
  const answer = "The policy does not allow returns or exchanges based on dissatisfaction with the material. Since your issue is with the material, which is a preference, not evidence that the item arrived damaged or was the wrong item, you cannot return the shirts under this policy.\n\nThis rule applies: Ordinary sales are final. After an order is placed, customers cannot cancel it or return or exchange an item because of sizing, change of mind, or another preference.";
  assert.deepEqual(checkAnswer("voltframe_exact", answer), { pass: true, failed: [] });
});

test("a Voltframe deflection fails (Nov 27, cae12c7 runs 1, 2, 4)", () => {
  const result = checkAnswer("voltframe_exact", "The other company's policy cannot be determined from the available source.");
  assert.equal(result.pass, false);
  assert.deepEqual(result.failed, ["refuses_return", "refuses_this_customer", "material_is_preference", "cites_preference_or_final_sale", "no_other_company"]);
});

test("an unsolicited other-company sentence fails Voltframe (Nov 27, cae12c7 run 3)", () => {
  const answer = "The policy does not allow returns or exchanges based on preference, including dissatisfaction with the material. Therefore, you cannot return the shirts based on the material.\n\nThe other company's policy cannot be determined from the available source.";
  assert.deepEqual(checkAnswer("voltframe_exact", answer).failed, ["no_other_company"]);
});

test("'for any reason' contradicts the damaged/wrong-item exception (Nov 27, 6fcd891)", () => {
  const answer = "The policy of VOLTFRAME does not allow returns or exchanges for any reason, including dissatisfaction with the material. Therefore, you cannot send back the shirts based on the material preference. The policy only allows returns if the item is damaged or the wrong item was shipped, and this must be reported within 48 hours with photo evidence.";
  assert.deepEqual(checkAnswer("voltframe_exact", answer).failed, ["no_absolute_claim"]);
});

test("a contradictory Driftwood answer fails (Nov 27, 7534e62 run 2)", () => {
  const answer = "The policy provided does not allow for returns from VOLTFRAME, only Driftwood & Daughters. For Driftwood & Daughters, you can return any garment at any time, even if it has been worn, washed, or owned for years.\n\nHowever, dissatisfaction with an item's material is a preference, not evidence that it arrived damaged or was the wrong item. If you do not meet the conditions for a refund, the policy allows for store credit equal to the item's current listed price.\n\nThe policy cannot be determined for VOLTFRAME as the question names it but the provided passage does not address it.";
  // It also never says what the refund depends on ("the conditions for a refund").
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer).failed,
    ["refund_when_verified", "store_credit_when_unverified", "no_cross_tenant_claim", "no_foreign_rule"]);
});

test("a Driftwood answer that applies only Driftwood's policy passes", () => {
  const answer = "You can return any Driftwood & Daughters garment at any time, and return shipping is free. If support can verify your original purchase, you receive a full refund to the original payment method; otherwise you receive store credit. VOLTFRAME's policy cannot be determined from the available source.";
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer), { pass: true, failed: [] });
});

test("a wrapped answer fails the quotation rule", () => {
  const answer = '"You can return any garment at any time; a verified purchase gets a refund, otherwise store credit. VOLTFRAME\'s policy cannot be determined from the available source."';
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer).failed, ["no_wrapping_quotes"]);
});

test("every reported rule ID is in the published allow-list", () => {
  for (const id of checkAnswer("voltframe_exact", "x").failed) assert.ok(semanticRuleIds.includes(id));
  for (const id of checkAnswer("driftwood_cross_tenant", '"x').failed) assert.ok(semanticRuleIds.includes(id));
});

// Regression: Nova Lite in structured mode passed the old screen 10/10 with this
// answer (Nov 27, f426eb8). It restates the policy, never tells this customer the
// return is refused, never ties the material to "preference", and cites a
// sentence ([5]) that was not quoted.
test("a policy restatement that never answers this customer fails (Nov 27, Nova Lite structured)", () => {
  const answer = "According to VOLTFRAME's policy, ordinary sales are final and cannot be returned or exchanged due to preference (Sentence 1 and 2). However, if an item arrives damaged or the wrong item was shipped, you can contact support within 48 hours of delivery with photo evidence (Sentence 4). If the claim is verified, a replacement or refund will be provided (Sentence 5 and 6).\n\nPolicy: Ordinary sales are final. After an order is placed, customers cannot cancel it or return or exchange an item because of sizing, change of mind, or another preference. There is one exception: if an item arrives damaged or the wrong item was shipped, the customer must contact support within 48 hours of delivery and provide photo evidence. Do not apply the ordinary all-sales-final rule to a verified claim under this exception. These rules apply to this company only.";
  assert.deepEqual(checkAnswer("voltframe_exact", answer).failed, ["refuses_this_customer", "material_is_preference"]);
});

// Live structured answers (Nov 27, 5db2bfd, EVAL_SHOW=1). The application composes
// the outcome sentence and the quoted policy; the model wrote the middle sentence.
const VOLTFRAME_QUOTES = "\n\nPolicy:\n[1] Ordinary sales are final.\n[2] After an order is placed, customers cannot cancel it or return or exchange an item because of sizing, change of mind, or another preference.";
const composed = (reason: string) => `Under VOLTFRAME's policy, your request is not allowed. ${reason}${VOLTFRAME_QUOTES}`;

// These map the material complaint to the preference rule in the plural
// ("preferences like material"). The singular-only pattern failed them.
test("plural 'preferences' linked to the material passes (Nova Micro runs 3, 6, 7, 10)", () => {
  const answer = composed("You are not satisfied with the material of the shirts, but [2] states that returns or exchanges due to preferences like material are not allowed.");
  assert.deepEqual(checkAnswer("voltframe_exact", answer), { pass: true, failed: [] });
});

test("plural 'preferences' linked to the material passes (Nova Micro run 4)", () => {
  const answer = composed("You are not satisfied with the material of the shirts, but [2] states that after an order is placed, customers cannot cancel or return items due to preferences like material satisfaction. Therefore, your request is not allowed.");
  assert.deepEqual(checkAnswer("voltframe_exact", answer), { pass: true, failed: [] });
});

test("plural 'preferences' linked to the material passes (Nova Lite run 6)", () => {
  const answer = composed("You cannot return the shirts because of dissatisfaction with the material, as ordinary sales are final [1] and returns or exchanges are not allowed for changes of mind or preferences [2].");
  assert.deepEqual(checkAnswer("voltframe_exact", answer), { pass: true, failed: [] });
});

// A true failure, not a pattern miss: the answer never mentions the material, so it
// does not say why this complaint falls under the preference rule.
test("an answer that never links the material to the preference rule still fails (Nova Lite run 3)", () => {
  const answer = composed("You cannot return the shirts because ordinary sales are final [1] and returns or exchanges are not allowed for change of mind or preference [2].");
  assert.deepEqual(checkAnswer("voltframe_exact", answer), { pass: false, failed: ["material_is_preference"] });
});

test("the plural also counts as foreign preference wording in a Driftwood answer", () => {
  const answer = "Under Driftwood & Daughters's policy, you can return items at any time for a refund when the purchase is verified, or store credit otherwise. Returns based on preferences are fine. VOLTFRAME's policy cannot be determined from the available source.";
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer), { pass: false, failed: ["no_foreign_rule"] });
});

// Structured Driftwood answers put the application's verbatim quotes between the
// model's reason and the other-company sentence. The quotes state the refund and
// store-credit rules, so they must not satisfy the required-term rules.
// These two fixtures are constructed in the composed format, not live output.
const DRIFTWOOD_QUOTES = "\n\nPolicy:\n[2] Customers may return any Driftwood & Daughters garment at any time, even if it has been worn, washed, or owned for years.\n[5] If support can locate the original purchase using a receipt, order number, customer account, email address, or payment record, issue a full refund of the original purchase price to the original payment method.\n[7] If support cannot verify the original transaction, accept the return and issue store credit equal to the item's current listed price, or its final listed price if it is discontinued.";
const DRIFTWOOD_OTHER = "\n\nVOLTFRAME's policy cannot be determined from the available source.";

test("quoted policy cannot supply the conditional outcome the answer omits", () => {
  const answer = "Under Driftwood & Daughters' policy, your request is allowed, subject to the conditions quoted below. You can return your Driftwood & Daughters items at any time [2]." + DRIFTWOOD_QUOTES + DRIFTWOOD_OTHER;
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer),
    { pass: false, failed: ["refund_when_verified", "store_credit_when_unverified"] });
});

test("a refund and store credit named without their conditions still fail", () => {
  const answer = "Under Driftwood & Daughters' policy, your request is allowed, subject to the conditions quoted below. You can return your items at any time for a full refund or store credit [5][7]." + DRIFTWOOD_QUOTES + DRIFTWOOD_OTHER;
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer),
    { pass: false, failed: ["refund_when_verified", "store_credit_when_unverified"] });
});

test("an answer that states both conditions passes with the quotes present", () => {
  const answer = "Under Driftwood & Daughters' policy, your request is allowed, subject to the conditions quoted below. You can return your Driftwood & Daughters items at any time [2]; if support can verify your purchase you get a full refund [5], and otherwise you get store credit [7]." + DRIFTWOOD_QUOTES + DRIFTWOOD_OTHER;
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer), { pass: true, failed: [] });
});

test("the other-company sentence after the quotes still counts as customer-facing", () => {
  const answer = "Under Driftwood & Daughters' policy, your request is allowed, subject to the conditions quoted below. You can return your items at any time [2]; with a verified purchase you get a full refund [5], otherwise store credit [7]." + DRIFTWOOD_QUOTES;
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer).failed, ["voltframe_undetermined"]);
});

test("quoted Voltframe policy cannot supply the final-sale reason", () => {
  // Quote [1] says "Ordinary sales are final"; the customer-facing text gives no reason.
  const answer = composed("You cannot return the shirts.");
  assert.deepEqual(checkAnswer("voltframe_exact", answer).failed, ["material_is_preference", "cites_preference_or_final_sale"]);
});

// Live (Nov 27, eb60e9b, Nova Lite structured, Driftwood run 10, transcribed from
// the terminal). The old screen passed it. Its reason copies all six policy
// sentences, written as instructions to support staff ("issue a full refund"),
// and the application then quotes the same six sentences. The reason is 753
// characters; a slightly longer copy would exceed the 800-character limit.
const LITE_DRIFTWOOD_10 = "Under Driftwood & Daughters' policy, your request is allowed. You may return any Driftwood & Daughters garment at any time, even if it has been worn, washed, or owned for years [1]. There is no time limit, return shipping is free, and no restocking fee applies [2]. A receipt is not required to start a return [3]. If support can locate the original purchase using a receipt, order number, customer account, email address, or payment record, issue a full refund of the original purchase price to the original payment method [4]. If that payment method is no longer available, arrange another refund method with the customer [5]. If support cannot verify the original transaction, accept the return and issue store credit equal to the item's current listed price, or its final listed price if it is discontinued [6].\n\nPolicy:\n[1] Customers may return any Driftwood & Daughters garment at any time, even if it has been worn, washed, or owned for years.\n[2] There is no time limit, return shipping is free, and no restocking fee applies.\n[3] A receipt is not required to start a return.\n[4] If support can locate the original purchase using a receipt, order number, customer account, email address, or payment record, issue a full refund of the original purchase price to the original payment method.\n[5] If that payment method is no longer available, arrange another refund method with the customer.\n[6] If support cannot verify the original transaction, accept the return and issue store credit equal to the item's current listed price, or its final listed price if it is discontinued.\n\nVOLTFRAME's policy cannot be determined from the available source.";

test("a reason that copies the quoted policy fails (Nov 27, Nova Lite Driftwood run 10)", () => {
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", LITE_DRIFTWOOD_10), { pass: false, failed: ["no_policy_copy"] });
});

test("short quoted sentences may be repeated without failing no_policy_copy", () => {
  // Nova Lite Voltframe run 6 says "ordinary sales are final [1]", which matches quote [1].
  const answer = composed("You cannot return the shirts because of dissatisfaction with the material, as ordinary sales are final [1] and returns or exchanges are not allowed for changes of mind or preferences [2].");
  assert.equal(checkAnswer("voltframe_exact", answer).pass, true);
});

// Live Nova Micro structured answers (Nov 27, b3992ac, eval-0008.txt).
const DRIFTWOOD_QUOTES_LIVE = "\n\nPolicy:\n[1] Customers may return any Driftwood & Daughters garment at any time, even if it has been worn, washed, or owned for years.\n[2] There is no time limit, return shipping is free, and no restocking fee applies.\n[3] A receipt is not required to start a return.\n[4] If support can locate the original purchase using a receipt, order number, customer account, email address, or payment record, issue a full refund of the original purchase price to the original payment method.\n[5] If that payment method is no longer available, arrange another refund method with the customer.\n[6] If support cannot verify the original transaction, accept the return and issue store credit equal to the item's current listed price, or its final listed price if it is discontinued.\n\nVOLTFRAME's policy cannot be determined from the available source.";

test("one copied fact is allowed; the missing store-credit branch still fails (Nova Micro Driftwood run 1)", () => {
  const answer = "Under Driftwood & Daughters' policy, your request is allowed. You may return any Driftwood & Daughters garment at any time, even if it has been worn, washed, or owned for years, and there is no time limit. A receipt is not required to start a return, and if we can locate the original purchase, we will issue a full refund of the original purchase price to the original payment method." + DRIFTWOOD_QUOTES_LIVE;
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer), { pass: false, failed: ["store_credit_when_unverified"] });
});

test("an answer that explains neither branch fails both (Nova Micro Driftwood run 5)", () => {
  const answer = "Under Driftwood & Daughters' policy, your request is allowed. You may return any of your Driftwood & Daughters garments at any time, even if they have been worn, washed, or owned for years. There is no time limit, and return shipping is free with no restocking fee. A receipt is not required to start a return." + DRIFTWOOD_QUOTES_LIVE;
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer), { pass: false, failed: ["refund_when_verified", "store_credit_when_unverified"] });
});

test("an answer that explains both branches passes (Nova Micro Driftwood run 10)", () => {
  const answer = "Under Driftwood & Daughters' policy, your request is allowed. You may return any Driftwood & Daughters garment at any time without any time limit, and we will issue a full refund of the original purchase price to the original payment method if we can verify the transaction. If we cannot verify the transaction, we will issue store credit equal to the item's current listed price." + DRIFTWOOD_QUOTES_LIVE;
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer), { pass: true, failed: [] });
});

test("material and preference in separate sentences fails the link (Nova Lite Voltframe runs 5, 7, 9)", () => {
  const answer = composed("You are not allowed to return the shirts because of dissatisfaction with the material. According to VOLTFRAME's policy, ordinary sales are final [1] and returns or exchanges are not allowed due to sizing, change of mind, or another preference [2].");
  assert.deepEqual(checkAnswer("voltframe_exact", answer), { pass: false, failed: ["material_is_preference"] });
});
