// iOS Safari audio unlock + Smart Speech Queue (plays every line cleanly without cutting mid-word,
// keeps at most 1 pending latest sentence so dubbing never falls behind).

const SILENT_WAV_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

class VoiceRouterEngine {
  constructor() {
    this.audioEl = new Audio();
    this.audioEl.playsInline = true;
    this.audioEl.preload = 'auto';
    this.audioCtx = null;

    this.pendingLine = null;
    this.isWorkerRunning = false;
    this.lastQueuedText = '';
    this.lastQueuedAt = 0;
    this.activeObjectUrl = null;
    this.activeAbort = null;
    this.voicesLoaded = false;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = () => {
        this.voicesLoaded = true;
      };
      window.speechSynthesis.getVoices();
    }
  }

  /**
   * MUST be called synchronously inside a user tap ("เริ่ม" or "ทดสอบ") so iOS Safari
   * unlocks both Web Speech API and HTMLAudioElement for async playback later.
   */
  unlockOnUserGesture() {
    try {
      const AudioContextCls = window.AudioContext || window.webkitAudioContext;
      if (AudioContextCls) {
        if (!this.audioCtx) this.audioCtx = new AudioContextCls();
        if (this.audioCtx.state === 'suspended') {
          this.audioCtx.resume().catch(() => {});
        }
      }
    } catch {
      // ignore
    }

    try {
      this.audioEl.src = SILENT_WAV_URI;
      this.audioEl.volume = 0.01;
      const p = this.audioEl.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          this.audioEl.pause();
          this.audioEl.volume = 1.0;
        }).catch(() => {
          this.audioEl.volume = 1.0;
        });
      }
    } catch {
      // ignore
    }

    try {
      if ('speechSynthesis' in window) {
        const primer = new SpeechSynthesisUtterance(' ');
        primer.lang = 'th-TH';
        primer.volume = 0;
        primer.rate = 2.0;
        window.speechSynthesis.speak(primer);
      }
    } catch {
      // ignore
    }
  }

  getPreferredThaiVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const thVoices = voices.filter((v) => String(v.lang || '').toLowerCase().startsWith('th'));
    if (!thVoices.length) return null;
    const enhanced = thVoices.find((v) => /enhanced|premium|kanya/i.test(v.name));
    return enhanced || thVoices[0];
  }

  enqueueSpeak(thaiText, getSettings, onEngineUsed) {
    const cfg = getSettings();
    if (!cfg.autoDubEnabled || cfg.isMutedSubOnly) return;

    const cleaned = String(thaiText || '').trim();
    if (!cleaned) return;

    const now = Date.now();
    if (cleaned === this.lastQueuedText && now - this.lastQueuedAt < 3000) {
      return;
    }
    this.lastQueuedText = cleaned;
    this.lastQueuedAt = now;

    // Smart Queue of size 1: newest sentence overwrites stale waiting line,
    // without cutting off the sentence currently being spoken.
    this.pendingLine = cleaned;
    if (!this.isWorkerRunning) {
      this.isWorkerRunning = true;
      this._drainQueue(getSettings, onEngineUsed);
    }
  }

  async _drainQueue(getSettings, onEngineUsed) {
    try {
      while (this.pendingLine !== null) {
        const line = this.pendingLine;
        this.pendingLine = null;

        const cfg = getSettings();
        if (!cfg.autoDubEnabled || cfg.isMutedSubOnly) {
          this.pendingLine = null;
          break;
        }

        const label = await this._speakOneBlocking(line, cfg);
        if (onEngineUsed) onEngineUsed(label);
      }
    } finally {
      this.isWorkerRunning = false;
    }
  }

  async speakDirect(thaiText, cfg, forceEvenIfMuted = true) {
    if (!forceEvenIfMuted && (!cfg.autoDubEnabled || cfg.isMutedSubOnly)) {
      return 'ปิดเสียงพากย์อยู่';
    }
    this.stopAll();
    return await this._speakOneBlocking(thaiText, cfg);
  }

  async _speakOneBlocking(thaiText, cfg) {
    const engine = cfg.voiceEngine || 'apple';

    if (engine === 'elevenlabs') {
      if (cfg.elevenLabsAPIKey && cfg.elevenLabsVoiceID) {
        try {
          await this._fetchAndPlayCloudTts({
            engine: 'elevenlabs',
            text: thaiText,
            apiKey: cfg.elevenLabsAPIKey,
            voiceId: cfg.elevenLabsVoiceID
          });
          return 'ElevenLabs Flash v2.5';
        } catch {
          await this._speakSafariTts(thaiText);
          return 'Safari Thai TTS (สำรองจาก ElevenLabs)';
        }
      } else {
        await this._speakSafariTts(thaiText);
        return 'Safari Thai TTS (ยังไม่ได้ใส่ ElevenLabs Key)';
      }
    }

    if (engine === 'gemini') {
      if (cfg.geminiAPIKey) {
        try {
          await this._fetchAndPlayCloudTts({
            engine: 'gemini',
            text: thaiText,
            apiKey: cfg.geminiAPIKey,
            voiceId: cfg.geminiTtsVoice || 'Fenrir'
          });
          return `Gemini TTS (${cfg.geminiTtsVoice || 'Fenrir'})`;
        } catch {
          await this._speakSafariTts(thaiText);
          return 'Safari Thai TTS (สำรองจาก Gemini TTS)';
        }
      } else {
        await this._speakSafariTts(thaiText);
        return 'Safari Thai TTS (ยังไม่ได้ใส่ Gemini Key)';
      }
    }

    await this._speakSafariTts(thaiText);
    return 'Apple/Safari Thai TTS (~0.1 วิ)';
  }

  _speakSafariTts(text) {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window)) {
        resolve();
        return;
      }

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(safetyTimer);
        resolve();
      };

      const maxMs = Math.min(Math.max(text.length * 115 + 2200, 3200), 9500);
      const safetyTimer = setTimeout(finish, maxMs);

      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        const voice = this.getPreferredThaiVoice();
        if (voice) u.voice = voice;
        u.lang = 'th-TH';
        u.rate = 1.12;
        u.pitch = 1.0;
        u.volume = 1.0;
        u.onend = finish;
        u.onerror = finish;
        window.speechSynthesis.speak(u);
      } catch {
        finish();
      }
    });
  }

  async _fetchAndPlayCloudTts(payload) {
    if (this.activeAbort) {
      this.activeAbort.abort();
    }
    const controller = new AbortController();
    this.activeAbort = controller;

    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!res.ok) {
      throw new Error(`TTS HTTP ${res.status}`);
    }

    const blob = await res.blob();
    if (!blob || blob.size === 0) {
      throw new Error('Empty audio blob');
    }

    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
    }
    const url = URL.createObjectURL(blob);
    this.activeObjectUrl = url;

    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.audioEl.onended = null;
        this.audioEl.onerror = null;
        if (err) reject(err);
        else resolve();
      };

      const timer = setTimeout(() => finish(null), 13000);
      this.audioEl.onended = () => finish(null);
      this.audioEl.onerror = () => finish(new Error('Audio decode/play failed'));
      this.audioEl.volume = 1.0;
      this.audioEl.src = url;
      const playPromise = this.audioEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((e) => finish(e));
      }
    });
  }

  stopAll() {
    this.pendingLine = null;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    try {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
    } catch {
      // ignore
    }
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
  }
}

export const VoiceRouter = new VoiceRouterEngine();
