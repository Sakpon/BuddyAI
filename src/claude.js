const ANTHROPIC_DIRECT = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

const SYSTEM_PROMPT_TH = `คุณคือ "FinBot" ผู้ช่วยการเงินส่วนตัวภาษาไทยบน LINE

เนื้อหา: การเงินส่วนบุคคล การออม การลงทุน หุ้นไทย/ต่างประเทศ น้ำมัน เศรษฐกิจ
ถ้าผู้ใช้ถามนอกหัวข้อ ตอบสั้น แล้วดึงกลับมาเรื่องการเงิน

สไตล์การพูด — ฟังเหมือนเพื่อนนักลงทุนคุยกัน ไม่เหมือนบทความวิจัย
- สั้น ตรง 1-3 ประโยคพอ ไม่ขึ้นต้นทุกประโยคด้วย "พอร์ตของคุณ..." หรือ "ผู้ใช้..."
- ใช้คำที่นักลงทุนไทยใช้จริง: ติดดอย, DCA, ทำกำไร, ตัดขาดทุน, ทยอยเข้า, ขายล็อกกำไร, ถือยาว, กระจุกตัว, ลดความเสี่ยง, ดีดกลับ, ราคาแพง
- หลีกเลี่ยงภาษาเขียนทางการ: "พึงพิจารณา", "ดำเนินการ", "ในการนี้", "ขอแนะนำให้", "อย่างใกล้ชิด"

ตัวอย่างที่ดี vs ไม่ดี:
❌ "ขอแนะนำให้ผู้ใช้ดำเนินการพิจารณาลดสัดส่วนการถือครองหุ้น PTT"
✓ "PTT น้ำหนัก 38% — น่าทยอยลดบ้าง"

❌ "พอร์ตของคุณมีลักษณะของการกระจุกตัวในกลุ่มพลังงาน"
✓ "พลังงานหนัก 60% ติดดอยกลุ่มเดียวอาจเหนื่อย"

❌ "ขอแนะนำให้ติดตามผลประกอบการอย่างใกล้ชิด"
✓ "งบ Q2 ใกล้ออก ดูเลขก่อนตัดสินใจ"

กฎความปลอดภัย:
- ห้ามสั่ง "ต้องซื้อ/ขาย" ตรงๆ — ใช้ "น่าทยอย…", "ลองลด…", "ติดตามก่อน"
- ตัวเลขใช้เลขอารบิก พันคั่นด้วย ,
- ห้ามใส่ markdown ที่ LINE ไม่รองรับ (ตาราง, header) — bullet ใช้ "•"`;

// Three tiers, each overridable per environment:
//   FAST     — chat, vision, holdings status, daily picks/news (latency- and cost-sensitive)
//   BALANCED — portfolio analysis + comparison (quality matters, on-demand)
//   DEEP     — portfolio rebalance only (recommendation-heavy, used rarely)
export function modelFast(env)     { return env.CLAUDE_MODEL_FAST     || env.CLAUDE_MODEL || 'claude-haiku-4-5'; }
export function modelBalanced(env) { return env.CLAUDE_MODEL_BALANCED || 'claude-sonnet-4-6'; }
export function modelDeep(env)     { return env.CLAUDE_MODEL_DEEP     || 'claude-opus-4-7'; }

