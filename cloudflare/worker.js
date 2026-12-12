// Cloudflare Worker: starts the GitHub refresh every 30 minutes, on time.
// GitHub's own schedule is unreliable for this repo, so this Worker calls the workflow instead.
//
// Setup (Cloudflare dashboard → Workers & Pages → Create → Worker → paste this file):
//   Settings → Variables and Secrets → add secret GITHUB_TOKEN
//     (fine-grained token, only the rate-compare repo, permission "Actions: Read and write")
//   Settings → Triggers → Cron Triggers → add  */30 * * * *
//
// Opening the Worker's URL shows when it last started a run (handy to check it is alive).

const REPO = "GiorgiGiorgadze23/rate-compare";
const WORKFLOW = "refresh.yml";

async function trigger(env) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "user-agent": "rate-compare-cron",
      "x-github-api-version": "2022-11-28",
    },
    body: JSON.stringify({ ref: "main" }),
  });
  if (r.status !== 204) throw new Error(`GitHub answered ${r.status}: ${await r.text()}`);
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(trigger(env));
  },
  async fetch(_req, env) {
    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=1`, {
      headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json", "user-agent": "rate-compare-cron" },
    });
    const j = await r.json();
    const run = j.workflow_runs?.[0];
    return new Response(run ? `last run: ${run.created_at} (${run.event}, ${run.status} ${run.conclusion || ""})` : `no runs (${r.status})`,
      { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};
