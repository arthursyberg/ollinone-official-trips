import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { manifest } from "./manifest.ts";
import { takePort, type Port } from "./ports.ts";
import type { StandInHub } from "./stand-in-hub.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const filesPath = manifest.images[0]!.mounts[0]!.path;

/** How the Hub runs a container (OllinOne internal/lifecycle/docker.go). */
const sandbox = [
  ...["--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "1024"],
  ...["--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=64m", "--tmpfs", "/run:rw,noexec,nosuid,nodev,size=16m"],
];

/**
 * A running Trips with a database and file storage of its own. It is a
 * container of `image`, or without one the binary that `cargo build` made.
 */
export class Trips {
  readonly name = `trips-test-${randomBytes(6).toString("hex")}`;
  readonly url: string;
  #hub: StandInHub;
  #image: string | undefined;
  #files: string;
  #port: Port;
  #process: ChildProcess | undefined;
  #output = "";

  private constructor(hub: StandInHub, port: Port, image: string | undefined) {
    this.#hub = hub;
    this.#port = port;
    this.url = hub.appUrl = `http://trips.localhost:${port.number}`;
    this.#image = image;
    this.#files = image ? this.name : mkdtempSync(join(tmpdir(), "trips-files-"));
  }

  static async start(hub: StandInHub, image?: string): Promise<Trips> {
    const trips = new Trips(hub, await takePort(), image);
    await postgres(`CREATE DATABASE "${trips.name}"`);
    try {
      await trips.start();
    } catch (error) {
      await trips.remove();
      throw error;
    }
    return trips;
  }

  /** Starts it again on the data it left. */
  async start() {
    const environment = {
      ...this.#hub.environment(),
      OLLINONE_APP_URL: this.url,
      OLLINONE_POSTGRES_MAIN_URL: `${process.env.TRIPS_TEST_POSTGRES}/${this.name}?sslmode=disable`,
      PORT: `${this.#port.number}`,
    };
    if (this.#image) {
      this.#process = spawn("docker", [
        ...["run", "--rm", "--name", this.name, "--network", "host", ...sandbox],
        ...["--volume", `${this.#files}:${filesPath}`],
        ...Object.entries(environment).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
        this.#image,
      ]);
    } else {
      this.#process = spawn(join(root, "target/debug/trips"), {
        cwd: root,
        env: { ...environment, TRIPS_FILES: this.#files, TRIPS_PAGES: join(root, "web/dist") },
      });
    }
    this.#process.stdout!.on("data", (chunk) => (this.#output += chunk));
    this.#process.stderr!.on("data", (chunk) => (this.#output += chunk));
    await this.#healthy();
  }

  /** Stops it as the Hub does, and gives its exit code. */
  async stop(): Promise<number | null> {
    const running = this.#process!;
    if (running.exitCode !== null) return running.exitCode;
    // `docker run` passes the signal on to the container.
    running.kill("SIGTERM");
    await once(running, "exit");
    return running.exitCode;
  }

  /** Ends it from one moment to the next, as a power cut does to it. */
  async kill() {
    const running = this.#process!;
    const ended = once(running, "exit");
    if (this.#image) execFileSync("docker", ["kill", this.name], { stdio: "ignore" });
    else running.kill("SIGKILL");
    await ended;
  }

  /** Removes it with its data. */
  async remove() {
    const running = this.#process!;
    const ended = running.exitCode === null && running.signalCode === null ? once(running, "exit") : undefined;
    if (this.#image) execFileSync("docker", ["rm", "--force", this.name], { stdio: "ignore" });
    else running.kill("SIGKILL");
    // Until then it still writes files, and has its port.
    await ended;
    if (this.#image) execFileSync("docker", ["volume", "rm", "--force", this.#files], { stdio: "ignore" });
    else rmSync(this.#files, { recursive: true, force: true });
    await postgres(`DROP DATABASE "${this.name}" WITH (FORCE)`);
    await this.#port.giveBack();
  }

  /** What it wrote to its log. */
  get log() {
    return this.#output;
  }

  async #healthy() {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const status = await fetch(this.url + manifest.web.healthCheck).then(
        (response) => response.status,
        () => 0,
      );
      if (status === 200) return;
      if (this.#process!.exitCode !== null || Date.now() > deadline) {
        throw new Error(`Trips didn't start:\n${this.#output}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

async function postgres(statement: string) {
  const client = new pg.Client(`${process.env.TRIPS_TEST_POSTGRES}/postgres`);
  await client.connect();
  await client.query(statement);
  await client.end();
}
