#!/usr/bin/env node
/**
 * skills-hub CLI (cross-platform: Windows Junction / macOS & Linux Symlink)
 * Zero external npm dependencies (Node 18+ ESM).
 *
 * Works via:
 *   npx github:smdeveloper7/skills-hub install
 *   npm i -g github:smdeveloper7/skills-hub && skills-hub status
 *   node bin/skills-hub.mjs <command>
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildSkillIndex, querySkillIndex, loadSkillGraph, applyAutoGroupsToDisk } from "../lib/router.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, "..");
const IS_WIN = process.platform === "win32";
const HOME = os.homedir();
const DEFAULT_REPO_URL =
  process.env.SKILLS_HUB_REPO || "https://github.com/smdeveloper7/skills-hub.git";

function resolveHubRoot(autoClone = false) {
  if (process.env.SKILLS_HUB_HOME) {
    return path.resolve(expandHome(process.env.SKILLS_HUB_HOME));
  }
  const normPkg = PKG_ROOT.replace(/\\/g, "/").toLowerCase();
  const inCache =
    normPkg.includes("/_npx/") ||
    normPkg.includes("/node_modules/") ||
    normPkg.includes("/npm-cache/");
  if (!inCache && fs.existsSync(path.join(PKG_ROOT, "providers"))) {
    return PKG_ROOT;
  }
  const homeHub = path.join(HOME, "skills-hub");
  if (!fs.existsSync(homeHub) && autoClone) {
    console.log(`[BOOTSTRAP] Cloning skills-hub -> ${homeHub}`);
    execFileSync("git", ["clone", DEFAULT_REPO_URL, homeHub], { stdio: "inherit" });
  }
  return homeHub;
}

function expandHome(raw) {
  if (!raw) return "";
  const p = String(raw).trim();
  if (p === "~") return HOME;
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(HOME, p.slice(2));
  }
  return p;
}

function normalizePath(p) {
  if (!p) return "";
  const cleaned = String(p).replace(/^\\\\\?\\/, "");
  const resolved = path.resolve(cleaned).replace(/[\\/]+$/, "");
  return IS_WIN ? resolved.toLowerCase() : resolved;
}

function isLink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function existsAny(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function readLinkTarget(p) {
  try {
    const raw = fs.readlinkSync(p);
    return path.isAbsolute(raw) ? raw : path.resolve(path.dirname(p), raw);
  } catch {
    return null;
  }
}

function createDirLink(target, linkPath) {
  fs.symlinkSync(target, linkPath, IS_WIN ? "junction" : "dir");
}

function removeLinkSafely(linkPath) {
  if (IS_WIN) {
    // rmdir removes junction without touching target contents
    fs.rmdirSync(linkPath);
  } else {
    fs.unlinkSync(linkPath);
  }
}

function readJson(p, fallback = null) {
  try {
    const raw = fs.readFileSync(p, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else if (entry.isSymbolicLink()) {
      fs.copyFileSync(fs.realpathSync(s), d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function getPaths(hubRoot) {
  return {
    hubRoot,
    capDir: path.join(hubRoot, "capabilities"),
    prefDir: path.join(hubRoot, "preferences"),
    overlaysDir: path.join(hubRoot, "overlays"),
    providersDir: path.join(hubRoot, "providers"),
    legacyDir: path.join(hubRoot, "skills"),
    externalConf: path.join(hubRoot, "external.json"),
    globalConf: path.join(hubRoot, "global.json"),
    secretsDir: path.join(HOME, ".secrets", "skills"),
  };
}

function isHubManagedPath(P, targetPath) {
  const norm = normalizePath(targetPath);
  for (const r of [P.capDir, P.prefDir, P.legacyDir]) {
    const nr = normalizePath(r);
    if (norm.startsWith(nr + path.sep) || norm.startsWith(nr + "/")) return true;
  }
  return false;
}

function getAllProviders(P) {
  if (!fs.existsSync(P.providersDir)) return [];
  const files = fs
    .readdirSync(P.providersDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const list = [];
  for (const f of files) {
    const fp = path.join(P.providersDir, f);
    const j = readJson(fp);
    if (!j) continue;
    const id = j.id || path.basename(f, ".json");
    list.push({
      id,
      label: j.label || id.toUpperCase(),
      name: j.name || id,
      order: typeof j.order === "number" ? j.order : 99,
      enabled: typeof j.enabled === "boolean" ? j.enabled : true,
      globalPath: expandHome(j.globalPath || ""),
      rawGlobalPath: j.globalPath || "",
      projectPath: (j.projectPath || "").replace(/[\\/]+/g, path.sep),
      projectManifest: (j.projectManifest || "").replace(/[\\/]+/g, path.sep),
      reserved: Array.isArray(j.reserved) ? j.reserved : [],
      filePath: fp,
    });
  }
  return list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

function getEnabledProviders(P) {
  return getAllProviders(P).filter((p) => p.enabled);
}

function getAllReserved(P) {
  const set = new Set([".system", ".trash", "synced"]);
  for (const p of getAllProviders(P)) {
    for (const r of p.reserved) set.add(r);
  }
  return set;
}

function getExternalEntries(P) {
  const j = readJson(P.externalConf, {});
  return Array.isArray(j?.skills) ? j.skills : [];
}

function getGlobalExcludeSet(P) {
  const j = readJson(P.globalConf, {});
  const set = new Set();
  for (const n of j?.exclude || []) {
    if (n) set.add(String(n).toLowerCase());
  }
  return set;
}

function saveGlobalExclude(P, set) {
  const sorted = [...set].filter(Boolean).sort();
  writeJson(P.globalConf, { exclude: sorted });
}

function getAllHubSkills(P) {
  const extNames = new Set(getExternalEntries(P).map((e) => String(e.name || "").toLowerCase()));
  const reserved = getAllReserved(P);
  const out = [];
  for (const [dir, category, relRoot] of [
    [P.capDir, "cap", "capabilities"],
    [P.prefDir, "pref", "preferences"],
  ]) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || reserved.has(entry.name)) continue;
      out.push({
        name: entry.name,
        fullName: path.join(dir, entry.name),
        category,
        relRoot,
        isExternal: extNames.has(entry.name.toLowerCase()),
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function resolveHubSkill(P, name) {
  if (!name) return null;
  const low = name.toLowerCase();
  return getAllHubSkills(P).find((s) => s.name.toLowerCase() === low) || null;
}

function syncOverlay(P, skill, dryRun) {
  const ovFile = path.join(P.overlaysDir, `${skill.name}.md`);
  const dstLocal = path.join(skill.fullName, "LOCAL.md");
  if (fs.existsSync(ovFile)) {
    if (!dryRun) fs.copyFileSync(ovFile, dstLocal);
  } else if (fs.existsSync(dstLocal)) {
    if (!dryRun) fs.unlinkSync(dstLocal);
  }
}

function showHelp() {
  console.log(`skills-hub — Cross-platform AI agent skill manager (Win / macOS / Linux)
Usage: skills-hub <command> [args] [options]
   or: npx github:smdeveloper7/skills-hub <command>

[External Skills] (external.json -> capabilities/)
  install [skill] [--dry-run]            Download missing external skills + sync
  update  [skill] [--dry-run]            Re-download latest external skills + sync

[Global Sync] (providers/*.json)
  sync [skill] [--dry-run] [--force]     Sync active skills to enabled providers
  enable  <skill>                        Enable skill globally
  disable <skill>                        Disable skill globally (keep source)

[Project Scope] (cwd or --project <dir>)
  use   <skill> [--json]                 Link skill into current project
  unuse <skill>                          Remove skill from current project
  project list                           Show project-level skills

[Providers & Inspection]
  providers                              List registered providers
  provider enable|disable <id>           Toggle a provider in providers/<id>.json
  list | ls                              Show skills table (type/src/scope/providers)
  status                                 list + secrets check + untracked + git status
  secrets                                Check ~/.secrets/skills/<skill>.json
  import <skill> [--cap|--pref]          Import local skill into hub (default: pref)

[Skill Graph Router] (~/.secrets/skills/graph-of-skills.json)
  index                                  Build skill dependency & embedding graph (.gos-index.json)
  query "<text>" [--top N] [--bundle] [--json]  Retrieve top relevant skills via graph router
  groups [--apply] [--json]              Show manual & auto-labeled skill groups (--apply saves to groups/*.json)
  graph [--json]                         Inspect skill graph nodes and edges`);
}

async function cmdExternalFetch(P, skillFilter, forceUpdate, dryRun) {
  let entries = getExternalEntries(P);
  if (!entries.length) {
    console.log("No external skills defined in external.json.");
    return;
  }
  if (skillFilter) {
    entries = entries.filter((e) => e.name.toLowerCase() === skillFilter.toLowerCase());
    if (!entries.length) {
      console.error(`Error: '${skillFilter}' not found in external.json.`);
      process.exit(1);
    }
  }
  if (!dryRun) fs.mkdirSync(P.capDir, { recursive: true });

  const todo = [];
  for (const e of entries) {
    const dst = path.join(P.capDir, e.name);
    if (fs.existsSync(dst) && !forceUpdate) {
      console.log(`  [SKIP] ${e.name} (already installed)`);
      continue;
    }
    todo.push(e);
  }
  if (!todo.length) {
    console.log("All external skills are already installed. (Use 'skills-hub update' to refresh)");
    cmdSync(P, skillFilter, dryRun, false);
    return;
  }

  console.log(`=== skills-hub ${forceUpdate ? "update" : "install"} (${todo.length} skills) ===`);
  if (dryRun) {
    for (const e of todo) {
      console.log(`  [DRY RUN] ${e.name} <- ${e.url || `${e.repo} (${e.subpath || "."})`}`);
    }
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "skills-hub-"));
  const cloned = new Map();
  try {
    for (const e of todo) {
      if (e.url) {
        const res = await fetch(e.url);
        if (!res.ok) {
          console.error(`  [FAIL] ${e.name}: HTTP ${res.status} (${e.url})`);
          continue;
        }
        const dst = path.join(P.capDir, e.name);
        fs.mkdirSync(dst, { recursive: true });
        fs.writeFileSync(path.join(dst, "SKILL.md"), await res.text(), "utf8");
        console.log(`  [OK] ${e.name} -> capabilities/${e.name}/SKILL.md`);
        continue;
      }

      const repo = e.repo;
      const commit = e.commit || "";
      const ref = e.ref || "";
      const subpath = e.subpath || ".";
      const key = `${repo}|${commit}|${ref}`;
      if (!cloned.has(key)) {
        const repoTmp = path.join(tmpRoot, `repo_${cloned.size}`);
        console.log(`  [CLONE] ${repo}`);
        try {
          if (commit && !forceUpdate) {
            try {
              execFileSync("git", ["clone", "-q", "--filter=blob:none", "--no-checkout", repo, repoTmp], { stdio: "pipe" });
            } catch {
              execFileSync("git", ["clone", "-q", repo, repoTmp], { stdio: "pipe" });
            }
            execFileSync("git", ["-C", repoTmp, "checkout", "-q", commit], { stdio: "pipe" });
          } else if (ref) {
            execFileSync("git", ["clone", "-q", "--depth", "1", "--branch", ref, repo, repoTmp], { stdio: "pipe" });
          } else {
            execFileSync("git", ["clone", "-q", "--depth", "1", repo, repoTmp], { stdio: "pipe" });
          }
          cloned.set(key, repoTmp);
        } catch (err) {
          console.error(`  [FAIL] git clone failed: ${repo} (${err.message})`);
          continue;
        }
      }

      const repoDir = cloned.get(key);
      const srcDir = subpath === "." ? repoDir : path.join(repoDir, subpath);
      if (!fs.existsSync(srcDir)) {
        console.error(`  [FAIL] ${e.name}: subpath '${subpath}' not found`);
        continue;
      }
      const dst = path.join(P.capDir, e.name);
      fs.rmSync(dst, { recursive: true, force: true });
      copyDirRecursive(srcDir, dst);
      console.log(`  [OK] ${e.name} -> capabilities/${e.name}`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  cmdSync(P, skillFilter, dryRun, false);
}

function cmdSync(P, skillFilter, dryRun, forceReplace) {
  const targets = getEnabledProviders(P);
  const reserved = getAllReserved(P);
  const exclude = getGlobalExcludeSet(P);
  const allSkills = getAllHubSkills(P);

  if (!targets.length) {
    console.error(`Error: No enabled providers in ${P.providersDir}`);
    process.exit(1);
  }

  let activeSkills;
  if (skillFilter) {
    const found = allSkills.find((s) => s.name.toLowerCase() === skillFilter.toLowerCase());
    if (!found) {
      console.error(`Error: Skill '${skillFilter}' not found.`);
      process.exit(1);
    }
    if (exclude.has(found.name.toLowerCase())) {
      console.log(`Note: '${found.name}' is disabled globally (global.json). Run 'skills-hub enable ${found.name}'.`);
      return;
    }
    activeSkills = [found];
  } else {
    activeSkills = allSkills.filter((s) => !exclude.has(s.name.toLowerCase()));
  }

  for (const s of activeSkills) syncOverlay(P, s, dryRun);
  const activeSet = new Set(activeSkills.map((s) => s.name.toLowerCase()));
  const stats = { ok: 0, linked: 0, relinked: 0, pruned: 0, conflicts: 0 };

  console.log("=== skills-hub sync ===");
  console.log(`Source    : ${P.hubRoot} (${activeSkills.length} active / ${allSkills.length} total)`);
  console.log(`Providers : ${targets.map((t) => t.id).join(", ")}`);
  if (dryRun) console.log("Mode      : DRY RUN");

  for (const t of targets) {
    if (!t.globalPath) continue;
    console.log(`\n[${t.name} (${t.id})] ${t.globalPath}`);
    if (!fs.existsSync(t.globalPath) && !dryRun) {
      fs.mkdirSync(t.globalPath, { recursive: true });
    }

    if (!skillFilter && fs.existsSync(t.globalPath)) {
      for (const name of fs.readdirSync(t.globalPath)) {
        if (reserved.has(name)) continue;
        const full = path.join(t.globalPath, name);
        if (isLink(full)) {
          const jTarget = readLinkTarget(full);
          if (jTarget && isHubManagedPath(P, jTarget) && !activeSet.has(name.toLowerCase())) {
            if (!dryRun) removeLinkSafely(full);
            console.log(`  [PRUNE] ${name}`);
            stats.pruned++;
          }
        }
      }
    }

    for (const s of activeSkills) {
      const dst = path.join(t.globalPath, s.name);
      const normExp = normalizePath(s.fullName);
      if (existsAny(dst)) {
        if (isLink(dst)) {
          const cur = readLinkTarget(dst);
          if (normalizePath(cur) === normExp) {
            if (skillFilter) console.log(`  [OK] ${s.name}`);
            stats.ok++;
          } else {
            if (!dryRun) {
              removeLinkSafely(dst);
              createDirLink(s.fullName, dst);
            }
            console.log(`  [RELINK] ${s.name}`);
            stats.relinked++;
          }
        } else if (forceReplace) {
          if (!dryRun) {
            fs.rmSync(dst, { recursive: true, force: true });
            createDirLink(s.fullName, dst);
          }
          console.log(`  [REPLACE DIR] ${s.name}`);
          stats.relinked++;
        } else {
          console.error(`  [CONFLICT] ${s.name} exists as real directory (use --force)`);
          stats.conflicts++;
        }
      } else {
        if (!dryRun) createDirLink(s.fullName, dst);
        console.log(`  [LINK] ${s.name}`);
        stats.linked++;
      }
    }
  }

  console.log(`\n=== Summary ===\nOK: ${stats.ok} | Linked: ${stats.linked} | Relinked: ${stats.relinked} | Pruned: ${stats.pruned} | Conflicts: ${stats.conflicts}`);
  if (stats.conflicts > 0) process.exit(2);
}

function cmdGlobalToggle(P, skillName, enable, dryRun) {
  const skill = resolveHubSkill(P, skillName);
  if (!skill) {
    console.error(`Error: Skill '${skillName}' not found.`);
    process.exit(1);
  }
  const excl = getGlobalExcludeSet(P);
  const key = skill.name.toLowerCase();
  if (enable) {
    excl.delete(key);
    if (!dryRun) saveGlobalExclude(P, excl);
    console.log(`[GLOBAL ENABLE] ${skill.name}`);
    cmdSync(P, skill.name, dryRun, false);
  } else {
    excl.add(key);
    if (!dryRun) saveGlobalExclude(P, excl);
    console.log(`[GLOBAL DISABLE] ${skill.name}`);
    for (const t of getAllProviders(P)) {
      if (!t.globalPath) continue;
      const dst = path.join(t.globalPath, skill.name);
      if (isLink(dst) && isHubManagedPath(P, readLinkTarget(dst))) {
        if (!dryRun) removeLinkSafely(dst);
        console.log(`  [UNLINK] ${t.id}: ${dst}`);
      }
    }
  }
}

function getUniqueProjectPaths(P) {
  const map = new Map();
  for (const p of getEnabledProviders(P)) {
    if (!p.projectPath) continue;
    const k = p.projectPath.toLowerCase();
    if (!map.has(k)) map.set(k, { subPath: p.projectPath, labels: [p.label] });
    else map.get(k).labels.push(p.label);
  }
  return [...map.values()];
}

function cmdProjectUse(P, skillName, projectDir, useJson, dryRun) {
  const skill = resolveHubSkill(P, skillName);
  if (!skill) {
    console.error(`Error: Skill '${skillName}' not found.`);
    process.exit(1);
  }
  syncOverlay(P, skill, dryRun);
  const projRoot = path.resolve(projectDir);
  console.log(`=== skills-hub use (${skill.name}) ===\nProject: ${projRoot}`);

  if (useJson) {
    const mp = getEnabledProviders(P).find((p) => p.projectManifest);
    const jsonPath = path.join(projRoot, mp ? mp.projectManifest : path.join(".agents", "skills.json"));
    const data = readJson(jsonPath, { entries: [] }) || { entries: [] };
    const entries = Array.isArray(data.entries) ? data.entries : [];
    const relPath = `~/skills-hub/${skill.relRoot}`;
    let entry = entries.find((e) => e.path === relPath);
    if (!entry) {
      entry = { path: relPath, include_only: [skill.name] };
      entries.push(entry);
    } else {
      const inc = new Set(entry.include_only || []);
      inc.add(skill.name);
      entry.include_only = [...inc].sort();
    }
    if (!dryRun) writeJson(jsonPath, { entries });
    console.log(`  [UPDATED] ${jsonPath} (include_only += ${skill.name})`);
    return;
  }

  for (const pt of getUniqueProjectPaths(P)) {
    const dir = path.join(projRoot, pt.subPath);
    if (!dryRun) fs.mkdirSync(dir, { recursive: true });
    const dst = path.join(dir, skill.name);
    const label = `${pt.subPath} (${pt.labels.join("/")})`;
    if (existsAny(dst)) {
      if (isLink(dst)) {
        if (normalizePath(readLinkTarget(dst)) === normalizePath(skill.fullName)) {
          console.log(`  [OK] ${label} -> ${skill.name}`);
        } else {
          if (!dryRun) {
            removeLinkSafely(dst);
            createDirLink(skill.fullName, dst);
          }
          console.log(`  [RELINK] ${label} -> ${skill.name}`);
        }
      } else {
        console.error(`  [CONFLICT] ${dst} exists as real directory`);
      }
    } else {
      if (!dryRun) createDirLink(skill.fullName, dst);
      console.log(`  [LINK] ${label} -> ${skill.name}`);
    }
  }
}

function cmdProjectUnuse(P, skillName, projectDir, dryRun) {
  if (!skillName) {
    console.error("Usage: skills-hub unuse <skill>");
    process.exit(1);
  }
  const projRoot = path.resolve(projectDir);
  console.log(`=== skills-hub unuse (${skillName}) ===\nProject: ${projRoot}`);
  for (const pt of getUniqueProjectPaths(P)) {
    const dst = path.join(projRoot, pt.subPath, skillName);
    if (isLink(dst) && isHubManagedPath(P, readLinkTarget(dst))) {
      if (!dryRun) removeLinkSafely(dst);
      console.log(`  [UNLINK] ${pt.subPath}/${skillName}`);
    }
  }
  const jsonPath = path.join(projRoot, ".agents", "skills.json");
  if (fs.existsSync(jsonPath)) {
    const data = readJson(jsonPath);
    if (data?.entries) {
      let changed = false;
      for (const e of data.entries) {
        if (String(e.path || "").startsWith("~/skills-hub/") && Array.isArray(e.include_only)) {
          const next = e.include_only.filter((n) => n.toLowerCase() !== skillName.toLowerCase());
          if (next.length !== e.include_only.length) {
            e.include_only = next;
            changed = true;
          }
        }
      }
      if (changed && !dryRun) {
        writeJson(jsonPath, data);
        console.log(`  [UPDATED] .agents/skills.json (removed ${skillName})`);
      }
    }
  }
}

function cmdProjectList(P, projectDir) {
  const projRoot = path.resolve(projectDir);
  console.log(`=== Project Skills: ${projRoot} ===`);
  for (const pt of getUniqueProjectPaths(P)) {
    const dir = path.join(projRoot, pt.subPath);
    console.log(`\n[${pt.subPath} (${pt.labels.join("/")})]`);
    if (!fs.existsSync(dir)) {
      console.log("  (not configured)");
      continue;
    }
    const items = fs.readdirSync(dir);
    if (!items.length) console.log("  (empty)");
    for (const it of items) {
      const full = path.join(dir, it);
      console.log(`  - ${it} (${isLink(full) ? `Link -> ${readLinkTarget(full)}` : "RealDir"})`);
    }
  }
}

function cmdProvidersList(P) {
  const list = getAllProviders(P);
  console.log(
    `${"ID".padEnd(14)} ${"LABEL".padEnd(8)} ${"STATUS".padEnd(8)} ${"GLOBAL PATH".padEnd(30)} PROJECT PATH`,
  );
  console.log("-".repeat(80));
  for (const p of list) {
    console.log(
      `${p.id.padEnd(14)} ${p.label.padEnd(8)} ${(p.enabled ? "ON" : "OFF").padEnd(8)} ${p.rawGlobalPath.padEnd(30)} ${p.projectPath}`,
    );
  }
}

function cmdProviderToggle(P, id, enable) {
  const p = getAllProviders(P).find((x) => x.id.toLowerCase() === String(id || "").toLowerCase());
  if (!p) {
    console.error(`Error: Provider '${id}' not found in ${P.providersDir}`);
    process.exit(1);
  }
  const j = readJson(p.filePath);
  j.enabled = enable;
  writeJson(p.filePath, j);
  console.log(`[PROVIDER ${enable ? "ENABLED" : "DISABLED"}] ${p.id}`);
}

function cmdSecrets(P) {
  console.log(`=== Skill Secrets (${P.secretsDir}) ===`);
  let count = 0;
  for (const s of getAllHubSkills(P)) {
    const ex = path.join(s.fullName, "config.example.json");
    const sec = path.join(P.secretsDir, `${s.name}.json`);
    if (fs.existsSync(ex) || fs.existsSync(sec)) {
      count++;
      const st = fs.existsSync(sec) ? "OK" : "MISSING (copy config.example.json)";
      console.log(`  ${s.name.padEnd(22)} ${st}`);
    }
  }
  if (!count) console.log("  (no secret configs defined)");
}

function cmdList(P) {
  const targets = getEnabledProviders(P);
  const excl = getGlobalExcludeSet(P);
  const skills = getAllHubSkills(P);
  const installed = new Set(skills.map((s) => s.name.toLowerCase()));

  let hdr = `${"SKILL".padEnd(21)} ${"TYPE".padEnd(5)} ${"SRC".padEnd(4)} ${"SCOPE".padEnd(8)}`;
  for (const t of targets) hdr += ` ${t.label.padEnd(7)}`;
  console.log(hdr);
  console.log("-".repeat(hdr.length + 2));

  for (const s of skills) {
    const normExp = normalizePath(s.fullName);
    const scope = excl.has(s.name.toLowerCase()) ? "project" : "global";
    const src = s.isExternal ? "ext" : "git";
    let row = `${s.name.padEnd(21)} ${s.category.padEnd(5)} ${src.padEnd(4)} ${scope.padEnd(8)}`;
    for (const t of targets) {
      const dst = path.join(t.globalPath, s.name);
      let mark;
      if (!existsAny(dst)) mark = scope === "project" ? "-" : "MISS";
      else if (isLink(dst)) mark = normalizePath(readLinkTarget(dst)) === normExp ? "OK" : "OTHER";
      else mark = "REAL!";
      row += ` ${mark.padEnd(7)}`;
    }
    console.log(row);
  }

  const missing = getExternalEntries(P).filter((e) => !installed.has(e.name.toLowerCase()));
  if (missing.length) {
    console.log("\n[Missing external skills — run 'skills-hub install']");
    for (const m of missing) console.log(`  - ${m.name} (${m.url || m.repo})`);
  }

  const capN = skills.filter((s) => s.category === "cap").length;
  const prefN = skills.filter((s) => s.category === "pref").length;
  console.log(`\nTotal: ${skills.length} skills (capabilities: ${capN}, preferences: ${prefN}) | providers: ${targets.length} active`);
}

function cmdStatus(P) {
  cmdList(P);
  cmdSecrets(P);
  const targets = getEnabledProviders(P);
  const reserved = getAllReserved(P);
  const hubNames = new Set(getAllHubSkills(P).map((s) => s.name.toLowerCase()));
  const untracked = [];
  for (const t of targets) {
    if (!fs.existsSync(t.globalPath)) continue;
    for (const entry of fs.readdirSync(t.globalPath, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || reserved.has(entry.name)) continue;
      const full = path.join(t.globalPath, entry.name);
      if (entry.isDirectory() && !isLink(full) && !hubNames.has(entry.name.toLowerCase())) {
        untracked.push(`${t.id}: ${entry.name}`);
      }
    }
  }
  if (untracked.length) {
    console.log("\n[Untracked local skills — 'skills-hub import <name>']");
    for (const u of untracked) console.log(`  - ${u}`);
  }
  console.log(`\n=== Git Status (${P.hubRoot}) ===`);
  try {
    const out = execFileSync("git", ["-C", P.hubRoot, "status", "-s"], { encoding: "utf8" }).trim();
    console.log(out || "  (clean)");
  } catch {
    console.log("  (not a git repo)");
  }
}

function cmdImport(P, skillName, category) {
  if (!skillName) {
    console.error("Usage: skills-hub import <skill> [--cap|--pref]");
    process.exit(1);
  }
  if (resolveHubSkill(P, skillName)) {
    console.error(`Error: '${skillName}' already exists in skills-hub.`);
    process.exit(1);
  }
  let found = null;
  for (const t of getAllProviders(P)) {
    const cand = path.join(t.globalPath, skillName);
    if (existsAny(cand) && !isLink(cand)) {
      found = cand;
      break;
    }
  }
  if (!found) {
    console.error(`Error: Real folder '${skillName}' not found in registered providers.`);
    process.exit(1);
  }
  const dest = path.join(category === "cap" ? P.capDir : P.prefDir, skillName);
  console.log(`[IMPORT] ${found} -> ${dest}`);
  copyDirRecursive(found, dest);
  cmdSync(P, skillName, false, true);
}

// ===== Main =====
const argv = process.argv.slice(2);
let dryRun = false;
let forceReplace = false;
let useJson = false;
let useBundle = false;
let applyFlag = false;
let topN = 4;
let importCat = "pref";
let projectDir = process.cwd();
const pos = [];

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--dry-run" || a === "-n") dryRun = true;
  else if (a === "--force" || a === "-f") forceReplace = true;
  else if (a === "--json") useJson = true;
  else if (a === "--bundle") useBundle = true;
  else if (a === "--apply") applyFlag = true;
  else if ((a === "--top" || a === "-k") && i + 1 < argv.length) topN = Number(argv[++i]) || 4;
  else if (a === "--cap" || a === "--capability") importCat = "cap";
  else if (a === "--pref" || a === "--preference") importCat = "pref";
  else if ((a === "--project" || a === "-p") && i + 1 < argv.length) projectDir = argv[++i];
  else if (a === "--help" || a === "-h") { showHelp(); process.exit(0); }
  else pos.push(a);
}

if (!pos.length) {
  showHelp();
  process.exit(0);
}

const cmd = pos[0].toLowerCase();
const autoClone = ["install", "sync", "update", "status", "list", "ls"].includes(cmd);
const P = getPaths(resolveHubRoot(autoClone));

switch (cmd) {
  case "help": showHelp(); break;
  case "list":
  case "ls": cmdList(P); break;
  case "status": cmdStatus(P); break;
  case "secrets": cmdSecrets(P); break;
  case "providers": cmdProvidersList(P); break;
  case "provider": {
    const sub = (pos[1] || "list").toLowerCase();
    if (sub === "list" || sub === "ls") cmdProvidersList(P);
    else if (sub === "enable" || sub === "on") cmdProviderToggle(P, pos[2], true);
    else if (sub === "disable" || sub === "off") cmdProviderToggle(P, pos[2], false);
    else { console.error("Usage: skills-hub provider list | enable <id> | disable <id>"); process.exit(1); }
    break;
  }
  case "install": await cmdExternalFetch(P, pos[1] || "", false, dryRun); break;
  case "update": await cmdExternalFetch(P, pos[1] || "", true, dryRun); break;
  case "sync": cmdSync(P, pos[1] || "", dryRun, forceReplace); break;
  case "enable": cmdGlobalToggle(P, pos[1], true, dryRun); break;
  case "disable": cmdGlobalToggle(P, pos[1], false, dryRun); break;
  case "use": cmdProjectUse(P, pos[1], projectDir, useJson, dryRun); break;
  case "unuse": cmdProjectUnuse(P, pos[1], projectDir, dryRun); break;
  case "project": {
    const sub = (pos[1] || "list").toLowerCase();
    if (sub === "list" || sub === "ls") cmdProjectList(P, projectDir);
    else if (sub === "add" || sub === "use") cmdProjectUse(P, pos[2], projectDir, useJson, dryRun);
    else if (sub === "remove" || sub === "unuse") cmdProjectUnuse(P, pos[2], projectDir, dryRun);
    else { console.error("Usage: skills-hub project list | use <skill> | unuse <skill>"); process.exit(1); }
    break;
  }
  case "import": cmdImport(P, pos[1], importCat); break;
  case "index": {
    const skills = getAllHubSkills(P);
    console.log(`=== skills-hub index (${skills.length} skills) ===`);
    const { indexPath, indexData } = await buildSkillIndex(P.hubRoot, skills);
    const depCount = indexData.edges.filter((e) => e.type === "depends_on").length;
    const relCount = indexData.edges.filter((e) => e.type === "related_to").length;
    const grpCount = (indexData.groups || []).filter((g) => g.id !== "standalone").length;
    console.log(`Built ${indexPath}`);
    console.log(`Model: ${indexData.model} (dim=${indexData.dim}) | Nodes: ${indexData.nodes.length} | Groups: ${grpCount} | Edges: ${depCount} depends_on, ${relCount} related_to (threshold=${indexData.semanticThreshold})`);
    break;
  }
  case "groups": {
    if (applyFlag) {
      const written = applyAutoGroupsToDisk(P.hubRoot);
      if (!written.length) {
        console.log("No new auto-labeled groups to write.");
      } else {
        for (const w of written) console.log(`  [${w.action.toUpperCase()}] ${w.file}`);
      }
      break;
    }
    const g = loadSkillGraph(P.hubRoot);
    if (useJson) {
      console.log(JSON.stringify(g.groups, null, 2));
    } else {
      console.log(`=== Skill Groups (${g.groups.length} groups | model=${g.model}) ===\n`);
      for (const grp of g.groups) {
        console.log(`[${grp.id}] (${grp.source}) — ${grp.label}`);
        console.log(`  members (${grp.members.length}): ${grp.members.join(", ")}`);
        if (grp.autoAdded?.length && grp.source === "manual") {
          console.log(`  auto-added: ${grp.autoAdded.map((a) => `${a.name}(${a.similarity})`).join(", ")}`);
        }
      }
      console.log("\nTip: Run 'skills-hub groups --apply' to save auto-discovered groups into groups/*.json");
    }
    break;
  }
  case "query": {
    const q = pos.slice(1).join(" ").trim();
    if (!q) {
      console.error('Usage: skills-hub query "<task description>" [--top N] [--bundle] [--json]');
      process.exit(1);
    }
    const out = await querySkillIndex(P.hubRoot, q, { topN, bundle: useBundle });
    if (useJson) {
      console.log(JSON.stringify(out, null, 2));
    } else if (useBundle) {
      console.log(out.bundle);
    } else {
      console.log(`Query: "${out.query}" (model: ${out.model})\n`);
      console.log(`${"#".padEnd(3)} ${"SKILL".padEnd(21)} ${"TYPE".padEnd(5)} ${"SCORE".padEnd(7)} ${"COS".padEnd(7)} WHY`);
      console.log("-".repeat(72));
      out.results.forEach((r, i) => {
        console.log(
          `${String(i + 1).padEnd(3)} ${r.name.padEnd(21)} ${r.category.padEnd(5)} ${r.score.toFixed(3).padEnd(7)} ${r.cosine.toFixed(3).padEnd(7)} ${r.reason}`,
        );
      });
    }
    break;
  }
  case "graph": {
    const g = loadSkillGraph(P.hubRoot);
    if (useJson) {
      console.log(JSON.stringify(g, null, 2));
    } else {
      console.log(`=== Skill Graph (${g.nodes.length} nodes, ${g.edges.length} edges | model=${g.model}) ===\n`);
      const deps = g.edges.filter((e) => e.type === "depends_on");
      const rels = g.edges.filter((e) => e.type === "related_to");
      console.log(`[depends_on (${deps.length})]`);
      if (!deps.length) console.log("  (none)");
      for (const e of deps) console.log(`  ${e.from} --> ${e.to}`);
      console.log(`\n[related_to (${rels.length}, cosine >= ${g.semanticThreshold})]`);
      for (const e of rels) console.log(`  ${e.from} <-> ${e.to} (${e.weight})`);
    }
    break;
  }
  default:
    if (pos[1]?.toLowerCase() === "sync") cmdSync(P, pos[0], dryRun, forceReplace);
    else {
      console.error(`Unknown command: ${pos.join(" ")}`);
      showHelp();
      process.exit(1);
    }
}
