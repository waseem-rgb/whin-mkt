// M19-04: a small Redis client (RESP over one TCP connection, commands answered in order). Only
// what the cache needs: GET, SET with expiry, DEL, PING. Any failure rejects quickly; the cache
// then reads from the database instead.
import { connect, type Socket } from 'node:net';

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export class RedisClient {
  private socket: Socket | null = null;
  private connecting: Promise<Socket> | null = null;
  private buffer = Buffer.alloc(0);
  private readonly pending: Pending[] = [];

  constructor(
    private readonly url: string,
    private readonly timeoutMs = 250,
  ) {}

  async command(...args: (string | number)[]): Promise<unknown> {
    const socket = await this.connection();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('Redis did not answer in time')), this.timeoutMs);
      timer.unref();
      this.pending.push({ resolve, reject, timer });
      socket.write(encode(args));
    });
  }

  close(): void {
    this.socket?.destroy();
    this.socket = null;
  }

  private connection(): Promise<Socket> {
    if (this.socket) return Promise.resolve(this.socket);
    if (this.connecting) return this.connecting;
    const parsed = new URL(this.url);
    this.connecting = new Promise<Socket>((resolve, reject) => {
      const socket = connect({ host: parsed.hostname, port: Number(parsed.port || 6379) });
      socket.setNoDelay(true);
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error('Redis connection timed out'));
      }, this.timeoutMs * 4);
      timer.unref();
      socket.once('connect', async () => {
        clearTimeout(timer);
        this.socket = socket;
        socket.on('data', (chunk) => this.read(chunk));
        socket.on('error', (error) => this.fail(error));
        socket.on('close', () => this.fail(new Error('Redis connection closed')));
        try {
          if (parsed.password) await this.command(...(parsed.username ? ['AUTH', decodeURIComponent(parsed.username), decodeURIComponent(parsed.password)] : ['AUTH', decodeURIComponent(parsed.password)]));
          const db = parsed.pathname.replace('/', '');
          if (db) await this.command('SELECT', db);
          resolve(socket);
        } catch (error) {
          reject(error as Error);
        }
      });
      socket.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    }).finally(() => (this.connecting = null));
    return this.connecting;
  }

  /** Drops the connection and rejects everything waiting (the next command reconnects). */
  private fail(error: Error): void {
    this.socket?.destroy();
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    for (const item of this.pending.splice(0)) {
      clearTimeout(item.timer);
      item.reject(error);
    }
  }

  private read(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const parsed = parse(this.buffer, 0);
      if (!parsed) return;
      this.buffer = this.buffer.subarray(parsed.end);
      const item = this.pending.shift();
      if (!item) continue;
      clearTimeout(item.timer);
      if (parsed.value instanceof Error) item.reject(parsed.value);
      else item.resolve(parsed.value);
    }
  }
}

function encode(args: (string | number)[]): Buffer {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    const text = String(arg);
    parts.push(`$${Buffer.byteLength(text)}\r\n${text}\r\n`);
  }
  return Buffer.from(parts.join(''));
}

type Parsed = { value: unknown; end: number };

/** One RESP value from `offset`, or null when more bytes are needed. */
export function parse(buffer: Buffer, offset: number): Parsed | null {
  const lineEnd = buffer.indexOf('\r\n', offset);
  if (lineEnd < 0) return null;
  const type = String.fromCharCode(buffer[offset]!);
  const line = buffer.toString('utf8', offset + 1, lineEnd);
  const next = lineEnd + 2;
  switch (type) {
    case '+':
      return { value: line, end: next };
    case '-':
      return { value: new Error(line), end: next };
    case ':':
      return { value: Number(line), end: next };
    case '$': {
      const length = Number(line);
      if (length < 0) return { value: null, end: next };
      if (buffer.length < next + length + 2) return null;
      return { value: buffer.toString('utf8', next, next + length), end: next + length + 2 };
    }
    case '*': {
      const count = Number(line);
      if (count < 0) return { value: null, end: next };
      const values: unknown[] = [];
      let at = next;
      for (let index = 0; index < count; index += 1) {
        const item = parse(buffer, at);
        if (!item) return null;
        values.push(item.value);
        at = item.end;
      }
      return { value: values, end: at };
    }
    default:
      return { value: new Error(`Unexpected Redis answer: ${type}`), end: next };
  }
}
