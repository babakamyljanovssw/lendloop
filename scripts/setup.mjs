// Makes the shared secrets (once) and copies them to your Convex deployment.
// n8n gets the same values from docker-compose, which reads .env.automation.
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = ".env.automation";
const names = ["CONVEX_TO_N8N_SECRET", "N8N_TO_CONVEX_SECRET", "N8N_ENCRYPTION_KEY"];

if (!existsSync(FILE)) {
  const lines = names.map((name) => `${name}=${randomBytes(32).toString("hex")}`);
  writeFileSync(FILE, `# Made by "npm run setup". Never commit this file.\n${lines.join("\n")}\n`, {
    mode: 0o600,
  });
  console.log(`Created ${FILE}`);
}

const secrets = Object.fromEntries(
  readFileSync(FILE, "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);

// The value goes in through stdin, so it doesn't show up in the process list.
function setConvexEnv(name, value) {
  execFileSync("npx", ["convex", "env", "set", name], {
    input: value,
    stdio: ["pipe", "ignore", "inherit"],
  });
  console.log(`Set ${name} in Convex`);
}

setConvexEnv("CONVEX_TO_N8N_SECRET", secrets.CONVEX_TO_N8N_SECRET);
setConvexEnv("N8N_TO_CONVEX_SECRET", secrets.N8N_TO_CONVEX_SECRET);
setConvexEnv(
  "N8N_WEBHOOK_URL",
  process.env.N8N_WEBHOOK_URL ?? "http://127.0.0.1:5678/webhook/lendloop-notify",
);
