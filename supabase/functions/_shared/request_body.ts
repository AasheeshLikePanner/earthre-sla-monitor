// Keep accepted uploads in memory only up to the configured upload limit.
// Some hosted gateways wait for a request body to be consumed before sending
// an error, so discard a bounded amount of excess input without buffering it.
export async function readUploadBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  drainLimit: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  let size = 0;
  let oversized = false;
  let chunks: Uint8Array[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      oversized = true;
      chunks = [];
      if (size > drainLimit) {
        // Do not wait for an unbounded or slow client to finish sending.
        void reader.cancel().catch(() => {});
        return null;
      }
    } else {
      chunks.push(value);
    }
  }
  if (oversized) return null;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
