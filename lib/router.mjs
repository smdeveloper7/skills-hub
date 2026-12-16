/**
 * Lightweight Graph-of-Skills Router for skills-hub (Zero npm dependencies).
 *
 * Implements:
 *   1. Offline indexing: SKILL.md parsing + typed dependency/semantic graph + OpenAI-compatible embeddings
 *      (supports E5 "query: " / "passage: " prefixes and safe 512-token truncation).
 *   2. Online retrieval: Hybrid seeding (semantic + lexical) + dependency-aware graph propagation.
 *   3. Graph inspection: ASCII & JSON export ({ nodes, edges }) for dashboards.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_SECRET_PATH = path.join(os.homedir(), ".secrets", "skills", "graph-of-skills.json");

export function loadRouterConfig() {
  let fileCfg = {};
  const secretPath = process.env.GOS_CONFIG_PATH || DEFAULT_SECRET_PATH;
  if (fs.existsSync(secretPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(secretPath, "utf8").replace(/^\uFEFF/, ""));
    } catch (e) {
      throw new Error(`Failed to parse ${secretPath}: ${e.message}`);
    }
  }
  const baseUrl = (process.env.OPENAI_BASE_URL || fileCfg.OPENAI_BASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.OPENAI_API_KEY || fileCfg.OPENAI_API_KEY || "";
  const model = process.env.GOS_EMBEDDING_MODEL || fileCfg.GOS_EMBEDDING_MODEL || "";
  const queryPrefix =
    process.env.GOS_QUERY_PREFIX !== undefined
      ? process.env.GOS_QUERY_PREFIX
      : fileCfg.QUERY_PREFIX ?? "";
  const passagePrefix =
    process.env.GOS_PASSAGE_PREFIX !== undefined
      ? process.env.GOS_PASSAGE_PREFIX
      : fileCfg.PASSAGE_PREFIX ?? "";
  const maxPassageChars = Number(process.env.GOS_MAX_PASSAGE_CHARS || fileCfg.MAX_PASSAGE_CHARS || 620);

  return { secretPath, baseUrl, apiKey, model, queryPrefix, passagePrefix, maxPassageChars };
}

function parseSkillMarkdown(skillMdPath) {
  const raw = fs.readFileSync(skillMdPath, "utf8").replace(/^\uFEFF/, "");
  let name = "";
  let description = "";
  let body = raw;

  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2];
    const nameM = fm.match(/^name:\s*(.+)$/m);
    if (nameM) name = nameM[1].trim().replace(/^['"]|['"]$/g, "");

    const lines = fm.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^description:\s*(.*)$/);
      if (m) {
        const rest = m[1].trim();
        if (rest === ">" || rest === ">-" || rest === "|" || rest === "|-" || rest === "") {
          const buf = [];
          for (let j = i + 1; j < lines.length; j++) {
            if (/^\s+/.test(lines[j])) buf.push(lines[j].trim());
            else if (lines[j].trim() === "") buf.push("");
            else break;
          }
          description = buf.join(" ").replace(/\s+/g, " ").trim();
        } else {
          description = rest.replace(/^['"]|['"]$/g, "").trim();
        }
        break;
      }
    }
  }

  const headings = [];
  for (const line of body.split(/\r?\n/)) {
    const hm = line.match(/^#{1,3}\s+(.+)$/);
    if (hm) headings.push(hm[1].trim());
    if (headings.length >= 10) break;
  }

  return { name, description, headings, body, raw };
}

function listSkillScripts(skillDir) {
  const out = [];
  const check = (dir, rel = "") => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".") || e.name === "__pycache__" || e.name === "node_modules") continue;
      if (e.isFile() && /\.(py|mjs|js|ps1|sh)$/.test(e.name)) {
        out.push(rel ? `${rel}/${e.name}` : e.name);
      }
    }
  };
  check(skillDir);
  check(path.join(skillDir, "scripts"), "scripts");
  return out;
}

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9가-힣_]+/)
    .filter((t) => t.length >= 2);
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

async function embedTexts(cfg, texts) {
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.model) {
    throw new Error(
      `Embedding config incomplete. Set OPENAI_BASE_URL, OPENAI_API_KEY, GOS_EMBEDDING_MODEL in env or ${cfg.secretPath}`,
    );
  }
  const res = await fetch(`${cfg.baseUrl}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({ model: cfg.model, input: texts }),
  });
  if (!res.ok) {
    const errTxt = (await res.text()).slice(0, 300);
    throw new Error(`Embedding HTTP ${res.status}: ${errTxt}`);
  }
  const j = await res.json();
  return j.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
}

export async function buildSkillIndex(hubRoot, skills) {
  const cfg = loadRouterConfig();
  const nodes = [];

  for (const s of skills) {
    const skillMd = path.join(s.fullName, "SKILL.md");
    if (!fs.existsSync(skillMd)) continue;
    const parsed = parseSkillMarkdown(skillMd);
    const scripts = listSkillScripts(s.fullName);

    // Compact passage tailored for 512-token embedding models (e.g. e5-multilingual-large)
    const rawPassage = [
      `skill: ${s.name}`,
      parsed.description,
      parsed.headings.length ? `sections: ${parsed.headings.slice(0, 6).join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" | ");
    const passage = rawPassage.slice(0, cfg.maxPassageChars);

    nodes.push({
      name: s.name,
      category: s.category,
      relRoot: s.relRoot,
      isExternal: s.isExternal,
      skillPath: skillMd,
      description: parsed.description,
      headings: parsed.headings,
      scripts,
      passage,
      _bodyLower: parsed.body.toLowerCase(),
    });
  }

  // Batch embed all skills (small batch size to stay friendly to vLLM)
  const batchSize = 8;
  for (let i = 0; i < nodes.length; i += batchSize) {
    const chunk = nodes.slice(i, i + batchSize);
    const inputs = chunk.map((n) => `${cfg.passagePrefix}${n.passage}`);
    const vectors = await embedTexts(cfg, inputs);
    for (let k = 0; k < chunk.length; k++) {
      chunk[k].embedding = vectors[k];
    }
  }

  // Build typed directed graph edges:
  //   1) depends_on: explicit mention of another skill name in SKILL.md body
  //   2) related_to: top semantic neighbors above adaptive cosine threshold
  const edges = [];
  const nameList = nodes.map((n) => n.name);

  for (const src of nodes) {
    for (const targetName of nameList) {
      if (targetName === src.name) continue;
      // Match exact hyphenated/word boundary reference to another skill
      const escaped = targetName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(^|[^a-z0-9_-])${escaped}([^a-z0-9_-]|$)`, "i");
      if (re.test(src._bodyLower)) {
        edges.push({ from: src.name, to: targetName, type: "depends_on", weight: 1.0 });
      }
    }
  }

  // Compute pairwise similarities to build sparse semantic neighbor edges
  const allSims = [];
  const pairSims = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const sims = [];
    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const sim = cosine(nodes[i].embedding, nodes[j].embedding);
      sims.push({ to: nodes[j].name, sim });
      if (i < j) allSims.push(sim);
    }
    sims.sort((a, b) => b.sim - a.sim);
    pairSims.set(nodes[i].name, sims);
  }

  // Adaptive threshold: mean + 1.1 * std (handles E5's compressed high baseline cleanly)
  const mean = allSims.length ? allSims.reduce((a, b) => a + b, 0) / allSims.length : 0.82;
  const variance = allSims.length
    ? allSims.reduce((a, b) => a + (b - mean) ** 2, 0) / allSims.length
    : 0.001;
  const threshold = Math.max(0.75, mean + 1.15 * Math.sqrt(variance));

  const depSet = new Set(edges.map((e) => `${e.from}->${e.to}`));
  for (const src of nodes) {
    const top = (pairSims.get(src.name) || []).filter((x) => x.sim >= threshold).slice(0, 2);
    for (const nb of top) {
      if (!depSet.has(`${src.name}->${nb.to}`)) {
        edges.push({
          from: src.name,
          to: nb.to,
          type: "related_to",
          weight: Number(nb.sim.toFixed(4)),
        });
      }
    }
  }

  const indexData = {
    version: 1,
    builtAt: new Date().toISOString(),
    model: cfg.model,
    dim: nodes[0]?.embedding?.length || 0,
    semanticThreshold: Number(threshold.toFixed(4)),
    nodes: nodes.map(({ _bodyLower, ...rest }) => rest),
    edges,
  };

  const indexPath = path.join(hubRoot, ".gos-index.json");
  fs.writeFileSync(indexPath, JSON.stringify(indexData, null, 2) + "\n", "utf8");
  return { indexPath, indexData };
}

export async function querySkillIndex(hubRoot, query, opts = {}) {
  const indexPath = path.join(hubRoot, ".gos-index.json");
  if (!fs.existsSync(indexPath)) {
    throw new Error("Skill graph index not found. Run 'skills-hub index' first.");
  }
  const idx = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  const cfg = loadRouterConfig();
  const topN = opts.topN || 4;
  const maxChars = opts.maxChars || 9000;

  const [qVec] = await embedTexts(cfg, [`${cfg.queryPrefix}${query}`]);
  const qTokens = tokenize(query);

  // 1. Hybrid seeding: semantic cosine + lexical match
  const rawSims = idx.nodes.map((n) => cosine(qVec, n.embedding));
  const minS = Math.min(...rawSims);
  const maxS = Math.max(...rawSims);
  const span = Math.max(maxS - minS, 1e-6);

  const seedScores = new Map();
  const rawCosMap = new Map();
  const reasons = new Map();

  for (let i = 0; i < idx.nodes.length; i++) {
    const n = idx.nodes[i];
    const cos = rawSims[i];
    const normSem = (cos - minS) / span;
    rawCosMap.set(n.name, cos);

    const docText = `${n.name} ${n.description} ${(n.headings || []).join(" ")}`.toLowerCase();
    let lexHits = 0;
    for (const tok of qTokens) {
      if (n.name.toLowerCase().includes(tok)) lexHits += 2;
      else if (docText.includes(tok)) lexHits += 1;
    }
    const lexScore = qTokens.length ? Math.min(1, lexHits / (qTokens.length * 1.5)) : 0;
    const combined = 0.72 * normSem + 0.28 * lexScore;
    seedScores.set(n.name, combined);
    reasons.set(n.name, lexScore > 0.25 ? "semantic+keyword" : "semantic");
  }

  // 2. Dependency-aware graph propagation (follows depends_on & related_to from top seeds)
  const finalScores = new Map(seedScores);
  const topSeeds = [...seedScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  for (const [seedName, seedScore] of topSeeds) {
    if (seedScore < 0.45) continue;
    for (const e of idx.edges) {
      if (e.from !== seedName) continue;
      const boost = e.type === "depends_on" ? seedScore * 0.45 : seedScore * 0.18;
      const prev = finalScores.get(e.to) || 0;
      if (prev + boost > prev) {
        finalScores.set(e.to, prev + boost);
        const tag = e.type === "depends_on" ? `dep-of:${seedName}` : `rel:${seedName}`;
        const prevR = reasons.get(e.to);
        reasons.set(e.to, prevR ? `${prevR}, ${tag}` : tag);
      }
    }
  }

  const nodeMap = new Map(idx.nodes.map((n) => [n.name, n]));
  const ranked = [...finalScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([name, score]) => {
      const n = nodeMap.get(name);
      return {
        name,
        category: n.category,
        score: Number(score.toFixed(4)),
        cosine: Number((rawCosMap.get(name) || 0).toFixed(4)),
        reason: reasons.get(name) || "semantic",
        description: n.description,
        skillPath: n.skillPath,
        scripts: n.scripts || [],
      };
    });

  let bundle = null;
  if (opts.bundle) {
    const parts = [];
    let used = 0;
    for (const r of ranked) {
      if (!fs.existsSync(r.skillPath)) continue;
      const content = fs.readFileSync(r.skillPath, "utf8");
      const header = `=== SKILL: ${r.name} (score=${r.score}, cos=${r.cosine}, why=${r.reason}) ===\nSource: ${r.skillPath}\n`;
      const budget = Math.max(0, maxChars - used - header.length - 40);
      if (budget < 200) break;
      const snippet = content.length > budget ? content.slice(0, budget) + "\n...[truncated]" : content;
      parts.push(header + snippet);
      used += header.length + snippet.length;
    }
    bundle = parts.join("\n\n");
  }

  return { query, model: idx.model, results: ranked, bundle };
}

export function loadSkillGraph(hubRoot) {
  const indexPath = path.join(hubRoot, ".gos-index.json");
  if (!fs.existsSync(indexPath)) {
    throw new Error("Skill graph index not found. Run 'skills-hub index' first.");
  }
  const idx = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  return {
    builtAt: idx.builtAt,
    model: idx.model,
    dim: idx.dim,
    semanticThreshold: idx.semanticThreshold,
    nodes: idx.nodes.map(({ embedding, ...rest }) => rest),
    edges: idx.edges,
  };
}
