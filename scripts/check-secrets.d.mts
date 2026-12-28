export interface SecretScanRule {
  name: string
  pattern: RegExp
}

export declare const rules: SecretScanRule[]
export declare function scanContent(content: string): string[]
