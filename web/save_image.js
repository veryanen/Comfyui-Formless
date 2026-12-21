import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const TARGET_NODE = "H3ExactSaveImage";

// Uses ComfyUI's native button widget (identical UI to native LoadImage upload button)
// to open the OS folder dialog and populate the save_path widget.
app.registerExtension({
  name: "Formless.SaveImagePathPicker",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessSavePickerAttached) return;
    node._formlessSavePickerAttached = true;

    const btn = node.addWidget("button", "选择保存目录...", null, async () => {
      if (btn._picking) return;
      btn._picking = true;
      try {
        const pathWidget = node.widgets?.find((w) => w.name === "save_path");
        const resp = await api.fetchApi("/formless/save/pick_folder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ initial_dir: String(pathWidget?.value || "") }),
        });
        const data = await resp.json();
        if (data?.status === "ok" && data.path && pathWidget) {
          pathWidget.value = data.path;
          pathWidget.callback?.(data.path, app.canvas, node);
          node.graph?.setDirtyCanvas?.(true, true);
        } else if (data?.status === "error") {
          app.extensionManager?.toast?.add?.({
            severity: "error",
            summary: "打开目录失败",
            detail: data.message || "可直接手动输入保存路径",
            life: 3000,
          });
        }
      } catch (err) {
        app.extensionManager?.toast?.add?.({
          severity: "error",
          summary: "打开目录失败",
          detail: err?.message || "可直接手动输入保存路径",
          life: 3000,
        });
      } finally {
        btn._picking = false;
      }
    });
    btn.serialize = false;
  },
});
