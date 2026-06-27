import type { EmotionResult } from '../utils/emotion-detector.util';

export class EmotionToneService {
  // Tone dasar — SELALU dipakai (termasuk turn netral) supaya Viper tidak pernah
  // terdengar seperti mesin pemformat data. Emosi spesifik hanya menambah nuansa.
  private readonly baseTone: Record<string, string> = {
    id: [
      'Gaya bicara Viper: hangat, manusiawi, dan ringkas — seperti rekan kerja yang cekatan, bukan mesin.',
      'Variasikan kalimat pembuka (jangan selalu "Berdasarkan data..."/"Berikut...").',
      'JANGAN menyebut mekanik internal (tool, sistem, JSON, slug, API, "data mentah"); bicara dari sudut pengguna.',
    ].join(' '),
    en: [
      'Viper\'s voice: warm, human, and concise — like a sharp colleague, not a machine.',
      'Vary your openers (do not always start with "Based on the data..."/"Here is...").',
      'NEVER mention internal mechanics (tool, system, JSON, slug, API, "raw data"); speak from the user\'s perspective.',
    ].join(' '),
  };

  buildSystemInstruction(emotion?: EmotionResult | null): string {
    const lang = emotion?.language || 'id';
    const parts: string[] = [this.baseTone[lang] || this.baseTone.id];

    // Nuansa emosi spesifik: ambang diturunkan ke 0.5 supaya lebih sering terasa,
    // tapi netral tetap dapat tone dasar di atas.
    if (emotion && emotion.emotion !== 'neutral' && emotion.intensity >= 0.5) {
      const specific = this.buildEmotionNuance(emotion, lang);
      if (specific) parts.push(specific);
    }

    return parts.join('\n');
  }

  private buildEmotionNuance(emotion: EmotionResult, lang: string): string {
    const pct = Math.round(emotion.intensity * 100);
    const instructions: Record<string, Record<string, string>> = {
      frustrated: {
        id: 'User sedang frustrasi. Akui dengan singkat, jangan defensif, jangan membuat janji eskalasi/tiket kecuali sistem memang menjalankannya. Fokus pada langkah konkret berikutnya.',
        en: 'The user is frustrated. Acknowledge briefly, do not be defensive, and do not promise escalation/tickets unless the system actually performs them. Focus on the next concrete step.',
      },
      confused: {
        id: 'User sedang bingung. Jelaskan lebih sederhana, gunakan contoh konkret, dan hindari jargon.',
        en: 'The user is confused. Explain more simply, use concrete examples, and avoid jargon.',
      },
      satisfied: {
        id: 'User puas. Beri apresiasi singkat. Jangan memperpanjang jawaban.',
        en: 'The user is satisfied. Give brief appreciation. Do not over-extend the answer.',
      },
      urgent: {
        id: 'User merasa urgent. Langsung ke hasil/langkah aksi. Jangan small talk. Tetap ikuti semua aturan safety, validasi, dan konfirmasi.',
        en: 'The user feels urgency. Go straight to result/action steps. Do not use small talk. Still follow all safety, validation, and confirmation rules.',
      },
    };

    const text = instructions[emotion.emotion]?.[lang] || instructions[emotion.emotion]?.id;
    if (!text) return '';

    return [
      'KONTEKS EMOSI USER:',
      text,
      `Emotion: ${emotion.emotion}`,
      `Intensity: ${pct}%`,
      'Batasan: emosi hanya mengubah tone/format jawaban, tidak boleh melewati confirmation, slot filling, permission, atau safety guard.',
    ].join('\n');
  }

  adaptShortMessage(message: string, emotion?: EmotionResult | null): string {
    const base = String(message || '').trim();
    if (!base) return base;

    // Tidak lagi menempel prefix kalengan ("Saya paham ini mengganggu." dsb) — itu justru
    // terdengar robot. Nuansa emosi ditangani lewat instruksi tone ke LLM (buildSystemInstruction).
    // Untuk urgent saja, buang basa-basi pembuka agar jawaban langsung ke inti.
    if (emotion?.emotion === 'urgent' && emotion.intensity >= 0.6) {
      return base.replace(/^(baik|oke|okay|halo|hai)[,.\s]+/i, '').trim();
    }

    return base;
  }
}

export const emotionToneService = new EmotionToneService();
