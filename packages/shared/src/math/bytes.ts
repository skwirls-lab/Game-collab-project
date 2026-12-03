/** Thrown by ByteReader on any malformed input. Decoders let it propagate; callers catch it. */
export class DecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecodeError';
  }
}

/** Growable little-endian binary writer. */
export class ByteWriter {
  private buf: ArrayBuffer;
  private view: DataView;
  private bytes: Uint8Array;
  private pos = 0;

  constructor(initial = 512) {
    this.buf = new ArrayBuffer(initial);
    this.view = new DataView(this.buf);
    this.bytes = new Uint8Array(this.buf);
  }
  private ensure(n: number): void {
    if (this.pos + n <= this.buf.byteLength) return;
    let size = this.buf.byteLength * 2;
    while (size < this.pos + n) size *= 2;
    const next = new ArrayBuffer(size);
    new Uint8Array(next).set(this.bytes.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next);
    this.bytes = new Uint8Array(next);
  }
  reset(): this {
    this.pos = 0;
    return this;
  }
  get length(): number {
    return this.pos;
  }
  u8(v: number): this {
    this.ensure(1);
    this.view.setUint8(this.pos, v & 0xff);
    this.pos += 1;
    return this;
  }
  i8(v: number): this {
    this.ensure(1);
    this.view.setInt8(this.pos, v);
    this.pos += 1;
    return this;
  }
  u16(v: number): this {
    this.ensure(2);
    this.view.setUint16(this.pos, v & 0xffff, true);
    this.pos += 2;
    return this;
  }
  i16(v: number): this {
    this.ensure(2);
    this.view.setInt16(this.pos, v, true);
    this.pos += 2;
    return this;
  }
  u32(v: number): this {
    this.ensure(4);
    this.view.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
    return this;
  }
  i32(v: number): this {
    this.ensure(4);
    this.view.setInt32(this.pos, v | 0, true);
    this.pos += 4;
    return this;
  }
  f32(v: number): this {
    this.ensure(4);
    this.view.setFloat32(this.pos, v, true);
    this.pos += 4;
    return this;
  }
  f64(v: number): this {
    this.ensure(8);
    this.view.setFloat64(this.pos, v, true);
    this.pos += 8;
    return this;
  }
  bool(v: boolean): this {
    return this.u8(v ? 1 : 0);
  }
  /** UTF-8 string with a one-byte length prefix (max 255 bytes; longer input is truncated). */
  str(s: string): this {
    const out: number[] = [];
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      const n = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
      if (out.length + n > 255) break;
      if (n === 1) out.push(c);
      else if (n === 2) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (n === 3) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    this.u8(out.length);
    this.ensure(out.length);
    for (const b of out) this.bytes[this.pos++] = b;
    return this;
  }
  /** Copy of the written bytes. */
  finish(): Uint8Array {
    return this.bytes.slice(0, this.pos);
  }
}

/** Bounds-checked little-endian binary reader. Every overrun throws DecodeError. */
export class ByteReader {
  private view: DataView;
  private pos = 0;
  constructor(private data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  private need(n: number): void {
    if (this.pos + n > this.data.byteLength) throw new DecodeError('unexpected end of message');
  }
  get remaining(): number {
    return this.data.byteLength - this.pos;
  }
  u8(): number {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }
  i8(): number {
    this.need(1);
    return this.view.getInt8(this.pos++);
  }
  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  i16(): number {
    this.need(2);
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  i32(): number {
    this.need(4);
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f32(): number {
    this.need(4);
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    if (!Number.isFinite(v)) throw new DecodeError('non-finite float');
    return v;
  }
  f64(): number {
    this.need(8);
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    if (!Number.isFinite(v)) throw new DecodeError('non-finite float');
    return v;
  }
  bool(): boolean {
    return this.u8() !== 0;
  }
  str(): string {
    const n = this.u8();
    this.need(n);
    let s = '';
    const end = this.pos + n;
    while (this.pos < end) {
      const b = this.data[this.pos++]!;
      let c: number;
      let extra: number;
      if (b < 0x80) [c, extra] = [b, 0];
      else if ((b & 0xe0) === 0xc0) [c, extra] = [b & 0x1f, 1];
      else if ((b & 0xf0) === 0xe0) [c, extra] = [b & 0x0f, 2];
      else if ((b & 0xf8) === 0xf0) [c, extra] = [b & 0x07, 3];
      else throw new DecodeError('bad utf-8');
      if (this.pos + extra > end) throw new DecodeError('bad utf-8');
      for (let i = 0; i < extra; i++) {
        const cb = this.data[this.pos++]!;
        if ((cb & 0xc0) !== 0x80) throw new DecodeError('bad utf-8');
        c = (c << 6) | (cb & 63);
      }
      if (c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) throw new DecodeError('bad utf-8');
      s += String.fromCodePoint(c);
    }
    return s;
  }
}
