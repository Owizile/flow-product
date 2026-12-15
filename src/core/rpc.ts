import { localize } from "../shared/localization";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { FLOW_VERSION } from "../shared/version";

export type RpcMessage = {
  id?: string | number;
  method?: string;
  params?: any;
  result?: any;
  error?: { code: number; message: string };
};
export class RpcClient {
  private process?: ChildProcessWithoutNullStreams;
  private nextId = 0;
  private pending = new Map<
    number,
    {
      resolve: (v: any) => void;
      reject: (e: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private closing = false;
  onNotification: (method: string, params: any) => void = () => {};
  onRequest: (method: string, params: any) => Promise<any> = async () => {
    throw new Error(localize("Unsupported server request."));
  };
  onDisconnect: (error: Error) => void = () => {};
  constructor(
    readonly executable: string,
    readonly cwd: string,
  ) {}
  async connect(): Promise<void> {
    if (this.process) throw new Error(localize("The connection is already open."));
    this.process = spawn(this.executable, ["app-server"], {
      cwd: this.cwd,
      windowsHide: true,
      shell: false,
      stdio: "pipe",
    });
    let buffer = "";
    this.process.stdout.setEncoding("utf8");
    this.process.stdout.on("data", (data: string) => {
      buffer += data;
      if (buffer.length > 16 * 1024 * 1024) {
        this.disconnect(new Error(localize("The App Server message is too large.")));
        return;
      }
      let index: number;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        try {
          this.receive(JSON.parse(line));
        } catch {
          this.disconnect(new Error(localize("Invalid App Server JSON.")));
        }
      }
    });
    // Never persist stderr: third-party tools may include credentials in diagnostics.
    this.process.stderr.resume();
    this.process.on("error", (e) => this.disconnect(e));
    this.process.on("exit", (code) => {
      if (!this.closing)
        this.disconnect(new Error(localize("App Server exited ({0}).", code)));
    });
    await this.request("initialize", {
      clientInfo: { name: "flow_vscode", title: "Flow", version: FLOW_VERSION },
    });
    this.notify("initialized", {});
  }
  private receive(msg: RpcMessage): void {
    if (msg.method && msg.id !== undefined) {
      void this.onRequest(msg.method, msg.params).then(
        (result) => this.reply({ id: msg.id, result }),
        (error) =>
          this.reply({
            id: msg.id,
            error: { code: -32601, message: String(error.message || error) },
          }),
      );
    } else if (msg.method) this.onNotification(msg.method, msg.params);
    else if (typeof msg.id === "number") {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error)
        p.reject(
          Object.assign(new Error(msg.error.message), { code: msg.error.code }),
        );
      else p.resolve(msg.result);
    }
  }
  private reply(msg: RpcMessage): void {
    if (!this.closing) {
      try {
        this.write(msg);
      } catch {
        /* Client closed while a user dialog was pending. */
      }
    }
  }
  private write(msg: RpcMessage): void {
    if (!this.process?.stdin.writable)
      throw new Error(localize("App Server is not connected."));
    this.process.stdin.write(JSON.stringify(msg) + "\n");
  }
  request(method: string, params: any, timeout = 45000): Promise<any> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          Object.assign(new Error(localize("{0} timed out.", method)), {
            code: "ETIMEDOUT",
          }),
        );
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ id, method, params });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }
  notify(method: string, params: any): void {
    this.write({ method, params });
  }
  private disconnect(error: Error): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
    if (!this.closing) {
      this.closing = true;
      this.onDisconnect(error);
      this.process?.kill();
    }
  }
  close(): void {
    this.closing = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(localize("The connection is closed.")));
    }
    this.pending.clear();
    this.process?.kill();
  }
}
