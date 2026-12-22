const hashCache = new Map<string, string>();

/** The address, if this author has been shown before. */
export function cachedGravatarUrl(email: string, size: number): string | null {
  const hash = hashCache.get(email.trim().toLowerCase());
  return hash ? `https://gravatar.com/avatar/${hash}?s=${size}&d=retro` : null;
}

export async function getGravatarUrl(
  email: string,
  size = 40,
): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const cached = hashCache.get(normalized);
  if (cached) return `https://gravatar.com/avatar/${cached}?s=${size}&d=retro`;

  const encoder = new TextEncoder();
  const data = encoder.encode(normalized);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  hashCache.set(normalized, hashHex);
  return `https://gravatar.com/avatar/${hashHex}?s=${size}&d=retro`;
}

/** Clear the hash cache (useful for testing). */
export function clearGravatarCache(): void {
  hashCache.clear();
}