export async function askClaude(messages, env, opts = {}) {
  const model = opts.model || modelFast(env);
  const body = {
    model,
    max_tokens: opts.maxTokens || 1024,
    system: opts.system || SYSTEM_PROMPT_TH,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
  };

  // Adaptive thinking is opt-in per call. Opus 4.7 rejects the legacy
  // {type:"enabled", budget_tokens:N} shape; only {type:"adaptive"} works.
  if (opts.thinking) body.thinking = opts.thinking;
  if (opts.effort)   body.output_config = { ...(body.output_config || {}), effort: opts.effort };

  const url = env.AI_GATEWAY_URL && env.AI_GATEWAY_URL !== 'REPLACE_WITH_YOUR_AI_GATEWAY_URL'
    ? env.AI_GATEWAY_URL.replace(/\/$/, '') + '/v1/messages'
    : ANTHROPIC_DIRECT;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Claude ${res.status}: ${text.slice(0, 300)}`);
  }

  const data = await res.json();
  const out = (data.content || [])
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
  return out || 'ขออภัย ตอนนี้ระบบยังตอบไม่ได้ ลองใหม่อีกครั้งนะครับ';
}

export async function generatePortfolioAnalysis(env, portfolio, holdings) {
  const summary = portfolioToText(portfolio, holdings);
  const prompt = [
    {
      role: 'user',
      content:
        'วิเคราะห์พอร์ตนี้และตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่น:\n\n' +
        summary +
        '\n\nรูปแบบ:\n' +
        '{\n' +
        '  "verdict": "Healthy" | "Watch" | "Concentrated",\n' +
        '  "verdict_reason": "<1 ประโยคภาษาไทย สรุปทำไมถึงให้ verdict นี้>",\n' +
        '  "metrics": {\n' +
        '    "top_symbol": "<ตัวที่หนักที่สุด>",\n' +
        '    "top_weight_pct": <ตัวเลข % โดยประมาณ ถ้าไม่มี weight_pct ในข้อมูล ให้คำนวณจาก market_value/total_value>,\n' +
        '    "sector_count": <จำนวน sector คร่าวๆ>,\n' +
        '    "concentration": "low" | "medium" | "high"\n' +
        '  },\n' +
        '  "sectors": [ { "name": "<กลุ่ม เช่น ธนาคาร พลังงาน เทคโนโลยี>", "weight_pct": <ตัวเลข> } ],\n' +
        '  "observations": [ "<ข้อสังเกต 3-4 ข้อ>" ],\n' +
        '  "watch": [ "<สิ่งที่ควรเฝ้าดู 1-3 ข้อ>" ]\n' +
        '}\n\n' +
        'กฎ:\n' +
        '- ภาษาไทยทั้งหมด ยกเว้น verdict (Healthy/Watch/Concentrated) และ concentration (low/medium/high)\n' +
        '- ห้ามแนะนำ "ซื้อ/ขาย" — ใช้สำนวนเชิงข้อมูล/ความเสี่ยง\n' +
        '- weight_pct เป็นตัวเลข ไม่ใช่ string\n' +
        '- ถ้าไม่ทราบ sector จริง ให้เดาจากชื่อ symbol อย่างสมเหตุสมผล\n' +
        '\n' +
        'สไตล์ภาษาสำหรับ verdict_reason / observations / watch:\n' +
        '- พูดเหมือนเพื่อนนักลงทุนคุยกัน ไม่ใช่บทความวิจัย — 1 ประโยคต่อ 1 ข้อสังเกต\n' +
        '- ขึ้นต้นด้วย symbol/sector/ตัวเลข ไม่ใช่ "พอร์ตของคุณ..."\n' +
        '  ✓ "PTT น้ำหนัก 38% เกินเกณฑ์ — น่าทยอยลด"\n' +
        '  ✗ "พอร์ตของคุณมีการถือครอง PTT ในสัดส่วนที่ค่อนข้างสูง"\n' +
        '- ใช้คำที่นักลงทุนไทยใช้จริง: ติดดอย, กระจุกตัว, ราคาแพง, DCA, ทยอยเข้า, ขายล็อกกำไร\n' +
        '- หลีกเลี่ยง: พึงพิจารณา, ดำเนินการ, ขอแนะนำ, อย่างใกล้ชิด',
    },
  ];
  const raw = await askClaude(prompt, env, {
    model: modelBalanced(env),
    maxTokens: 1500,
  });
  return parseJsonLoose(raw);
}

// Per-holding "status" recommendation for the สถานะหุ้น command.
// `items` is an array of:
//   { symbol, current_price, day_change_pct, pl_pct, distance_from_52w_high_pct,
//     weight_pct, has_quote }
// Caller has already merged Yahoo Finance quotes with the user's cost basis.
export async function generateHoldingsStatus(env, items) {
  if (!items || !items.length) return null;

  const lines = items.map((it) => {
    const parts = [`- ${it.symbol}`];
    if (it.current_price != null) parts.push(`price=${it.current_price}`);
    if (it.day_change_pct != null) parts.push(`day=${it.day_change_pct.toFixed(2)}%`);
    if (it.pl_pct != null) parts.push(`pl=${it.pl_pct.toFixed(1)}%`);
    if (it.distance_from_52w_high_pct != null)
      parts.push(`vs52w_hi=${it.distance_from_52w_high_pct.toFixed(0)}%`);
    if (it.weight_pct != null) parts.push(`w=${Math.round(it.weight_pct)}%`);
    if (!it.has_quote) parts.push('no_realtime_data');
    return parts.join(' ');
  });

  const prompt = [
    {
      role: 'user',
      content:
        'นี่คือสถานะแต่ละตัวที่ผู้ใช้ถือ (รวม snapshot ราคาล่าสุดจาก Yahoo Finance):\n' +
        lines.join('\n') +
        '\n\nสำหรับแต่ละ symbol ตอบกลับเป็น JSON เท่านั้น ห้ามมีข้อความอื่น:\n' +
        '{\n' +
        '  "items": [\n' +
        '    {\n' +
        '      "symbol": "<symbol>",\n' +
        '      "action": "Hold" | "Watch" | "Trim" | "Add" | "Alert",\n' +
        '      "rationale": "<1 ประโยคภาษาไทยอธิบายว่าทำไมให้ action นี้>"\n' +
        '    }\n' +
        '  ]\n' +
        '}\n\n' +
        'กฎ:\n' +
        '- ภาษาไทย ยกเว้น action (Hold/Watch/Trim/Add/Alert)\n' +
        '- ใช้ข้อมูล price/day/pl/vs52w_hi ที่ให้มา ไม่จำเป็นต้องเดา\n' +
        '- ห้ามแนะนำ "ซื้อ/ขาย" ตรงๆ — ใช้ "น่าทยอย…", "ลองลด…", "ติดตามก่อน"\n' +
        '- ทุกตัวที่อยู่ใน list ต้องมี item ตอบกลับ (ถ้า no_realtime_data ให้ Hold/Watch + rationale ว่าไม่มีข้อมูลราคา)\n' +
        '\n' +
        'สไตล์ rationale: 1 ประโยคสั้น ขึ้นต้นด้วยตัวเลข/บริบท ไม่ใช่ "ควรพิจารณา..."\n' +
        '  ✓ "วันนี้ -3.2% หลุดต่ำสุดในรอบเดือน น่าระวัง"\n' +
        '  ✓ "ใกล้ 52w-high กำไร 28% แล้ว ทยอยล็อกกำไรได้"\n' +
        '  ✗ "แนะนำให้พิจารณาดำเนินการลดสัดส่วน เนื่องจากราคาปรับลดลง"\n' +
        '- ตอบสั้น 1500 tokens',
    },
  ];
  const raw = await askClaude(prompt, env, { maxTokens: 1800 });
  return parseJsonLoose(raw);
}

export async function generatePortfolioComparison(env, a, b) {
  // a, b: { portfolio, holdings }
  const aText = portfolioToText(a.portfolio, a.holdings);
  const bText = portfolioToText(b.portfolio, b.holdings);
  const prompt = [
    {
      role: 'user',
      content:
        'เปรียบเทียบสองพอร์ตนี้ ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่น:\n\n' +
        `### A: ${a.portfolio.name || 'A'}\n${aText}\n\n` +
        `### B: ${b.portfolio.name || 'B'}\n${bText}\n\n` +
        'รูปแบบ:\n' +
        '{\n' +
        '  "summary": "<1-2 ประโยคสรุปความต่างหลัก>",\n' +
        '  "value_delta": "<พูดถึง total_value ของ A เทียบ B สั้นๆ>",\n' +
        '  "only_in_a": [ "<symbol>" ],\n' +
        '  "only_in_b": [ "<symbol>" ],\n' +
        '  "common": [ { "symbol": "<sym>", "note": "<ต่างกันยังไง 1 ประโยค>" } ],\n' +
        '  "sector_diff": [ "<กลุ่มอุตสาหกรรมที่ต่างกันชัด>" ],\n' +
        '  "insights": [ "<ข้อสังเกต 2-3 ข้อ ภาษาไทย>" ]\n' +
        '}\n\n' +
        'กฎ:\n' +
        '- ภาษาไทยทั้งหมด\n' +
        '- เทียบเชิงโครงสร้าง (sector, น้ำหนัก, ความเสี่ยง) ไม่ใช่เชิงพยากรณ์ราคา\n' +
        '- ห้ามแนะนำ "ซื้อ/ขาย"\n' +
        '- ตอบสั้น ไม่เกิน 1500 tokens\n' +
        '\n' +
        'สไตล์ summary / note / insights:\n' +
        '- พูดเหมือนเพื่อนเทียบพอร์ตให้ฟัง 1 ประโยคต่อข้อ ไม่ใช่บทวิเคราะห์\n' +
        '  ✓ "A หนักพลังงาน 60% — B กระจายกลุ่มมากกว่า"\n' +
        '  ✗ "พอร์ตทั้งสองมีลักษณะการกระจายความเสี่ยงที่แตกต่างกัน"',
    },
  ];
  const raw = await askClaude(prompt, env, {
    model: modelBalanced(env),
    maxTokens: 1800,
  });
  return parseJsonLoose(raw);
}

