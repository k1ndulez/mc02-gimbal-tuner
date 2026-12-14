import {
  AckFrame,
  DEFAULT_BAUD_RATE,
  MsgType,
  TelemetryFrame,
  VisionFrame,
  encodeGetParams,
  makeParser,
  parseAck,
  parseParams,
  parseTelemetry,
  parseText,
  parseVision,
} from './codec';
import { VirtualMcu } from './virtualMcu';

// Minimal WebSerial DOM typings so compilation works across TS lib versions
export interface WebSerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface WebSerialPort {
  open(options: {
    baudRate: number;
    dataBits?: 7 | 8;
    stopBits?: 1 | 2;
    parity?: 'none' | 'even' | 'odd';
    flowControl?: 'none' | 'hardware';
    bufferSize?: number;
  }): Promise<void>;
  close(): Promise<void>;
  getInfo(): WebSerialPortInfo;
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
}

interface NavigatorSerial {
  requestPort(options?: { filters?: Array<{ usbVendorId?: number; usbProductId?: number }> }): Promise<WebSerialPort>;
  getPorts(): Promise<WebSerialPort[]>;
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export type ConnectionKind = 'disconnected' | 'serial' | 'sim';

export interface LinkCallbacks {
  onStatusChange: (kind: ConnectionKind, portLabel: string) => void;
  onTelemetry: (frame: TelemetryFrame) => void;
  onParams: (params: Record<number, number>) => void;
  onAck: (ack: AckFrame) => void;
  onText: (text: string) => void;
  onVision: (vision: VisionFrame) => void;
  onRawFrame: (dir: 'TX' | 'RX', type: number, raw: Uint8Array) => void;
  onParseError: (reason: 'checksum' | 'eof') => void;
  onErrorMessage: (message: string) => void;
}

export class GimbalTransport {
  private kind: ConnectionKind = 'disconnected';
  private port: WebSerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private reading = false;
  private virtualMcu: VirtualMcu | null = null;
  private callbacks: LinkCallbacks;
  private parser: ReturnType<typeof makeParser>;

  constructor(callbacks: LinkCallbacks) {
    this.callbacks = callbacks;
    this.parser = makeParser({
      onFrame: (type, payload, raw) => {
        this.callbacks.onRawFrame('RX', type, raw);
        this.dispatchFrame(type, payload);
      },
      onError: (reason) => {
        this.callbacks.onParseError(reason);
      },
    });
  }

  getConnectionKind(): ConnectionKind {
    return this.kind;
  }

  private dispatchFrame(type: number, payload: Uint8Array) {
    switch (type) {
      case MsgType.TELEMETRY: {
        const t = parseTelemetry(payload, performance.now());
        if (t) this.callbacks.onTelemetry(t);
        break;
      }
      case MsgType.PARAMS: {
        const p = parseParams(payload);
        if (p) this.callbacks.onParams(p);
        break;
      }
      case MsgType.ACK: {
        const ack = parseAck(payload);
        if (ack) this.callbacks.onAck(ack);
        break;
      }
      case MsgType.TEXT: {
        this.callbacks.onText(parseText(payload));
        break;
      }
      case MsgType.VISION: {
        const v = parseVision(payload);
        if (v) this.callbacks.onVision(v);
        break;
      }
      default:
        break;
    }
  }

