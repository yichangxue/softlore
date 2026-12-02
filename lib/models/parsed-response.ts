export interface ParsedResponse {
    regexResult?: string;
    nextPrompts?: string[];
    compressedContent?: string;
    /**
     * 用户在生成过程中点了「停止」：正文保留，但这不是一条完整的回复。
     * 持久化在这里，刷新页面后界面上仍然能看到「未完成」的角标。
     */
    incomplete?: boolean;
  }
