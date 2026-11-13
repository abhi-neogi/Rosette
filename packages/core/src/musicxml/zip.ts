// Compressed MusicXML (.mxl) is a ZIP file. A tiny reader, so no library is needed: find the central
// directory, then inflate the score file with the platform's DecompressionStream.

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Response(bytes as BodyInit).body!.pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function unzipScore(buf: ArrayBuffer): Promise<string> {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1; // end of central directory record
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a valid .mxl (zip) file');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files: Record<string, { method: number; data: Uint8Array }> = {};
  const dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true);
    const xl = dv.getUint16(p + 30, true);
    const cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
    const lnl = dv.getUint16(off + 26, true);
    const lxl = dv.getUint16(off + 28, true);
    files[name] = { method, data: u8.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize) };
    p += 46 + nl + xl + cl;
  }
  const read = async (f: { method: number; data: Uint8Array }) =>
    dec.decode(f.method === 0 ? f.data : await inflateRaw(f.data));
  let target: string | null = null;
  const container = files['META-INF/container.xml'];
  if (container) {
    const m = (await read(container)).match(/full-path="([^"]+)"/);
    if (m && files[m[1]]) target = m[1];
  }
  if (!target) target = Object.keys(files).find((f) => !f.startsWith('META-INF') && /\.(xml|musicxml)$/i.test(f)) || null;
  if (!target) throw new Error('No score found inside the .mxl file');
  return read(files[target]);
}

/** MusicXML text from a file's bytes: compressed (.mxl) or plain (.xml / .musicxml). */
export async function loadMusicXml(buf: ArrayBuffer): Promise<string> {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0x50 && u8[1] === 0x4b) return unzipScore(buf); // "PK": a zip
  return new TextDecoder().decode(u8);
}
