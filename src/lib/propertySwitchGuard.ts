/**
 * Opening another property resets every form tied to the open one, so a page
 * holding unsaved changes gets a say first. The top bar's menu and Settings
 * both switch through setActiveLocationId, which asks here before it moves.
 */
let ask: (() => boolean) | null = null;

/** While held, a switch goes ahead only if `mayLeave` says so. Returns the release. */
export function holdPropertySwitch(mayLeave: () => boolean) {
  ask = mayLeave;
  return () => {
    if (ask === mayLeave) ask = null;
  };
}

/** True when nothing holds the open property, or what holds it lets go. */
export function maySwitchProperty() {
  return ask ? ask() : true;
}
