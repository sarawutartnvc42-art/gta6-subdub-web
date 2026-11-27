import { SUPPORTED_GAMES, GamePackManager, SubtitleFilter } from '/gta6-pack.js';
import { VoiceRouter } from '/voice-router.js';

const STORAGE_KEY = 'gta6_subdub_web_settings_v2';

const SONY_OAUTH_URL =
  'https://auth.api.sonyentertainmentnetwork.com/2.0/oauth/authorize' +
  '?service_entity=urn:service-entity:psn' +
  '&response_type=code' +
  '&client_id=ba495a24-818c-472b-b12d-ff231c1b5745' +
  '&redirect_uri=https://remoteplay.dl.playstation.net/remoteplay/redirect' +
  '&scope=psn:clientapp' +
  '&request_locale=en_US' +
  '&ui=pr' +
  '&service_logo=ps' +
  '&layout_type=popup' +
  '&smcid=remoteplay' +
  '&prompt=always' +
  '&PlatformPrivacyWs1=minimal&';

const DEFAULT_SETTINGS = {
  geminiAPIKey: '',
  geminiModel: 'gemini-3.1-flash-lite',
  ocrEngine: 'vision', // 'vision' (1-shot Gemini Vision) or 'local_ocr' (Tesseract.js + 2-stage)
  voiceEngine: 'apple', // 'apple' | 'elevenlabs' | 'gemini'
  geminiTtsVoice: 'Fenrir',
  elevenLabsAPIKey: '',
  elevenLabsVoiceID: '21m00Tcm4TlvDq8ikWAM',
  autoDubEnabled: true,
  isMutedSubOnly: false,
  captureMode: 'camera', // 'camera' | 'screen'
  selectedGameId: 'gta6',
  customPackUrl: '',
  subtitleFontSize: 24,
  brightnessPercent: 100,
  psnAccountIdBase64: '',
  psnOnlineId: '',
  ps5Host: '',
  ps5Pin: ''
};

let settings = loadSettings();
let mediaStream = null;
let wakeLockSentinel = null;
let isLiveRunning = false;
let zoomFactor = 1.0;
let scanLoopTimer = null;
let isRequestInFlight = false;
let lastVisionCallAt = 0;
let lastRecognizedEn = '';
let lastTriggeredAt = 0;
let prevGrid = null;
let lastSentGrid = null;
let stableFrames = 0;
let dialogueHistory = [];
let tesseractWorker = null;
let tesseractLoadingPromise = null;

// Hidden canvases for pixel-diff & crisp cropped frame capture
const diffCanvas = document.createElement('canvas');
diffCanvas.width = 160;
diffCanvas.height = 48;
const diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });

const cropCanvas = document.createElement('canvas');
cropCanvas.width = 640;
cropCanvas.height = 192;
const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });

const $ = (id) => document.getElementById(id);

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    if (['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-3.8-flash-lite', 'gemini-2.5-flash-lite'].includes(merged.geminiModel)) {
      merged.geminiModel = 'gemini-3.1-flash-lite';
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

function isPsnBase64Valid(val) {
  const s = String(val || '').trim();
  if (!s) return false;
  try {
    const bin = atob(s);
    return bin.length === 8;
  } catch {
    return false;
  }
}

// MARK: - Service Worker & PWA Banner

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

function initPwaBanner() {
  const isStandalone =
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;
  const dismissed = localStorage.getItem('gta6_pwa_banner_closed') === '1';
  if (!isStandalone && !dismissed) {
    $('pwaBanner').classList.remove('hidden');
  }
}

// MARK: - Dashboard Refresh

function refreshDashboard() {
  const game = SUPPORTED_GAMES.find((g) => g.id === settings.selectedGameId) || SUPPORTED_GAMES[0];
  const gCount = GamePackManager.glossaryCount(game.id);
  const lCount = GamePackManager.installedLineCount(game.id);
  const hasKey = Boolean(settings.geminiAPIKey.trim());
  const effectiveVision = settings.ocrEngine === 'vision' && hasKey && settings.geminiModel !== 'instant_free';

  $('heroReadyText').textContent = hasKey || settings.geminiModel === 'instant_free'
    ? 'พร้อมใช้งาน'
    : 'พร้อมแปลฟรี (ใส่ Gemini Key เพื่อสแลงดิบ)';
  $('heroModeBadge').textContent = settings.captureMode === 'camera' ? 'โหมดกล้อง' : 'โหมดแชร์จอ PC';
  $('heroDesc').textContent = settings.captureMode === 'camera'
    ? (effectiveVision
      ? 'ส่องกล้อง iPhone 17 ไปที่ซับทีวี อ่าน+แปลรอบเดียวด้วย Gemini Vision (~0.6 วิ) พร้อมพากย์ไทยไม่ตัดคำ'
      : 'ส่องกล้องไปที่ซับทีวี อ่านด้วย OCR ในเครื่อง + แปลด่วนฟรี 2 จังหวะ (~0.2 วิ) พร้อมพากย์ไทย')
    : 'จับภาพหน้าต่าง PS Remote Play บน PC/Mac แปลซับไทยและพากย์เสียงเรียลไทม์';

  $('modeCameraTile').classList.toggle('active', settings.captureMode === 'camera');
  $('modeScreenTile').classList.toggle('active', settings.captureMode === 'screen');
  $('modeCameraCheck').classList.toggle('hidden', settings.captureMode !== 'camera');
  $('modeScreenCheck').classList.toggle('hidden', settings.captureMode !== 'screen');

  $('dashGameTitle').textContent = game.title;
  $('dashPackMeta').textContent = `สแลง ${gCount} คำ · แคชออฟไลน์ ${lCount} ประโยค (0ms)`;

  $('dashAutoDubToggle').checked = settings.autoDubEnabled;
  const voiceLabels = {
    apple: 'Apple/Safari Thai TTS (~0.1 วิ)',
    elevenlabs: 'ElevenLabs Flash v2.5 (~0.8 วิ)',
    gemini: `Gemini TTS (${settings.geminiTtsVoice})`
  };
  $('dashVoiceMeta').textContent = voiceLabels[settings.voiceEngine] || voiceLabels.apple;

  const modelLabels = {
    'gemini-3.1-flash-lite': 'Gemini 3.1 Lite',
    'instant_free': 'แปลด่วนฟรี (~0.2 วิ)',
    'gemini-3.8-flash': 'Gemini 3.8 Flash',
    'gemini-3.8-pro': 'Gemini 3.8 Pro'
  };
  $('tileAiVal').textContent = modelLabels[settings.geminiModel] || settings.geminiModel;
  $('tileAiStatus').textContent = hasKey || settings.geminiModel === 'instant_free' ? '✓' : '!';
  $('tileAiStatus').className = hasKey || settings.geminiModel === 'instant_free' ? 'ok-mark' : 'warn-mark';

  $('tileOcrVal').textContent = effectiveVision ? 'Gemini Vision 1-Shot' : 'Local OCR (ฟรี)';
  $('tilePackVal').textContent = `${gCount} คำ / ${lCount} บรรทัด`;

  const psnOk = isPsnBase64Valid(settings.psnAccountIdBase64);
  const ipOk = Boolean(settings.ps5Host.trim());
  const pinOk = /^\d{8}$/.test(settings.ps5Pin || '');
  if (psnOk && ipOk && pinOk) {
    $('tilePsnVal').textContent = `PS5 ${settings.ps5Host} (ตั้งค่าครบ)`;
    $('tilePsnStatus').textContent = '✓';
    $('tilePsnStatus').className = 'ok-mark';
  } else if (psnOk) {
    $('tilePsnVal').textContent = settings.psnOnlineId ? `PSN: ${settings.psnOnlineId}` : 'ล็อกอิน PSN แล้ว';
    $('tilePsnStatus').textContent = '✓';
    $('tilePsnStatus').className = 'ok-mark';
  } else {
    $('tilePsnVal').textContent = 'เชื่อมต่อ PS5 (3 ขั้น)';
    $('tilePsnStatus').textContent = '!';
    $('tilePsnStatus').className = 'warn-mark';
  }
}

// MARK: - Wake Lock (Keep iPhone Screen On)

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
    }
  } catch {
    // ignore
  }
}

