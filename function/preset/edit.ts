import { PresetOperations } from "@/lib/data/roleplay/preset-operation";
import { PresetPrompt } from "@/lib/models/preset-model";

export async function deletePromptFromPreset(
  presetId: string,
  promptIdentifier: string,
) {
  try {
    const preset = await PresetOperations.getPreset(presetId);
    if (!preset) {
      return { success: false, error: "Preset not found" };
    }

    const updatedPrompts = preset.prompts.filter(
      (p) => p.identifier !== promptIdentifier,
    );

    const success = await PresetOperations.updatePreset(presetId, {
      prompts: updatedPrompts,
    });
    if (!success) {
      return { success: false, error: "Failed to delete prompt" };
    }

    return { success: true };
  } catch (error) {
    console.error("Error deleting prompt:", error);
    return { success: false, error: "Failed to delete prompt" };
  }
}

export async function togglePromptEnabled(
  presetId: string,
  promptIdentifier: string,
  enabled: boolean,
) {
  try {
    const preset = await PresetOperations.getPreset(presetId);
    if (!preset) {
      return { success: false, error: "Preset not found" };
    }

    const promptIndex = preset.prompts.findIndex(
      (p) => p.identifier === promptIdentifier,
    );
    if (promptIndex === -1) {
      return { success: false, error: "Prompt not found" };
    }

    const updatedPrompts = [...preset.prompts];
    updatedPrompts[promptIndex] = {
      ...updatedPrompts[promptIndex],
      enabled: enabled,
    };

    const success = await PresetOperations.updatePreset(presetId, {
      prompts: updatedPrompts,
    });
    if (!success) {
      return { success: false, error: "Failed to toggle prompt" };
    }

    return { success: true };
  } catch (error) {
    console.error("Error toggling prompt:", error);
    return { success: false, error: "Failed to toggle prompt" };
  }
}

export interface PromptUpdatePayload {
  content?: string;
  enabled?: boolean;
  /** 注入顺序下标（SillyTavern 的 `prompt_order` 下标就是这个值）。 */
  position?: number;
  /** 显示名（ST 里每条 prompt 的 name）。 */
  name?: string;
  /** ST 的消息角色：system / user / assistant。 */
  role?: string;
}

export async function updatePromptInPreset(
  presetId: string,
  promptIdentifier: string,
  updates: PromptUpdatePayload,
) {
  try {
    const preset = await PresetOperations.getPreset(presetId);
    if (!preset) {
      return { success: false, error: "Preset not found" };
    }

    const originalPrompt = preset.prompts.find(p => p.identifier === promptIdentifier);
    if (!originalPrompt) {
      return { success: false, error: "Prompt not found in preset" };
    }

    // 关键：以**原条目**为底再覆盖用户改过的字段。
    // 以前这里是 `{ identifier, name, position, ...updates }` 重新拼一条，
    // 于是改一次内容就把 marker / role / forbid_overrides 一起弄丢了。
    const merged: PresetPrompt = {
      ...originalPrompt,
      ...updates,
      identifier: promptIdentifier,
      name: updates.name ?? originalPrompt.name ?? promptIdentifier,
      position: updates.position !== undefined ? updates.position : originalPrompt.position,
    };

    const success = await PresetOperations.updateCharacterPrompt(
      presetId,
      originalPrompt.group_id || 2,
      merged,
    );

    if (!success) {
      return { success: false, error: "Failed to update prompt" };
    }
    return { success: true };
  } catch (error) {
    console.error("Error updating prompt in preset:", error);
    return { success: false, error: "Failed to update prompt" };
  }
}

/**
 * 拖拽排序后的一次性落库。
 *
 * 为什么不是循环调 `updatePromptInPreset`：那是"读整份 → 改一条 → 写整份"，
 * N 条就是 N 次读写，中间任何一次失败都会留下半截顺序。这里一次写完，
 * 顺便把 `position` 重排成 0..N-1，保证和 ST 的 `prompt_order` 语义一致。
 */
export async function reorderPresetPrompts(presetId: string, orderedIdentifiers: string[]) {
  try {
    const preset = await PresetOperations.getPreset(presetId);
    if (!preset) {
      return { success: false, error: "Preset not found" };
    }

    const positionByIdentifier = new Map<string, number>(
      orderedIdentifiers.map((identifier, index) => [identifier, index]),
    );

    // 只重写这一组（拖拽列表就是整组）；别的组的 position 是它们自己的局部下标，别动。
    const updatedPrompts = preset.prompts.map(prompt =>
      positionByIdentifier.has(prompt.identifier)
        ? { ...prompt, position: positionByIdentifier.get(prompt.identifier)! }
        : prompt,
    );

    const success = await PresetOperations.updatePreset(presetId, { prompts: updatedPrompts });
    if (!success) {
      return { success: false, error: "Failed to reorder prompts" };
    }

    return { success: true };
  } catch (error) {
    console.error("Error reordering prompts:", error);
    return { success: false, error: "Failed to reorder prompts" };
  }
}
