import { config } from '../../config'

class OllamaService {

  private async post(url: string, body: any) {
    console.log('POST →', url)
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      const text = await res.text()
      throw new Error(`Ollama Gateway Error: ${text}`)
    }

    return res.json()
  }

  // =============================
  // EMBEDDING VIA API GATEWAY
  // =============================
  async embed(text: string): Promise<number[]> {
    console.log('Embedding text:', text)
    //add env raw if error
    const res = await this.post(config.ollama.baseUrlRaw+'/embeddings', {
      model: config.ollama.embedModel,
      prompt: text,
    }) as any;

    // console.log('EMBED RAW RESPONSE:', JSON.stringify(res, null, 2))

    return res?.embedding || [];
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    // Process in batches of 5 to avoid flooding the gateway
    const BATCH_SIZE = 5
    const results: number[][] = []

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE)
      const embeddings = await Promise.all(batch.map(t => this.embed(t)))
      results.push(...embeddings)
    }

    return results
  }


  // =============================
  // HEALTH CHECK
  // =============================
  async isHealthy(): Promise<boolean> {
    try {
      await this.embed('health check')
      return true
    } catch {
      return false
    }
  }
}

export const ollamaService = new OllamaService()