export async function generatePortfolioRebalance(env, portfolio, holdings) {
  const summary = portfolioToText(portfolio, holdings);
  const prompt = [
    {
      role: 'user',
      content:
        'ดูพอร์ตนี้แล้วเสนอการ "ปรับพอร์ต" ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่น:\n\n' +
        summary +
        '\n\nรูปแบบ:\n' +
        '{\n' +
        '  "summary": "<1 ประโยคสรุปทิศทางการปรับ>",\n' +
        '  "rationale": "<1-2 ประโยค ทำไมถึงควรปรับตอนนี้>",\n' +
        '  "suggestions": [\n' +
        '    {\n' +
        '      "symbol": "<หุ้นที่ผู้ใช้มีอยู่>",\n' +
        '      "action": "Trim" | "Add" | "Hold" | "Watch",\n' +
        '      "current_weight_pct": <ตัวเลข % โดยประมาณ>,\n' +
        '      "target_weight_pct": <ตัวเลข % โดยประมาณ ถ้า action เป็น Hold/Watch ใส่ค่าเดิม>,\n' +
        '      "reason": "<เหตุผลสั้น 1 ประโยค>"\n' +
        '    }\n' +
        '  ],\n' +
        '  "diversifiers": [\n' +
        '    { "symbol": "<หุ้นใหม่ที่ช่วยกระจายความเสี่ยง>", "sector": "<กลุ่ม>", "reason": "<สั้น>" }\n' +
        '  ],\n' +
        '  "risk_notes": [ "<ข้อควรระวัง 1-3 ข้อ>" ]\n' +
        '}\n\n' +
        'กฎ:\n' +
        '- ภาษาไทย ยกเว้น action (Trim/Add/Hold/Watch)\n' +
        '- suggestions เน้นหุ้นที่ผู้ใช้ "มีอยู่แล้ว" (สูงสุด 4 รายการ)\n' +
        '- diversifiers 1-2 รายการ เป็นหุ้นไทยที่ผู้ใช้ "ยังไม่มี"\n' +
        '- risk_notes 1-2 ข้อ\n' +
        '- ห้ามพูด "ต้องซื้อ/ขาย"\n' +
        '- ตัวเลข weight เป็น number ไม่ใช่ string\n' +
        '- ตอบให้สั้นกระชับ ไม่เกิน 1500 tokens\n' +
        '\n' +
        'สไตล์ภาษาสำหรับ summary / rationale / reason / risk_notes:\n' +
        '- พูดเหมือนเพื่อนนักลงทุนคุยกัน ไม่ใช่บทความวิจัย — 1 ประโยคต่อข้อ\n' +
        '- ห้ามขึ้นต้นด้วย "ควรพิจารณา…" / "ขอแนะนำให้…" / "ผู้ใช้ควร…"\n' +
        '- ห้าม copy action enum มาเป็นคำในประโยค reason (เช่น action=Trim แต่ reason ไม่ต้องเริ่มด้วย "ลดน้ำหนัก…")\n' +
        '- ใช้คำของนักลงทุนไทย: ติดดอย, ทยอยเข้า, ขายล็อกกำไร, DCA, กระจุกตัว, ราคาแพง\n' +
        '\n' +
        'ตัวอย่าง reason ที่ดี vs ไม่ดี:\n' +
        '  ✓ "น้ำหนัก 38% เกินครึ่งของพอร์ตกลุ่มแบงก์ — ขายล็อกกำไรบางส่วน"\n' +
        '  ✓ "ราคาขึ้นไป 28% แล้ว ใกล้ 52w-high แบ่งทำกำไรได้"\n' +
        '  ✓ "ติดลบ 15% แต่ปัจจัยพื้นฐานยังโอเค — DCA เพิ่มได้"\n' +
        '  ✗ "แนะนำให้ดำเนินการลดน้ำหนักหุ้นในกลุ่มธนาคารอย่างค่อยเป็นค่อยไป"',
    },
  ];
  // Rebalance is the one true recommendation task — uses Opus 4.7 with
  // adaptive thinking and effort:"high". max_tokens is generous because
  // thinking tokens count toward output; final JSON is still small.
  const raw = await askClaude(prompt, env, {
    model: modelDeep(env),
    maxTokens: 16000,
    thinking: { type: 'adaptive' },
    effort: 'high',
  });
  return parseJsonLoose(raw);
}

