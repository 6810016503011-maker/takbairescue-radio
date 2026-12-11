import { PROFILE_PHOTO_MAX } from "@/lib/dispatch-protocol";

/** Crop to a square and compress to JPEG under 100 KB. */
export async function compressProfilePhoto(file: Blob, size = 256): Promise<string> {
  const bitmap = await loadImage(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = Math.floor((bitmap.width - side) / 2);
  const sy = Math.floor((bitmap.height - side) / 2);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
  let quality = 0.86;
  let data = canvas.toDataURL("image/jpeg", quality);
  while (dataUrlBytes(data) > PROFILE_PHOTO_MAX && quality > 0.4) {
    quality -= 0.08;
    data = canvas.toDataURL("image/jpeg", quality);
  }
  if (dataUrlBytes(data) > PROFILE_PHOTO_MAX) {
    canvas.width = 192;
    canvas.height = 192;
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, 192, 192);
    data = canvas.toDataURL("image/jpeg", 0.7);
  }
  if (dataUrlBytes(data) > PROFILE_PHOTO_MAX) throw new Error("photo_too_large");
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