function releaseWakeLock() {
  try {
    if (wakeLockSentinel) {
      wakeLockSentinel.release();
      wakeLockSentinel = null;
    }
  } catch {
    // ignore
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('liveView').classList.contains('hidden')) {
    requestWakeLock();
  }
});

// MARK: - Camera & Screen Capture

async function startVideoSource() {
  stopVideoSource();
  const video = $('liveVideo');

  if (settings.captureMode === 'screen') {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      $('liveEngineHint').textContent = 'เบราว์เซอร์บนมือถือไม่รองรับแชร์หน้าจอ กรุณาใช้โหมดกล้องครับ';
      settings.captureMode = 'camera';
      saveSettings();
      updateLiveModeButtons();
    } else {
      try {
        mediaStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 15, max: 30 } },
          audio: false
        });
        video.srcObject = mediaStream;
        await video.play();
        $('cameraHintChip').textContent = 'กำลังรับภาพจากหน้าจอ (วางซับในกรอบเหลือง)';
        return true;
      } catch (err) {
        $('liveEngineHint').textContent = `เปิดแชร์หน้าจอไม่สำเร็จ: ${err.message}`;
        return false;
      }
    }
  }

  // Camera Mode (iPhone 17 Rear Camera 1080p)
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 }
      },
      audio: false
    });
    video.srcObject = mediaStream;
    await video.play();
    applyZoom(zoomFactor);
    $('cameraHintChip').textContent = 'เล็งซับทีวีให้อยู่ในกรอบเหลือง';
    return true;
  } catch (err) {
    $('liveEngineHint').textContent = `เปิดกล้องไม่ได้: ${err.message} (ต้องเปิดผ่าน HTTPS และอนุญาตสิทธิ์กล้อง)`;
    return false;
  }
}

function stopVideoSource() {
  const video = $('liveVideo');
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  video.srcObject = null;
}

function applyZoom(factor) {
  zoomFactor = factor;
  document.querySelectorAll('.zoom-btn').forEach((btn) => {
    btn.classList.toggle('active', parseFloat(btn.dataset.zoom) === factor);
  });

  // Try optical/hardware camera zoom first, else smooth digital preview + matching crop zoom
  const track = mediaStream?.getVideoTracks?.()[0];
  let usedHardwareZoom = false;
  if (track && typeof track.getCapabilities === 'function') {
    const caps = track.getCapabilities();
    if (caps && caps.zoom) {
      const clamped = Math.min(Math.max(factor, caps.zoom.min || 1), caps.zoom.max || 1);
      if (Math.abs(clamped - factor) < 0.3) {
        track.applyConstraints({ advanced: [{ zoom: clamped }] }).catch(() => {});
        usedHardwareZoom = true;
      }
    }
  }

  $('liveVideo').style.transform = usedHardwareZoom ? 'scale(1)' : `scale(${factor})`;
  $('liveVideo').dataset.digitalZoom = usedHardwareZoom ? '1' : String(factor);
}

/**
 * Extracts ONLY the bottom 42% subtitle band matching the yellow on-screen aiming box
 * (respecting object-fit: cover and digital zoom).
 */
function captureSubtitleCrop(targetCanvas, targetCtx) {
  const video = $('liveVideo');
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return false;

  const digitalZoom = parseFloat(video.dataset.digitalZoom || '1') || 1;
  // Visible 16:9 viewport inside source video (matching CSS object-fit: cover)
  const targetAspect = 16 / 9;
  const srcAspect = vw / vh;

  let visW = vw;
  let visH = vh;
  if (srcAspect > targetAspect) {
    visW = vh * targetAspect;
  } else {
    visH = vw / targetAspect;
  }

  // Apply digital zoom around center
  const zoomedW = visW / digitalZoom;
  const zoomedH = visH / digitalZoom;
  const visX = (vw - zoomedW) / 2;
  const visY = (vh - zoomedH) / 2;

  // Match .aim-box (left:3%, right:3%, bottom:4%, height:42%)
  const cropX = visX + zoomedW * 0.03;
  const cropW = zoomedW * 0.94;
  const cropY = visY + zoomedH * 0.54;
  const cropH = zoomedH * 0.42;

  targetCtx.drawImage(
    video,
    cropX,
    cropY,
    cropW,
    cropH,
    0,
    0,
    targetCanvas.width,
    targetCanvas.height
  );
  return true;
}

/**
 * Ultra-fast (<2ms) yellow/white game subtitle pixel mask + 32x10 coarse grid.
 * Ignores dark background game movement while spotting subtitle appearances/changes immediately.
 */
