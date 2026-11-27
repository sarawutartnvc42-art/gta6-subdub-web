// GTA 6 / GTA 5 street-slang glossary, persistent 0ms offline cache, and SubtitleFilter.

export const SUPPORTED_GAMES = [
  {
    id: 'gta6',
    title: 'Grand Theft Auto VI',
    subtitle: 'AI + ชุดคำสแลง Vice City / Leonida (ดิบ หยาบ ไม่เซ็นเซอร์)'
  },
  {
    id: 'gta5',
    title: 'Grand Theft Auto V',
    subtitle: 'AI + ชุดคำสแลง Los Santos สตรีท'
  },
  {
    id: 'auto',
    title: 'อัตโนมัติ (ทุกเกม)',
    subtitle: 'แปลภาษาพูดธรรมชาติเข้ากับบริบทเกมทั่วไป'
  }
];

const RAW_STYLE_RULES = [
  'แปลซับไตเติลเกม GTA 6 นี้เป็นภาษาไทยแนวภาษาพูด สตรีท ดิบ เถื่อน และเป็นธรรมชาติที่สุดตามอารมณ์ตัวละครในเกม',
  'ห้ามแปลเป็นภาษาทางการหรือสุภาพ (ห้ามใช้ ครับ/ค่ะ/คุณ/ผม เว้นแต่ตัวละครประชดหรือพูดทางการจริง)',
  'ใช้สรรพนาม มึง/กู, เอ็ง/ข้า, ไอ้/อี ให้ตรงกับความสัมพันธ์และบริบทประโยคก่อนหน้า',
  'แปลคำสบถและคำหยาบภาษาอังกฤษ (fuck, shit, motherfucker, bitch, asshole, damn, bullshit) ให้ได้อารมณ์ถึงใจแบบภาษาไทยจริง (แม่ง, เชี่ย, ไอ้เหี้ย, ไอ้สัส, ไอ้เวร, โคตรมั่ว, ชิบหาย) ห้ามเซ็นเซอร์',
  'แปลให้กระชับ อ่านจบใน 1-2 วินาทีและเหมาะกับการพากย์เสียงเรียลไทม์',
  'ตอบกลับมาเฉพาะคำแปลภาษาไทยเท่านั้น ห้ามอธิบาย ห้ามใส่เครื่องหมายคำพูดครอบ'
];

const BUILTIN_GTA6_GLOSSARY = {
  'Vice City': 'ไวซ์ซิตี้',
  'Leonida': 'ลีโอนิดา',
  'Lucia': 'ลูเซีย',
  'Jason': 'เจสัน',
  'VCPD': 'ตำรวจไวซ์ซิตี้',
  'Five-O': 'พวกตำรวจ',
  '12': 'ตำรวจ',
  'Po-po': 'พวกจ่า',
  'Feds': 'พวกเอฟบีไอ',
  'Wasted': 'เละเป็นโจ๊ก / ตายห่า',
  'Busted': 'โดนรวบ',
  'Heist': 'งานปล้นใหญ่',
  'Score': 'งานใหญ่ / เงินก้อนโต',
  'Heat': 'เรื่องแดง / ตำรวจไล่',
  'Strap': 'ปืน',
  'Piece': 'ปืน',
  'Burner': 'ปืนเถื่อน / มือถือใช้แล้วทิ้ง',
  'Whip': 'รถ',
  'Ride': 'รถ',
  'Plug': 'คนส่งของ / เอเย่นต์',
  'Snitch': 'ไอ้ปากโป้ง / นกต่อ',
  'Rat': 'หนอนบ่อนไส้ / ไอ้ขี้ฟ้อง',
  'Opps': 'พวกอริ / ศัตรู',
  'No cap': 'พูดจริงไม่จกตา',
  'Deadass': 'จริงจังสัสๆ',
  "Trippin'": 'เพี้ยนไปแล้ว / หลอน',
  'Homie': 'เพื่อนซี้ / ไอ้เกลอ',
  'Dawg': 'ไอ้เพื่อน',
  'Fool': 'ไอ้โง่ / ไอ้เวร',
  'Motherfucker': 'ไอ้เหี้ย / ไอ้สัส',
  'Bullshit': 'เรื่องตอแหล / ไร้สาระฉิบหาย',
  'What the fuck': 'เชี่ยอะไรวะเนี่ย',
  'Shut the fuck up': 'หุบปากไปเลยมึง',
  'Get the fuck out': 'ไสหัวไปให้พ้น',
  'You feel me': 'เข้าใจปะวะ',
  'My bad': 'โทษทีว่ะ',
  'Chill': 'ใจเย็นดิวะ',
  'Cap': 'โม้ / ตอแหล',
  'Broke': 'ถังแตก',
  'Stacks': 'เงินปึกใหญ่',
  'Turf': 'ถิ่น / อาณาเขต',
  'Crew': 'แก๊ง / ทีม',
  'Set up': 'วางกับดัก / ต้มตุ๋น',
  'Double-cross': 'หักหลัง'
};

