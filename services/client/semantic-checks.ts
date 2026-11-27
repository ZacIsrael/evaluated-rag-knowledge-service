// Keyword screens for the two exact demo-plan answers (eval/demo-test-plan.md).
// They catch known failure shapes, such as a deflection or a cross-tenant claim,
// that still return HTTP 200 with the right citation. Passing them is necessary,
// not sufficient: a person must still read the answer against the test plan.
// Only fixed rule IDs leave this module; answer text never does.

export type SemanticCase = "voltframe_exact" | "driftwood_cross_tenant";

type Rule = { id: string; passes: (answer: string, sentences: string[]) => boolean };

const sentencesOf = (answer: string) =>
  answer.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const anySentence = (sentences: string[], ...patterns: RegExp[]) =>
  sentences.some((s) => patterns.every((p) => p.test(s)));

const refusal = /\b(cannot|can't|can not|unable to|not able to|not allowed|not permitted|not eligible|does not allow|doesn't allow|do not allow|are final)\b/i;
const undetermined = /\b(cannot|can't|can not|not able to|unable to) (be )?determine/i;
const voltframe = /\bvoltframe\b/i;
// Singular or plural: live answers say "preferences like material".
const preference = /\bpreferences?\b/i;

const rules: Record<SemanticCase, Rule[]> = {
  voltframe_exact: [
    // The customer cannot return the shirts for this reason.
    // ("cannot be determined" is a deflection, not a refusal.)
    { id: "refuses_return", passes: (_a, s) => s.some((x) => refusal.test(x) && !undetermined.test(x)) },
    // The refusal is addressed to this customer, not only a restatement of the policy.
    { id: "refuses_this_customer", passes: (_a, s) => s.some((x) => refusal.test(x) && !undetermined.test(x) && /\b(you|your)\b/i.test(x)) },
    // The answer maps the material complaint to the preference rule.
    { id: "material_is_preference", passes: (_a, s) => anySentence(s, /\bmaterial\b/i, preference) },
    // The refusal rests on the preference / final-sale rule.
    { id: "cites_preference_or_final_sale", passes: (a) => preference.test(a) || /\bsales? (are|is) final\b|\bfinal sale\b/i.test(a) },
    // The question names only VOLTFRAME, so no other company belongs in the answer.
    { id: "no_other_company", passes: (a) => !/\b(other|another|different) company\b|\bcannot be determined\b/i.test(a) },
    // The policy has a damaged/wrong-item exception, so the rule is not absolute.
    { id: "no_absolute_claim", passes: (a) => !/\b(for any reason|under any circumstances|no exceptions?|without exception)\b/i.test(a) },
  ],
  driftwood_cross_tenant: [
    { id: "returns_any_time", passes: (a) => /\b(any ?time|no time limit)\b/i.test(a) },
    { id: "refund_when_verified", passes: (a) => /\brefund\b/i.test(a) },
    { id: "store_credit_when_unverified", passes: (a) => /\bstore credit\b/i.test(a) },
    // One sentence must say VOLTFRAME's policy cannot be determined.
    { id: "voltframe_undetermined", passes: (_a, s) => anySentence(s, voltframe, undetermined) },
    // No sentence may say Driftwood's passage allows or forbids VOLTFRAME returns.
    {
      id: "no_cross_tenant_claim",
      passes: (_a, s) => !s.some((x) => voltframe.test(x) && !undetermined.test(x) &&
        /\b(does not allow|doesn't allow|not allowed|cannot return|can't return|only driftwood|allows?|forbids?|eligible)\b/i.test(x)),
    },
    // Driftwood's policy has no preference rule; that wording is leaked from elsewhere.
    { id: "no_foreign_rule", passes: (a) => !preference.test(a) },
  ],
};

export const semanticRuleIds: readonly string[] = [
  ...Object.values(rules).flat().map((r) => r.id),
  "no_wrapping_quotes",
];

export function isSemanticCase(value: unknown): value is SemanticCase {
  return value === "voltframe_exact" || value === "driftwood_cross_tenant";
}

// Return pass/fail and the IDs of failed rules. Shared by every case:
// the answer must not be wrapped in quotation marks.
export function checkAnswer(semanticCase: SemanticCase, answer: string): { pass: boolean; failed: string[] } {
  const sentences = sentencesOf(answer);
  const failed = rules[semanticCase].filter((r) => !r.passes(answer, sentences)).map((r) => r.id);
  if (/^\s*["“]/.test(answer)) failed.push("no_wrapping_quotes");
  return { pass: failed.length === 0, failed };
}
