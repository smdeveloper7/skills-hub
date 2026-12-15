const fs = await import("node:fs/promises");
const os = await import("node:os");
const path = await import("node:path");

const CONFIG_PATH =
  process.env.NIPA_BILLING_CONFIG ||
  path.join(os.homedir(), ".secrets", "skills", "nipa-billing.json");
const cfg = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));

const YEAR = Number(process.env.NIPA_BILLING_YEAR || cfg.targetYear);
const MONTH = Number(process.env.NIPA_BILLING_MONTH || cfg.targetMonth);
const YY = String(YEAR).slice(2);
const MM = String(MONTH).padStart(2, "0");
const MONTH_FOLDER = `${MONTH}월`;
const RAW_BASE = process.env.NIPA_BILLING_BASE_DIR || cfg.baseDir;
if (!RAW_BASE) throw new Error("baseDir missing: set NIPA_BILLING_BASE_DIR or ~/.secrets/skills/nipa-billing.json");
const BASE = RAW_BASE.replace(/\\/g, "/").replace(/\/$/, "");
const OUTPUT_JSON =
  process.env.NIPA_BILLING_OUTPUT_JSON ||
  cfg.outputJson ||
  path.join(os.tmpdir(), `nipa_billing_${YEAR}_${MM}.json`);

function parseAmount(text) {
  const s = String(text || "").replace(/\s+/g, "");
  const usd = s.match(/(?:US\$|\$)([\d,]+(?:\.\d+)?)/i);
  if (usd) return { currency: "달러", amount: Math.round(Number(usd[1].replace(/,/g, ""))) };
  const krw = s.match(/₩([\d,]+)/);
  if (krw) return { currency: "원화", amount: Math.round(Number(krw[1].replace(/,/g, ""))) };
  return { currency: "원화", amount: null };
}

function parseKoreanDate(text) {
  // Matches "2026년 11월 16일" or "2026. 11. 21."
  let m = String(text || "").match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
  if (!m) m = String(text || "").match(/(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\./);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    iso: `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`,
    tag: `${m[1].slice(2)}_${String(m[2]).padStart(2, "0")}_${String(m[3]).padStart(2, "0")}`,
  };
}

