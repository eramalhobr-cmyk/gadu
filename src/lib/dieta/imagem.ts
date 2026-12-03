// Navegador: reduz a foto antes de enviar (lado maior até `max` px, JPEG). Menos dados, menos custo, e tira os metadados
// (como a localização) porque o arquivo é redesenhado num canvas.
export async function reduzirFoto(arquivo: Blob, max = 1280, qualidade = 0.82): Promise<Blob> {
  const bmp = await createImageBitmap(arquivo, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const escala = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * escala));
  const h = Math.max(1, Math.round(bmp.height * escala));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", qualidade));
  if (!blob) throw new Error("jpeg");
  return blob;
}
