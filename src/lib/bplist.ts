/**
 * Apple binary property list (bplist00) reader/writer.
 *
 * Supports the value types Aidoku backups use: dict, array, string
 * (ASCII/UTF-16BE), integer, real, date, boolean and data. Dates use the
 * Core Data epoch (seconds since 2001-01-01T00:00:00Z).
 */

const CORE_DATA_EPOCH_MS = 978307200000;

export type PlistValue =
  | null
  | boolean
  | number
  | bigint
  | string
  | Date
  | Uint8Array
  | PlistValue[]
  | { [key: string]: PlistValue };

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

export function parseBplist(bytes: Uint8Array): PlistValue {
  if (bytes.length < 40) throw new Error('bplist: file too small');
  const magic = new TextDecoder('ascii').decode(bytes.subarray(0, 8));
  if (!magic.startsWith('bplist0')) {
    throw new Error(`bplist: bad magic "${magic}" — not a binary plist`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trailer = bytes.length - 32;
  const offsetIntSize = view.getUint8(trailer + 6);
  const objectRefSize = view.getUint8(trailer + 7);
  const numObjects = Number(view.getBigUint64(trailer + 8));
  const topObject = Number(view.getBigUint64(trailer + 16));
  const offsetTableOffset = Number(view.getBigUint64(trailer + 24));

  const offsets: number[] = new Array<number>(numObjects);
  for (let i = 0; i < numObjects; i++) {
    offsets[i] = readUint(view, offsetTableOffset + i * offsetIntSize, offsetIntSize);
  }

  const seen = new Set<number>();

  function readUint(v: DataView, pos: number, size: number): number {
    let value = 0;
    for (let i = 0; i < size; i++) {
      value = value * 256 + v.getUint8(pos + i);
    }
    return value;
  }

  function parseObject(index: number): PlistValue {
    if (index >= numObjects) throw new Error('bplist: object index out of range');
    if (seen.has(index)) throw new Error('bplist: cyclic reference');
    let pos = offsets[index];
    const marker = view.getUint8(pos);
    const type = marker >> 4;
    let info = marker & 0x0f;
    pos += 1;

    // 0xF length extension: real length follows as an int object
    const readLength = (): number => {
      if (info !== 0x0f) return info;
      const intMarker = view.getUint8(pos);
      if (intMarker >> 4 !== 0x1) throw new Error('bplist: expected int length marker');
      const intSize = 1 << (intMarker & 0x0f);
      pos += 1;
      const length = readUint(view, pos, intSize);
      pos += intSize;
      return length;
    };

    switch (type) {
      case 0x0: {
        if (info === 0x0) return null;
        if (info === 0x8) return false;
        if (info === 0x9) return true;
        throw new Error(`bplist: unknown simple type 0x${marker.toString(16)}`);
      }
      case 0x1: {
        // Integer: 2^info bytes big-endian; 8-byte is signed
        const size = 1 << info;
        if (size === 8) {
          const big = view.getBigInt64(pos);
          return big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER)
            ? Number(big)
            : big;
        }
        if (size === 16) {
          // 128-bit: read low 64 bits (Apple only uses these for sign preservation)
          const big = view.getBigInt64(pos + 8);
          return big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER)
            ? Number(big)
            : big;
        }
        return readUint(view, pos, size);
      }
      case 0x2: {
        // Real
        const size = 1 << info;
        if (size === 4) return view.getFloat32(pos);
        if (size === 8) return view.getFloat64(pos);
        throw new Error(`bplist: unsupported real size ${size}`);
      }
      case 0x3: {
        // Date: float64 seconds since 2001-01-01
        if (info !== 0x3) throw new Error('bplist: bad date marker');
        const seconds = view.getFloat64(pos);
        return new Date(CORE_DATA_EPOCH_MS + seconds * 1000);
      }
      case 0x4: {
        // Data
        const length = readLength();
        return bytes.slice(pos, pos + length);
      }
      case 0x5: {
        // ASCII string
        const length = readLength();
        return new TextDecoder('ascii').decode(bytes.subarray(pos, pos + length));
      }
      case 0x6: {
        // UTF-16BE string (length = code units)
        const length = readLength();
        return new TextDecoder('utf-16be').decode(bytes.subarray(pos, pos + length * 2));
      }
      case 0x8: {
        // UID (keyed archiver) — surface as number
        const size = info + 1;
        return readUint(view, pos, size);
      }
      case 0xa: {
        // Array
        const count = readLength();
        const refBase = pos;
        seen.add(index);
        const result: PlistValue[] = new Array<PlistValue>(count);
        for (let i = 0; i < count; i++) {
          const ref = readUint(view, refBase + i * objectRefSize, objectRefSize);
          result[i] = parseObject(ref);
        }
        seen.delete(index);
        return result;
      }
      case 0xc: {
        // Set — treat as array
        const count = readLength();
        const refBase = pos;
        seen.add(index);
        const result: PlistValue[] = new Array<PlistValue>(count);
        for (let i = 0; i < count; i++) {
          const ref = readUint(view, refBase + i * objectRefSize, objectRefSize);
          result[i] = parseObject(ref);
        }
        seen.delete(index);
        return result;
      }
      case 0xd: {
        // Dict: keyrefs then valuerefs
        const count = readLength();
        const refBase = pos;
        seen.add(index);
        const result: { [key: string]: PlistValue } = {};
        for (let i = 0; i < count; i++) {
          const keyRef = readUint(view, refBase + i * objectRefSize, objectRefSize);
          const valueRef = readUint(view, refBase + (count + i) * objectRefSize, objectRefSize);
          const key = parseObject(keyRef);
          if (typeof key !== 'string') throw new Error('bplist: non-string dict key');
          result[key] = parseObject(valueRef);
        }
        seen.delete(index);
        return result;
      }
      default:
        throw new Error(`bplist: unknown marker 0x${marker.toString(16)} at ${pos - 1}`);
    }
  }

  return parseObject(topObject);
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

class ByteWriter {
  private buf = new Uint8Array(1024);
  private len = 0;

  get length(): number {
    return this.len;
  }

  private ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let capacity = this.buf.length * 2;
    while (capacity < this.len + extra) capacity *= 2;
    const next = new Uint8Array(capacity);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  byte(b: number): void {
    this.ensure(1);
    this.buf[this.len++] = b & 0xff;
  }

  bytes(data: Uint8Array): void {
    this.ensure(data.length);
    this.buf.set(data, this.len);
    this.len += data.length;
  }

  uint(value: number, size: number): void {
    this.ensure(size);
    for (let i = size - 1; i >= 0; i--) {
      this.buf[this.len + i] = value & 0xff;
      value = Math.floor(value / 256);
    }
    this.len += size;
  }

  big(value: bigint, size: number): void {
    this.ensure(size);
    for (let i = size - 1; i >= 0; i--) {
      this.buf[this.len + i] = Number(value & 0xffn);
      value >>= 8n;
    }
    this.len += size;
  }

  float64(value: number): void {
    this.ensure(8);
    new DataView(this.buf.buffer).setFloat64(this.len, value);
    this.len += 8;
  }

  result(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

export function writeBplist(root: PlistValue): Uint8Array {
  // Flatten the object graph depth-first; no deduplication (valid, just
  // larger). Child references are tracked per container because equal
  // primitive strings can't be distinguished by identity.
  const objects: PlistValue[] = [];
  const childRefs = new Map<number, number[]>();

  function add(value: PlistValue): number {
    const index = objects.length;
    objects.push(value);
    if (Array.isArray(value)) {
      const kids = value.map(add);
      childRefs.set(index, kids);
    } else if (
      value !== null &&
      typeof value === 'object' &&
      !(value instanceof Date) &&
      !(value instanceof Uint8Array)
    ) {
      const dict = value as { [key: string]: PlistValue };
      const keys = Object.keys(dict);
      const kids: number[] = [];
      for (const key of keys) kids.push(add(key));
      for (const key of keys) kids.push(add(dict[key]));
      childRefs.set(index, kids);
    }
    return index;
  }

  add(root);

  const numObjects = objects.length;
  const objectRefSize = byteSizeFor(numObjects);
  const out = new ByteWriter();
  out.bytes(new TextEncoder().encode('bplist00'));

  const offsets: number[] = new Array<number>(numObjects);

  const writeMarkerLength = (type: number, length: number): void => {
    if (length < 0x0f) {
      out.byte((type << 4) | length);
    } else {
      out.byte((type << 4) | 0x0f);
      writeIntObject(length);
    }
  };

  const writeIntObject = (value: number | bigint): void => {
    if (typeof value === 'bigint' || value > 0xffffffff || value < 0) {
      out.byte(0x13);
      out.big(BigInt(value), 8);
    } else if (value > 0xffff) {
      out.byte(0x12);
      out.uint(value, 4);
    } else if (value > 0xff) {
      out.byte(0x11);
      out.uint(value, 2);
    } else {
      out.byte(0x10);
      out.uint(value, 1);
    }
  };

  for (let i = 0; i < numObjects; i++) {
    offsets[i] = out.length;
    const value = objects[i];

    if (value === null) {
      out.byte(0x00);
    } else if (typeof value === 'boolean') {
      out.byte(value ? 0x09 : 0x08);
    } else if (typeof value === 'bigint') {
      out.byte(0x13);
      out.big(value, 8);
    } else if (typeof value === 'number') {
      if (Number.isSafeInteger(value)) {
        writeIntObject(value);
      } else {
        out.byte(0x23);
        out.float64(value);
      }
    } else if (typeof value === 'string') {
      writeString(value);
    } else if (value instanceof Date) {
      out.byte(0x33);
      out.float64((value.getTime() - CORE_DATA_EPOCH_MS) / 1000);
    } else if (value instanceof Uint8Array) {
      writeMarkerLength(0x4, value.length);
      out.bytes(value);
    } else if (Array.isArray(value)) {
      const kids = childRefs.get(i) ?? [];
      writeMarkerLength(0xa, value.length);
      for (const ref of kids) out.uint(ref, objectRefSize);
    } else {
      const kids = childRefs.get(i) ?? [];
      const count = kids.length / 2;
      writeMarkerLength(0xd, count);
      for (const ref of kids) out.uint(ref, objectRefSize);
    }
  }

  function writeString(value: string): void {
    let ascii = true;
    for (let i = 0; i < value.length; i++) {
      if (value.charCodeAt(i) > 0x7f) {
        ascii = false;
        break;
      }
    }
    if (ascii) {
      writeMarkerLength(0x5, value.length);
      out.bytes(new TextEncoder().encode(value));
    } else {
      // UTF-16BE, length in code units
      writeMarkerLength(0x6, value.length);
      const buf = new Uint8Array(value.length * 2);
      for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        buf[i * 2] = code >> 8;
        buf[i * 2 + 1] = code & 0xff;
      }
      out.bytes(buf);
    }
  }

  const offsetTableOffset = out.length;
  const offsetIntSize = byteSizeFor(offsetTableOffset);
  for (const offset of offsets) out.uint(offset, offsetIntSize);

  // Trailer
  out.bytes(new Uint8Array(6));
  out.byte(offsetIntSize);
  out.byte(objectRefSize);
  out.big(BigInt(numObjects), 8);
  out.big(0n, 8); // top object index
  out.big(BigInt(offsetTableOffset), 8);

  return out.result();
}

function byteSizeFor(maxValue: number): number {
  if (maxValue < 0x100) return 1;
  if (maxValue < 0x10000) return 2;
  if (maxValue < 0x100000000) return 4;
  return 8;
}
