/**
 * Edit Prompt Modal Component
 *
 * 编辑一条预设提示词：内容 / 显示名 / 消息角色 / 注入顺序。
 *
 * 为什么补 `name` / `role` / `position`（docs/reviews/design-audit.md T12）：
 * 从 SillyTavern 导入的预设，这三项是它的一部分语义 —— `prompt_order` 的下标决定
 * 注入顺序、`role` 决定消息角色。以前编辑器只让改内容，导入后想把某条往上挪一格
 * 都做不到，顺序只能靠"猜 Softlore 的写死数组"。
 *
 * 说明：`role` 目前只对**自定义条目**生效（决定落在 system 还是 user 一侧）；
 * 内置槽位（main / charDescription / …）固定落 system 侧，因为 Softlore 的装配结果
 * 是一条 system + 一条 user，不是 ST 那样的消息数组。界面上把这句话写出来，
 * 免得用户以为设了 `assistant` 就真的会变成 assistant 消息。
 *
 * `mode="create"` 时同一套表单用来**新增**一条自定义提示词（T12 的另一半）：
 * identifier / position / role 的缺省值由 `function/preset/edit.ts` 决定，
 * 这里只负责把建议值摆到输入框里让用户看得见、改得动。
 */

"use client";

import React, { useState, useEffect } from "react";
import { toast } from "react-hot-toast";
import { useLanguage } from "@/app/i18n";
import { addPromptToPreset, updatePromptInPreset } from "@/function/preset/edit";
import { DEFAULT_CUSTOM_PROMPT_ROLE } from "@/lib/core/preset-assembler";

const PROMPT_ROLES = ["system", "user", "assistant"] as const;

/**
 * 缺键时的中文兜底。
 *
 * `getTranslation` 缺键返回 key 本身（这是有意的、用来暴露漏翻），所以不能直接
 * `t(key) || "兜底"`；这里判断"返回值和 key 一样"再兜底。
 * 不新增 locale key —— 那是另一个 agent 独占的文件。
 */
function useFallbackLabel() {
  const { t } = useLanguage();
  return (key: string, fallback: string) => {
    const translated = t(key);
    return !translated || translated === key ? fallback : translated;
  };
}

interface PresetPromptData {
  identifier: string;
  name: string;
  system_prompt?: boolean;
  enabled?: boolean;
  marker?: boolean;
  role?: string;
  content?: string;
  injection_position?: number;
  injection_depth?: number;
  position?: number;
  forbid_overrides?: boolean;
  contentLength: number;
}

interface EditPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  presetId: string;
  /** `mode="edit"` 时要编辑的条目；`mode="create"` 时忽略。 */
  prompt: PresetPromptData | null;
  onSave: () => void;
  /** `edit`（缺省）= 改现有条目；`create` = 新增一条自定义条目。 */
  mode?: "edit" | "create";
  /** 新增时预填的 position（"追加到末尾"）。不传就不写 position。 */
  suggestedPosition?: number;
  /** 新增时预填的 role。缺省 `DEFAULT_CUSTOM_PROMPT_ROLE`。 */
  defaultRole?: string;
}

