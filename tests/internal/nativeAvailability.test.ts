import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { it, expect } from "vitest";

// Only the source fragments consumed by --prepare-only. No SDK or sibling checkout required.
function createAgent(root: string): void {
  function write(path: string, content: string): void {
    const target = join(root, "agent", path);
    mkdirSync(resolve(target, ".."), { recursive: true });
    writeFileSync(target, content);
  }
  write(
    "tool/homologation/action_io_hub_smoke.mjs",
    `new URL('../../contracts/action_io_shared_fixtures.json', import.meta.url)
fileURLToPath(new URL('../../', import.meta.url))
'test/infrastructure/actions/action_io_run_test.dart'
NODE_ENV: 'test',
console.log('PASS: TypeScript reference client via REST, socket and relay -> authenticated hub -> native Windows process, exact bytes and terminal deduplication.');
console.log(\`PASS: \${callerTransport} caller -> authenticated hub -> agent RPC -> native Windows process, binary output and terminal replay.\`);
writeFileSync(join(root, 'hub-stop'), '');`,
  );
  write(
    "tool/homologation/action_io_hub_fixture.cts",
    `const server = await createTestServer();
const marker = join(root, "delay-next-rpc");
await verifyReferenceClient({
for (const mode of ["rest", "socket"]) {`,
  );
  write(
    "test/infrastructure/actions/action_io_run_test.dart",
    "if (hub != null) await hub.verifyReferenceClient(intent.actionId);",
  );
  write(
    "test/helpers/action_io_hub_fixture.dart",
    `final Map<String, dynamic> _manifest;
final flags = FeatureFlags(
'feature_enable_action_io': true,
faithfulIoAvailable: () => true,
final database = _UnusedDatabase();
ActionIoRpcHandler(method, contract: contract, enabled: () => true, access: access);
while (!result.existsSync()) {`,
  );
}

it.each([true, false])(
  "should prepare without Hub test files (historical=%s)",
  (historical) => {
    const root = mkdtempSync(join(tmpdir(), "plug-node-availability-"));
    try {
      createAgent(root);
      const result = spawnSync(
        process.execPath,
        [
          resolve("scripts/verify-native-availability.mjs"),
          "agent",
          "hub",
          "dart",
          "--prepare-only",
          ...(historical ? ["--historical-root", "old-agent"] : []),
        ],
        { cwd: root, encoding: "utf8" },
      );
      expect(result.status, result.stderr).toBe(0);
      const scratch = join(
        root,
        "tmp",
        historical ? "native-node-availability-historical" : "native-node-availability",
      );
      const testPath = join(
        scratch,
        historical ? "historical_test.dart" : "availability_test.dart",
      );
      expect(readFileSync(join(scratch, "action_io_hub_smoke.mjs"), "utf8")).toContain(
        JSON.stringify(testPath),
      );
      if (historical) {
        expect(readFileSync(testPath)).toEqual(
          readFileSync("tests/fixtures/homologation/agent_1_8_6_availability_test.dart"),
        );
      } else {
        expect(readFileSync(testPath, "utf8")).toContain(
          "expect(processes.starts, startsBeforeAvailability)",
        );
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
