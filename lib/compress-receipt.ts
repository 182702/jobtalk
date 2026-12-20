// Runs in the browser. Shrinks a receipt photo to a JPEG of at most `maxBytes` (default 2 MB).
// Never uploads anything itself. Throws a plain message when a photo cannot be made small enough.

export const RECEIPT_MAX_BYTES = 2 * 1024 * 1024;

export async function compressReceipt(file: File, maxBytes = RECEIPT_MAX_BYTES): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("not-image");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("unreadable");
  }
  let maxSide = 2000;
  const qualities = [0.85, 0.7, 0.55, 0.4];
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("unreadable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const q of qualities) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", q));
        if (blob && blob.size <= maxBytes) return blob;
      }
      maxSide = Math.round(maxSide * 0.7);
    }
  } finally {
    bitmap.close();
  }
  throw new Error("too-large");
}