function analyzeSubtitleMask() {
  if (!captureSubtitleCrop(diffCanvas, diffCtx)) return null;
  const { data, width, height } = diffCtx.getImageData(0, 0, diffCanvas.width, diffCanvas.height);

  const cols = 32;
  const rows = 10;
  const cellW = width / cols;
  const cellH = height / rows;
  const grid = new Uint8Array(cols * rows);
  let brightCount = 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let cellHits = 0;
      const y0 = Math.floor(r * cellH);
      const y1 = Math.floor((r + 1) * cellH);
      const x0 = Math.floor(c * cellW);
      const x1 = Math.floor((c + 1) * cellW);

      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4;
          const R = data[i];
          const G = data[i + 1];
          const B = data[i + 2];
          // Bright white subtitle OR crisp GTA yellow subtitle
          const isWhite = R > 205 && G > 205 && B > 205;
          const isYellow = R > 185 && G > 165 && B < 145;
          if (isWhite || isYellow) {
            cellHits++;
            brightCount++;
          }
        }
      }
      grid[r * cols + c] = cellHits >= 2 ? 1 : 0;
    }
  }

  return {
    grid,
    textRatio: brightCount / (width * height)
  };
}

function gridDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 1.0;
  let diff = 0;
  let active = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) diff++;
    if (a[i] || b[i]) active++;
  }
  return active === 0 ? 0 : diff / Math.max(12, active);
}

// MARK: - OCR + Translation Pipeline

function rememberDialogue(en, th) {
  if (!en || !th) return;
  dialogueHistory.push({ en, th });
  if (dialogueHistory.length > 2) dialogueHistory.shift();
  GamePackManager.saveLearnedLine(settings.selectedGameId, en, th);
}

async function runVisionOneShot(force = false) {
  if (isRequestInFlight) return;
  if (!captureSubtitleCrop(cropCanvas, cropCtx)) return;

  isRequestInFlight = true;
  lastVisionCallAt = Date.now();
  if (force) {
    $('liveEngineHint').textContent = '⚡ กำลังอ่านและแปลภาพจากกล้อง...';
  }

  try {
    const dataUrl = cropCanvas.toDataURL('image/jpeg', 0.68);
    const base64 = dataUrl.split(',')[1];
    const start = performance.now();

    const res = await fetch('/api/vision-translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: base64,
        mimeType: 'image/jpeg',
        apiKey: settings.geminiAPIKey,
        model: settings.geminiModel,
        systemPrompt: GamePackManager.buildSystemPrompt(settings.selectedGameId),
        history: dialogueHistory
      })
    });

    const json = await res.json();
    if (!res.ok) {
      if (json.rateLimited || res.status === 429) {
        $('liveEngineHint').textContent = 'โควต้า Gemini ฟรีเต็มชั่วคราว — สลับไปใช้ OCR ในเครื่อง + แปลฟรีอัตโนมัติ';
        settings.ocrEngine = 'local_ocr';
        saveSettings();
      } else {
        $('liveEngineHint').textContent = `Gemini Vision: ${json.error || `HTTP ${res.status}`}`;
      }
      return;
    }

    const en = SubtitleFilter.normalize(json.en || '');
    const th = String(json.th || '').trim();
    const ms = Math.round(performance.now() - start);

    if (!en || !th) {
      if (force) $('liveEngineHint').textContent = 'ยังไม่พบซับไตเติลภาษาอังกฤษในกรอบเหลือง';
      return;
    }

    if (!SubtitleFilter.isLikelyEnglishSubtitle(en, true)) return;

    const now = Date.now();
    if (!force && (
      en.toLowerCase() === lastRecognizedEn.toLowerCase() ||
      (now - lastTriggeredAt < 3800 && SubtitleFilter.isSimilar(lastRecognizedEn, en, 0.76))
    )) {
      return;
    }

    lastRecognizedEn = en;
    lastTriggeredAt = now;
    rememberDialogue(en, th);

    $('liveEnglishText').textContent = `EN: ${en}`;
    $('liveThaiText').textContent = th;
    $('liveEngineHint').textContent = `⚡ ${json.engine || settings.geminiModel} (${ms}ms)`;

    VoiceRouter.enqueueSpeak(th, () => settings, (voiceLabel) => {
      $('liveEngineHint').textContent = `⚡ ${json.engine || settings.geminiModel} (${ms}ms) · พากย์: ${voiceLabel}`;
    });
  } catch (err) {
    $('liveEngineHint').textContent = `เครือข่ายขัดข้อง: ${err.message}`;
  } finally {
    isRequestInFlight = false;
  }
}

// Local Browser Tesseract.js OCR (lazy-loaded ONLY if user chooses Local OCR or has no Gemini Key)
function ensureTesseractLoaded() {
  if (tesseractWorker) return Promise.resolve(tesseractWorker);
  if (tesseractLoadingPromise) return tesseractLoadingPromise;

  tesseractLoadingPromise = new Promise(async (resolve, reject) => {
    try {
      $('liveEngineHint').textContent = 'กำลังโหลดตัวอ่านซับในเครื่อง (Tesseract OCR ครั้งแรก ~5 วิ)...';
      if (!window.Tesseract) {
        await new Promise((resScript, rejScript) => {
          const s = document.createElement('script');
          s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
          s.onload = resScript;
          s.onerror = () => rejScript(new Error('โหลด Tesseract.js ไม่สำเร็จ'));
          document.head.appendChild(s);
        });
      }
      const worker = await window.Tesseract.createWorker('eng');
      tesseractWorker = worker;
      $('liveEngineHint').textContent = 'ตัวอ่านซับในเครื่องพร้อมแล้ว (Local OCR)';
      resolve(worker);
    } catch (e) {
      tesseractLoadingPromise = null;
      reject(e);
    }
  });
  return tesseractLoadingPromise;
}

function preprocessCropForLocalOcr() {
  if (!captureSubtitleCrop(cropCanvas, cropCtx)) return false;
  const img = cropCtx.getImageData(0, 0, cropCanvas.width, cropCanvas.height);
  const d = img.data;
  // Convert bright white/yellow subtitle pixels to black ink on crisp white background
  for (let i = 0; i < d.length; i += 4) {
    const R = d[i];
    const G = d[i + 1];
    const B = d[i + 2];
    const isSubtitlePixel = (R > 190 && G > 190 && B > 190) || (R > 180 && G > 155 && B < 145);
    const val = isSubtitlePixel ? 0 : 255;
    d[i] = val;
    d[i + 1] = val;
    d[i + 2] = val;
  }
  cropCtx.putImageData(img, 0, 0);
  return true;
}