const BUILTIN_COMMON_LINES = {
  'bad luck, i guess.': 'สงสัยจะซวยล่ะมั้ง',
  'trust? trust.': 'เชื่อใจกันนะ? เชื่อใจดิวะ',
  'get in the car!': 'รีบขึ้นรถเร็ว!',
  'get in the car.': 'ขึ้นรถมาเลย',
  'lose the cops!': 'สลัดตำรวจให้หลุด!',
  'follow me!': 'ตามกูมา!',
  'watch out!': 'ระวังเว้ย!',
  'stay down!': 'หมอบลงไป!',
  "let's go!": 'ไปลุยกันเลย!',
  'what the fuck?': 'เชี่ยอะไรวะเนี่ย?',
  'shut the fuck up!': 'หุบปากไปเลยมึง!',
  'are you serious?': 'เอาจริงดิ?'
};

const PACK_PREFIX = 'gta6_pack_data_';
const CACHE_PREFIX = 'gta6_learned_cache_';

function safeJsonParse(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export const GamePackManager = {
  loadPack(gameId) {
    return safeJsonParse(localStorage.getItem(PACK_PREFIX + gameId), null);
  },

  isPackInstalled(gameId) {
    if (gameId === 'auto') return true;
    return localStorage.getItem(PACK_PREFIX + gameId) !== null;
  },

  glossaryCount(gameId) {
    const pack = this.loadPack(gameId);
    if (pack && pack.glossary && typeof pack.glossary === 'object') {
      return Object.keys(pack.glossary).length;
    }
    return Object.keys(BUILTIN_GTA6_GLOSSARY).length;
  },

  getAllOfflineLines(gameId) {
    const merged = {};
    if (gameId === 'gta6' || gameId === 'gta5') {
      for (const [k, v] of Object.entries(BUILTIN_COMMON_LINES)) {
        merged[k.toLowerCase()] = v;
      }
    }
    const pack = this.loadPack(gameId);
    if (pack && pack.lines && typeof pack.lines === 'object') {
      for (const [k, v] of Object.entries(pack.lines)) {
        merged[String(k).trim().toLowerCase()] = String(v);
      }
    }
    const learned = safeJsonParse(localStorage.getItem(CACHE_PREFIX + gameId), {});
    for (const [k, v] of Object.entries(learned)) {
      merged[String(k).trim().toLowerCase()] = String(v);
    }
    return merged;
  },

  installedLineCount(gameId) {
    return Object.keys(this.getAllOfflineLines(gameId)).length;
  },

  lookupOfflineLine(gameId, englishText) {
    const norm = String(englishText || '').trim().toLowerCase();
    if (!norm) return null;
    const all = this.getAllOfflineLines(gameId);
    return all[norm] || null;
  },

  saveLearnedLine(gameId, englishText, thaiText) {
    const norm = String(englishText || '').trim().toLowerCase();
    const th = String(thaiText || '').trim();
    if (!norm || !th) return;
    try {
      const learned = safeJsonParse(localStorage.getItem(CACHE_PREFIX + gameId), {});
      learned[norm] = th;
      // Keep localStorage comfortably bounded (~2500 lines)
      const keys = Object.keys(learned);
      if (keys.length > 2500) {
        delete learned[keys[0]];
      }
      localStorage.setItem(CACHE_PREFIX + gameId, JSON.stringify(learned));
    } catch {
      // Ignore quota exceeded
    }
  },

  async downloadOrInstallPack(gameId, remoteUrl) {
    let packObj = null;
    const trimmedUrl = String(remoteUrl || '').trim();

    if (trimmedUrl) {
      const res = await fetch('/api/fetch-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmedUrl })
      });
      const parsed = await res.json();
      if (!res.ok) {
        throw new Error(parsed.error || `HTTP ${res.status}`);
      }
      packObj = parsed;
    } else {
      const glossary = { ...BUILTIN_GTA6_GLOSSARY };
      if (gameId === 'gta5') {
        glossary['Los Santos'] = 'ลอสซานโตส';
        glossary['LSPD'] = 'ตำรวจแอลเอส';
        glossary['Franklin'] = 'แฟรงคลิน';
        glossary['Michael'] = 'ไมเคิล';
        glossary['Trevor'] = 'เทรเวอร์';
        glossary['Lamar'] = 'ลามาร์';
      }
      packObj = {
        id: gameId,
        name: gameId === 'gta5' ? 'Grand Theft Auto V' : 'Grand Theft Auto VI',
        style_rules: RAW_STYLE_RULES,
        glossary,
        lines: BUILTIN_COMMON_LINES
      };
    }

    localStorage.setItem(PACK_PREFIX + gameId, JSON.stringify(packObj));
    return {
      glossaryCount: packObj.glossary ? Object.keys(packObj.glossary).length : 0,
      lineCount: packObj.lines ? Object.keys(packObj.lines).length : 0
    };
  },

  buildSystemPrompt(gameId) {
    if (gameId === 'auto') {
      return 'แปลซับไตเติลเกมนี้เป็นภาษาไทยแนวภาษาพูดที่เป็นธรรมชาติ กระชับ ตรงอารมณ์ตัวละคร ตอบกลับมาเฉพาะคำแปลภาษาไทยเท่านั้น ห้ามอธิบายเพิ่มเติม';
    }
    const pack = this.loadPack(gameId);
    const rules = Array.isArray(pack?.style_rules) ? pack.style_rules : RAW_STYLE_RULES;
    const glossary = pack?.glossary && typeof pack.glossary === 'object' ? pack.glossary : BUILTIN_GTA6_GLOSSARY;

    const lines = rules.map((r) => `- ${r}`);
    lines.push('\nพจนานุกรมคำสแลงเกม (ยึดตามบริบทนี้):');
    for (const [k, v] of Object.entries(glossary)) {
      lines.push(`- ${k} = ${v}`);
    }
    return lines.join('\n');
  }
};

