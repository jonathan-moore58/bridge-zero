export type Hex = `0x${string}`;
export interface AbiParam {
  type: string;
  name: string;
  indexed: boolean;
}

export interface AbiItem {
  kind: "error" | "event";
  name: string;
  params: AbiParam[];
  /** The source file that declares it, relative to contracts/src. */
  source: string;
}
