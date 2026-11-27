export default async ({ addon, console, msg }) => {
  if (!addon.tab.redux.state) return console.warn("Redux is not available!");
  const vm = addon.tab.traps.vm;
  if (!vm) return;
  const oldDeleteSprite = vm.deleteSprite;
  const newDeleteSprite = function (...args) {
    //if args emit = false bypass the confirm
    if (args.length > 1 && (args[1] === false)) return oldDeleteSprite.apply(this, args);
    if (addon.self.disabled) return oldDeleteSprite.apply(this, args);
    const restoreDeletionState = Object.assign({}, addon.tab.redux.state.scratchGui.restoreDeletion);
    const deleted = addon.tab.confirm("", msg("confirm"), { useEditorClasses: true }).then((confirmed) => {
      if (confirmed) return oldDeleteSprite.apply(this, args);
      addon.tab.redux.dispatch({
        type: "scratch-gui/restore-deletion/RESTORE_UPDATE",
        state: restoreDeletionState,
      });
      return null;
    });
    return () => deleted.then((restore) => (restore ? restore() : undefined));
  };
  vm.deleteSprite = newDeleteSprite;
  vm.deleteSpriteNoWarning = oldDeleteSprite;
};
