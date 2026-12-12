// M26-06: pictures drawn in-house for live email content (no image library, no outside service): a
// small RGB canvas, a 5×7 pixel font for digits, Latin capitals and a few signs, simple sky icons, and
// a PNG encoder (zlib from Node). Words in the picture are digits and short Latin units; the caption in
// the email's own language sits beside the picture (WD-356).
import { deflateSync } from 'node:zlib';

const FONT: Record<string, string> = {
  '0': '01110100011001110101110011000101110', '1': '00100011000010000100001000010001110', '2': '01110100010000100010001000100011111',
  '3': '11111000100010000010000011000101110', '4': '00010001100101010010111110001000010', '5': '11111100001111000001000011000101110',
  '6': '00110010001000011110100011000101110', '7': '11111000010001000100010000100001000', '8': '01110100011000101110100011000101110',
  '9': '01110100011000101111000010001001100', A: '01110100011000110001111111000110001', B: '11110100011000111110100011000111110',
  C: '01110100011000010000100001000101110', D: '11100100101000110001100011001011100', E: '11111100001000011110100001000011111',
  F: '11111100001000011110100001000010000', G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001',
  I: '01110001000010000100001000010001110', J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001',
  L: '10000100001000010000100001000011111', M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001',
  O: '01110100011000110001100011000101110', P: '11110100011000111110100001000010000', Q: '01110100011000110001101011001001101',
  R: '11110100011000111110101001001010001', S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100',
  U: '10001100011000110001100011000101110', V: '10001100011000110001100010101000100', W: '10001100011000110101101011010101010',
  X: '10001100010101000100010101000110001', Y: '10001100011000101010001000010000100', Z: '11111000010001000100010001000011111',
  ':': '00000011000110000000011000110000000', '-': '00000000000000011111000000000000000', '.': '00000000000000000000000000110001100',
  '%': '11000110010001000100010001001100011', '/': '00000000010001000100010001000000000', '°': '01100100101001001100000000000000000',
  ' ': '00000000000000000000000000000000000',
};

export type Rgb = [number, number, number];

export class Canvas {
  readonly pixels: Uint8Array;
  constructor(readonly width: number, readonly height: number, background: Rgb) {
    this.pixels = new Uint8Array(width * height * 3);
    for (let at = 0; at < width * height; at += 1) this.pixels.set(background, at * 3);
  }

  dot(x: number, y: number, colour: Rgb): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.pixels.set(colour, (Math.floor(y) * this.width + Math.floor(x)) * 3);
  }

  rect(x: number, y: number, w: number, h: number, colour: Rgb): void {
    for (let row = 0; row < h; row += 1) for (let column = 0; column < w; column += 1) this.dot(x + column, y + row, colour);
  }

  circle(cx: number, cy: number, r: number, colour: Rgb): void {
    for (let y = -r; y <= r; y += 1) for (let x = -r; x <= r; x += 1) if (x * x + y * y <= r * r) this.dot(cx + x, cy + y, colour);
  }

  /** Text in the 5×7 font, each font pixel `scale` pixels; unknown characters are left out. */
  text(value: string, x: number, y: number, scale: number, colour: Rgb): number {
    let left = x;
    for (const char of value.toUpperCase()) {
      const glyph = FONT[char];
      if (!glyph) continue;
      for (let row = 0; row < 7; row += 1) for (let column = 0; column < 5; column += 1) if (glyph[row * 5 + column] === '1') this.rect(left + column * scale, y + row * scale, scale, scale, colour);
      left += 6 * scale;
    }
    return left - x;
  }

  static textWidth(value: string, scale: number): number {
    return [...value.toUpperCase()].filter((char) => FONT[char]).length * 6 * scale - scale;
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** The canvas as a PNG (8-bit RGB, no filter). */
export function encodePng(canvas: Canvas): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(canvas.width, 0);
  header.writeUInt32BE(canvas.height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((canvas.width * 3 + 1) * canvas.height);
  for (let y = 0; y < canvas.height; y += 1) {
    raw[y * (canvas.width * 3 + 1)] = 0;
    Buffer.from(canvas.pixels.buffer, canvas.pixels.byteOffset + y * canvas.width * 3, canvas.width * 3).copy(raw, y * (canvas.width * 3 + 1) + 1);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