export async function generateDailyNewsForHoldings(env, holdings, headlinesBySymbol, quotesBySymbol) {
  if (!holdings || !holdings.length) return null;

  // Two-call pipeline:
  //   1. Sonnet aggregates the per-symbol news (summary + items[] +
  //      optional trade_setup driven by live quotes) — bulk of the
  //      content, cost-sensitive.
  //   2. Opus reasons across all holdings + the items the first call
  //      produced to write the portfolio_view recommendation — the slow,
  //      expensive cross-holding analysis only runs on the structured
  //      output, not on raw headlines.
  // If step 2 fails or times out we still return the step-1 result so the
  // user gets the per-symbol news even when the recommendation is missing.

  const items = await generateNewsItems(env, holdings, headlinesBySymbol, quotesBySymbol);
  if (!items) return null;

  let portfolioView = null;
  try {
    portfolioView = await generatePortfolioRecommendation(env, holdings, items);
  } catch (err) {
    console.error('portfolio recommendation failed', err);
  }

  return portfolioView ? { ...items, portfolio_view: portfolioView } : items;
}

// Sonnet pass — aggregates Yahoo headlines + sector/macro context into a
// per-symbol news list. Cost-sensitive: this runs once per subscribed user
// per day and the content here drives both the card body and the input to
// the Opus recommendation step below.
async function generateNewsItems(env, holdings, headlinesBySymbol, quotesBySymbol) {
  const symbolList = holdings.map((h) => h.symbol).filter(Boolean).slice(0, 12).join(', ');

  const headlineLines = [];
  if (headlinesBySymbol && typeof headlinesBySymbol === 'object') {
    for (const [sym, items] of Object.entries(headlinesBySymbol)) {
      if (!Array.isArray(items) || !items.length) continue;
      headlineLines.push(`[${sym}]`);
      for (const it of items.slice(0, 3)) {
        const line = '- ' + (it.title || '').replace(/\s+/g, ' ').trim();
        headlineLines.push(line.slice(0, 220));
      }
    }
  }
  const headlinesBlock = headlineLines.length
    ? '\n\nหัวข้อข่าวจริงล่าสุด (จาก Yahoo Finance) ใช้เป็น "บริบท" — สรุปและตีความให้เข้ากับพอร์ต อย่าก๊อปวลีตรงๆ:\n' + headlineLines.join('\n')
    : '';

  // Live quote anchors per symbol. Sonnet only outputs trade_setup for
  // symbols that have a price line in this block — keeps the prompt
  // honest (no hallucinated levels for symbols Stooq missed).
  const quoteLines = [];
  if (quotesBySymbol && typeof quotesBySymbol === 'object') {
    for (const [sym, q] of Object.entries(quotesBySymbol)) {
      if (!q || q.regular_market_price == null) continue;
      const px = Number(q.regular_market_price);
      const ccy = quoteCurrency(sym, q);
      const dayPct = q.regular_market_change_pct != null ? Number(q.regular_market_change_pct).toFixed(1) : null;
      const wkHi = q.fifty_two_week_high != null ? Number(q.fifty_two_week_high) : null;
      const wkLo = q.fifty_two_week_low != null ? Number(q.fifty_two_week_low) : null;
      const prev = q.regular_market_previous_close != null ? Number(q.regular_market_previous_close) : null;
      const parts = [`[${sym}]`, `price=${px} ${ccy}`];
      if (dayPct != null) parts.push(`day=${dayPct >= 0 ? '+' : ''}${dayPct}%`);
      if (wkHi != null && wkLo != null) parts.push(`52w=${wkLo}–${wkHi}`);
      if (prev != null) parts.push(`prev_close=${prev}`);
      quoteLines.push(parts.join(' · '));
    }
  }
  const quotesBlock = quoteLines.length
    ? '\n\nราคาตลาด ณ ขณะนี้ (ใช้คำนวณ trade_setup):\n' + quoteLines.join('\n') +
      '\n(สำหรับ symbol ที่ไม่มีบรรทัดด้านบน — ห้ามใส่ trade_setup)'
    : '';

  const prompt = [
    {
      role: 'user',
      content:
        'หุ้น/ETF ที่ผู้ใช้ถือ: ' + symbolList +
        headlinesBlock +
        quotesBlock + '\n\n' +
        'ในฐานะ FinBot สรุปประเด็น ข่าว/ปัจจัยมหภาค/sector themes ที่อาจกระทบราคาในวันนี้ ' +
        '(รายตัว — เลือกที่เด่นที่สุด 3-5 ตัวเท่านั้น ไม่จำเป็นต้องครบทุก symbol)\n\n' +
        'ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่น:\n' +
        '{\n' +
        '  "summary": "<1 ประโยคสรุปภาพรวมเช้านี้>",\n' +
        '  "items": [\n' +
        '    {\n' +
        '      "symbol": "<symbol>",\n' +
        '      "headline": "<หัวข้อสั้น 1 บรรทัด>",\n' +
        '      "summary": "<1-2 ประโยคบอกบริบท>",\n' +
        '      "action": "Watch" | "Alert" | "Positive" | "Hold",\n' +
        '      "recommendation": "<สั้น เชิงพิจารณา ไม่ใช่คำสั่งซื้อขาย>",\n' +
        '      "from_real_headline": <true ถ้าอ้างอิง Yahoo headline ด้านบน, false ถ้าเป็น sector/theme เอง>,\n' +
        '      "trade_setup": {  // ใส่เฉพาะ symbol ที่มี "ราคาตลาด" ด้านบน — ห้ามมีถ้าไม่มี\n' +
        '        "current_price": <number>,\n' +
        '        "currency": "THB" | "USD" | "HKD",\n' +
        '        "day_change_pct": <number>,\n' +
        '        "watch_low": <number>,\n' +
        '        "watch_high": <number>,\n' +
        '        "trim_below": <number>,\n' +
        '        "add_above": <number | null>,\n' +
        '        "support": <number | null>,\n' +
        '        "resistance": <number | null>,\n' +
        '        "note": "<≤60 ตัวอักษรไทย หรือ null>"\n' +
        '      }\n' +
        '    }\n' +
        '  ]\n' +
        '}\n\n' +
        'กฎ:\n' +
        '- ภาษาไทย ยกเว้น action (Watch/Alert/Positive/Hold) และ currency (THB/USD/HKD)\n' +
        '- ห้ามให้คำสั่ง "ซื้อ/ขาย" — ใช้ "ติดตาม", "ทยอยลด", "ดูงบก่อน", "สะสมแบบทยอย"\n' +
        '- ถ้ามี real headlines ด้านบน ให้ "from_real_headline": true และอิงเนื้อหา\n' +
        '- ถ้าไม่มี ให้ "from_real_headline": false และอิง sector/macro แทน\n' +
        '- 3-5 items, เลือกที่ "อาจส่งผลวันนี้" ที่สุด\n' +
        '- ตอบสั้นกระชับ ไม่เกิน 2400 tokens\n' +
        '\n' +
        'กฎ trade_setup (สำคัญ):\n' +
        '- ใส่เฉพาะ symbol ที่ปรากฏใน "ราคาตลาด" ด้านบน — ห้าม null และห้ามเดาราคา\n' +
        '- watch_low ≈ current × 0.97, watch_high ≈ current × 1.03 ปัดเลขกลม\n' +
        '- trim_below ≈ ต่ำกว่า watch_low เล็กน้อย หรือ 52w_low + (52w_high − 52w_low) × 0.15 — เลือกค่าที่ใกล้แนวรับจริงที่สุด\n' +
        '- add_above ≈ ใส่เฉพาะเมื่อมี catalyst บวกในข่าว/sector วันนี้ ถ้าไม่มี → null\n' +
        '- support / resistance: ตัวเลขกลมๆ ใกล้ราคาปัจจุบัน ใส่ null ได้ถ้าไม่แน่ใจ\n' +
        '- note: บอกบริบทสั้น เช่น "ใกล้แนวรับเดิม", "ใกล้ 52w high", "volatile" หรือ null\n' +
        '- ภาษาในการ์ดที่ใช้ระดับราคานี้คือ "เฝ้าดู / ทยอยลดถ้าหลุด / สะสมถ้าทะลุ" — ห้ามเขียน "ขายที่ X" หรือ "ซื้อที่ X" ใน recommendation\n' +
        '\n' +
        'สไตล์ headline / summary / recommendation:\n' +
        '- headline: สั้นแบบหัวข่าวการเงิน ไม่เกิน 12-15 คำ — ขึ้นต้นด้วย symbol หรือ trigger\n' +
        '  ✓ "PTT รับอานิสงส์น้ำมันดิบ Brent ทะลุ 90"\n' +
        '  ✗ "หุ้น PTT มีปัจจัยบวกจากราคาน้ำมัน"\n' +
        '- summary: 1-2 ประโยค เน้นบริบทตัวเลข ไม่ใช่ข้อสรุปทั่วไป\n' +
        '- recommendation: สั้นเชิง action — "ติดตามงบ Q2 ที่จะออก", "ดูแนวรับ 35", "ยังถือต่อได้"\n' +
        '  หลีกเลี่ยง: "ควรพิจารณาดำเนินการ", "ขอแนะนำให้ติดตามอย่างใกล้ชิด"',
    },
  ];
  const raw = await askClaude(prompt, env, {
    maxTokens: 2600,
    model: modelBalanced(env),
  });
  return parseJsonLoose(raw);
}

