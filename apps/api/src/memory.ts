import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import type { Preview, Results } from "@twiggy/shared";

export type State = {
  uid: string;
  thread: string;
  history: string[];
  options: Results["items"];
  review?: Preview;
  second?: string;
  order?: string;
  cancel?: string;
  quantity?: number;
};
export const saver = (db: Pool) =>
  new PostgresSaver(db, undefined, { schema: "genie_graph" });
export async function claim(
  db: Pool,
  uid: string,
  turn?: string,
): Promise<State | undefined> {
  // Claim before making network calls. Concurrent replays cannot both obtain the state.
  if (turn)
    return (
      await db.query(
        "update genie_threads set handle=null,expires_at=now()+interval '20 minutes' where subject=$1 and handle=$2 and expires_at>now() returning state",
        [uid, turn],
      )
    ).rows[0]?.state;
  const state: State = { uid, thread: randomUUID(), history: [], options: [] };
  await db.query(
    "insert into genie_threads(thread,subject,state,expires_at) values($1,$2,$3,now()+interval '20 minutes')",
    [state.thread, uid, state],
  );
  return state;
}
export async function saveTurn(db: Pool, state: State) {
  const handle = randomUUID();
  const result = await db.query(
    "update genie_threads set state=$1,handle=$2,expires_at=now()+interval '20 minutes' where thread=$3 and subject=$4 and handle is null",
    [state, handle, state.thread, state.uid],
  );
  if (!result.rowCount) throw Error("TURN_EXPIRED");
  return handle;
}
export async function expireThreads(db: Pool) {
  const rows = await db.query(
    "select thread from genie_threads where expires_at<=now() limit 100",
  );
  const store = saver(db);
  for (const { thread } of rows.rows) {
    await store.deleteThread(thread);
    await db.query(
      "delete from genie_threads where thread=$1 and expires_at<=now()",
      [thread],
    );
  }
}
