// The preload bridge (main/preload.js) — the renderer's only way to reach the node and the OS.
export type NodeHealth = {
  version: string; block: number; connections: number; locked: boolean; maxima: boolean;
  incoming?: number; acceptingInLinks?: boolean | null; p2pAddress?: string;
};
export type PortmapStatus = {
  state: 'off' | 'searching' | 'mapped' | 'no_gateway' | 'mapping_refused' | 'double_nat' | 'error';
  externalIp: string | null; externalPort: number | null; detail: string; since: number; port: number;
  lanIp: string | null; gatewayIp: string | null; routerName: string | null;
};
export type MlsPolicy = { mode: 'relay' | 'custom' | 'host'; custom: string };
export type KnownRelay = { host: string; label: string };
export type NodeKind = 'parlons' | 'minima';
/** The Parlons account the Parlons Node hosts (kind 'parlons'); readiness comes from the jar's own log lines. */
export type ParlonsState = { panelPort: number; capePort: number; ready: boolean; error: string; version: string; cape: boolean };
export type ParlonsStatus = {
  kind: NodeKind; ready: boolean; error: string; version: string; cape: boolean; panelPort: number; capePort: number;
  address: string; anchor: string; invite: string; hasTicket: boolean; blocker: string;
};
export type CarryoverState = {
  stage: 'idle' | 'preflight' | 'stopping' | 'setaside' | 'starting' | 'waiting' | 'resync' | 'restarting' | 'raising' | 'verifying' | 'done';
  ok: boolean | null; error: string; mode: string; target: string; detail: string; startedAt: number; finishedAt: number;
  verified: { phrase?: boolean; addresses?: number; addressesOf?: number; keyuses: number; wanted: number; classicAddress?: string } | null;
};
export type ExistingParlons = { exists: boolean; folder?: string; devices?: number; address?: string; created?: number; hasIdentity?: boolean; balance?: { confirmed: string; unconfirmed: string } | null };
export type ClassicContact = { publickey: string; name: string; mls: string; currentaddress: string; lastseen: number; address: string; already: boolean };
export type ClassicDapp = { uid: string; name: string; version: string; description: string; icon: string; size: number; installed: string };
export type ImportResult = { status: boolean; error?: string; results?: { publickey?: string; uid?: string; name: string; status: boolean; error: string }[] };
export type NodeSnapshot = {
  state: 'stopped' | 'starting' | 'running' | 'stopping' | 'error';
  health: NodeHealth | null;
  lastError: string | null;
  kind: NodeKind;
  jar: string;
  adopted?: boolean;
  startedTs?: number;
  nodeFolder?: string;
  carryover?: CarryoverState | null;
  parlonsCarried?: { at: number; classicAddress: string; keys: number; keyuses: number } | null;
  keyUses?: { minima?: { max: number; at: number }; parlons?: { max: number; at: number } };
  keyUsesPending?: { kind: 'minima' | 'parlons'; to: number; at: number } | null;
  heapMb: number;
  parlons: ParlonsState;
  rpcPort: number;
  mdsPort: number;
  basePort: number;
  uptimeMs: number;
  provision?: { done: boolean; busy: boolean };
  contribute?: boolean;
  portmap?: PortmapStatus;
  maximaRelay?: string;
  mls?: MlsPolicy;
};
export type ParamType = 'bool' | 'value' | 'int' | 'secret';
export type ParamItem = { flag: string; type: ParamType; label: string; help: string; def: boolean | string; danger?: boolean };
export type ParamGroup = { group: string; items: ParamItem[] };
/** bool → boolean; value/int → string; secret → boolean (true = stored, never the value itself) */
export type ParamValues = Record<string, boolean | string>;
export type StartupPreview = { java: string; args: string[]; confFlags: string[] };
export type StartupConfig = {
  status: boolean; error?: string;
  groups: ParamGroup[]; managedInfo: { flag: string; note: string }[];
  values: ParamValues; dataFolder: string; defaultDataFolder: string; basePort: number; extraArgs: string; contribute: boolean;
  preview: StartupPreview;
};
/** secret params: true = keep stored, false/'' = clear, any other string = new value */
export type StartupPatch = { basePort: number | string; dataFolder: string; params: ParamValues; extraArgs: string };
export type UpdateStatus = {
  feed: string; platform: string; running: string; checkedAt: number; available: boolean; version: string; notes: string; date: string;
  file: string; sha256: string; size: number; error: string; downloaded: string;
  note?: string;   // why a newer published build is not offered (no sha256, not a minimaDesk release asset, …)
};
export type Ports = { base: number; rpc: number; mds: number; panel: number; kind: NodeKind; appVersion: string };
export type RpcReply = { command?: string; status: boolean; pending?: boolean; response?: any; error?: string; cancelled?: boolean };

