// Generic, lexical (word-level) analysis of numbered policy sentences, used to check a
// structured decision before it is shown. Nothing here names a tenant or a rule.
//
// This is a heuristic design, tested on the two demo policies, not a proof of
// correctness. Its limits are deliberate and covered by tests:
// - Relevance is word overlap. A question that shares no word with a condition
//   ("my shirt has a hole") is treated as unrelated to "arrives damaged".
// - A condition's polarity is the presence of a negation anywhere in the cited
//   sentence, so a condition for a sentence shaped "If X, do not Y" would be
//   misread and fail closed. A result's polarity is checked locally, by the
//   negation (if any) just before the same words in the source.
// - It assumes English policy text.

// Function words and other words too common to show what a sentence is about.
const STOP = new Set([
  "about", "after", "again", "also", "another", "any", "are", "back", "been", "before", "being",
  "both", "but", "can", "could", "did", "does", "doing", "done", "each", "either", "even", "every",
  "from", "going", "had", "has", "have", "having", "her", "here", "him", "his", "how", "into",
  "its", "just", "like", "made", "make", "many", "may", "might", "more", "most", "much", "must",
  "neither", "nor", "not", "only", "onto", "other", "our", "ours", "over", "shall", "she", "should",
  "some", "such", "than", "that", "the", "their", "them", "then", "there", "these", "they", "this",
  "those", "too", "under", "unless", "upon", "very", "want", "was", "were", "what", "when", "where",
  "which", "while", "who", "whom", "whose", "why", "will", "with", "within", "would", "you", "your",
  "yours", "few", "ago", "one", "two", "three", "get", "gets", "got", "able", "need", "needs",
]);

// Words a result may add to the cited sentence's own terms when it is addressed
// to the customer ("you receive store credit"). Kept small on purpose.
const CUSTOMER_VOICE = new Set(["recei", "given", "give", "eligi", "entit", "keep"]);

function stem(word: string): string {
  if (/^\d+$/.test(word)) return word;
  const w = word.replace(/'s?$/, "").replace(/ies$/, "y").replace(/(ing|ed|es|s)$/, "").replace(/e$/, "");
  return w.slice(0, 5);
}

// Content stems of a text. Company names are excluded so that naming a company
// is never what makes a condition relevant.
export function contentStems(text: string, excludeNames: string[] = []): Set<string> {
  const exclude = new Set(excludeNames.flatMap((n) => [...contentStems(n)]));
  const out = new Set<string>();
  for (const word of text.toLowerCase().replace(/&/g, " ").match(/[a-z0-9']+/g) ?? []) {
    if (STOP.has(word) || (word.length < 4 && !/^\d+$/.test(word))) continue;
    const s = stem(word);
    if (!exclude.has(s)) out.add(s);
  }
  return out;
}

// A condition sentence states a branch: it starts with If/Unless/When, has one
// after a colon or semicolon, or says "otherwise". "even if" is a concession,
// not a branch ("return any garment, even if it has been worn").
export function isConditionSentence(sentence: string): boolean {
  return /^(if|unless|when)\b/i.test(sentence) ||
    /[:;]\s*(if|unless|when)\b/i.test(sentence) ||
    /\botherwise\b/i.test(sentence);
}

const NEGATION = /\b(not|no|never|cannot|unable|without|unless|unverified|unavailable|unknown)\b|n't\b/i;
export const isNegated = (text: string) => NEGATION.test(text);

export type ConditionAnalysis = {
  conditions: number[]; // 1-based numbers of condition sentences
  relevant: number[]; // conditions that share a content word with the question
};

// Decide in code, independently of the model, which conditions the answer must
// explain: a condition is treated as relevant when it shares a content word with
// the question. This is a heuristic, not proof that every applicable condition
// was found. It misses a paraphrase with no shared word, and it can include a
// condition that does not apply, which makes the answer longer, not wrong.
export function analyzeConditions(sentences: string[], question: string, companyNames: string[]): ConditionAnalysis {
  const asked = contentStems(question, companyNames);
  const conditions: number[] = [];
  const relevant: number[] = [];
  sentences.forEach((s, i) => {
    if (!isConditionSentence(s)) return;
    conditions.push(i + 1);
    if ([...contentStems(s, companyNames)].some((w) => asked.has(w))) relevant.push(i + 1);
  });
  return { conditions, relevant };
}

// Negation words that reverse the term they precede ("no store credit", "do not
// issue a refund"). "unless" and "without" are left out: they introduce a branch
// rather than deny a result.
const NEGATORS = new Set(["not", "no", "never", "cannot", "can't", "don't", "doesn't", "won't", "isn't", "aren't", "unable", "neither", "nor"]);

// True when a negation word appears up to three words before any of the given
// terms, within the same clause (commas, colons and semicolons end a clause).
// In "If support cannot verify the original transaction, accept the return and
// issue store credit", "store credit" is not negated: "cannot" is in the condition.
export function negatedAround(text: string, terms: Set<string>): boolean {
  for (const clause of text.toLowerCase().replace(/&/g, " ").split(/[,;:.!?]/)) {
    const words = clause.match(/[a-z0-9']+/g) ?? [];
    for (let i = 0; i < words.length; i++) {
      if (!terms.has(stem(words[i]!)) || STOP.has(words[i]!)) continue;
      if (words.slice(Math.max(0, i - 3), i).some((w) => NEGATORS.has(w))) return true;
    }
  }
  return false;
}

// Every content word of a result must come from its cited sentence (customer-
// voice words aside), and the result must keep the sentence's polarity for those
// words. This rejects a result moved to another branch ("store credit" cited to
// the refund sentence), one the policy does not state, and a reversal ("you
// receive no full refund" cited to "issue a full refund").
export function resultSupported(result: string, sentence: string): boolean {
  const own = contentStems(sentence);
  const words = contentStems(result);
  if (![...words].every((w) => own.has(w) || CUSTOMER_VOICE.has(w))) return false;
  const shared = new Set([...words].filter((w) => own.has(w)));
  const resultNegated = (result.toLowerCase().match(/[a-z0-9']+/g) ?? []).some((w) => NEGATORS.has(w));
  return resultNegated === negatedAround(sentence, shared);
}

// A condition may borrow words from anywhere in the policy or the question, but
// it must share at least one word with its own sentence and have that sentence's
// polarity, so "cannot verify" is never attached to the "can locate" sentence.
export function conditionSupported(condition: string, sentence: string, question: string, passage: string[]): boolean {
  const own = contentStems(sentence);
  const allowed = new Set([...contentStems(passage.join(" ")), ...contentStems(question)]);
  const words = [...contentStems(condition)];
  return words.some((w) => own.has(w)) &&
    words.every((w) => allowed.has(w)) &&
    isNegated(condition) === isNegated(sentence);
}
