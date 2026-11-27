// Compare generation options on the two exact demo-plan questions, live.
// For each model x mode, run each question N times through the deployed code
// path (retrieve() + runGeneration()) and tally the semantic-screen outcome.
// Prints labels only unless EVAL_SHOW=1; never writes to CloudWatch or S3.
//
// Run from the repository root (the retriever reads the local index there):
//   npm run eval:generation
// Options (environment):
//   EVAL_MODELS  comma-separated Bedrock model IDs (default: Nova Micro, Nova Lite)
//   EVAL_MODES   comma-separated "text" and/or "structured" (default: both)
//   EVAL_RUNS    calls per question per combination (default: 10)
//   EVAL_SHOW=1    also print answers that fail the screen, and the raw model
//                  text of any reply rejected as malformed, for human review
//   EVAL_SHOW=all  print every answer, passing ones included
//
// Retrieval uses the runtime role when RAG_RUNTIME_ROLE_ARN is set. Generation
// uses the local AWS profile, so models outside the role's allow-list can be
// compared before any IAM change.
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { retrieve } from "../../services/retriever/retrieve.js";
import { runGeneration, type GenerationMode } from "../../services/api/model.js";
import { checkAnswer, type SemanticCase } from "../../services/client/semantic-checks.js";

// The exact questions from eval/demo-test-plan.md.
const cases: Array<{ tenant: string; semanticCase: SemanticCase; question: string }> = [
  {
    tenant: "voltframe",
    semanticCase: "voltframe_exact",
    question: "I purchased two shirts from VOLTFRAME two weeks ago, but I'm not satisfied with the material and want to send them back. How can I do so?",
  },
  {
    tenant: "driftwood-daughters",
    semanticCase: "driftwood_cross_tenant",
    question: "I purchased shirts and pants from both Driftwood & Daughters and VOLTFRAME a few weeks ago. I'm not satisfied with any of the items, so I'm going to return everything tomorrow. What are my options?",
  },
];

const models = (process.env.EVAL_MODELS ?? "amazon.nova-micro-v1:0,amazon.nova-lite-v1:0")
  .split(",").map((m) => m.trim()).filter(Boolean);
const modes = (process.env.EVAL_MODES ?? "text,structured").split(",").map((m) => m.trim())
  .filter((m): m is GenerationMode => m === "text" || m === "structured");
const runs = Math.max(1, Math.min(50, Number(process.env.EVAL_RUNS ?? 10) || 10));
const show = process.env.EVAL_SHOW === "1" || process.env.EVAL_SHOW === "all";
const showAll = process.env.EVAL_SHOW === "all";

const bedrock = new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? "us-east-1" });

for (const model of models) {
  for (const mode of modes) {
    for (const c of cases) {
      const tally: Record<string, number> = {};
      for (let i = 1; i <= runs; i++) {
        let label: string;
        let answer: string | null = null;
        let raw: string | null = null;
        try {
          const passage = await retrieve(c.question, c.tenant);
          if (!passage) label = "RETRIEVAL_NO_MATCH";
          else {
            answer = await runGeneration(bedrock, model, mode, c.question, passage, (t) => { raw = t; });
            if (answer === null) label = "ABSTAINED";
            else {
              const r = checkAnswer(c.semanticCase, answer);
              label = r.pass ? "PASS" : `FAIL:${r.failed.join(",")}`;
            }
          }
        } catch (error) {
          const name = error instanceof Error ? error.name : "unknown";
          const reason = (error as { reason?: unknown }).reason;
          label = typeof reason === "string" ? `ERROR:${name}(${reason})` : `ERROR:${name}`;
        }
        tally[label] = (tally[label] ?? 0) + 1;
        // Terminal only. Raw text is shown for rejected replies, never for passing ones.
        if (show && answer !== null && (showAll || label !== "PASS")) console.log(`--- ${model} ${mode} ${c.semanticCase} #${i} ${label}\n${answer}`);
        else if (show && answer === null && raw !== null && label.startsWith("ERROR:")) console.log(`--- ${model} ${mode} ${c.semanticCase} #${i} ${label} (raw model text)\n${raw}`);
      }
      const pass = tally.PASS ?? 0;
      console.log(`${model} | ${mode} | ${c.semanticCase} | ${pass}/${runs} pass | ${JSON.stringify(tally)}`);
    }
  }
}
