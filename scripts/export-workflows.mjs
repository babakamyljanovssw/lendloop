// Saves the workflows from the running n8n back into n8n/workflows.
// Keeps only the workflow itself: no owner, project, dates or pinned test data.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const DIR = "n8n/workflows";
const compose = ["compose", "--env-file", ".env.automation", "exec", "-T", "n8n"];

for (const file of readdirSync(DIR).filter((name) => name.endsWith(".json"))) {
  const { id } = JSON.parse(readFileSync(`${DIR}/${file}`, "utf8"));
  const output = execFileSync("docker", [...compose, "n8n", "export:workflow", `--id=${id}`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  // n8n may print a notice before the JSON.
  const [workflow] = JSON.parse(output.split("\n").find((line) => line.startsWith("[{")));
  const { name, nodes, connections, settings } = workflow;
  const clean = { id, name, nodes, connections, settings, active: false, pinData: {} };
  writeFileSync(`${DIR}/${file}`, `${JSON.stringify(clean, null, 2)}\n`);
  console.log(`Saved ${file}`);
}
