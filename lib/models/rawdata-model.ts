import { WorldBookEntry } from "@/lib/models/world-book-model";

export interface RawCharacterData {
  id: any;
  name: string;
  description: string;
  personality: string;
  first_mes: string;
  scenario: string;
  mes_example: string;
  creatorcomment: string;
  avatar: string;
  sample_status: string;
  /** 卡顶层镜像字段：v1 卡与 v3 卡的 legacy 副本才有，导入时会补齐。 */
  tags?: string[];
  creator?: string;
  character_version?: string;
  system_prompt?: string;
  post_history_instructions?: string;
  data:{
    name: string;
    description: string;
    personality: string;
    first_mes: string;
    scenario: string;
    mes_example: string;
    creator_notes: string;
    system_prompt: string;
    post_history_instructions: string;
    tags: string[];
    creator: string;
    character_version: string;
    alternate_greetings: string[];
    character_book:{
      entries: {
        comment: string;
        content: string;
        disable?: boolean;
        position?: number;
        constant?: boolean;
        key?: string[];
        order?: number;
        depth?: number;
      }[] | Record<string, WorldBookEntry>;
    }
  },
}