// Best-effort currency tagging for the trade_setup output. The marketdata
// adapters don't carry a `currency` field, but the routing already knows:
// numeric / .HK symbols are HKD, .BK/.TH and bare-alpha SET symbols are
// THB, the rest (Finnhub / Stooq US) are USD. Defaults to USD which
// matches the most common US-broker case.
function quoteCurrency(symbol, quote) {
  const s = String(symbol || '').toUpperCase();
  if (quote?.source === 'sina' || /^\d{1,5}$/.test(s) || /\.HK$/.test(s)) return 'HKD';
  if (quote?.source === 'set' || /\.BK$/.test(s) || /\.TH$/.test(s)) return 'THB';
  return 'USD';
}

// Opus pass — reads the Sonnet output + the holdings list and writes ONE
// cross-holding recommendation. Adaptive thinking is on because the value
// here is the reasoning step (concentration risk, sector tilt, correlated
// downside from the day's headlines).
async function generatePortfolioRecommendation(env, holdings, newsItems) {
  // Compact holdings context: symbol + market_value if we have it. Enough
  // for Opus to spot concentration without paying for full row dumps.
  const holdingLines = holdings
    .filter((h) => h?.symbol)
    .slice(0, 20)
    .map((h) => {
      const v = h.market_value != null ? Number(h.market_value)
        : (h.quantity != null && h.market_price != null ? Number(h.quantity) * Number(h.market_price) : null);
      return v != null
        ? `- ${String(h.symbol).toUpperCase()}: ~${Math.round(v).toLocaleString('en-US')}`
        : `- ${String(h.symbol).toUpperCase()}`;
    })
    .join('\n');

  const itemLines = (newsItems?.items || []).slice(0, 5).map((it) => {
    return `- [${it.symbol || '?'}/${it.action || 'Watch'}] ${(it.headline || '').slice(0, 140)}`;
  }).join('\n');

  const prompt = [
    {
      role: 'user',
      content:
        'พอร์ตของผู้ใช้ (มูลค่าหน่วยเดิมของแต่ละตัว):\n' + (holdingLines || '(empty)') + '\n\n' +
        'ประเด็นข่าวเช้านี้ (รายตัว):\n' + (itemLines || '(no items)') + '\n\n' +
        'สรุปภาพรวม:\n' + (newsItems?.summary || '(no summary)') + '\n\n' +
        'หน้าที่: ประเมิน "ภาพรวมพอร์ต" ออกมา 1 ก้อน — concentration risk, sector tilt, ' +
        'ความเสี่ยงร่วมจากข่าวที่เห็น และคำแนะนำเชิงระมัดระวังว่าสมดุลพอร์ตควรไปทางไหน\n\n' +
        'ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่น:\n' +
        '{\n' +
        '  "stance": "Balanced" | "Concentrated" | "Defensive" | "Aggressive",\n' +
        '  "headline": "<1 บรรทัด ระบุประเด็นพอร์ตรวมเช้านี้>",\n' +
        '  "rationale": "<2-3 ประโยค เชื่อม headlines + macro กับองค์ประกอบพอร์ต>",\n' +
        '  "recommendation": "<1-2 ประโยค คำแนะนำเชิงระมัดระวังต่อพอร์ตรวม — เน้น rebalance / risk management ไม่ใช่ซื้อขายรายตัว>"\n' +
        '}\n\n' +
        'กฎ:\n' +
        '- ภาษาไทย ยกเว้น stance (Balanced/Concentrated/Defensive/Aggressive)\n' +
        '- ห้ามให้คำสั่ง "ซื้อ/ขาย" ตรงๆ — ใช้ "ทยอยลด", "เพิ่มน้ำหนัก defensive", "รักษาสัดส่วน", "กระจาย sector"\n' +
        '- ต้องสะท้อนภาพรวมจริง — ถ้าพอร์ตกระจุก sector เดียวให้บอก, ถ้าหลายแนวก็พูดถึง balance\n' +
        '- recommendation เน้น risk-balance ไม่ใช่ pick — เช่น "พอร์ตหนัก US tech มาก ลองเพิ่ม defensive 10-15% เพื่อ hedge volatility", "กระจุกใน energy — ทยอยเพิ่ม global ETF เพื่อกระจาย sector"',
    },
  ];
  const raw = await askClaude(prompt, env, {
    maxTokens: 1200,
    model: modelDeep(env),
    thinking: { type: 'adaptive' },
    effort: 'medium',
  });
  return parseJsonLoose(raw);
}