async function runLocalOcrTwoStage(force = false) {
  if (isRequestInFlight) return;
  isRequestInFlight = true;

  try {
    const worker = await ensureTesseractLoaded();
    if (!preprocessCropForLocalOcr()) return;

    const { data } = await worker.recognize(cropCanvas);
    const en = SubtitleFilter.normalize(data?.text || '');
    if (!SubtitleFilter.isLikelyEnglishSubtitle(en, true)) {
      if (force) $('liveEngineHint').textContent = 'ยังไม่พบซับไตเติลภาษาอังกฤษในกรอบเหลือง';
      return;
    }

    const now = Date.now();
    if (!force && (
      en.toLowerCase() === lastRecognizedEn.toLowerCase() ||
      (now - lastTriggeredAt < 3500 && SubtitleFilter.isSimilar(lastRecognizedEn, en, 0.76))
    )) {
      return;
    }

    lastRecognizedEn = en;
    lastTriggeredAt = now;
    $('liveEnglishText').textContent = `EN: ${en}`;

    // Stage 0: 0ms Offline / Auto-Learned Cache
    const cached = GamePackManager.lookupOfflineLine(settings.selectedGameId, en);
    if (cached) {
      $('liveThaiText').textContent = cached;
      $('liveEngineHint').textContent = '⚡ ออฟไลน์/แคช (0ms)';
      VoiceRouter.enqueueSpeak(cached, () => settings, (v) => {
        $('liveEngineHint').textContent = `⚡ ออฟไลน์ (0ms) · พากย์: ${v}`;
      });
      return;
    }

    const hasGemini = Boolean(settings.geminiAPIKey.trim()) && settings.geminiModel !== 'instant_free';

    // Stage 1: Instant Free Draft (~0.2s)
    let geminiDone = false;
    const draftPromise = fetch('/api/free-translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: en })
    })
      .then((r) => r.json())
      .then((d) => {
        if (d?.th && !geminiDone) {
          $('liveThaiText').textContent = d.th;
          $('liveEngineHint').textContent = hasGemini
            ? '⚡ แปลด่วน (~0.2 วิ) · กำลังเกลาสแลง GTA...'
            : '⚡ แปลด่วนฟรี (~0.2 วิ)';
          if (!hasGemini) {
            rememberDialogue(en, d.th);
            VoiceRouter.enqueueSpeak(d.th, () => settings, (v) => {
              $('liveEngineHint').textContent = `⚡ แปลด่วนฟรี · พากย์: ${v}`;
            });
          }
        }
        return d?.th || '';
      })
      .catch(() => '');

    if (!hasGemini) {
      await draftPromise;
      return;
    }

    // Stage 2: Full Gemini GTA Slang
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: en,
        apiKey: settings.geminiAPIKey,
        model: settings.geminiModel,
        systemPrompt: GamePackManager.buildSystemPrompt(settings.selectedGameId),
        history: dialogueHistory
      })
    });
    const json = await res.json();
    geminiDone = true;

    if (res.ok && json.th) {
      rememberDialogue(en, json.th);
      $('liveThaiText').textContent = json.th;
      $('liveEngineHint').textContent = `แปลโดย ${json.engine}`;
      VoiceRouter.enqueueSpeak(json.th, () => settings, (v) => {
        $('liveEngineHint').textContent = `${json.engine} · พากย์: ${v}`;
      });
    } else {
      const fallbackDraft = await draftPromise;
      if (fallbackDraft) {
        VoiceRouter.enqueueSpeak(fallbackDraft, () => settings);
      }
    }
  } catch (err) {
    $('liveEngineHint').textContent = `OCR Error: ${err.message}`;
  } finally {
    isRequestInFlight = false;
  }
}

function tickScanLoop() {
  if (!isLiveRunning) return;

  const hasGemini = Boolean(settings.geminiAPIKey.trim()) && settings.geminiModel !== 'instant_free';
  const useVision = settings.ocrEngine === 'vision' && hasGemini;

  if (!useVision) {
    if (!isRequestInFlight) {
      runLocalOcrTwoStage(false);
    }
    return;
  }

  // Gemini Vision 1-Shot smart pixel-change trigger (0 API calls when screen is static!)
  if (isRequestInFlight) return;
  const now = Date.now();
  if (now - lastVisionCallAt < 750) return;

  const analysis = analyzeSubtitleMask();
  if (!analysis || analysis.textRatio < 0.006) {
    prevGrid = null;
    stableFrames = 0;
    return;
  }

  const diffPrev = gridDiff(analysis.grid, prevGrid);
  prevGrid = analysis.grid;

  // Wait 1 stable frame (~180ms) so we don't capture mid-fade subtitles
  if (diffPrev < 0.14) {
    stableFrames++;
  } else {
    stableFrames = 0;
    return;
  }

  const diffLastSent = gridDiff(analysis.grid, lastSentGrid);
  const needsPeriodicRecheck = now - lastVisionCallAt > 2600 && diffLastSent > 0.08;
  if (stableFrames >= 1 && (diffLastSent > 0.16 || !lastSentGrid || needsPeriodicRecheck)) {
    lastSentGrid = analysis.grid;
    runVisionOneShot(false);
  }
}

function startLiveTranslation() {
  VoiceRouter.unlockOnUserGesture();
  isLiveRunning = true;
  prevGrid = null;
  lastSentGrid = null;
  stableFrames = 0;
  lastRecognizedEn = '';
  lastTriggeredAt = 0;

  $('liveDot').classList.remove('amber');
  $('liveBadgeText').textContent = 'กำลังแปล';
  $('liveStartStopBtn').textContent = '⏸ หยุด';
  $('liveStartStopBtn').classList.add('running');

  const hasGemini = Boolean(settings.geminiAPIKey.trim()) && settings.geminiModel !== 'instant_free';
  const useVision = settings.ocrEngine === 'vision' && hasGemini;
  $('liveEngineHint').textContent = useVision
    ? '⚡ กำลังจับซับด้วย Gemini Vision 1-Shot...'
    : 'กำลังสแกนซับด้วย OCR ในเครื่อง + แปลด่วน...';

  if (scanLoopTimer) clearInterval(scanLoopTimer);
  scanLoopTimer = setInterval(tickScanLoop, useVision ? 180 : 420);
}

