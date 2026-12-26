import { createServer, type Server } from "node:net";

// Trips is told its port before it can take it, and gives it up when a test
// restarts it. So the port must be one that nobody else takes meanwhile:
//
// - It is below those that the system hands out by itself, to whoever asks for
//   any free port and to every outgoing connection. Those start at 32768 on
//   Linux and higher elsewhere.
// - Each has a partner, `COUNT` further on. Whoever listens on the partner has
//   the port, so that no two tests share one, in this run or in another on the
//   same machine. The system frees the partner even if the tests crash.
const FIRST = 20_000;
const COUNT = 6_000;

/** A port that is this test's alone until it gives it back. */
export interface Port {
  number: number;
  giveBack(): Promise<void>;
}

// Going on from the last one rather than using it again at once.
let next = Math.floor(Math.random() * COUNT);

export async function takePort(): Promise<Port> {
  for (let tries = 0; tries < COUNT; tries++) {
    const number = FIRST + (next++ % COUNT);
    const partner = await listen(number + COUNT, "127.0.0.1");
    if (!partner) continue;
    // Something else on this machine may always use it.
    const probe = await listen(number, "0.0.0.0");
    if (probe) {
      await close(probe);
      return { number, giveBack: () => close(partner) };
    }
    await close(partner);
  }
  throw new Error(`every port from ${FIRST} to ${FIRST + COUNT - 1} is taken`);
}

/** Listens on a port, or gives nothing if someone else does. */
async function listen(port: number, host: string): Promise<Server | undefined> {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) =>
      error.code === "EADDRINUSE" ? resolve(undefined) : reject(error),
    );
    // Not shared between the processes of a cluster, which would hide that it is taken.
    server.listen({ port, host, exclusive: true }, () => resolve(server));
  });
}

const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));