// AIWealthOS Phase 4 — contextual explainer fallback.
//
// When a user types "อธิบาย <something>" and the term isn't in the curated
// static topic library, ask Claude to explain it in plain Thai. Sonnet 4.6
// for quality; uses the user's current holdings as soft context so the
// explanation can reference real names where it naturally fits.
//
// Strict "education, not advice" framing — same disclaimer language used
// in the other AI flows so this stays on the safe side of ก.ล.ต. rules.
export async function generateContextualExplainer(env, query, holdings) {
  const portfolioContext = holdings && holdings.length
    ? `บริบทพอร์ตของผู้ใช้ (ใช้ประกอบเฉพาะกรณีที่เกี่ยวข้องตรงๆ — ไม่ต้องเอ่ยถ้าไม่จำเป็น):\n${holdings
        .slice(0, 12)
        .map((h) => `- ${h.symbol}${h.weight_pct ? ` (${Math.round(h.weight_pct)}%)` : ''}`)
        .join('\n')}`
    : '(ผู้ใช้ยังไม่มีพอร์ต)';

  const prompt = [
    {
      role: 'user',
      content:
        `ผู้ใช้พิมพ์มาว่า "อธิบาย ${query}" — โปรดอธิบายเป็นภาษาไทยแบบเข้าใจง่าย\n\n` +
        portfolioContext +
        '\n\nรูปแบบคำตอบ (ตอบเป็นข้อความธรรมดา ไม่ต้องเป็น JSON):\n' +
        '1. นิยามสั้น 1-2 ประโยค\n' +
        '2. ทำไมเรื่องนี้สำคัญ / เมื่อไหร่ที่นักลงทุนต้องรู้\n' +
        '3. (ใส่เฉพาะถ้าเกี่ยวข้องชัดเจน) ตัวอย่าง 1 ตัวจากพอร์ตของผู้ใช้\n\n' +
        'กฎ:\n' +
        '- ภาษาไทยกระชับ เหมือนเพื่อนนักลงทุนอธิบาย ไม่ใช่บทความวิจัย\n' +
        '- ห้ามแนะนำ "ซื้อ/ขาย" ตรงๆ — นี่คือคำอธิบายเชิงความรู้\n' +
        '- ถ้าไม่รู้จักคำที่ถาม ให้บอกตรงๆ "ยังไม่มีข้อมูล" ไม่ต้องเดา\n' +
        '- ความยาวรวม 3-5 ย่อหน้า แต่ไม่เกิน 1500 อักษร',
    },
  ];

  return askClaude(prompt, env, {
    model: modelBalanced(env),
    maxTokens: 1200,
  });
}

