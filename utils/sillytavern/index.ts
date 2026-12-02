/**
 * SillyTavern 生态兼容层。
 *
 * 三个数据形状各占一个文件 —— 它们的字段语义、坑点、原样保留策略都不一样，
 * 混在一起会很难读：
 * - `card.ts`     角色卡 v1/v2/v3（`chara` / `ccv3` chunk）
 * - `worldbook.ts` 世界书（World Info）
 * - `regex.ts`    正则扩展（Regex scripts）
 */

export * from "./card";
export * from "./worldbook";
export * from "./regex";
