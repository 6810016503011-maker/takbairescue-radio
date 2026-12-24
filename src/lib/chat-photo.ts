import { CHAT_PHOTO_MAX_BYTES } from "@/lib/radio-chat";

/** Resize a scene photo and compress to JPEG under the Worker KV limit. */
export async function compressChatPhoto(file: Blob, maxEdge = 1280): Promise<string> {
  const bitmap = await loadImage(file);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(bitmap, 0, 0, width, height);
  let quality = 0.82;
  let data = canvas.toDataURL("image/jpeg", quality);
  while (dataUrlBytes(data) > CHAT_PHOTO_MAX_BYTES && quality > 0.42) {
    quality -= 0.08;
    data = canvas.toDataURL("image/jpeg", quality);
  }
  if (dataUrlBytes(data) > CHAT_PHOTO_MAX_BYTES) {
    const smaller = Math.max(640, Math.round(maxEdge * 0.7));
    return compressChatPhoto(file, smaller);
  }
  return data;
}

function dataUrlBytes(data: string): number {
  const comma = data.indexOf(",");
  const raw = comma >= 0 ? data.slice(comma + 1) : data;
  return Math.ceil((raw.length * 3) / 4);
}

async function loadImage(file: Blob): Promise<HTMLImageElement | ImageBitmap> {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file);
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image"));
    };
    image.src = url;
  });
}
