import type { PublicSlotFillingFooter } from '../types/response-contract.types';

export function buildSlotFillingFooter(question: string): PublicSlotFillingFooter {
  const lines = String(question || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);

  const prompt = lines[0] || 'Saya masih butuh detail tambahan.';
  const examples = lines
    .slice(1)
    .map(line => line.startsWith('- ') ? line.slice(2).trim() : line)
    .filter(line => line && line.toLowerCase() !== 'contoh:' && line.toLowerCase() !== 'contoh jadwal:');

  return {
    type: 'slot_filling_footer',
    prompt,
    ...(examples.length > 0 ? { examples } : {})
  };
}

