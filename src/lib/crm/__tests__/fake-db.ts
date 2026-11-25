/**
 * Minimal stand-in for the Supabase query builder used by the server-action
 * tests. It records every call (table, rpc, chained methods + args) and
 * resolves with whatever the test's responder returns. No network access.
 */

export interface RecordedCall {
  table?: string;
  rpc?: string;
  rpcArgs?: unknown;
  ops: { name: string; args: unknown[] }[];
}

export type Response = { data: unknown; error: { code?: string; message: string; details?: string } | null };
export type Responder = (call: RecordedCall) => Response;

export function createFakeDb(responder: Responder) {
  const calls: RecordedCall[] = [];

  const chain = (call: RecordedCall): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (v: Response) => void, reject: (e: unknown) => void) =>
              Promise.resolve()
                .then(() => responder(call))
                .then(resolve, reject);
          }
          return (...args: unknown[]) => {
            call.ops.push({ name: String(prop), args });
            return chain(call);
          };
        },
      },
    );

  const db = {
    from(table: string) {
      const call: RecordedCall = { table, ops: [] };
      calls.push(call);
      return chain(call);
    },
    rpc(name: string, args?: unknown) {
      const call: RecordedCall = { rpc: name, rpcArgs: args, ops: [] };
      calls.push(call);
      return chain(call);
    },
  };

  return { db, calls };
}

export const op = (call: RecordedCall | undefined, name: string) => call?.ops.find((o) => o.name === name);
export const has = (call: RecordedCall | undefined, name: string) => Boolean(op(call, name));
