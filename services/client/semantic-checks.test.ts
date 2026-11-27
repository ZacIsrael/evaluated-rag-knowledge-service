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
  assert.deepEqual(checkAnswer("driftwood_cross_tenant", answer).failed, ["no_cross_tenant_claim", "no_foreign_rule"]);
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