  async connectSerial(baudRate = DEFAULT_BAUD_RATE): Promise<boolean> {
    if (!isWebSerialSupported()) {
      this.callbacks.onErrorMessage(
        '当前浏览器不支持 WebSerial API（请使用 Chrome / Edge 桌面版，并在 HTTPS 或 localhost 下访问）。可使用「虚拟 MCU 仿真」进行离线调试。',
      );
      return false;
    }

    await this.disconnect();

    try {
      const navSerial = (navigator as unknown as { serial: NavigatorSerial }).serial;
      const port = await navSerial.requestPort();
      await port.open({
        baudRate,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
        bufferSize: 16384,
      });

      this.port = port;
      this.kind = 'serial';
      this.parser.reset();

      const info = port.getInfo();
      const vidPid =
        info.usbVendorId !== undefined
          ? `USB ${info.usbVendorId.toString(16).toUpperCase().padStart(4, '0')}:${(info.usbProductId ?? 0)
              .toString(16)
              .toUpperCase()
              .padStart(4, '0')}`
          : 'WebSerial';

      this.callbacks.onStatusChange('serial', `${vidPid} · ${baudRate} 8N1`);

      if (port.writable) {
        this.writer = port.writable.getWriter();
      }
      this.startReadLoop(port);

      // §4.4 & §8.1: Immediately request full parameter snapshot after opening port
      await this.sendFrame(MsgType.GET_PARAMS, encodeGetParams());
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // User cancelled port chooser dialog: silent return
      if (msg.includes('No port selected') || msg.includes('NotFoundError')) {
        return false;
      }
      this.callbacks.onErrorMessage(`打开串口失败：${msg}`);
      await this.disconnect();
      return false;
    }
  }

  async connectSimulator(): Promise<boolean> {
    await this.disconnect();
    this.parser.reset();
    this.kind = 'sim';
    this.virtualMcu = new VirtualMcu((bytes) => {
      this.parser.feed(bytes);
    });
    this.callbacks.onStatusChange('sim', '虚拟 STM32H723 · 460800 8N1');
    this.virtualMcu.start();

    // Follow identical §8.1 connect handshake
    await this.sendFrame(MsgType.GET_PARAMS, encodeGetParams());
    return true;
  }

  private async startReadLoop(port: WebSerialPort) {
    if (!port.readable) return;
    this.reading = true;
    try {
      this.reader = port.readable.getReader();
      while (this.reading) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.length > 0) {
          this.parser.feed(value);
        }
      }
    } catch (err) {
      if (this.reading) {
        const msg = err instanceof Error ? err.message : String(err);
        this.callbacks.onErrorMessage(`串口读取中断：${msg}`);
        void this.disconnect();
      }
    } finally {
      try {
        this.reader?.releaseLock();
      } catch {
        // ignore
      }
      this.reader = null;
    }
  }

  async sendFrame(type: number, rawFrame: Uint8Array): Promise<boolean> {
    if (this.kind === 'disconnected') {
      return false;
    }

    this.callbacks.onRawFrame('TX', type, rawFrame);

    if (this.kind === 'sim' && this.virtualMcu) {
      this.virtualMcu.receiveHostBytes(rawFrame);
      return true;
    }

    if (this.kind === 'serial' && this.writer) {
      const activeWriter = this.writer;
      this.writeChain = this.writeChain
        .then(async () => {
          if (this.writer !== activeWriter) return;
          await activeWriter.write(rawFrame);
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          this.callbacks.onErrorMessage(`串口发送失败：${msg}`);
        });
      await this.writeChain;
      return true;
    }

    return false;
  }

  /**
   * Injects synthetic vision drop / disturbance into the Virtual MCU simulator (no-op on real serial).
   */
  setSimulatorVisionDrop(dropped: boolean) {
    this.virtualMcu?.setVisionDrop(dropped);
  }

  async disconnect(): Promise<void> {
    const prevKind = this.kind;
    this.kind = 'disconnected';
    this.reading = false;

    if (this.virtualMcu) {
      this.virtualMcu.stop();
      this.virtualMcu = null;
    }

    if (this.reader) {
      try {
        await this.reader.cancel();
      } catch {
        // ignore
      }
      try {
        this.reader.releaseLock();
      } catch {
        // ignore
      }
      this.reader = null;
    }

    if (this.writer) {
      try {
        this.writer.releaseLock();
      } catch {
        // ignore
      }
      this.writer = null;
    }

    if (this.port) {
      try {
        await this.port.close();
      } catch {
        // ignore
      }
      this.port = null;
    }

    if (prevKind !== 'disconnected') {
      this.callbacks.onStatusChange('disconnected', '未连接');
    }
  }
}