function stopLiveTranslation() {
  isLiveRunning = false;
  if (scanLoopTimer) {
    clearInterval(scanLoopTimer);
    scanLoopTimer = null;
  }
  VoiceRouter.stopAll();
  $('liveDot').classList.add('amber');
  $('liveBadgeText').textContent = 'หยุดชั่วคราว';
  $('liveStartStopBtn').textContent = '▶ เริ่ม';
  $('liveStartStopBtn').classList.remove('running');
}

function updateLiveModeButtons() {
  $('liveModeLabel').textContent = settings.captureMode === 'camera' ? 'CAM' : 'PC';
  $('liveMuteIcon').textContent = settings.isMutedSubOnly ? '🔇' : '🔊';
  $('liveMuteLabel').textContent = settings.isMutedSubOnly ? 'เงียบ' : 'เสียง';
  $('liveMuteBtn').classList.toggle('active-amber', settings.isMutedSubOnly);
  $('liveDubBtn').classList.toggle('active-pink', settings.autoDubEnabled);
  $('liveThaiText').style.fontSize = `${settings.subtitleFontSize}px`;
  $('fontSlider').value = String(settings.subtitleFontSize);
  $('brightnessSlider').value = String(settings.brightnessPercent);
  $('dimOverlay').style.opacity = String(((100 - settings.brightnessPercent) / 100) * 0.85);
}

async function openLiveScreen() {
  VoiceRouter.unlockOnUserGesture();
  $('liveView').classList.remove('hidden');
  updateLiveModeButtons();
  await requestWakeLock();
  const ok = await startVideoSource();
  if (ok) {
    startLiveTranslation();
  }
}

function closeLiveScreen() {
  stopLiveTranslation();
  stopVideoSource();
  releaseWakeLock();
  $('liveView').classList.add('hidden');
  refreshDashboard();
}

// MARK: - Settings Modal

function updateSettingsPs5Summary() {
  const parts = [];
  if (isPsnBase64Valid(settings.psnAccountIdBase64)) {
    parts.push(settings.psnOnlineId ? `PSN: ${settings.psnOnlineId} ✓` : 'PSN ID ✓');
  }
  if (settings.ps5Host.trim()) {
    parts.push(`IP: ${settings.ps5Host.trim()}`);
  }
  if (/^\d{8}$/.test(settings.ps5Pin || '')) {
    parts.push('PIN 8 หลัก ✓');
  }
  const el = $('settingsPs5Summary');
  if (parts.length > 0) {
    el.textContent = `สถานะปัจจุบัน: ${parts.join(' · ')}`;
    el.style.color = 'var(--green)';
  } else {
    el.textContent = 'ยังไม่ได้ตั้งค่าบัญชี PSN ที่ 2 / IP / PIN 8 หลัก';
    el.style.color = 'var(--text-sec)';
  }
}

function openSettingsModal() {
  $('geminiKeyInput').value = settings.geminiAPIKey;
  $('geminiModelSelect').value = settings.geminiModel;
  $('ocrEngineSelect').value = settings.ocrEngine;
  $('settingsAutoDubToggle').checked = settings.autoDubEnabled;
  $('voiceEngineSelect').value = settings.voiceEngine;
  $('elevenKeyInput').value = settings.elevenLabsAPIKey;
  $('elevenVoiceInput').value = settings.elevenLabsVoiceID;
  $('geminiVoiceSelect').value = settings.geminiTtsVoice;
  $('psnIdInput').value = settings.psnAccountIdBase64;
  $('ps5HostInput').value = settings.ps5Host;
  $('testResultBox').classList.add('hidden');
  updateVoiceFieldsVisibility();
  updatePsnValidationNote();
  updateSettingsPs5Summary();
  $('settingsModal').classList.remove('hidden');
}

function updateVoiceFieldsVisibility() {
  const v = $('voiceEngineSelect').value;
  $('appleVoiceTip').classList.toggle('hidden', v !== 'apple');
  $('elevenLabsFields').classList.toggle('hidden', v !== 'elevenlabs');
  $('geminiVoiceFields').classList.toggle('hidden', v !== 'gemini');
}

function updatePsnValidationNote() {
  const val = $('psnIdInput').value.trim();
  const el = $('psnValidationText');
  if (!val) {
    el.textContent = '';
    return;
  }
  if (val.includes('code=')) {
    el.textContent = '✓ พบโค้ดล็อกอิน Sony (?code=...) — กดบันทึกเพื่อแปลงเป็น Account ID อัตโนมัติ';
    el.style.color = 'var(--cyan)';
    return;
  }
  if (isPsnBase64Valid(val)) {
    el.textContent = '✓ รูปแบบ PSN Account ID (8-byte Base64) ถูกต้อง';
    el.style.color = 'var(--green)';
  } else {
    el.textContent = '⚠️ รหัสยังไม่ครบ 8-byte Base64 หรือวางลิงก์ ?code=... จากหน้าล็อกอิน Sony';
    el.style.color = 'var(--amber)';
  }
}

async function resolvePsnAccountInput(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    throw new Error('กรุณาวางลิงก์ ?code=... หลังล็อกอิน Sony หรือ Encoded ID (Base64) ก่อนครับ');
  }

  // Case 1: User pasted Sony OAuth redirect URL containing ?code=...
  if (trimmed.includes('code=')) {
    const res = await fetch('/api/psn-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirectUrlOrCode: trimmed })
    });
    const json = await res.json();
    if (!res.ok || !json.accountIdBase64) {
      throw new Error(json.error || `ดึง Account ID จาก Sony ไม่สำเร็จ (HTTP ${res.status})`);
    }
    return {
      accountIdBase64: json.accountIdBase64,
      onlineId: json.onlineId || '',
      fromSonyOAuth: true
    };
  }

  // Case 2: Direct 8-byte Base64 Account ID from psn.flipscreen.games
  if (!isPsnBase64Valid(trimmed)) {
    throw new Error('กรุณาวางลิงก์ ?code=... จากหน้าล็อกอิน Sony หรือค่า Encoded ID (8 bytes Base64) จาก psn.flipscreen.games');
  }

  return {
    accountIdBase64: trimmed,
    onlineId: settings.psnOnlineId || '',
    fromSonyOAuth: false
  };
}

