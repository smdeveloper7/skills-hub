/**
 * Lightweight Hybrid Skill Graph Router for skills-hub (Zero npm dependencies).
 *
 * Implements:
 *   1. Offline indexing (`skills-hub index`):
 *      - Deterministic SKILL.md parsing + OpenAI-compatible embeddings (E5 prefix & 512-token safe).
 *      - Typed directed graph edges: `depends_on` (explicit reference) + `related_to` (adaptive cosine).
 *      - Group labeling: keeps manual `groups/*.json` assignments and auto-labels any unlabeled skills
 *        via existing group centroid matching + weighted Label Propagation community detection.
 *   2. Online retrieval (`skills-hub query`):
 *      - Layer 1: Deterministic rule matching from `groups/*.json` (`required` / `conditional`).
 *      - Layer 2: Hybrid seeding (semantic + lexical) + dependency-aware graph propagation.
 *   3. Group & graph inspection (`skills-hub groups`, `skills-hub graph`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_SECRET_PATH = path.join(os.homedir(), ".secrets", "skills", "graph-of-skills.json");

const STOPWORDS = new Set([
  "skill", "skills", "use", "when", "user", "users", "want", "wants", "with", "from", "that",
  "this", "into", "your", "their", "about", "using", "based", "without", "only", "also", "more",
  "work", "create", "build", "make", "edit", "help", "helps", "tool", "tools", "file", "files",
  "guide", "guides", "system", "code", "data", "text", "task", "tasks", "like", "such", "each",
  "사용", "작업", "때문", "관련", "위해", "대한", "통해", "하는", "있는", "경우", "같은", "요청",
  "기준", "으로", "에서", "하고", "또는", "모든", "필요", "생성", "수정", "정리", "조회", "확인",
]);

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

export function loadManualGroups(hubRoot) {
  const groupsDir = path.join(hubRoot, "groups");
  if (!fs.existsSync(groupsDir)) return [];
  const files = fs
    .readdirSync(groupsDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const out = [];
  for (const f of files) {
    try {
      const fp = path.join(groupsDir, f);
      const j = JSON.parse(fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, ""));
      const id = String(j.id || path.basename(f, ".json")).trim();
      out.push({
        id,
        label: String(j.label || id),
        description: String(j.description || ""),
        keywords: Array.isArray(j.keywords) ? j.keywords.map(String) : [],
        required: Array.isArray(j.required) ? j.required.map(String) : [],
        conditional: Array.isArray(j.conditional) ? j.conditional : [],
        candidates: Array.isArray(j.candidates) ? j.candidates.map(String) : [],
        filePath: fp,
      });
    } catch {
      // skip malformed group json
    }
  }
  return out;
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

function meanVector(vectors) {
  if (!vectors.length) return [];
  const dim = vectors[0].length;
  const avg = new Array(dim).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < dim; i++) avg[i] += v[i];
  }
  for (let i = 0; i < dim; i++) avg[i] /= vectors.length;
  return avg;
}

function extractClusterKeywords(memberNodes, limit = 3) {
  const freq = new Map();
  for (const n of memberNodes) {
    // Skill name parts carry higher weight than description tokens
    for (const tok of tokenize(n.name.replace(/-/g, " "))) {
      if (STOPWORDS.has(tok) || /^\d+$/.test(tok)) continue;
      freq.set(tok, (freq.get(tok) || 0) + 3);
    }
    const seen = new Set();
    for (const tok of tokenize(n.description)) {
      if (STOPWORDS.has(tok) || /^\d+$/.test(tok) || seen.has(tok)) continue;
      seen.add(tok);
      freq.set(tok, (freq.get(tok) || 0) + 1);
    }
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([tok]) => tok);
}

/**
 * Weighted Label Propagation on undirected projection of graph edges.
 * Deterministically assigns community labels to nodes without requiring preset K.
 */