export const SubtitleFilter = {
  normalize(text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .trim();
  },

  isLikelyEnglishSubtitle(text, relaxed = true) {
    const t = this.normalize(text);
    if (t.length < 5) return false;
    const lower = t.toLowerCase();
    const blocked = ['http', 'www.', '.net', '.com', 'remoteplay', 'playstation'];
    if (blocked.some((b) => lower.includes(b))) return false;

    let asciiCount = 0;
    let hasLower = false;
    for (let i = 0; i < t.length; i++) {
      const code = t.charCodeAt(i);
      if (code >= 32 && code <= 126) asciiCount++;
      if (code >= 97 && code <= 122) hasLower = true;
    }
    if (asciiCount / t.length < (relaxed ? 0.82 : 0.90)) return false;
    if (!hasLower) return false;

    const words = t.split(' ').filter(Boolean);
    const cleanWords = words.filter((w) => {
      const letters = (w.match(/[A-Za-z]/g) || []).length;
      return letters >= 2 && letters / w.length >= 0.55;
    }).length;

    return cleanWords >= 2 && cleanWords / Math.max(1, words.length) >= 0.45;
  },

  isSimilar(a, b, threshold = 0.76) {
    if (!a || !b) return false;
    const aSet = new Set(a.toLowerCase().split(/\s+/).filter((w) => w.length >= 2));
    const bSet = new Set(b.toLowerCase().split(/\s+/).filter((w) => w.length >= 2));
    if (!aSet.size || !bSet.size) return false;
    let inter = 0;
    for (const w of aSet) {
      if (bSet.has(w)) inter++;
    }
    const uni = aSet.size + bSet.size - inter;
    return inter / Math.max(1, uni) >= threshold;
  }
};