async function readSettingsFromForm() {
  settings.geminiAPIKey = $('geminiKeyInput').value.trim();
  settings.geminiModel = $('geminiModelSelect').value;
  settings.ocrEngine = $('ocrEngineSelect').value;
  settings.autoDubEnabled = $('settingsAutoDubToggle').checked;
  settings.voiceEngine = $('voiceEngineSelect').value;
  settings.elevenLabsAPIKey = $('elevenKeyInput').value.trim();
  settings.elevenLabsVoiceID = $('elevenVoiceInput').value.trim() || '21m00Tcm4TlvDq8ikWAM';
  settings.geminiTtsVoice = $('geminiVoiceSelect').value;
  settings.ps5Host = $('ps5HostInput').value.trim();

  const rawPsn = $('psnIdInput').value.trim();
  if (rawPsn.includes('code=')) {
    try {
      const resolved = await resolvePsnAccountInput(rawPsn);
      settings.psnAccountIdBase64 = resolved.accountIdBase64;
      settings.psnOnlineId = resolved.onlineId;
      $('psnIdInput').value = resolved.accountIdBase64;
    } catch {
      settings.psnAccountIdBase64 = rawPsn;
    }
  } else {
    settings.psnAccountIdBase64 = rawPsn;
  }

  saveSettings();
}

// MARK: - PS5 3-Step Connect Wizard (Sony OAuth + IP + 8-Digit PIN)

function setWizardBox(el, text, variant = 'ok') {
  el.textContent = text;
  el.classList.remove('hidden', 'warn', 'error');
  if (variant === 'warn') el.classList.add('warn');
  if (variant === 'error') el.classList.add('error');
}

function refreshPs5WizardBadges() {
  const psnOk = isPsnBase64Valid(settings.psnAccountIdBase64);
  const ipOk = Boolean(($('wizPs5IpInput').value || settings.ps5Host).trim());
  const pinOk = /^\d{8}$/.test(($('wizPinInput').value || settings.ps5Pin).trim());

  $('wizStep1Badge').textContent = psnOk ? '✓' : '●';
  $('wizStep1Badge').classList.toggle('done', psnOk);

  $('wizStep2Badge').textContent = ipOk ? '✓' : '●';
  $('wizStep2Badge').classList.toggle('done', ipOk);

  $('wizStep3Badge').textContent = psnOk && ipOk && pinOk ? '✓' : '●';
  $('wizStep3Badge').classList.toggle('done', psnOk && ipOk && pinOk);
}

function openPs5Wizard() {
  $('wizAccountIdInput').value = settings.psnAccountIdBase64 || '';
  $('wizPs5IpInput').value = settings.ps5Host || '';
  $('wizPinInput').value = settings.ps5Pin || '';
  $('wizStep1Status').classList.add('hidden');
  $('wizPairStatus').classList.add('hidden');

  if (isPsnBase64Valid(settings.psnAccountIdBase64)) {
    const label = settings.psnOnlineId
      ? `✓ เชื่อมบัญชี PSN ที่ 2 แล้ว (${settings.psnOnlineId}) · ID: ${settings.psnAccountIdBase64}`
      : `✓ บันทึก Account ID บัญชี PSN ที่ 2 แล้ว: ${settings.psnAccountIdBase64}`;
    setWizardBox($('wizStep1Status'), label, 'ok');
  }

  refreshPs5WizardBadges();
  $('ps5WizardView').classList.remove('hidden');
}

function closePs5Wizard() {
  $('ps5WizardView').classList.add('hidden');
  $('psnIdInput').value = settings.psnAccountIdBase64 || '';
  $('ps5HostInput').value = settings.ps5Host || '';
  updatePsnValidationNote();
  updateSettingsPs5Summary();
  refreshDashboard();
}

