import { api, Refused } from "./api.ts";

/** The User who is signed in, once the server has said who it is. */
export const me = $state({ username: "", hubSilent: false });

export async function load() {
  try {
    const { username } = await api<{ username: string }>("GET", "/api/me");
    Object.assign(me, { username, hubSilent: false });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    me.hubSilent = true;
    setTimeout(load, 5000);
  }
}
