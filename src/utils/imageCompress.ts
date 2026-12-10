/**
 * Compresses an image File client-side into a JPEG Base64 data URL strictly under 200 KB.
 */
export async function compressPassportPhoto(file: File, maxBytes = 180 * 1024): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Invalid image format'));
    image.src = dataUrl;
  });

  const maxDim = 360;
  let width = img.width;
  let height = img.height;
  if (width > height && width > maxDim) {
    height = Math.round((height * maxDim) / width);
    width = maxDim;
  } else if (height >= width && height > maxDim) {
    width = Math.round((width * maxDim) / height);
    height = maxDim;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported');
  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.7;
  let result = canvas.toDataURL('image/jpeg', quality);
  while (result.length * 0.75 > maxBytes && quality > 0.35) {
    quality -= 0.1;
    result = canvas.toDataURL('image/jpeg', quality);
  }

  if (result.length * 0.75 > 200 * 1024) {
    throw new Error('Compressed image still exceeds 200 KB. Please choose a smaller photo.');
  }
  return result;
}