export interface MinimaBridge {
  platform: string;
  snapshot(): Promise<NodeSnapshot>;
  logs(): Promise<{ seq: number; lines: string[] }>;
  ports(): Promise<Ports>;
  onStatus(cb: (s: NodeSnapshot) => void): () => void;
  nodeStop(compact?: boolean): Promise<RpcReply>;
  nodeRestart(): Promise<RpcReply>;
  cmd(command: string): Promise<RpcReply>;
  mdsBase(): Promise<{ host: string; port: number }>;
  install(): Promise<RpcReply>;
  iconData(url: string): Promise<string>;
  healMaxima(): Promise<{ status: boolean; error?: string }>;
  onParlonsIncoming(fn: () => void): () => void;
  parlonsStatus(): Promise<ParlonsStatus>;
  parlonsPanelUrl(): Promise<string>;
  parlonsOpenExternal(): Promise<boolean>;
  setNodeKind(kind: NodeKind, heapMb?: number, mode?: 'carry' | 'fresh' | '', existing?: 'replace' | 'keep' | ''): Promise<{ status: boolean; kind?: NodeKind; heapMb?: number; error?: string }>;
  carryoverStatus(): Promise<CarryoverState>;
  carryoverExisting(): Promise<ExistingParlons>;
  carryoverCancel(): Promise<{ status: boolean }>;
  carryoverRetryRaise(): Promise<{ status: boolean; error?: string }>;
  importContactsList(): Promise<{ status: boolean; error?: string; savedAt?: number; name?: string; classicAddress?: string; contacts?: ClassicContact[] }>;
  importContacts(keys: string[]): Promise<ImportResult>;
  importDappsList(): Promise<{ status: boolean; error?: string; classicFolder?: string; dapps?: ClassicDapp[] }>;
  importDapps(uids: string[]): Promise<ImportResult>;
  updateStatus(): Promise<UpdateStatus>;
  updateCheck(): Promise<UpdateStatus>;
  updateDownload(): Promise<{ status: boolean; path?: string; update?: UpdateStatus; error?: string }>;
  rpcCopyPassword(): Promise<{ status: boolean; user?: string; port?: number; error?: string }>;
  paramsGet(): Promise<StartupConfig>;
  paramsPreview(patch: StartupPatch): Promise<{ status: boolean; errors: string[]; preview?: StartupPreview }>;
  paramsApply(patch: StartupPatch): Promise<{ status: boolean; errors?: string[]; relaunch?: boolean }>;
  paramsPickFolder(): Promise<string | null>;
  netConfig(): Promise<{ contribute: boolean; maximaRelay: string; mls: MlsPolicy; knownRelays: KnownRelay[]; basePort: number }>;
  netSetContribute(on: boolean): Promise<{ status: boolean; error?: string }>;
  netSetMaximaRelay(host: string): Promise<{ status: boolean; error?: string }>;
  netSetMls(mode: MlsPolicy['mode'], custom?: string): Promise<{ status: boolean; error?: string }>;
  onOpenUrl(cb: (p: { url: string }) => void): () => void;
  prefsGet(key: string): Promise<{ status: boolean; key?: string; value?: string }>;
  prefsSet(key: string, value: string): Promise<{ status: boolean }>;
  pathForFile(file: File): string;
  wallpaperSet(srcPath: string): Promise<{ status: boolean; fileName?: string; dataUrl?: string; error?: string }>;
  wallpaperGet(): Promise<{ status: boolean; fileName?: string; dataUrl?: string }>;
  openExternal(url: string): Promise<RpcReply>;
  diag(m: string): void;
}

declare global {
  interface Window {
    minima: MinimaBridge;
    MDS: any;
  }
}
