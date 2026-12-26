import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const bash =
  process.platform === "win32"
    ? resolve(process.env.ProgramFiles ?? "C:/Program Files", "Git/bin/bash.exe")
    : "bash";

function verifyAfter(delaySeconds: number, publishedSha = "release", before = "3.9.2") {
  const workflow = readFileSync(".github/workflows/publish.yml", "utf8");
  const body = workflow
    .split("id: verify_npm")[1]
    .split("run: |")[1]
    .split("\n      - name:")[0]
    .replace("${{ steps.release_mode.outputs.local_version }}", "3.9.3")
    .replace('>> "$GITHUB_OUTPUT"', ">&1");
  const result = spawnSync(bash, ["--noprofile", "--norc", "-s"], {
    encoding: "utf8",
    timeout: 10_000,
    input: `
      elapsed=0
      VERSION_BEFORE="${before}"
      sleep() { elapsed=$((elapsed + $1)); }
      npm() {
        [[ "$1" == "view" ]] || exit 2
        if [[ "$3" == "gitHead" ]]; then echo "${publishedSha}"; return; fi
        if (( elapsed >= ${delaySeconds} )); then echo 3.9.3; else echo 3.9.2; fi
      }
      git() {
        case "$1" in
          rev-parse) echo release ;;
          push) echo "git $*" ;;
          *) exit 2 ;;
        esac
      }
      ${body.replaceAll("\r", "")}
    `,
  });
  if (result.error) throw result.error;
  return result;
}

describe("npm publication verification", () => {
  it("should allow the registry delay observed for 3.9.3", () => {
    const result = verifyAfter(187);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain("Verified n8n-nodes-plug-database@3.9.3");
    expect(result.stdout).toContain(
      "git push origin HEAD:refs/tags/n8n-nodes-plug-database@3.9.3",
    );
    expect(result.stdout).toContain("published_head=true");
  });

  it("should fail when latest never catches up", () => {
    const result = verifyAfter(3600);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("::error::");
    expect(result.stdout).not.toContain("git push");
  });

  it("should leave an existing version alone on a later maintenance commit", () => {
    const result = verifyAfter(0, "previous-release", "3.9.3");
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain("git push");
    expect(result.stdout).not.toContain("published_head=true");
  });

  it("should fail before tagging if npm omits gitHead", () => {
    const result = verifyAfter(0, "");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Missing gitHead");
    expect(result.stdout).not.toContain("git push");
  });

  it("should fail if a new release points to another commit", () => {
    const result = verifyAfter(187, "unexpected");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Unexpected gitHead");
    expect(result.stdout).not.toContain("git push");
  });
});
