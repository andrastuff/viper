export function normalizeHost(host: string) {
  // 1. Tentukan protokol hasil akhir
  const resultProtocol = process.env.NODE_ENV === "production" ? "https://" : "http://";


  // 2. Bersihkan input dari protokol lama (http:// atau https://) agar sisa hostname saja
  // Kita gunakan replace dengan regex untuk membuang http(s)://
  let cleanHost = host.replace(/^https?:\/\//, "");

  // 3. Ambil hostname saja (buang port jika ada)
  let normalizedHost = cleanHost.split(":")[0].toLowerCase();

  // 4. Konversi localhost ke 127.0.0.1
  if (normalizedHost === "localhost") {
    normalizedHost = "127.0.0.1";
  }

  return `${resultProtocol}${normalizedHost}`;
}

export function getClientForwardHost(): string {
  if (typeof window === "undefined") {
    return "";
  }

  const { protocol, hostname } = window.location;

  return normalizeHost(`${protocol}//${hostname}`);
}

export function buildWorkinHost(subdomain: string) {
  const trimmed = subdomain.trim();
  if (!trimmed) return "";
  return `https://${trimmed}.workin.duluin.com`;
}

export function buildWorkinHostname(subdomain: string) {
  const trimmed = subdomain.trim();
  if (!trimmed) return "";
  return `${trimmed}.workin.duluin.com`;
}

export function toHostname(value: string) {
  if (!value) return "";
  const trimmed = value.trim().replace(/^https?:\/\//, "");
  return trimmed.split("/")[0].toLowerCase();
}