function runLabelPropagation(nodeNames, edges, maxIter = 20) {
  const adj = new Map(nodeNames.map((n) => [n, new Map()]));
  for (const e of edges) {
    if (!adj.has(e.from) || !adj.has(e.to)) continue;
    const w = e.type === "depends_on" ? 1.25 : Number(e.weight || 0.85);
    adj.get(e.from).set(e.to, (adj.get(e.from).get(e.to) || 0) + w);
    adj.get(e.to).set(e.from, (adj.get(e.to).get(e.from) || 0) + w);
  }

  const label = new Map(nodeNames.map((n, i) => [n, i]));
  // Process higher-degree hubs first for stable deterministic convergence
  const order = [...nodeNames].sort((a, b) => adj.get(b).size - adj.get(a).size || a.localeCompare(b));

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    for (const u of order) {
      const neighbors = adj.get(u);
      if (!neighbors.size) continue;
      const scores = new Map();
      for (const [v, w] of neighbors.entries()) {
        const lv = label.get(v);
        scores.set(lv, (scores.get(lv) || 0) + w);
      }
      let bestLabel = label.get(u);
      let bestScore = -1;
      for (const [lv, sc] of scores.entries()) {
        if (sc > bestScore + 1e-9 || (Math.abs(sc - bestScore) <= 1e-9 && lv < bestLabel)) {
          bestScore = sc;
          bestLabel = lv;
        }
      }
      if (bestLabel !== label.get(u)) {
        label.set(u, bestLabel);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const groups = new Map();
  for (const n of nodeNames) {
    const lv = label.get(n);
    if (!groups.has(lv)) groups.set(lv, []);
    groups.get(lv).push(n);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

function buildGroupsAndLabels(hubRoot, nodes, edges, semanticThreshold) {
  const manualGroups = loadManualGroups(hubRoot);
  const nodeMap = new Map(nodes.map((n) => [n.name, n]));
  const assigned = new Map(); // skillName -> { groupId, source }

  const groupSummaries = [];
  const manualCentroids = [];

  // 1. Register manual groups from groups/*.json
  for (const g of manualGroups) {
    const members = new Set();
    for (const s of g.required) if (nodeMap.has(s)) members.add(s);
    for (const c of g.conditional) {
      for (const s of c.skills || []) if (nodeMap.has(s)) members.add(s);
    }
    for (const s of g.candidates) if (nodeMap.has(s)) members.add(s);

    for (const m of members) {
      if (!assigned.has(m)) assigned.set(m, { groupId: g.id, source: "manual" });
    }
    const vecs = [...members].map((m) => nodeMap.get(m).embedding).filter(Boolean);
    const centroid = vecs.length ? meanVector(vecs) : null;
    if (centroid) manualCentroids.push({ id: g.id, centroid });

    groupSummaries.push({
      id: g.id,
      label: g.label,
      source: "manual",
      keywords: g.keywords,
      required: g.required,
      conditional: g.conditional,
      members: [...members].sort(),
      autoAdded: [],
    });
  }

  // 2. Auto-assign unlabeled skills to nearest manual group if centroid similarity >= threshold
  const unlabeled = nodes.filter((n) => !assigned.has(n.name));
  const stillUnlabeled = [];
  for (const n of unlabeled) {
    let best = null;
    for (const mc of manualCentroids) {
      const sim = cosine(n.embedding, mc.centroid);
      if (sim >= semanticThreshold - 0.015 && (!best || sim > best.sim)) {
        best = { id: mc.id, sim };
      }
    }
    if (best) {
      assigned.set(n.name, { groupId: best.id, source: "auto-centroid" });
      const gs = groupSummaries.find((g) => g.id === best.id);
      if (gs) {
        if (!gs.members.includes(n.name)) gs.members.push(n.name);
        gs.autoAdded.push({ name: n.name, similarity: Number(best.sim.toFixed(4)) });
      }
    } else {
      stillUnlabeled.push(n);
    }
  }

  // 3. Run Label Propagation on remaining unlabeled skills to discover auto-clusters
  if (stillUnlabeled.length > 0) {
    const remNames = stillUnlabeled.map((n) => n.name);
    const remSet = new Set(remNames);
    const subEdges = edges.filter((e) => remSet.has(e.from) && remSet.has(e.to));
    const communities = runLabelPropagation(remNames, subEdges);

    let autoIdx = 1;
    const standalone = [];
    for (const comm of communities) {
      if (comm.length < 2) {
        standalone.push(...comm);
        continue;
      }
      const memberNodes = comm.map((name) => nodeMap.get(name));
      const keywords = extractClusterKeywords(memberNodes, 3);
      const slug = keywords.slice(0, 2).join("-").replace(/[^a-z0-9가-힣-]/g, "") || `cluster-${autoIdx}`;
      const id = `auto-${slug}`;
      autoIdx++;
      for (const name of comm) {
        assigned.set(name, { groupId: id, source: "auto-lpa" });
      }
      groupSummaries.push({
        id,
        label: keywords.join(" / "),
        source: "auto-lpa",
        keywords,
        required: [],
        conditional: [],
        members: [...comm].sort(),
        autoAdded: comm.map((name) => ({ name, similarity: null })),
      });
    }

    if (standalone.length > 0) {
      for (const name of standalone) {
        assigned.set(name, { groupId: "standalone", source: "auto-standalone" });
      }
      groupSummaries.push({
        id: "standalone",
        label: "단독 스킬 (연결 없음)",
        source: "auto-standalone",
        keywords: [],
        required: [],
        conditional: [],
        members: [...standalone].sort(),
        autoAdded: standalone.map((name) => ({ name, similarity: null })),
      });
    }
  }

  for (const n of nodes) {
    const a = assigned.get(n.name);
    n.group = a ? a.groupId : "standalone";
    n.groupSource = a ? a.source : "auto-standalone";
  }

  return groupSummaries;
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

  const batchSize = 8;
  for (let i = 0; i < nodes.length; i += batchSize) {
    const chunk = nodes.slice(i, i + batchSize);
    const inputs = chunk.map((n) => `${cfg.passagePrefix}${n.passage}`);
    const vectors = await embedTexts(cfg, inputs);
    for (let k = 0; k < chunk.length; k++) {
      chunk[k].embedding = vectors[k];
    }
  }

  // Build typed directed graph edges: depends_on + related_to
  const edges = [];
  const nameList = nodes.map((n) => n.name);

  for (const src of nodes) {
    for (const targetName of nameList) {
      if (targetName === src.name) continue;
      const escaped = targetName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(^|[^a-z0-9_-])${escaped}([^a-z0-9_-]|$)`, "i");
      if (re.test(src._bodyLower)) {
        edges.push({ from: src.name, to: targetName, type: "depends_on", weight: 1.0 });
      }
    }
  }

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

  // Group labeling: manual groups/*.json + auto-labeling for unlabeled skills
  const groups = buildGroupsAndLabels(hubRoot, nodes, edges, threshold);

  const indexData = {
    version: 2,
    builtAt: new Date().toISOString(),
    model: cfg.model,
    dim: nodes[0]?.embedding?.length || 0,
    semanticThreshold: Number(threshold.toFixed(4)),
    groups,
    nodes: nodes.map(({ _bodyLower, ...rest }) => rest),
    edges,
  };

  const indexPath = path.join(hubRoot, ".gos-index.json");
  fs.writeFileSync(indexPath, JSON.stringify(indexData, null, 2) + "\n", "utf8");
  return { indexPath, indexData };
}

function matchManualGroups(hubRoot, query) {
  const qLower = query.toLowerCase();
  const matchedGroups = [];
  const ruleBoosts = new Map(); // skillName -> { boost, reason }

  for (const g of loadManualGroups(hubRoot)) {
    const kwHits = g.keywords.filter((kw) => kw && qLower.includes(kw.toLowerCase()));
    const condHits = [];
    for (const cond of g.conditional) {
      const whenList = Array.isArray(cond.when) ? cond.when : [];
      const hit = whenList.find((w) => w && qLower.includes(w.toLowerCase()));
      if (hit) condHits.push({ trigger: hit, skills: cond.skills || [] });
    }
    if (!kwHits.length && !condHits.length) continue;

    matchedGroups.push({ id: g.id, keywords: kwHits, conditionals: condHits });
    for (const s of g.required) {
      ruleBoosts.set(s, { boost: 0.65, reason: `group:${g.id}(required)` });
    }
    for (const ch of condHits) {
      for (const s of ch.skills) {
        ruleBoosts.set(s, { boost: 0.75, reason: `group:${g.id}(when:${ch.trigger})` });
      }
    }
  }
  return { matchedGroups, ruleBoosts };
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

  // Layer 1: Deterministic rule matching from groups/*.json
  const { matchedGroups, ruleBoosts } = matchManualGroups(hubRoot, query);

  // Layer 2: Hybrid seeding (semantic + lexical) + dependency-aware graph propagation
  const [qVec] = await embedTexts(cfg, [`${cfg.queryPrefix}${query}`]);
  const qTokens = tokenize(query);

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
    let combined = 0.72 * normSem + 0.28 * lexScore;
    let why = lexScore > 0.25 ? "semantic+keyword" : "semantic";

    if (ruleBoosts.has(n.name)) {
      const rb = ruleBoosts.get(n.name);
      combined += rb.boost;
      why = `${rb.reason}, ${why}`;
    }

    seedScores.set(n.name, combined);
    reasons.set(n.name, why);
  }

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
        group: n.group || "standalone",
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
      const header = `=== SKILL: ${r.name} (group=${r.group}, score=${r.score}, cos=${r.cosine}, why=${r.reason}) ===\nSource: ${r.skillPath}\n`;
      const budget = Math.max(0, maxChars - used - header.length - 40);
      if (budget < 200) break;
      const snippet = content.length > budget ? content.slice(0, budget) + "\n...[truncated]" : content;
      parts.push(header + snippet);
      used += header.length + snippet.length;
    }
    bundle = parts.join("\n\n");
  }

  return { query, model: idx.model, matchedGroups, results: ranked, bundle };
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
    groups: idx.groups || [],
    nodes: idx.nodes.map(({ embedding, ...rest }) => rest),
    edges: idx.edges,
  };
}

export function applyAutoGroupsToDisk(hubRoot) {
  const g = loadSkillGraph(hubRoot);
  const groupsDir = path.join(hubRoot, "groups");
  fs.mkdirSync(groupsDir, { recursive: true });
  const written = [];

  for (const grp of g.groups) {
    if (grp.id === "standalone") continue;
    if (grp.source === "auto-lpa") {
      const cleanId = grp.id.replace(/^auto-/, "");
      const outPath = path.join(groupsDir, `${cleanId}.json`);
      if (fs.existsSync(outPath)) continue;
      const payload = {
        id: cleanId,
        label: grp.label,
        keywords: grp.keywords || [],
        required: [],
        conditional: [],
        candidates: grp.members,
      };
      fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
      written.push({ file: outPath, action: "created", members: grp.members });
    } else if (grp.source === "manual" && grp.autoAdded?.length) {
      const fp = path.join(groupsDir, `${grp.id}.json`);
      if (!fs.existsSync(fp)) continue;
      const cur = JSON.parse(fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, ""));
      const cand = new Set(cur.candidates || []);
      for (const a of grp.autoAdded) cand.add(a.name);
      cur.candidates = [...cand].sort();
      fs.writeFileSync(fp, JSON.stringify(cur, null, 2) + "\n", "utf8");
      written.push({ file: fp, action: "updated", added: grp.autoAdded.map((a) => a.name) });
    }
  }
  return written;
}
