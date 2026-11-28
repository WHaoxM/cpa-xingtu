// Local composition adaptations for the verified MIT Harness browser bundles.
// The original checkout, UI components and native session controller stay intact.
const adapters = {
  '@deepseek-ai/dsh-client-ui-workspace': [
    [`				if (target === void 0) {
					if (initializeDraft) {
						this.notify({
							kind: "createFailed",
							message: this.ctx.locale.bind("workspace")("draft.workspaceRequired")
						});
						return;
					}
					this.clearMain();
					return;
				}
`,
      `				if (target === void 0) {
					const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal]);
					// Multiple presses during this operation share the same persistent create.
					const pending = this.cpaStandaloneSession ??= this.sessions.create().finally(() => {
						this.cpaStandaloneSession = void 0;
					});
					void pending.then((id) => {
						if (navigation.aborted) return;
						this.replaceMain(id, navigation, "reveal", initializeDraft ? () => {
							const binding = this.sessions.binding(id);
							if (binding === void 0) this.draftPreparationFailed();
							this.prepareDraft(binding, draftOptions);
						} : void 0);
					}).catch(() => {
						if (!navigation.aborted) this.notify({
							kind: "createFailed",
							message: "暂时不能新建对话，请稍后再试。"
						});
					});
					return;
				}
`],
  ],
  '@deepseek-ai/dsh-client-ui-conversation': [
    // Keep the original welcome layout, with a Xingtu heading and no version badge.
    ['"hero.headline": "探索未至之境",', '"hero.headline": "找到成长的下一步",'],
    ['"hero.headline": "Into the Unknown",', '"hero.headline": "Find Your Next Step",'],
    [`children: [(0, react_jsx_runtime.jsx)("span", { children: t("hero.headline") }), (0, react_jsx_runtime.jsx)("span", {
								className: HeroShell_module_css_default.previewBadge,
								children: t("hero.preview")
							})]`,
      'children: (0, react_jsx_runtime.jsx)("span", { children: t("hero.headline") })'],
    // Reuse the action behind the sidebar and keyboard shortcut on the home composer.
    ['selectWorkspace: (workspaceId) => workspaceNavigation.openWorkspace',
      'startCpaSession: () => workspaceNavigation.startSession(),\n\t\t\t\t\tselectWorkspace: (workspaceId) => workspaceNavigation.openWorkspace'],
    ['const inert = sessionId === void 0 || hero && chipTitle === void 0;', 'const inert = sessionId === void 0;'],
    [`placeholder: t("placeholder.workspace"),
					workspacePickerOpen: pickerOpen,
					onRequestWorkspace: () => {
						setPickerOpen(true);
					}`,
      'placeholder: "开始新对话",\n\t\t\t\t\tonRequestWorkspace: props.startCpaSession'],
    ['hero && heroWorkspaceRow,', 'hero && workspaces.items.length > 0 && heroWorkspaceRow,'],
    ['workspacePickerOpen = false, onRequestWorkspace, placeholder, accessory',
      'workspacePickerOpen, onRequestWorkspace, placeholder, accessory'],
    ['ariaLabel: workspaceTrigger ? t("hero.chooseWorkspace") : placeholderText,',
      'ariaLabel: workspaceTrigger && workspacePickerOpen !== void 0 ? t("hero.chooseWorkspace") : placeholderText,'],
    ['"aria-haspopup": workspaceTrigger ? "menu" : void 0,',
      '"aria-haspopup": workspaceTrigger && workspacePickerOpen !== void 0 ? "menu" : void 0,'],
  ],
}

export function adaptWorkspaceFreeSession(packageId, original) {
  let source = original
  for (const [anchor, replacement] of adapters[packageId] ?? []) {
    const index = source.indexOf(anchor)
    if (index === -1 || index !== source.lastIndexOf(anchor)) {
      throw new Error(`Pinned workspace-free adaptation needs one exact anchor in ${packageId}: ${anchor.split('\n')[0].trim()}`)
    }
    source = source.slice(0, index) + replacement + source.slice(index + anchor.length)
  }
  return source
}