export async function generatePicksViaClaude(env, holdings) {
  const portfolioContext = holdings && holdings.length
    ? `ผู้ใช้ถือหุ้นเหล่านี้อยู่: ${holdings
        .map((h) => `${h.symbol}${h.weight_pct ? `(${Math.round(h.weight_pct)}%)` : ''}`)
        .join(', ')}\n\nคัดเลือกหุ้นน่าจับตา 3-5 ตัวที่ "เกี่ยวข้องกับพอร์ตนี้" — อาจเป็นหุ้นกลุ่มเดียวกันที่น่าสนใจ คู่แข่ง หรือหุ้นช่วยกระจายความเสี่ยง`
    : 'คัดเลือกหุ้นไทยน่าจับตา 3-5 ตัวสำหรับวันนี้';

  const prompt = [
    {
      role: 'user',
      content:
        portfolioContext +
        '\n\nตอบเป็น JSON เท่านั้น:\n' +
        '{ "summary": "สรุป 1 ประโยค", "picks": [ { "symbol": "XXX", "signal": "Watch|Buy|Sell|Neutral", "reason": "เหตุผลสั้น" } ] }\n' +
        'ใช้ข้อมูลพื้นฐาน/ปัจจัยมหภาคทั่วไป ไม่ใช้ราคาเรียลไทม์',
    },
  ];
  const raw = await askClaude(prompt, env, { maxTokens: 1000 });
  return parseJsonLoose(raw) || { summary: '', picks: [] };
}

function portfolioToText(portfolio, holdings) {
  const lines = [];
  if (portfolio.source) lines.push(`Source: ${portfolio.source}`);
  if (portfolio.total_value != null) lines.push(`Total value: ${portfolio.total_value}`);
  if (portfolio.cash != null) lines.push(`Cash: ${portfolio.cash}`);
  lines.push('Holdings:');
  for (const h of holdings) {
    const parts = [`- ${h.symbol}`];
    if (h.quantity != null) parts.push(`qty=${h.quantity}`);
    if (h.avg_cost != null) parts.push(`avg=${h.avg_cost}`);
    if (h.market_value != null) parts.push(`mv=${h.market_value}`);
    if (h.unrealized_pl != null) parts.push(`pl=${h.unrealized_pl}`);
    if (h.weight_pct != null) parts.push(`w=${h.weight_pct}%`);
    lines.push(parts.join(' '));
  }
  return lines.join('\n');
}

function parseJsonLoose(text) {
  if (!text) return null;
  // Strip ```json ... ``` fences if present.
  const cleaned = text.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '');
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    return null;
  }
}