const EditPromptModal = ({
  isOpen,
  onClose,
  presetId,
  prompt,
  onSave,
  mode = "edit",
  suggestedPosition,
  defaultRole = DEFAULT_CUSTOM_PROMPT_ROLE,
}: EditPromptModalProps) => {
  const { t, serifFontClass } = useLanguage();
  const label = useFallbackLabel();

  const [editedContent, setEditedContent] = useState<string>("");
  const [editedName, setEditedName] = useState<string>("");
  const [editedRole, setEditedRole] = useState<string>(DEFAULT_CUSTOM_PROMPT_ROLE);
  const [editedPosition, setEditedPosition] = useState<string>("");
  const [isSaving, setIsSaving] = useState(false);

  const isCreate = mode === "create";

  useEffect(() => {
    if (!isOpen) return;

    if (isCreate) {
      setEditedContent("");
      setEditedName("");
      setEditedRole(defaultRole);
      setEditedPosition(
        typeof suggestedPosition === "number" && Number.isFinite(suggestedPosition)
          ? String(suggestedPosition)
          : "",
      );
      return;
    }

    if (prompt) {
      setEditedContent(prompt.content || "");
      setEditedName(prompt.name || prompt.identifier);
      setEditedRole(prompt.role || "system");
      setEditedPosition(
        typeof prompt.position === "number" && Number.isFinite(prompt.position)
          ? String(prompt.position)
          : "",
      );
    }
  }, [isOpen, prompt, isCreate, suggestedPosition, defaultRole]);

  if (!isOpen) return null;
  if (!isCreate && !prompt) return null;

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const parsedPosition = Number(editedPosition);
      const position =
        editedPosition.trim() !== "" && Number.isFinite(parsedPosition)
          ? parsedPosition
          : undefined;
      const name = editedName.trim();

      if (isCreate) {
        if (!editedContent.trim() && !name) {
          toast.error(label("preset.promptEmpty", "名和内容不能都空着"));
          setIsSaving(false);
          return;
        }
        const result = await addPromptToPreset(presetId, {
          name: name || (t("preset.customPromptDefaultName") || "自定义提示词"),          content: editedContent,
          role: editedRole,
          position,
        });
        if (result.success) {
          toast.success(label("preset.promptCreated", "提示词已新增"));
          onSave();
          onClose();
        } else {
          toast.error(label("preset.promptCreateFailed", "提示词新增失败"));
        }
        return;
      }

      if (!prompt) return;
      const result = await updatePromptInPreset(presetId, prompt.identifier, {
        content: editedContent,
        name: name || prompt.identifier,
        role: editedRole,
        position,
      });
      if (result.success) {
        toast.success(label("preset.promptUpdateSuccess", "提示词已更新"));
        onSave();
        onClose();
      } else {
        toast.error(label("preset.promptUpdateFailed", "提示词更新失败"));
      }
    } catch (error) {
      console.error("Error saving prompt:", error);
      toast.error(
        isCreate
          ? label("preset.promptCreateFailed", "提示词新增失败")
          : label("preset.promptUpdateFailed", "提示词更新失败"),
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center animate-fadeIn" data-testid="prompt-modal">
      <div className="absolute inset-0 sl-scrim"></div>
      <div className={`bg-[#1e1c1b] bg-opacity-85 border border-[#534741] rounded-lg shadow-xl p-6 w-full max-w-xl transform transition-all duration-300 animate-slideUp relative z-10 ${serifFontClass}`}>
        <h3 className="text-xl font-medium text-[#e9c08d] mb-4">
          {isCreate
            ? (t("preset.addPrompt") || "新增提示词")
            : `${t("preset.editPrompt") || "编辑提示词"} - ${editedName || prompt?.name}`}
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          <div className="sm:col-span-2">
            <label htmlFor="promptName" className="block text-sm font-medium text-[#a18d6f] mb-2">
              {label("preset.promptName", "显示名")}
            </label>
            <input
              id="promptName"
              type="text"
              data-testid="prompt-name-input"
              className="w-full p-2.5 bg-[#252220] border border-[#534741] rounded-md text-[#eae6db] focus:outline-none focus:border-amber-500"
              value={editedName}
              onChange={(e) => setEditedName(e.target.value)}
              placeholder={label("preset.promptNamePlaceholder", "例如：语气补充")}
            />
          </div>

          <div>
            <label htmlFor="promptRole" className="block text-sm font-medium text-[#a18d6f] mb-2">
              {label("preset.promptRole", "消息角色（role）")}
            </label>
            <select
              id="promptRole"
              data-testid="prompt-role-input"
              className="w-full p-2.5 bg-[#252220] border border-[#534741] rounded-md text-[#eae6db] focus:outline-none focus:border-amber-500"
              value={editedRole}
              onChange={(e) => setEditedRole(e.target.value)}
            >
              {PROMPT_ROLES.map(role => (
                <option key={role} value={role}>{role}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="promptPosition" className="block text-sm font-medium text-[#a18d6f] mb-2">
              {label("preset.promptPosition", "注入顺序（position）")}
            </label>
            <input
              id="promptPosition"
              type="number"
              data-testid="prompt-position-input"
              className="w-full p-2.5 bg-[#252220] border border-[#534741] rounded-md text-[#eae6db] focus:outline-none focus:border-amber-500"
              value={editedPosition}
              onChange={(e) => setEditedPosition(e.target.value)}
              placeholder={label("preset.promptPositionPlaceholder", "越小越靠前")}
            />
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-[#a18d6f] mb-4">
          {isCreate
            ? label(
              "preset.promptCreateHint",
              "新条目会自动分配 identifier（custom_N）并追加到末尾；role 缺省 user —— 这样它的落点和列表里的位置一致。position 留空则不写，交给内置顺序。",
            )
            : label(
              "preset.promptFieldHint",
              "position 决定注入顺序（等于 SillyTavern prompt_order 里的下标），留空则回落到内置顺序；role 目前只影响自定义条目落在 system 还是 user 一侧，内置槽位固定落 system。",
            )}
        </p>

        <div className="mb-4">
          <label htmlFor="promptContent" className="block text-sm font-medium text-[#a18d6f] mb-2">
            {t("preset.promptContent") || "提示词内容"}
          </label>
          <textarea
            id="promptContent"
            data-testid="prompt-content-input"
            className="w-full p-3 bg-[#252220] border border-[#534741] rounded-md text-[#eae6db] focus:outline-none focus:border-amber-500 h-40 resize-y fantasy-scrollbar"
            value={editedContent}
            onChange={(e) => setEditedContent(e.target.value)}
          />
        </div>

        <div className="flex justify-end space-x-3">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-gradient-to-r from-[#2a2725] to-[#1e1b19] text-[#a18d6f] rounded-md hover:from-[#353230] hover:to-[#282523] transition-all duration-300 border border-[#534741] shadow-md"
            disabled={isSaving}
          >
            {t("preset.cancel") || "取消"}
          </button>
          <button
            onClick={handleSave}
            data-testid="prompt-save-button"
            className="px-4 py-2 bg-gradient-to-r from-amber-600 to-amber-800 text-white rounded-md hover:from-amber-700 hover:to-amber-900 transition-all duration-300 shadow-md focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-opacity-50"
            disabled={isSaving}
          >
            {isSaving ? (t("common.saving") || "保存中") : (t("common.save") || "保存")}
          </button>
        </div>
      </div>
    </div>
  );
};

export default EditPromptModal;
