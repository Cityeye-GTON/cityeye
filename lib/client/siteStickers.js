import { buildStickerDocument } from '../waste/stickers';

/** Build the sticker PDF in the browser and save it. pdfmake loads only when used. */
export async function downloadSiteStickers(sites, botUsername, fileName) {
  const [{ default: pdfMake }, { default: vfs }] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    import('pdfmake/build/vfs_fonts'),
  ]);
  pdfMake.addVirtualFileSystem(vfs);
  await pdfMake.createPdf(buildStickerDocument(sites, botUsername)).download(fileName);
}
