'use strict';

// ---------------------------------------------------------------------------
// Welcome picture and sword animations
// ---------------------------------------------------------------------------

/** Show the picture the user chose, or else the one from the personal folder, or else the built-in scene. */
async function showWelcomeArt() {
  document.body.dataset.animations = settings.animations ? 'on' : 'off';
  const hasPicture = await api.picture.exists();
  const hasCutout = !hasPicture && await api.picture.hasCutout();
  const scene = hasCutout ? '/welcome-cutout' : `art/voyage.svg${settings.animations ? '' : '#still'}`;
  $('welcome').classList.toggle('cutout', hasCutout);
  $('welcome-art').src = hasPicture ? `/welcome-picture?${Date.now()}` : scene; // a new address, or the old picture stays
}

/** A quick sword cut across a tab, after saving it. */
function drawCut(node) {
  if (!settings.animations) return;
  const cut = el('span', { className: 'cut' });
  node.append(cut);
  setTimeout(() => cut.remove(), 500);
}

addCommand('welcome.choosePicture', 'Welcome: Choose Picture…', null, async () => {
  try {
    if (await api.picture.choose()) await showWelcomeArt();
  } catch (error) {
    showError('Cannot use the picture', error);
  }
});
addCommand('welcome.resetPicture', 'Welcome: Restore Original Picture', null, async () => {
  try {
    await api.picture.reset();
    await showWelcomeArt();
  } catch (error) {
    showError('Cannot restore the picture', error);
  }
});
