// Preview commands keep their documented ports. The test runner passes 0 and --e2e,
// receives the actual kernel-bound port over stdout, and owns the stdin pipe.
export function listener(port: number) {
  const base = { port, hostname: "127.0.0.1" };
  if (port !== 0 || !Deno.args.includes("--e2e")) return base;
  return {
    ...base,
    onListen: ({ port }: Deno.NetAddr) => {
      console.log("MOLASTRIA_E2E_PORT " + port);
      // The runner never writes a byte. EOF also cleans up after an abrupt parent exit.
      Deno.stdin.read(new Uint8Array(1)).then(() => Deno.exit(0), () => Deno.exit(1));
    },
  };
}
