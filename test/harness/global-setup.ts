import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import pg from "pg";

/** Builds what the tests run, unless they run an image, and starts one PostgreSQL for all of them. */
export default async function setup() {
  const inherit = { stdio: "inherit" } as const;
  if (!process.env.TRIPS_IMAGE) {
    execFileSync("cargo", ["build", "--quiet", "--features", "test-clock"], inherit);
    execFileSync("npx", ["vite", "build", "--mode", "test", "--logLevel", "warn"], inherit);
  }

  const name = `trips-test-postgres-${randomBytes(4).toString("hex")}`;
  const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();
  // The Hub's PostgreSQL (OllinOne deploy/compose.yaml), kept in memory and careless with it, for speed.
  docker(
    ...["run", "--detach", "--rm", "--name", name, "--publish", "127.0.0.1::5432"],
    ...["--tmpfs", "/var/lib/postgresql/data", "--env", "POSTGRES_PASSWORD=postgres"],
    ...["postgres:17-alpine", "-c", "fsync=off", "-c", "full_page_writes=off", "-c", "max_connections=300"],
  );
  const url = `postgres://postgres:postgres@${docker("port", name, "5432/tcp").split("\n")[0]}`;
  process.env.TRIPS_TEST_POSTGRES = url;
  await answers(url);
  return () => void docker("rm", "--force", "--volumes", name);
}

async function answers(url: string) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const client = new pg.Client(`${url}/postgres`);
    try {
      await client.connect();
      return await client.end();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}
