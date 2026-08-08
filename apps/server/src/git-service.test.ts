import { execFile } from "node:child_process";
import { lstat, mkdtemp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { GitService } from "./git-service.js";

const exec = promisify(execFile);
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

describe("GitService", () => {
  it("creates a retained worktree and links only safe ignored paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-workflows-git-"));
    const repo = join(root, "repo");
    const workspaces = join(root, "workspaces");
    await mkdir(repo);
    await exec("git", ["init", "-b", "main"], { cwd: repo });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: repo });
    await exec("git", ["config", "user.name", "Test"], { cwd: repo });
    await writeFile(join(repo, ".gitignore"), "node_modules/\n.env\n.next/\n");
    await writeFile(join(repo, "README.md"), "fixture");
    await exec("git", ["add", "."], { cwd: repo });
    await exec("git", ["commit", "-m", "fixture"], { cwd: repo });
    await mkdir(join(repo, "node_modules"));
    await writeFile(join(repo, "node_modules", "module.txt"), "shared");
    await writeFile(join(repo, ".env"), "TOKEN=test");
    await mkdir(join(repo, ".next"));
    await writeFile(join(repo, ".next", "cache"), "do not share");

    const service = new GitService(workspaces);
    const project = await service.inspectRepository(repo);
    const prepared = await service.prepareWorkspace({
      project,
      workflowName: "Fixture flow",
      runId: "run-12345678",
      baseRef: "main",
      requestedBranchName: "feature/custom-workflow-run",
    });
    cleanups.push(async () => {
      await service.deleteWorkspace({
        projectRoot: repo,
        workspacePath: prepared.workspacePath,
        branchName: prepared.branchName,
        branchCreated: prepared.branchCreated,
        confirmDirty: true,
      });
    });

    expect((await lstat(join(prepared.workspacePath, "node_modules"))).isSymbolicLink()).toBe(true);
    expect(prepared.branchName).toBe("feature/custom-workflow-run");
    expect(prepared.branchCreated).toBe(true);
    expect((await lstat(join(prepared.workspacePath, ".env"))).isSymbolicLink()).toBe(true);
    await expect(lstat(join(prepared.workspacePath, ".next"))).rejects.toThrow();
    expect(await realpath(join(prepared.workspacePath, "node_modules"))).toBe(await realpath(join(repo, "node_modules")));
    expect(await readFile(join(prepared.workspacePath, ".git"), "utf8")).toContain("gitdir:");
    expect((await exec("git", ["status", "--porcelain"], { cwd: prepared.workspacePath })).stdout).toBe("");
  });

  it("checks out an existing branch and preserves it when deleting the workspace", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-workflows-existing-branch-"));
    const repo = join(root, "repo");
    const workspaces = join(root, "workspaces");
    await mkdir(repo);
    await exec("git", ["init", "-b", "main"], { cwd: repo });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: repo });
    await exec("git", ["config", "user.name", "Test"], { cwd: repo });
    await writeFile(join(repo, "README.md"), "fixture");
    await exec("git", ["add", "."], { cwd: repo });
    await exec("git", ["commit", "-m", "fixture"], { cwd: repo });

    const service = new GitService(workspaces);
    const project = await service.inspectRepository(repo);
    const prepared = await service.prepareWorkspace({
      project,
      workflowName: "Review flow",
      runId: "run-existing",
      baseRef: "missing-base-is-ignored",
      requestedBranchName: "main",
    });

    expect(prepared.branchName).toBe("main");
    expect(prepared.branchCreated).toBe(false);
    expect(await readFile(join(prepared.workspacePath, "README.md"), "utf8")).toBe("fixture");

    await service.deleteWorkspace({
      projectRoot: repo,
      workspacePath: prepared.workspacePath,
      branchName: prepared.branchName,
      branchCreated: prepared.branchCreated,
      confirmDirty: true,
    });
    await expect(exec("git", ["show-ref", "--verify", "refs/heads/main"], { cwd: repo })).resolves.toBeDefined();
  });
});