function addOneMonthStr(year, month, day) {
  const d = new Date(year, month - 1, day);
  const next = new Date(year, month, day);
  const fmt = (dt) =>
    `${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
  return `${fmt(d)}~${fmt(next)}`;
}

async function downloadStripeButtons(page, outDir) {
  const btns = await page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .map((b) => (b.innerText || "").trim())
      .filter(Boolean),
  );
  const downloaded = { invoice: null, receipt: null };
  for (const label of btns) {
    const isInv = label.includes("청구서 다운로드") || /download invoice/i.test(label);
    const isRec = label.includes("영수증 다운로드") || /download receipt/i.test(label);
    if (!isInv && !isRec) continue;
    const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.click(`text="${label}"`, { label: `download ${label}` });
    const dl = await dlPromise;
    const fname = dl.suggestedFilename();
    await dl.saveAs(`${outDir}/${fname}`);
    if (isInv) downloaded.invoice = fname;
    if (isRec) downloaded.receipt = fname;
  }
  return downloaded;
}

const allProfiles = await profiles();
const result = {
  targetYear: YEAR,
  targetMonth: MONTH,
  collectedAt: new Date().toISOString(),
  records: [],
  needsAuth: [],
  errors: [],
};

for (const pCfg of cfg.profiles) {
  const match = allProfiles.find(
    (p) => (p.name || "").toLowerCase() === pCfg.profileName.toLowerCase(),
  );
  if (!match) {
    result.errors.push({ profile: pCfg.profileName, error: "Profile not found in Ego Lite" });
    continue;
  }

  console.log(`\n===== PROFILE: ${match.name} (${match.id}) =====`);
  const spaceName = `nipa-bill-${match.name.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  let task = null;
  try {
    task = await taskSpace(spaceName, { profileId: match.id });
    const page = task.page("p1");

    // ---------- 1. CLAUDE ----------
    if (pCfg.services.includes("claude")) {
      try {
        await page.goto("https://claude.ai/settings/billing", { timeout: 25_000 });
        await page.waitForTimeout(3500);
        const curUrl = await page.url();
        if (curUrl.includes("/login") || curUrl.includes("/logout") || curUrl.includes("/onboarding")) {
          console.log(`[Claude:${match.name}] Needs auth/onboarding -> ${curUrl}`);
          result.needsAuth.push({ profile: match.name, service: "Claude", url: curUrl });
        } else {
          try {
            await page.click('text="모든 쿠키 허용"', { label: "accept Claude cookies", timeout: 2000 });
            await page.waitForTimeout(400);
          } catch {}

          await page.evaluate(() => {
            const h = [...document.querySelectorAll("h1,h2,h3,h4,div")].find(
              (el) => el.textContent?.trim() === "청구서",
            );
            if (h) h.scrollIntoView({ behavior: "instant", block: "center" });
          });
          await page.waitForTimeout(800);

          const info = await page.evaluate(() => {
            const text = document.body?.innerText || "";
            const cardMatch = text.match(/(?:Mastercard|Visa|Amex|카드)[^\n]*?[•*·]{4}\s*(\d{4})/i);
            const planMatch = text.match(/(Ultra|Max|Pro)\s*플랜/i);
            const rows = [...document.querySelectorAll("table tr")].map((tr) => ({
              text: tr.innerText?.replace(/\s+/g, " ").trim() || "",
              href: tr.querySelector("a")?.href || null,
            }));
            return {
              card: cardMatch ? Number(cardMatch[1]) : null,
              plan: planMatch ? planMatch[1] : "Ultra",
              rows,
            };
          });

          const matchingRows = info.rows.filter((r) => {
            const d = parseKoreanDate(r.text);
            return d && d.year === YEAR && d.month === MONTH && r.href;
          });

          const outDir = `${BASE}/claude/${MONTH_FOLDER}`;
          const acc = pCfg.accountLabel || match.name;

          for (const row of matchingRows) {
            const d = parseKoreanDate(row.text);
            const amt = parseAmount(row.text);
            const shotName = `${d.tag}_claude_${acc.toLowerCase()}.png`;
            await page.screenshot({ path: `${outDir}/${shotName}` });

            const hostedUrl = row.href
              .replace("https://pay.stripe.com/invoice/", "https://invoice.stripe.com/i/")
              .replace("/pdf?", "?");
            await page.goto(hostedUrl, { timeout: 25_000 });
            await page.waitForTimeout(2500);

            const stripeCard = await page.evaluate(() => {
              const m = (document.body?.innerText || "").match(/[•*·]{4}\s*(\d{4})/);
              return m ? Number(m[1]) : null;
            });
            const dl = await downloadStripeButtons(page, outDir);
            const mainFile = dl.invoice || dl.receipt || shotName;

            result.records.push({
              date: d.iso,
              service: "Claude",
              account: acc,
              description: `Claude ${info.plan} (${addOneMonthStr(d.year, d.month, d.day)})`,
              currency: amt.currency,
              amount: amt.amount,
              card: stripeCard ?? info.card,
              relPath: `claude/${MONTH_FOLDER}/${mainFile}`,
              receiptRelPath: dl.receipt ? `claude/${MONTH_FOLDER}/${dl.receipt}` : null,
              shotRelPath: `claude/${MONTH_FOLDER}/${shotName}`,
            });
            console.log(`[Claude:${match.name}] Collected ${d.iso} ${mainFile}`);
          }
          if (matchingRows.length === 0) {
            console.log(`[Claude:${match.name}] No ${YEAR}-${MM} invoice yet.`);
          }
        }
      } catch (e) {
        result.errors.push({ profile: match.name, service: "Claude", error: e.message });
      }
    }

    // ---------- 2. CHATGPT ----------
    if (pCfg.services.includes("chatgpt")) {
      try {
        await page.goto("https://chatgpt.com/settings/billing", { timeout: 25_000 });
        await page.waitForTimeout(3000);
        const curUrl = await page.url();
        const bodyText = await page.evaluate(() => document.body?.innerText || "");
        if (!curUrl.includes("chatgpt.com/settings/billing") || bodyText.includes("로그인")) {
          console.log(`[ChatGPT:${match.name}] Needs auth -> ${curUrl}`);
          result.needsAuth.push({ profile: match.name, service: "ChatGPT", url: curUrl });
        } else {
          const gptData = await page.evaluate(() => {
            const cardMatch = (document.body?.innerText || "").match(/[•*·]{4}\s*(\d{4})/);
            const rows = [...document.querySelectorAll("table tr")].map((tr) => {
              const link = tr.querySelector("a[href*='invoice.stripe.com']");
              return {
                text: tr.innerText?.replace(/\s+/g, " ").trim() || "",
                href: link?.href || null,
                label: link?.getAttribute("aria-label") || "",
              };
            });
            return { card: cardMatch ? Number(cardMatch[1]) : null, rows };
          });

          const matchingRows = gptData.rows.filter((r) => {
            const d = parseKoreanDate(r.text) || parseKoreanDate(r.label);
            return d && d.year === YEAR && d.month === MONTH && r.href;
          });

          const outDir = `${BASE}/gpt/${MONTH_FOLDER}`;
          const acc = pCfg.chatgptAccountLabel || pCfg.accountLabel || match.name;

          if (matchingRows.length > 0) {
            const firstD = parseKoreanDate(matchingRows[0].text) || parseKoreanDate(matchingRows[0].label);
            await page.screenshot({
              path: `${outDir}/${firstD.tag}_chatgpt_${acc.toLowerCase()}.png`,
              fullPage: true,
            });
          }

          for (const row of matchingRows) {
            const d = parseKoreanDate(row.text) || parseKoreanDate(row.label);
            const amt = parseAmount(row.text);
            await page.goto(row.href, { timeout: 25_000 });
            await page.waitForTimeout(2500);

            const stripeCard = await page.evaluate(() => {
              const m = (document.body?.innerText || "").match(/[•*·]{4}\s*(\d{4})/);
              return m ? Number(m[1]) : null;
            });
            const stripeShot = `${d.tag}_chatgpt_invoice_${acc.toLowerCase()}.png`;
            await page.screenshot({ path: `${outDir}/${stripeShot}`, fullPage: true });
            const dl = await downloadStripeButtons(page, outDir);
            const mainFile = dl.invoice || dl.receipt || stripeShot;

            result.records.push({
              date: d.iso,
              service: "ChatGPT",
              account: acc,
              description: `ChatGPT Pro (${addOneMonthStr(d.year, d.month, d.day)})`,
              currency: amt.currency,
              amount: amt.amount,
              card: stripeCard ?? gptData.card,
              relPath: `gpt/${MONTH_FOLDER}/${mainFile}`,
              receiptRelPath: dl.receipt ? `gpt/${MONTH_FOLDER}/${dl.receipt}` : null,
              shotRelPath: `gpt/${MONTH_FOLDER}/${d.tag}_chatgpt_${acc.toLowerCase()}.png`,
            });
            console.log(`[ChatGPT:${match.name}] Collected ${d.iso} ${mainFile}`);
          }
          if (matchingRows.length === 0) {
            console.log(`[ChatGPT:${match.name}] No ${YEAR}-${MM} invoice yet.`);
          }
        }
      } catch (e) {
        result.errors.push({ profile: match.name, service: "ChatGPT", error: e.message });
      }
    }

    // ---------- 3. GEMINI (GOOGLE PAYMENTS) ----------
    if (pCfg.services.includes("gemini")) {
      try {
        await page.goto("https://payments.google.com/gp/w/home/activity", { timeout: 25_000 });
        await page.waitForTimeout(3000);
        const curUrl = await page.url();
        if (curUrl.includes("accounts.google.com")) {
          console.log(`[Gemini:${match.name}] Needs auth -> ${curUrl}`);
          result.needsAuth.push({ profile: match.name, service: "Gemini", url: curUrl });
        } else {
          const snap = await page.snapshot({ scope: "full_page" });
          // Find a gridcell ref mentioning "<MONTH>월" and "Google One" / "Google AI"
          const lines = snap.split("\n");
          let targetRef = null;
          let matchedDay = null;
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line.includes(`${MONTH}월`) && (line.includes("Google AI") || line.includes("Google One"))) {
              const dm = line.match(new RegExp(`${MONTH}월\\s*(\\d{1,2})일`));
              if (dm) matchedDay = Number(dm[1]);
              for (let j = i; j >= Math.max(0, i - 4); j--) {
                const rm = lines[j].match(/\[ref=(\d+)/);
                if (rm) {
                  targetRef = `@${rm[1]}`;
                  break;
                }
              }
              if (targetRef) break;
            }
          }

          if (!targetRef) {
            console.log(`[Gemini:${match.name}] No ${YEAR}-${MM} Google One transaction yet.`);
          } else {
            await page.click(targetRef, { label: `open Google One ${MONTH}월 detail` });
            await page.waitForTimeout(2500);
            await page.cdp("Emulation.setDeviceMetricsOverride", {
              width: 1440,
              height: 1100,
              deviceScaleFactor: 1,
              mobile: false,
            });
            await page.waitForTimeout(800);

            const detailSnap = await page.snapshot({ scope: "full_page" });
            const amtMatch = detailSnap.match(/text "합계"[\s\S]{0,160}?text "(₩[\d,]+)"/);
            const cardMatch = detailSnap.match(/[•*·]{4}\s*(\d{4})/);
            const txMatch = detailSnap.match(/(SOP\.[\d-]+)/);

            const day = matchedDay || 1;
            const iso = `${YEAR}-${MM}-${String(day).padStart(2, "0")}`;
            const tag = `${YY}_${MM}_${String(day).padStart(2, "0")}`;
            const acc = pCfg.geminiAccountLabel || pCfg.accountLabel || match.name;
            const outDir = `${BASE}/gemini/${MONTH_FOLDER}`;
            const shotName = `${tag}_gemini_${acc.toLowerCase()}.png`;
            await page.screenshot({ path: `${outDir}/${shotName}` });
            await page.cdp("Emulation.clearDeviceMetricsOverride");

            const parsedAmt = parseAmount(amtMatch ? amtMatch[1] : "");
            result.records.push({
              date: iso,
              service: "Gemini",
              account: acc,
              description: `Google AI Ultra (${addOneMonthStr(YEAR, MONTH, day)})`,
              currency: parsedAmt.currency,
              amount: parsedAmt.amount ?? 119000,
              card: cardMatch ? Number(cardMatch[1]) : null,
              relPath: `gemini/${MONTH_FOLDER}/${shotName}`,
              receiptRelPath: null,
              shotRelPath: `gemini/${MONTH_FOLDER}/${shotName}`,
              transactionId: txMatch ? txMatch[1] : null,
            });
            console.log(`[Gemini:${match.name}] Collected ${iso} ${shotName}`);
          }
        }
      } catch (e) {
        result.errors.push({ profile: match.name, service: "Gemini", error: e.message });
      }
    }
  } catch (e) {
    result.errors.push({ profile: match.name, error: e.message });
  } finally {
    if (task) {
      try {
        await task.finish({ keep: [] });
      } catch {}
    }
  }
}

await fs.writeFile(OUTPUT_JSON, JSON.stringify(result, null, 2), "utf8");
console.log("\n=== COLLECTION COMPLETE ===");
console.log({
  outputJson: OUTPUT_JSON,
  recordCount: result.records.length,
  needsAuthCount: result.needsAuth.length,
  errorCount: result.errors.length,
});
if (result.needsAuth.length) console.log("NEEDS_AUTH:", JSON.stringify(result.needsAuth, null, 2));
if (result.errors.length) console.log("ERRORS:", JSON.stringify(result.errors, null, 2));