async function handleWizardSaveAccount() {
  const btn = $('wizSaveAccountBtn');
  const box = $('wizStep1Status');
  const raw = $('wizAccountIdInput').value.trim();

  btn.disabled = true;
  if (raw.includes('code=')) {
    setWizardBox(box, 'กำลังดึงข้อมูลบัญชี PSN จาก Sony...', 'warn');
  }

  try {
    const resolved = await resolvePsnAccountInput(raw);
    settings.psnAccountIdBase64 = resolved.accountIdBase64;
    if (resolved.onlineId) settings.psnOnlineId = resolved.onlineId;
    saveSettings();

    $('wizAccountIdInput').value = resolved.accountIdBase64;
    const msg = resolved.fromSonyOAuth
      ? `✓ ล็อกอิน Sony สำเร็จ!${resolved.onlineId ? ` (${resolved.onlineId})` : ''}\nEncoded Account ID: ${resolved.accountIdBase64}`
      : `✓ บันทึกบัญชี PSN ที่ 2 เรียบร้อย: ${resolved.accountIdBase64}`;
    setWizardBox(box, msg, 'ok');
    refreshPs5WizardBadges();
    refreshDashboard();
  } catch (err) {
    setWizardBox(box, `❌ ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function handleWizardPairPs5() {
  const btn = $('wizPairBtn');
  const box = $('wizPairStatus');
  const typedAcc = $('wizAccountIdInput').value.trim();

  btn.disabled = true;
  btn.textContent = 'กำลังตรวจสอบข้อมูลจับคู่ PS5...';

  try {
    // Auto-save / auto-exchange Step 1 if user pasted without tapping บันทึก
    if (typedAcc && typedAcc !== settings.psnAccountIdBase64) {
      const resolved = await resolvePsnAccountInput(typedAcc);
      settings.psnAccountIdBase64 = resolved.accountIdBase64;
      if (resolved.onlineId) settings.psnOnlineId = resolved.onlineId;
      $('wizAccountIdInput').value = resolved.accountIdBase64;
      setWizardBox($('wizStep1Status'), `✓ บันทึกบัญชี PSN เรียบร้อย: ${resolved.accountIdBase64}`, 'ok');
    }

    if (!isPsnBase64Valid(settings.psnAccountIdBase64)) {
      setWizardBox(box, '❌ กรุณาล็อกอิน Sony หรือวาง Account ID ในขั้นที่ 1 ก่อนครับ', 'error');
      return;
    }

    const hostIp = $('wizPs5IpInput').value.trim();
    if (!hostIp) {
      setWizardBox(box, '❌ กรุณากรอก IP ของเครื่อง PS5 ในขั้นที่ 2 (เช่น 192.168.1.107)', 'error');
      return;
    }

    const pinStr = $('wizPinInput').value.replace(/\D/g, '').trim();
    $('wizPinInput').value = pinStr;
    if (!/^\d{8}$/.test(pinStr)) {
      setWizardBox(box, '❌ กรุณากรอก PIN ตัวเลข 8 หลักจากหน้าจอ PS5 ให้ครบครับ', 'error');
      return;
    }

    settings.ps5Host = hostIp;
    settings.ps5Pin = pinStr;
    saveSettings();
    refreshPs5WizardBadges();
    refreshDashboard();

    setWizardBox(
      box,
      `✓ บันทึกข้อมูล PS5 ครบทั้ง 3 ขั้นตอนแล้ว! (PSN ID ✓ · IP: ${hostIp} · PIN: ${pinStr})\n\n` +
        '⚠️ ข้อจำกัดของเว็บ Vercel บน Safari (iPhone): เบราว์เซอร์ไม่สามารถส่งสัญญาณ UDP Remote Play (พอร์ต 9302/9295) ตรงเข้าเครื่อง PS5 ในวง Wi-Fi เพื่อดึงภาพเกมเข้ามาในหน้าเว็บได้เหมือนแอป Android (chiaki-ng)\n\n' +
        'วิธีใช้งานจริงบน iPhone 17:\n' +
        '1) กดใช้ "โหมดกล้อง 1080p" ส่องหน้าจอทีวีในหน้านี้ได้เลย (แปลซับ + พากย์ไทยเรียลไทม์ทันที)\n' +
        '2) หรือเปิดเว็บนี้บนคอม Windows แล้วกดโหมด "แชร์หน้าจอ (PC/Mac)" จับภาพหน้าต่างแอป PS Remote Play / Chiaki-ng บนคอมครับ',
      'warn'
    );
  } catch (err) {
    setWizardBox(box, `❌ ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'จับคู่ PS5 ทันที';
  }
}

async function runLiveTest() {
  VoiceRouter.unlockOnUserGesture();
  await readSettingsFromForm();
  const btn = $('testTranslateDubBtn');
  const out = $('testResultBox');
  btn.disabled = true;
  out.classList.remove('hidden');
  out.textContent = 'กำลังทดสอบแปล + พากย์เสียง...';

  const sampleEn = 'What the fuck are you doing, Jason? Lose the cops right now!';
  const start = performance.now();

  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: sampleEn,
        apiKey: settings.geminiAPIKey,
        model: settings.geminiModel,
        systemPrompt: GamePackManager.buildSystemPrompt(settings.selectedGameId),
        history: []
      })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);

    const ms = Math.round(performance.now() - start);
    out.textContent = `EN: ${sampleEn}\nTH: ${json.th}\nแปลโดย: ${json.engine} (${ms}ms)\nกำลังพากย์เสียง...`;

    const voiceUsed = await VoiceRouter.speakDirect(json.th, settings, true);
    out.textContent = `✓ สำเร็จ!\nEN: ${sampleEn}\nTH: ${json.th}\nแปลโดย: ${json.engine} (${ms}ms)\nพากย์โดย: ${voiceUsed}`;
  } catch (err) {
    out.textContent = `เกิดข้อผิดพลาด: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
}

// MARK: - Game Pack Modal

function renderGameModal() {
  const list = $('gameListContainer');
  list.innerHTML = '';

  for (const game of SUPPORTED_GAMES) {
    const selected = settings.selectedGameId === game.id;
    const gCount = GamePackManager.glossaryCount(game.id);
    const lCount = GamePackManager.installedLineCount(game.id);
    const btn = document.createElement('button');
    btn.className = `game-option ${selected ? 'selected' : ''}`;
    btn.innerHTML = `
      <div class="card-icon purple">${game.id === 'auto' ? '✨' : '🎮'}</div>
      <div class="card-body">
        <div class="card-title">${game.title}</div>
        <div class="card-kicker">${game.subtitle}</div>
        ${game.id !== 'auto' ? `<div class="card-meta" style="color:var(--yellow);margin-top:3px;">สแลง ${gCount} คำ · ออฟไลน์/แคช ${lCount} ประโยค (0ms)</div>` : ''}
      </div>
      <span class="${selected ? 'ok-mark' : ''}" style="font-size:18px;">${selected ? '✓' : '○'}</span>
    `;
    btn.onclick = () => {
      settings.selectedGameId = game.id;
      dialogueHistory = [];
      saveSettings();
      renderGameModal();
      refreshDashboard();
    };
    list.appendChild(btn);
  }

  $('customPackUrlInput').value = settings.customPackUrl || '';
  $('installPackBtn').disabled = settings.selectedGameId === 'auto';
}

async function installGamePack() {
  const btn = $('installPackBtn');
  const msg = $('packStatusMsg');
  settings.customPackUrl = $('customPackUrlInput').value.trim();
  saveSettings();

  btn.disabled = true;
  msg.textContent = 'กำลังติดตั้งชุดภาษา...';
  msg.style.color = 'var(--yellow)';

  try {
    const res = await GamePackManager.downloadOrInstallPack(settings.selectedGameId, settings.customPackUrl);
    msg.textContent = `✓ ติดตั้งสำเร็จ! คำสแลง ${res.glossaryCount} คำ + ประโยคออฟไลน์ ${res.lineCount} ประโยค`;
    msg.style.color = 'var(--green)';
    renderGameModal();
    refreshDashboard();
  } catch (err) {
    msg.textContent = `โหลดไม่สำเร็จ: ${err.message}`;
    msg.style.color = 'var(--amber)';
  } finally {
    btn.disabled = settings.selectedGameId === 'auto';
  }
}

// MARK: - Bind All UI Events

function bindEvents() {
  $('closePwaBannerBtn').onclick = () => {
    $('pwaBanner').classList.add('hidden');
    localStorage.setItem('gta6_pwa_banner_closed', '1');
  };

  $('openSettingsBtn').onclick = openSettingsModal;
  $('openGamePackBtn').onclick = () => {
    $('packStatusMsg').textContent = '';
    renderGameModal();
    $('gameModal').classList.remove('hidden');
  };

  document.querySelectorAll('.status-tile').forEach((tile) => {
    tile.onclick = () => {
      if (tile.dataset.open === 'games') {
        $('packStatusMsg').textContent = '';
        renderGameModal();
        $('gameModal').classList.remove('hidden');
      } else if (tile.dataset.open === 'ps5wizard') {
        openPs5Wizard();
      } else {
        openSettingsModal();
      }
    };
  });

  $('modeCameraTile').onclick = () => {
    settings.captureMode = 'camera';
    saveSettings();
    refreshDashboard();
  };
  $('modeScreenTile').onclick = () => {
    settings.captureMode = 'screen';
    saveSettings();
    refreshDashboard();
  };

  $('dashAutoDubToggle').onchange = (e) => {
    settings.autoDubEnabled = e.target.checked;
    saveSettings();
    if (!settings.autoDubEnabled) VoiceRouter.stopAll();
    refreshDashboard();
  };

  $('startLiveBtn').onclick = openLiveScreen;
  $('closeLiveBtn').onclick = closeLiveScreen;

  $('toggleSlidersBtn').onclick = () => {
    const bar = $('liveSlidersBar');
    bar.classList.toggle('hidden');
    $('toggleSlidersBtn').classList.toggle('active-purple', !bar.classList.contains('hidden'));
  };

  $('forceScanBtn').onclick = () => {
    VoiceRouter.unlockOnUserGesture();
    const hasGemini = Boolean(settings.geminiAPIKey.trim()) && settings.geminiModel !== 'instant_free';
    if (settings.ocrEngine === 'vision' && hasGemini) {
      runVisionOneShot(true);
    } else {
      runLocalOcrTwoStage(true);
    }
  };

  $('fontSlider').oninput = (e) => {
    settings.subtitleFontSize = parseInt(e.target.value, 10) || 24;
    $('liveThaiText').style.fontSize = `${settings.subtitleFontSize}px`;
    saveSettings();
  };

  $('brightnessSlider').oninput = (e) => {
    settings.brightnessPercent = parseInt(e.target.value, 10) || 100;
    $('dimOverlay').style.opacity = String(((100 - settings.brightnessPercent) / 100) * 0.85);
    saveSettings();
  };

  document.querySelectorAll('.zoom-btn').forEach((btn) => {
    btn.onclick = () => applyZoom(parseFloat(btn.dataset.zoom));
  });

  $('liveSwitchModeBtn').onclick = async () => {
    settings.captureMode = settings.captureMode === 'camera' ? 'screen' : 'camera';
    saveSettings();
    updateLiveModeButtons();
    await startVideoSource();
  };

  $('liveMuteBtn').onclick = () => {
    settings.isMutedSubOnly = !settings.isMutedSubOnly;
    saveSettings();
    if (settings.isMutedSubOnly) VoiceRouter.stopAll();
    updateLiveModeButtons();
  };

  $('liveDubBtn').onclick = () => {
    settings.autoDubEnabled = !settings.autoDubEnabled;
    saveSettings();
    if (!settings.autoDubEnabled) VoiceRouter.stopAll();
    updateLiveModeButtons();
  };

  $('liveStartStopBtn').onclick = () => {
    if (isLiveRunning) {
      stopLiveTranslation();
    } else {
      startLiveTranslation();
    }
  };

  // Settings modal events
  $('cancelSettingsBtn').onclick = () => $('settingsModal').classList.add('hidden');
  $('saveSettingsBtn').onclick = async () => {
    await readSettingsFromForm();
    $('settingsModal').classList.add('hidden');
    refreshDashboard();
  };
  $('openPs5WizardFromSettingsBtn').onclick = openPs5Wizard;
  $('voiceEngineSelect').onchange = updateVoiceFieldsVisibility;
  $('psnIdInput').oninput = updatePsnValidationNote;
  $('testTranslateDubBtn').onclick = runLiveTest;

  // PS5 3-step wizard events
  $('closePs5WizardBtn').onclick = closePs5Wizard;
  $('wizOpenSonyLoginBtn').onclick = () => {
    setWizardBox(
      $('wizStep1Status'),
      'กำลังเปิดหน้าล็อกอิน Sony...\nพอล็อกอินเสร็จและขึ้นหน้าขาวคำว่า "redirect" ให้แตะแถบเว็บด้านล่าง -> คัดลอก -> กลับมากดปุ่ม "📋 วางลิงก์ & ยืนยันล็อกอินทันที"',
      'warn'
    );
    window.open(SONY_OAUTH_URL, '_blank', 'noopener,noreferrer');
  };
  $('wizPasteAndSaveBtn').onclick = async () => {
    const box = $('wizStep1Status');
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const clip = (await navigator.clipboard.readText()).trim();
        if (clip) {
          $('wizAccountIdInput').value = clip;
          await handleWizardSaveAccount();
          return;
        }
      }
      $('wizAccountIdInput').focus();
      setWizardBox(box, 'กรุณากดค้างในช่องกรอกด้านล่างแล้วเลือก "วาง" (Paste) จากนั้นกดปุ่ม บันทึก ครับ', 'warn');
    } catch {
      $('wizAccountIdInput').focus();
      setWizardBox(box, 'iPhone ไม่อนุญาตให้อ่านคลิปบอร์ดอัตโนมัติ — กรุณากดค้างในช่องกรอกด้านล่างแล้วเลือก "วาง" จากนั้นกด บันทึก ครับ', 'warn');
    }
  };
  $('wizSaveAccountBtn').onclick = handleWizardSaveAccount;
  $('wizPs5IpInput').oninput = () => {
    settings.ps5Host = $('wizPs5IpInput').value.trim();
    saveSettings();
    refreshPs5WizardBadges();
  };
  $('wizPinInput').oninput = () => {
    const clean = $('wizPinInput').value.replace(/\D/g, '').slice(0, 8);
    $('wizPinInput').value = clean;
    settings.ps5Pin = clean;
    saveSettings();
    refreshPs5WizardBadges();
  };
  $('wizPairBtn').onclick = handleWizardPairPs5;

  // Game modal events
  $('closeGameModalBtn').onclick = () => {
    settings.customPackUrl = $('customPackUrlInput').value.trim();
    saveSettings();
    $('gameModal').classList.add('hidden');
    refreshDashboard();
  };
  $('installPackBtn').onclick = installGamePack;
}

// Init
registerServiceWorker();
initPwaBanner();
bindEvents();
refreshDashboard();

