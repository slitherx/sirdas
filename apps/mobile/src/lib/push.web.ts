/**
 * Expo web'de uzak push yoktur; web istemcisi WebSocket üzerinden çalışır.
 * Mobil kodun aynı arayüzle derlenmesi için sessiz uygulama.
 */
export async function registerPushToken(): Promise<string | null> {
  return null;
}

export async function unregisterPushToken(): Promise<void> {
  // yoksay
}

export function subscribePushEvents(_listener: (data: Record<string, unknown>) => void): () => void {
  return () => undefined;
}
