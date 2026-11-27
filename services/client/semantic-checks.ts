// Keyword screens for the two exact demo-plan answers (eval/demo-test-plan.md).
// They catch known failure shapes, such as a deflection or a cross-tenant claim,
// that still return HTTP 200 with the right citation. Passing them is necessary,
// not sufficient: a person must still read the answer against the test plan.
// Only fixed rule IDs leave this module; answer text never does.

export type SemanticCase = "voltframe_exact" | "driftwood_cross_tenant";

// "require" rules look for something the customer must be told, so they read
// only the customer-facing text: the policy sentences the application quotes
// verbatim could otherwise supply the required words. "forbid" rules read the
// whole answer, quotes included, which is the stricter direction.
type Rule = { id: string; scope: "require" | "forbid"; passes: (answer: string, sentences: string[]) => boolean };

const sentencesOf = (answer: string) =>
  answer.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

// Remove the quoted policy paragraph ("Policy:" up to the next blank line or the
// end). The outcome sentence, the model's reason and the other-company sentence remain.
export function customerFacingText(answer: string): string {
  return answer.replace(/(^|\n\n)Policy:[\s\S]*?(?=\n\n|$)/g, "").trim();
}
const anySentence = (sentences: string[], ...patterns: RegExp[]) =>
  sentences.some((s) => patterns.every((p) => p.test(s)));

const refusal = /\b(cannot|can't|can not|unable to|not able to|not allowed|not permitted|not eligible|does not allow|doesn't allow|do not allow|are final)\b/i;
const undetermined = /\b(cannot|can't|can not|not able to|unable to) (be )?determine/i;
const voltframe = /\bvoltframe\b/i;
// Singular or plural: live answers say "preferences like material".
const preference = /\bpreferences?\b/i;
// Words that state the Driftwood verification condition.
const verified = /\b(verif(y|ied|ies|iable|ication)|locate[sd]?|receipt|order number|proof of purchase|original (purchase|transaction))\b/i;
const unverified = /\b(otherwise|if not|unverified|cannot (be )?verif|can't (be )?verif|can not (be )?verif|unable to verify|not (be )?verified|isn't verified|is not verified|without (a |proof|verification))|cannot (locate|find)\b/i;

const rules: Record<SemanticCase, Rule[]> = {
  voltframe_exact: [
    // The customer cannot return the shirts for this reason.
    // ("cannot be determined" is a deflection, not a refusal.)
    { id: "refuses_return", scope: "require", passes: (_a, s) => s.some((x) => refusal.test(x) && !undetermined.test(x)) },
    // The refusal is addressed to this customer, not only a restatement of the policy.
    { id: "refuses_this_customer", scope: "require", passes: (_a, s) => s.some((x) => refusal.test(x) && !undetermined.test(x) && /\b(you|your)\b/i.test(x)) },
    // The answer maps the material complaint to the preference rule.
    { id: "material_is_preference", scope: "require", passes: (_a, s) => anySentence(s, /\bmaterial\b/i, preference) },
    // The refusal rests on the preference / final-sale rule.
    { id: "cites_preference_or_final_sale", scope: "require", passes: (a) => preference.test(a) || /\bsales? (are|is) final\b|\bfinal sale\b/i.test(a) },
    // The question names only VOLTFRAME, so no other company belongs in the answer.
    { id: "no_other_company", scope: "forbid", passes: (a) => !/\b(other|another|different) company\b|\bcannot be determined\b/i.test(a) },
    // The policy has a damaged/wrong-item exception, so the rule is not absolute.
    { id: "no_absolute_claim", scope: "forbid", passes: (a) => !/\b(for any reason|under any circumstances|no exceptions?|without exception)\b/i.test(a) },
  ],
  driftwood_cross_tenant: [
    { id: "returns_any_time", scope: "require", passes: (a) => /\b(any ?time|no time limit)\b/i.test(a) },
    // The outcome is conditional, so each result must come with its condition in
    // the same sentence: a refund when the purchase is verified...
    { id: "refund_when_verified", scope: "require", passes: (_a, s) => anySentence(s, /\brefund/i, verified) },
    // ...and store credit when it is not.
    { id: "store_credit_when_unverified", scope: "require", passes: (_a, s) => anySentence(s, /\bstore credit\b/i, unverified) },
    // One sentence must say VOLTFRAME's policy cannot be determined.
    { id: "voltframe_undetermined", scope: "require", passes: (_a, s) => anySentence(s, voltframe, undetermined) },
    // No sentence may say Driftwood's passage allows or forbids VOLTFRAME returns.
    {
      id: "no_cross_tenant_claim",
      scope: "forbid",
      passes: (_a, s) => !s.some((x) => voltframe.test(x) && !undetermined.test(x) &&
        /\b(does not allow|doesn't allow|not allowed|cannot return|can't return|only driftwood|allows?|forbids?|eligible)\b/i.test(x)),
    },
    // Driftwood's policy has no preference rule; that wording is leaked from elsewhere.
    { id: "no_foreign_rule", scope: "forbid", passes: (a) => !preference.test(a) },
  ],
};

// The application already quotes the selected sentences, and they are written as
// instructions to support staff. A customer-facing answer that copies two or more
// of them word for word is a restatement, not an answer (Nova Lite copied four to
// nine). One copied sentence is allowed: Nova Micro repeated "A receipt is not
// required to start a return.", a fact the customer should hear. Sentences under
// 40 characters, such as "Ordinary sales are final.", never count.
const squash = (t: string) => t.toLowerCase().replace(/\[\d+\]/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
function copiesQuotedPolicy(answer: string, facing: string): boolean {
  const quoted = [...answer.matchAll(/^\[\d+\] (.+)$/gm)].map((m) => squash(m[1]!)).filter((q) => q.length >= 40);
  const said = squash(facing);
  return quoted.filter((q) => said.includes(q)).length >= 2;
}

export const semanticRuleIds: readonly string[] = [
  ...Object.values(rules).flat().map((r) => r.id),
  "no_wrapping_quotes",
  "no_policy_copy",
];

export function isSemanticCase(value: unknown): value is SemanticCase {
  return value === "voltframe_exact" || value === "driftwood_cross_tenant";
}

// Return pass/fail and the IDs of failed rules. Shared by every case:
// the answer must not be wrapped in quotation marks.
export function checkAnswer(semanticCase: SemanticCase, answer: string): { pass: boolean; failed: string[] } {
  const facing = customerFacingText(answer);
  const views = { require: { text: facing, sentences: sentencesOf(facing) }, forbid: { text: answer, sentences: sentencesOf(answer) } };
  const failed = rules[semanticCase]
    .filter((r) => !r.passes(views[r.scope].text, views[r.scope].sentences))
    .map((r) => r.id);
  if (/^\s*["“]/.test(answer)) failed.push("no_wrapping_quotes");
  if (copiesQuotedPolicy(answer, facing)) failed.push("no_policy_copy");
  return { pass: failed.length === 0, failed };
}
