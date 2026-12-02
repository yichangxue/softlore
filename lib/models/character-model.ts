export interface CharacterData {
  name: string;
  description: string;
  personality: string;
  first_mes: string;
  scenario: string;
  mes_example: string;
  creatorcomment: string;
  avatar: string;
  creator_notes?: string;
  imagePath?: string;
  alternate_greetings: string[];

  // ---- SillyTavern 卡里存在的其余字段 ----
  // 导入时全都读出来了，只是历史代码没往这里放。补成可选字段，
  // 需要的地方（导出、详情页、提示词组装）直接取，不必回头翻原始 JSON。
  tags?: string[];
  creator?: string;
  character_version?: string;
  system_prompt?: string;
  post_history_instructions?: string;
}
