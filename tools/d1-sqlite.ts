// A stand-in for Cloudflare D1 on node:sqlite, with deploy/schema.sql applied. Used by the account worker's
// tests and local server. D1 numbers parameters ?1, ?2…; node:sqlite binds them positionally the same way.
import { DatabaseSync } from "node:sqlite";

export async function d1(path = ":memory:") {
  const sqlite = new DatabaseSync(path);
  sqlite.exec(await Deno.readTextFile(new URL("../deploy/schema.sql", import.meta.url)));
  function statement(sql: string, args: unknown[] = []) {
    const st = () => sqlite.prepare(sql);
    return {
      bind: (...a: unknown[]) => statement(sql, a),
      first: async () => (st().get(...(args as any[])) as any) ?? null,
      all: async () => ({ results: st().all(...(args as any[])) }),
      run: async () => { st().run(...(args as any[])); return { success: true }; },
    };
  }
  // Like D1, a batch runs in order inside one transaction and gives each statement's rows (RETURNING) back as results.
  // Serialize concurrent batches so two async callers never nest BEGIN on the same SQLite connection.
  let queue: Promise<unknown> = Promise.resolve();
  function batch(list: any[]) {
    const run = async () => {
      sqlite.exec("BEGIN");
      try {
        const out = [];
        for (const s of list) out.push({ success: true, ...(await s.all()) });
        sqlite.exec("COMMIT");
        return out;
      } catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    };
    const next = queue.then(run, run);
    queue = next.then(() => {}, () => {});
    return next;
  }
  return { sqlite, DB: { prepare: (sql: string) => statement(sql), batch } };
}
