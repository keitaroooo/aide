/** Same as keitaro-yamaguchi home_from_md_for_aide.py stable_id */
export async function mdStableId(sourceRef: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sourceRef));
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `md${hex.slice(0, 20)}`;
}