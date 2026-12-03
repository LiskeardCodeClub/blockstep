const BUILT_IN_BLOCKS = {
  Piston: { color: 0x9b7650 },
  "Sticky Piston": { color: 0x36c477 },
  "Command Block": { color: 0xc97832 }
};

const BLOCKS = { ...BUILT_IN_BLOCKS };

const PARTS = {
  "Redstone Dust": { color: 0xf02121 },
  Repeater: { color: 0xd6c9a9 },
  Comparator: { color: 0xe8e1cf },
  "Redstone Torch": { color: 0xff3722 },
  "Pressure Plate": { color: 0x9b9b9b },
  Lever: { color: 0x765a3a },
  Button: { color: 0xb9b9b9 }
};

const HORIZONTAL_DIRECTIONS = {
  north: { angle: 0 },
  east:  { angle: -Math.PI / 2 },
  south: { angle: Math.PI },
  west:  { angle: Math.PI / 2 }
};

const FACING_VECTORS = {
  north: new THREE.Vector3(0, 0, -1),
  east:  new THREE.Vector3(1, 0, 0),
  south: new THREE.Vector3(0, 0, 1),
  west:  new THREE.Vector3(-1, 0, 0),
  up:    new THREE.Vector3(0, 1, 0),
  down:  new THREE.Vector3(0, -1, 0)
};
const FACING_ORDER = ["north", "east", "south", "west", "up", "down"];
const MOVE_AXES = [
  { key: "x", color: 0xff5757, direction: new THREE.Vector3(1, 0, 0) },
  { key: "y", color: 0x54d878, direction: new THREE.Vector3(0, 1, 0) },
  { key: "z", color: 0x559bff, direction: new THREE.Vector3(0, 0, 1) }
];

const viewer = document.querySelector("#viewer");
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x91b777);

const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 500);
camera.position.set(9, 8, 11);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
viewer.appendChild(renderer.domElement);

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1, 0);
controls.enableDamping = true;
controls.enableZoom = true;

// Left- and right-drag pan; middle-drag orbits.
controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
controls.mouseButtons.MIDDLE = THREE.MOUSE.ROTATE;
controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;

scene.add(new THREE.HemisphereLight(0xffffff, 0x58634b, 2));

const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(8, 14, 9);
scene.add(sun);

const grid = new THREE.GridHelper(40, 40, 0x506044, 0x718464);
grid.position.y = -0.001;
scene.add(grid);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(40, 40),
  new THREE.MeshBasicMaterial({
    visible: false,
    side: THREE.DoubleSide
  })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const dustTrails = new THREE.Group();
scene.add(dustTrails);
const moveGizmo = new THREE.Group();
moveGizmo.visible = false;
scene.add(moveGizmo);

let selected = "";
let partRotation = 0;
let build = new Map();
let steps = [{}];
let stepNotes = [""];
let stepIndex = 0;
let initialStepDraft = true;
let pendingStepDraft = true;
let draftStepDirty = false;
let draftStepNote = "";
let rendered = new Map();
let locked = false;
let mobileViewerActive = false;
let lockedBeforeMobile = false;
let undoHistory = [];
let playbackTimer = null;
let playbackSpeed = 1;
let moveDrag = null;
let placeDrag = null;
let deleteDrag = null;
let suppressCanvasClickUntil = 0;
let suppressContextMenuUntil = 0;
let editSelectionKey = "";
let selectionMode = false;
let importMode = "edit";
let projectName = "blockstep-project";
let selectedCommandKey = "";
let commandBubbleKey = "";
const selectedCells = new Set();

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function key(x, y, z) {
  return `${x},${y},${z}`;
}

function cloneBuild(source = build) {
  return Object.fromEntries(
    [...source].map(([pos, item]) => [pos, { ...item }])
  );
}

function mapFromSnapshot(snapshot = {}) {
  return new Map(
    Object.entries(snapshot).map(([pos, item]) => [
      pos,
      typeof item === "string" ? { type: item } : { ...item }
    ])
  );
}

function cloneStepValue(value) {
  if (Array.isArray(value)) return value.map(cloneStepValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, nested]) => [name, cloneStepValue(nested)])
  );
}

function cloneStepSnapshot(snapshot = {}) {
  return Object.fromEntries(
    Object.entries(snapshot).map(([pos, item]) => [pos, cloneStepValue(item)])
  );
}

function sameStepValue(left, right) {
  if (Object.is(left, right)) return true;
  if (
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    return false;
  }

  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((name, index) =>
      name === rightKeys[index] &&
      sameStepValue(left[name], right[name])
    );
}

function sameBuildAsSnapshot(snapshot) {
  const saved = mapFromSnapshot(snapshot);
  if (saved.size !== build.size) return false;
  for (const [pos, item] of build) {
    if (!sameStepValue(item, saved.get(pos))) return false;
  }
  return true;
}

function updateDraftStepDirty() {
  draftStepDirty =
    !sameBuildAsSnapshot(steps[stepIndex] || {}) ||
    draftStepNote !== (stepNotes[stepIndex] || "");
}

function isPart(type) {
  return Object.prototype.hasOwnProperty.call(PARTS, type);
}

function isPiston(type) {
  return type === "Piston" || type === "Sticky Piston";
}

function getPistonRotations(item) {
  if (
    Number.isFinite(Number(item.pistonRotationX)) &&
    Number.isFinite(Number(item.pistonRotationY))
  ) {
    return {
      x: (Number(item.pistonRotationX) % 4 + 4) % 4,
      y: (Number(item.pistonRotationY) % 4 + 4) % 4
    };
  }

  const legacyRotations = {
    north: { x: 0, y: 0 },
    east: { x: 0, y: 3 },
    south: { x: 0, y: 2 },
    west: { x: 0, y: 1 },
    up: { x: 1, y: 0 },
    down: { x: 3, y: 0 }
  };
  return legacyRotations[item.pistonFacing] || legacyRotations.north;
}

function getPistonOrientation(item) {
  const rotations = getPistonRotations(item);
  const xRotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    rotations.x * Math.PI / 2
  );
  const yRotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    rotations.y * Math.PI / 2
  );
  return {
    rotations,
    quaternion: yRotation.multiply(xRotation),
    facing: new THREE.Vector3(0, 0, -1)
      .applyAxisAngle(new THREE.Vector3(1, 0, 0), rotations.x * Math.PI / 2)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), rotations.y * Math.PI / 2)
  };
}

function getFacingName(vector) {
  return FACING_ORDER.reduce((best, direction) =>
    FACING_VECTORS[direction].dot(vector) >
    FACING_VECTORS[best].dot(vector) ? direction : best
  , "north");
}

function isFaceMountedPart(type) {
  return type === "Redstone Torch" || type === "Lever" || type === "Button";
}

function isRotatableItem(item) {
  if (!item) return false;
  if (isPiston(item.type)) return true;
  if (isFaceMountedPart(item.type)) return true;
  return isPart(item.type) &&
    item.type !== "Redstone Dust" &&
    item.type !== "Pressure Plate";
}

function setSelectedCells(positions) {
  selectedCells.clear();
  for (const pos of positions) {
    if (build.has(pos)) selectedCells.add(pos);
  }

  editSelectionKey = [...selectedCells].pop() || "";
  updateSelectionVisuals();
  updateRepeaterTickControl();
  updateCommandEditor();
}

function saveUndoState(buildSnapshot = cloneBuild()) {
  undoHistory.push({
    build: cloneStepSnapshot(buildSnapshot),
    stepUpdates: new Map()
  });
  if (undoHistory.length > 100) undoHistory.shift();
}

function recordStepBeforeEdit(index) {
  const undo = undoHistory[undoHistory.length - 1];
  if (undo && !undo.stepUpdates.has(index)) {
    undo.stepUpdates.set(index, cloneStepSnapshot(steps[index] || {}));
  }
}

function commitCurrentStepEdits() {
  if (locked) return;
  if (pendingStepDraft) {
    updateDraftStepDirty();
    updateStepLabel();
    return;
  }

  const previous = mapFromSnapshot(steps[stepIndex] || {});
  const current = mapFromSnapshot(cloneBuild());
  const edits = [];
  const positions = new Set([...previous.keys(), ...current.keys()]);

  for (const pos of positions) {
    const before = previous.get(pos);
    const after = current.get(pos);
    if (!sameStepValue(before, after)) edits.push({ pos, before, after, active: true });
  }
  if (!edits.length) return;

  recordStepBeforeEdit(stepIndex);
  steps[stepIndex] = cloneBuild();

  let previousOriginal = previous;
  for (let index = stepIndex + 1; index < steps.length; index++) {
    if (!edits.some(edit => edit.active)) break;

    const original = mapFromSnapshot(steps[index] || {});
    const updated = new Map(original);
    let changed = false;

    for (const edit of edits) {
      if (!edit.active) continue;

      if (sameStepValue(previousOriginal.get(edit.pos), original.get(edit.pos))) {
        if (edit.after === undefined) {
          updated.delete(edit.pos);
        } else {
          updated.set(edit.pos, cloneStepValue(edit.after));
        }
        changed = true;
      } else {
        edit.active = false;
      }
    }

    if (changed) {
      recordStepBeforeEdit(index);
      steps[index] = Object.fromEntries(updated);
    }
    previousOriginal = original;
  }

  updateBlockKey();
  updateOverallMaterials();
}

function currentSettings() {
  return { rotation: partRotation };
}

function updateRepeaterTickControl(item = null) {
  const button = document.querySelector("#addRepeaterTick");
  const selectedItem = selectedCells.size === 1
    ? item || build.get(editSelectionKey)
    : null;
  const isRepeater = selectedItem?.type === "Repeater";
  const delay = Math.min(3, Math.max(1, Number(selectedItem?.delay) || 1));

  button.textContent = isRepeater
    ? `Add tick to selected repeater (${delay}/3)`
    : "Add tick to selected repeater (1/3)";
  button.disabled = locked || !isRepeater;
}

function updateRotationControls() {
  const items = [...selectedCells]
    .map(pos => build.get(pos))
    .filter(isRotatableItem);
  const rotateX = document.querySelector("#rotateX");
  const rotateY = document.querySelector("#rotateY");
  rotateX.disabled = locked || !items.length;
  rotateY.disabled = locked || !items.length;

  const status = document.querySelector("#rotationStatus");
  if (!items.length) {
    status.textContent = "Select a rotatable placed item.";
    return;
  }

  if (items.length > 1) {
    status.textContent = `${items.length} rotatable items selected.`;
    return;
  }

  const item = items[0];
  if (isPiston(item.type)) {
    const orientation = getPistonOrientation(item);
    const facing = getFacingName(orientation.facing);
    const icons = {
      north: "↑",
      east: "→",
      south: "↓",
      west: "←",
      up: "⬆",
      down: "⬇"
    };
    status.textContent =
      `${icons[facing]} Facing ${facing} · X ${orientation.rotations.x * 90}° · Y ${orientation.rotations.y * 90}°`;
  } else if (isFaceMountedPart(item.type)) {
    const facing = getFacingName(new THREE.Vector3(
      item.facing?.x || 0,
      item.facing?.y ?? 1,
      item.facing?.z || 0
    ));
    status.textContent = item.rotation
      ? `Facing ${facing} · Roll ${item.rotation * 90}°`
      : `Facing ${facing}`;
  } else {
    const rotationY = item.rotationY === undefined
      ? item.rotation || 0
      : item.rotationY;
    status.textContent =
      `X ${(item.rotationX || 0) * 90}° · Y ${rotationY * 90}°`;
  }
}

function updateCommandEditor() {
  const section = document.querySelector("#commandEditorSection");
  const item = build.get(selectedCommandKey);
  const canEdit = !locked && item?.type === "Command Block";
  section.hidden = !canEdit;

  if (!canEdit) return;

  document.querySelector("#commandBlockPosition").textContent =
    `At ${selectedCommandKey.replaceAll(",", ", ")}`;
  document.querySelector("#commandText").value = item.command || "";
}

function selectCommandBlock(pos, addToSelection = false) {
  if (!addToSelection) selectionMode = false;
  if (locked) {
    selectedCommandKey = "";
    setSelectedCells([]);
  } else if (addToSelection) {
    const next = new Set(selectedCells);
    if (next.has(pos)) next.delete(pos);
    else next.add(pos);
    setSelectedCells([...next]);
    selectedCommandKey = next.has(pos) ? pos : "";
  } else {
    selectedCommandKey = pos;
    setSelectedCells([pos]);
  }
  if (locked || selectedCommandKey === pos) {
    commandBubbleKey = pos;
    updateCommandBubble();
  } else {
    closeCommandBubble();
  }
  updateCommandEditor();
  document.querySelector("#notice").textContent =
    `Selected command block at ${pos.replaceAll(",", ", ")}.`;
}

function closeCommandBubble() {
  commandBubbleKey = "";
  document.querySelector("#commandBubble").hidden = true;
}

function updateCommandBubble() {
  const bubble = document.querySelector("#commandBubble");
  const item = build.get(commandBubbleKey);
  if (!commandBubbleKey || item?.type !== "Command Block") {
    closeCommandBubble();
    return;
  }

  document.querySelector("#commandBubbleCommand").textContent =
    item.command || "(No command entered)";
  bubble.hidden = false;
}

function updateCommandBubblePosition() {
  if (!commandBubbleKey) return;

  const group = rendered.get(commandBubbleKey);
  const bubble = document.querySelector("#commandBubble");
  if (!group || !build.has(commandBubbleKey)) {
    closeCommandBubble();
    return;
  }

  const anchor = group.position.clone().add(new THREE.Vector3(0, 1.05, 0));
  anchor.project(camera);
  if (anchor.z < -1 || anchor.z > 1) {
    bubble.hidden = true;
    return;
  }

  bubble.hidden = false;
  const viewerRect = viewer.getBoundingClientRect();
  const bubbleRect = bubble.getBoundingClientRect();
  const x = THREE.MathUtils.clamp(
    (anchor.x * 0.5 + 0.5) * viewerRect.width,
    bubbleRect.width / 2 + 8,
    viewerRect.width - bubbleRect.width / 2 - 8
  );
  const anchorY = (-anchor.y * 0.5 + 0.5) * viewerRect.height;
  const placeAbove = anchorY > bubbleRect.height + 24;
  bubble.dataset.placement = placeAbove ? "above" : "below";
  bubble.style.left = `${x}px`;
  bubble.style.top = `${placeAbove ? anchorY - 8 : anchorY + 8}px`;
}

function updateStepNote() {
  while (stepNotes.length < steps.length) stepNotes.push("");
  const note = pendingStepDraft && draftStepDirty
    ? draftStepNote
    : stepNotes[stepIndex] || "";
  const input = document.querySelector("#stepNoteInput");
  if (document.activeElement !== input) input.value = note;
  document.querySelector("#stepNoteDisplay").textContent =
    note || "No note for this step.";
}

function addPalette() {
  const palette = document.querySelector("#palette");
  palette.innerHTML = "";

  for (const [name, spec] of Object.entries({ ...BLOCKS, ...PARTS })) {
    const button = document.createElement("button");
    button.textContent = name;
    button.style.borderLeft =
      `12px solid #${spec.color.toString(16).padStart(6, "0")}`;

    button.onclick = () => {
      if (selected === name) {
        selected = "";
        selectionMode = true;
        closeCommandBubble();
        selectedCommandKey = "";
        setSelectedCells([]);
        updateCommandEditor();
        button.classList.remove("selected");
        document.querySelector("#notice").textContent =
          "Left-click a placed part to select it, then rotate.";
        return;
      }

      selected = name;
      selectionMode = false;
      closeCommandBubble();
      selectedCommandKey = "";
      setSelectedCells([]);
      updateCommandEditor();
      palette.querySelectorAll("button").forEach(item =>
        item.classList.remove("selected")
      );
      button.classList.add("selected");
      document.querySelector("#notice").textContent =
        `Left-click the grid to place ${name}.`;
    };

    palette.appendChild(button);
    if (name === selected) button.classList.add("selected");
  }
  updateBlockKey();
}

document.querySelector("#addCustomBlock").onclick = () => {
  const name = document.querySelector("#customBlockName").value.trim();
  const hex = document.querySelector("#customBlockColor").value;

  if (!name) {
    alert("Enter a name for the block.");
    return;
  }

  if (BLOCKS[name] || PARTS[name]) {
    alert("That block name is already in use.");
    return;
  }

  BLOCKS[name] = {
    color: Number.parseInt(hex.slice(1), 16)
  };

  selected = name;
  selectionMode = false;
  selectedCommandKey = "";
  setSelectedCells([]);
  updateCommandEditor();
  addPalette();
  document.querySelector("#customBlockName").value = "";
};

document.querySelector("#saveCommand").onclick = () => {
  if (locked) return;

  const item = build.get(selectedCommandKey);
  if (item?.type !== "Command Block") return;

  saveUndoState();
  item.command = document.querySelector("#commandText").value;
  commitCurrentStepEdits();
  redraw(cloneBuild(), getPreviousStepSnapshot());
  document.querySelector("#notice").textContent =
    `Saved command for block at ${selectedCommandKey.replaceAll(",", ", ")}.`;
};

function rotateFacing(item, axis) {
  const facing = item.facing || FACING_VECTORS.up;
  const vector = new THREE.Vector3(facing.x, facing.y, facing.z);
  const rotationAxis = axis === "x"
    ? new THREE.Vector3(1, 0, 0)
    : new THREE.Vector3(0, 1, 0);
  if (Math.abs(vector.dot(rotationAxis)) > 0.999) {
    item.rotation = ((item.rotation || 0) + 1) % 4;
    return;
  }
  vector.applyAxisAngle(rotationAxis, Math.PI / 2);

  const nextFacing = FACING_VECTORS[getFacingName(vector)];
  item.facing = {
    x: nextFacing.x,
    y: nextFacing.y,
    z: nextFacing.z
  };
}

function rotateItem(item, axis) {
  if (isPiston(item.type)) {
    const rotations = getPistonRotations(item);
    if (axis === "x") rotations.x = (rotations.x + 1) % 4;
    else rotations.y = (rotations.y + 1) % 4;
    item.pistonRotationX = rotations.x;
    item.pistonRotationY = rotations.y;
    item.pistonFacing = getFacingName(getPistonOrientation(item).facing);
    return true;
  }

  if (isFaceMountedPart(item.type)) {
    rotateFacing(item, axis);
    return true;
  }

  if (!isRotatableItem(item)) return false;
  if (axis === "x") {
    item.rotationX = ((item.rotationX || 0) + 1) % 4;
  } else {
    const rotationY = item.rotationY === undefined
      ? item.rotation || 0
      : item.rotationY;
    item.rotationY = (rotationY + 1) % 4;
    item.rotation = item.rotationY;
  }
  return true;
}

function rotateSelectedItems(axis) {
  if (locked) return;

  const positions = [...selectedCells].filter(pos =>
    build.has(pos) && isRotatableItem(build.get(pos))
  );
  if (!positions.length) {
    document.querySelector("#notice").textContent =
      "Select a rotatable placed item before using an axis rotation.";
    return;
  }

  saveUndoState();
  for (const pos of positions) rotateItem(build.get(pos), axis);
  commitCurrentStepEdits();
  redraw(cloneBuild(), getPreviousStepSnapshot());
  updateRepeaterTickControl(build.get(editSelectionKey));
  document.querySelector("#notice").textContent =
    `Rotated ${positions.length} selected item${positions.length === 1 ? "" : "s"} around the ${axis.toUpperCase()} axis.`;
}

document.querySelector("#rotateX").onclick = () => rotateSelectedItems("x");
document.querySelector("#rotateY").onclick = () => rotateSelectedItems("y");

const floatingBuildMenu = document.querySelector("#floatingBuildMenu");
const floatingMenuToggle = document.querySelector("#floatingMenuToggle");
const floatingMenuContent = document.querySelector("#floatingMenuContent");
const floatingMenuHeader = document.querySelector("#floatingMenuHeader");
const floatingMenuTitlebar = document.querySelector("#floatingMenuTitlebar");
const floatingMenuState = document.querySelector("#floatingMenuState");
const pinBuildMenu = document.querySelector("#pinBuildMenu");
const buildStepsSection = document.querySelector("#buildStepsSection");
const viewsSection = document.querySelector("#viewsSection");
const viewModeControls = document.querySelector("#viewModeControls");
const viewerProjectTools = document.querySelector("#viewerProjectTools");
const viewStepControls = document.querySelector("#viewStepControls");
const previewStepStatus = document.querySelector("#previewStepStatus");
const stepLabel = document.querySelector("#stepLabel");
let floatingMenuDrag = null;
let floatingMenuResize = null;
let suppressMenuToggle = false;
let unpinnedMenuPosition = null;
let floatingMenuUserToggled = false;
let expandedMenuHeight = "";

function positionFloatingMenu(left, top) {
  if (floatingBuildMenu.classList.contains("pinned")) return;

  const maxLeft = Math.max(
    8,
    document.documentElement.clientWidth - floatingBuildMenu.offsetWidth - 8
  );
  const maxTop = Math.max(8, window.innerHeight - floatingBuildMenu.offsetHeight - 8);
  floatingBuildMenu.style.left = `${THREE.MathUtils.clamp(left, 8, maxLeft)}px`;
  floatingBuildMenu.style.top = `${THREE.MathUtils.clamp(top, 8, maxTop)}px`;
  floatingBuildMenu.style.right = "auto";
}

function setFloatingMenuMinimized(minimized) {
  const wasMinimized = floatingMenuContent.hidden;
  if (minimized && !wasMinimized) {
    expandedMenuHeight = floatingBuildMenu.style.height;
    floatingBuildMenu.style.height = "";
  } else if (!minimized && wasMinimized && expandedMenuHeight) {
    floatingBuildMenu.style.height = expandedMenuHeight;
  }

  floatingMenuContent.hidden = minimized;
  floatingBuildMenu.classList.toggle("minimized", minimized);
  floatingMenuToggle.setAttribute("aria-expanded", String(!minimized));
  floatingMenuToggle.setAttribute(
    "aria-label",
    minimized
      ? "Expand build controls; drag to move; use arrow keys to reposition"
      : "Minimize build controls; drag to move; use arrow keys to reposition"
  );
  floatingMenuState.textContent = minimized ? "+" : "−";
}

floatingMenuToggle.addEventListener("click", event => {
  if (suppressMenuToggle) {
    suppressMenuToggle = false;
    event.preventDefault();
    return;
  }

  floatingMenuUserToggled = true;
  setFloatingMenuMinimized(!floatingMenuContent.hidden);
});

if (window.matchMedia("(max-width: 800px)").matches) {
  setFloatingMenuMinimized(true);
}

pinBuildMenu.addEventListener("click", () => {
  const pinned = !floatingBuildMenu.classList.contains("pinned");
  if (pinned) {
    const bounds = floatingBuildMenu.getBoundingClientRect();
    unpinnedMenuPosition = { left: bounds.left, top: bounds.top };
    floatingBuildMenu.classList.add("pinned");
    floatingBuildMenu.style.left = "";
    floatingBuildMenu.style.top = "";
    floatingBuildMenu.style.right = "";
    pinBuildMenu.textContent = "Unpin";
    pinBuildMenu.title = "Unpin menu";
  } else {
    floatingBuildMenu.classList.remove("pinned");
    const left = unpinnedMenuPosition?.left ??
      document.documentElement.clientWidth - floatingBuildMenu.offsetWidth - 16;
    const top = unpinnedMenuPosition?.top ?? 64;
    positionFloatingMenu(left, top);
    unpinnedMenuPosition = null;
    pinBuildMenu.textContent = "Pin right";
    pinBuildMenu.title = "Pin menu to the right edge";
  }
  pinBuildMenu.setAttribute("aria-pressed", String(pinned));
});

function resizeFloatingMenu(edge, start, deltaX, deltaY, pinned) {
  const viewportWidth = document.documentElement.clientWidth;
  const minWidth = Math.min(240, viewportWidth - 16);
  const maxWidth = Math.max(minWidth, viewportWidth - 16);
  let width = start.width;
  let left = start.left;
  let top = start.top;

  if (edge === "e") {
    const availableWidth = pinned
      ? viewportWidth - 8
      : viewportWidth - start.left - 8;
    width = THREE.MathUtils.clamp(
      start.width + deltaX,
      minWidth,
      Math.max(minWidth, availableWidth)
    );
  } else if (edge === "w") {
    width = THREE.MathUtils.clamp(start.width - deltaX, minWidth, maxWidth);
    if (!pinned) {
      left = THREE.MathUtils.clamp(
        start.right - width,
        8,
        Math.max(8, viewportWidth - width - 8)
      );
      width = start.right - left;
    }
  }

  const cssMaxHeight = parseFloat(getComputedStyle(floatingBuildMenu).maxHeight);
  const maxHeight = Math.min(
    Number.isFinite(cssMaxHeight) ? cssMaxHeight : window.innerHeight - 80,
    window.innerHeight - 8
  );
  let height = start.height;
  if (edge === "n") {
    const availableHeight = Math.min(maxHeight, start.bottom - 8);
    const minHeight = Math.min(160, availableHeight);
    height = THREE.MathUtils.clamp(
      start.height - deltaY,
      minHeight,
      Math.max(minHeight, availableHeight)
    );
    top = start.bottom - height;
  } else if (edge === "s") {
    const availableHeight = Math.min(maxHeight, window.innerHeight - start.top - 8);
    const minHeight = Math.min(160, availableHeight);
    height = THREE.MathUtils.clamp(
      start.height + deltaY,
      minHeight,
      Math.max(minHeight, availableHeight)
    );
  }

  floatingBuildMenu.style.width = `${width}px`;
  floatingBuildMenu.style.height = `${height}px`;
  floatingBuildMenu.style.top = `${top}px`;
  if (!pinned) {
    floatingBuildMenu.style.left = `${left}px`;
    floatingBuildMenu.style.right = "auto";
  }
}

for (const handle of document.querySelectorAll(".floating-menu-resize")) {
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;

    const bounds = floatingBuildMenu.getBoundingClientRect();
    floatingMenuResize = {
      edge: event.currentTarget.dataset.edge,
      pointerId: event.pointerId,
      pinned: floatingBuildMenu.classList.contains("pinned"),
      start: {
        left: bounds.left,
        right: bounds.right,
        top: bounds.top,
        bottom: bounds.bottom,
        width: bounds.width,
        height: bounds.height
      }
    };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  handle.addEventListener("pointermove", event => {
    if (!floatingMenuResize || event.pointerId !== floatingMenuResize.pointerId) return;
    resizeFloatingMenu(
      floatingMenuResize.edge,
      floatingMenuResize.start,
      event.clientX - floatingMenuResize.start.left -
        (floatingMenuResize.edge === "e" ? floatingMenuResize.start.width : 0),
      event.clientY - floatingMenuResize.start.top -
        (floatingMenuResize.edge === "s" ? floatingMenuResize.start.height : 0),
      floatingMenuResize.pinned
    );
    event.preventDefault();
  });

  const finishResize = event => {
    if (!floatingMenuResize || event.pointerId !== floatingMenuResize.pointerId) return;
    floatingMenuResize = null;
    if (handle.hasPointerCapture(event.pointerId)) {
      handle.releasePointerCapture(event.pointerId);
    }
  };
  handle.addEventListener("pointerup", finishResize);
  handle.addEventListener("pointercancel", finishResize);
  handle.addEventListener("keydown", event => {
    const edge = event.currentTarget.dataset.edge;
    const distance = event.shiftKey ? 30 : 10;
    let deltaX = 0;
    let deltaY = 0;
    if (edge === "e" || edge === "w") {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      deltaX = event.key === "ArrowRight" ? distance : -distance;
    } else {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      deltaY = event.key === "ArrowDown" ? distance : -distance;
    }

    const bounds = floatingBuildMenu.getBoundingClientRect();
    resizeFloatingMenu(edge, bounds, deltaX, deltaY, floatingBuildMenu.classList.contains("pinned"));
    event.preventDefault();
  });
}

floatingMenuToggle.addEventListener("pointerdown", event => {
  if (event.button !== 0 || floatingBuildMenu.classList.contains("pinned")) return;

  const bounds = floatingBuildMenu.getBoundingClientRect();
  floatingMenuDrag = {
    offsetX: event.clientX - bounds.left,
    offsetY: event.clientY - bounds.top,
    startX: event.clientX,
    startY: event.clientY,
    moved: false,
    pointerId: event.pointerId
  };
  floatingMenuToggle.setPointerCapture(event.pointerId);
});

floatingMenuToggle.addEventListener("pointermove", event => {
  if (!floatingMenuDrag || event.pointerId !== floatingMenuDrag.pointerId) return;
  if (
    !floatingMenuDrag.moved &&
    Math.hypot(
      event.clientX - floatingMenuDrag.startX,
      event.clientY - floatingMenuDrag.startY
    ) < 4
  ) {
    return;
  }
  floatingMenuDrag.moved = true;
  floatingMenuToggle.classList.add("dragging");
  positionFloatingMenu(
    event.clientX - floatingMenuDrag.offsetX,
    event.clientY - floatingMenuDrag.offsetY
  );
  event.preventDefault();
});

function finishFloatingMenuDrag(event) {
  if (!floatingMenuDrag || event.pointerId !== floatingMenuDrag.pointerId) return;
  const moved = floatingMenuDrag.moved;
  floatingMenuDrag = null;
  floatingMenuToggle.classList.remove("dragging");
  if (floatingMenuToggle.hasPointerCapture(event.pointerId)) {
    floatingMenuToggle.releasePointerCapture(event.pointerId);
  }
  if (moved) {
    suppressMenuToggle = true;
    window.setTimeout(() => {
      suppressMenuToggle = false;
    }, 0);
  }
}

floatingMenuToggle.addEventListener("pointerup", finishFloatingMenuDrag);
floatingMenuToggle.addEventListener("pointercancel", finishFloatingMenuDrag);
floatingMenuToggle.addEventListener("keydown", event => {
  if (floatingBuildMenu.classList.contains("pinned")) return;

  const distance = event.shiftKey ? 30 : 10;
  const movement = {
    ArrowDown: [0, distance],
    ArrowLeft: [-distance, 0],
    ArrowRight: [distance, 0],
    ArrowUp: [0, -distance]
  }[event.key];
  if (!movement) return;

  const bounds = floatingBuildMenu.getBoundingClientRect();
  positionFloatingMenu(bounds.left + movement[0], bounds.top + movement[1]);
  event.preventDefault();
});

window.addEventListener("resize", () => {
  const narrowViewport = window.matchMedia("(max-width: 800px)").matches;
  if (!floatingMenuUserToggled) setFloatingMenuMinimized(narrowViewport);

  const bounds = floatingBuildMenu.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth;
  const maxWidth = Math.max(160, viewportWidth - 16);
  if (bounds.width > maxWidth) {
    floatingBuildMenu.style.width = `${maxWidth}px`;
  }

  const maxHeight = Math.max(52, window.innerHeight - (narrowViewport ? 120 : 136));
  if (bounds.height > maxHeight) {
    floatingBuildMenu.style.height = `${maxHeight}px`;
  }

  if (floatingBuildMenu.classList.contains("pinned")) {
    const height = Math.min(floatingBuildMenu.getBoundingClientRect().height, window.innerHeight - 16);
    floatingBuildMenu.style.top = `${THREE.MathUtils.clamp(
      bounds.top,
      8,
      Math.max(8, window.innerHeight - height - 8)
    )}px`;
    return;
  }
  positionFloatingMenu(bounds.left, bounds.top);
});

document.querySelector("#addRepeaterTick").onclick = () => {
  const item = build.get(editSelectionKey);
  if (locked || selectedCells.size !== 1 || item?.type !== "Repeater") return;

  const delay = Math.min(3, Math.max(1, Number(item.delay) || 1));
  saveUndoState();
  item.delay = delay === 3 ? 1 : delay + 1;
  commitCurrentStepEdits();
  redraw(cloneBuild(), getPreviousStepSnapshot());
  updateRepeaterTickControl(item);
  document.querySelector("#notice").textContent =
    `Repeater delay set to ${item.delay} ticks.`;
};

function addMesh(group, geometry, color, position) {
  const isNew = Boolean(group.userData.isNew);

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color,
      emissive: isNew ? color : 0x000000,
      emissiveIntensity: isNew ? 0.08 : 0
    })
  );

  mesh.position.set(...position);
  group.add(mesh);
  return mesh;
}

function addBlockOutline(group) {
  const outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(0.99, 0.99, 0.99)),
    new THREE.LineBasicMaterial({
      color: 0x25251f,
      transparent: true,
      opacity: 0.8
    })
  );

  outline.position.y = 0.5;
  group.add(outline);
  addNewHighlightOutline(group, 1.015, 1.015, 1.015, [0, 0.5, 0]);
}

let commandLabelTexture;
let bottomCommandLabelTexture;

function getCommandLabelTexture(upsideDown = false) {
  let texture = upsideDown ? bottomCommandLabelTexture : commandLabelTexture;
  if (!texture) {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff0c7";
    context.font = "bold 92px Arial";
    context.textAlign = "center";
    context.textBaseline = "middle";
    if (upsideDown) {
      context.translate(64, 64);
      context.rotate(Math.PI);
      context.fillText("C", 0, -2);
    } else {
      context.fillText("C", 64, 66);
    }
    texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    if (upsideDown) bottomCommandLabelTexture = texture;
    else commandLabelTexture = texture;
  }
  return texture;
}

function addCommandBlockLabels(group) {
  const faces = [
    { position: [0, 0.5, 0.494], rotation: [0, 0, 0] },
    { position: [0, 0.5, -0.494], rotation: [0, Math.PI, 0] },
    { position: [0.494, 0.5, 0], rotation: [0, Math.PI / 2, 0] },
    { position: [-0.494, 0.5, 0], rotation: [0, -Math.PI / 2, 0] },
    { position: [0, 1.004, 0], rotation: [-Math.PI / 2, 0, 0] },
    { position: [0, -0.004, 0], rotation: [Math.PI / 2, 0, 0], upsideDown: true }
  ];
  for (const face of faces) {
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.62),
      new THREE.MeshBasicMaterial({
        map: getCommandLabelTexture(face.upsideDown),
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    label.position.set(...face.position);
    label.rotation.set(...face.rotation);
    label.renderOrder = 1;
    group.add(label);
  }
}

function addNewHighlightOutline(group, width, height, depth, position) {
  if (!group.userData.isNew) return;

  const highlight = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(width, height, depth)),
    new THREE.LineBasicMaterial({
      color: 0xffc83d,
      transparent: true,
      opacity: 0.98,
      depthTest: true,
      toneMapped: false
    })
  );
  highlight.position.set(...position);
  highlight.renderOrder = 2;
  group.add(highlight);
}

function makePiston(item, group) {
  const sticky = item.type === "Sticky Piston";
  const orientation = getPistonOrientation(item);
  const facing = orientation.facing;
  const casing = new THREE.Group();
  casing.position.y = 0.5;
  casing.quaternion.copy(orientation.quaternion);

  // Main piston body.
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.96, 1, 0.96),
    new THREE.MeshStandardMaterial({
      color: 0x777a78,
      emissive: group.userData.isNew ? 0x777a78 : 0x000000,
      emissiveIntensity: group.userData.isNew ? 0.08 : 0
    })
  );
  body.position.set(0, 0, 0);
  casing.add(body);

  // Wooden strips on the sides of the piston body.
  const wood = new THREE.MeshStandardMaterial({ color: 0x9b7650 });
  const strips = [
    [0.43, 0, 0, 0.12, 0.98, 0.98],
    [-0.43, 0, 0, 0.12, 0.98, 0.98],
    [0, 0, 0.43, 0.72, 0.98, 0.12],
    [0, 0, -0.43, 0.72, 0.98, 0.12]
  ];

  for (const [x, y, z, sx, sy, sz] of strips) {
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(sx, sy, sz),
      wood
    );
    strip.position.set(x, y, z);
    casing.add(strip);
  }
  group.add(casing);

  // Piston head and extending rod face outward.
  const head = new THREE.Group();
  head.position.set(
    facing.x * 0.43,
    0.5 + facing.y * 0.38,
    facing.z * 0.43
  );
  head.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 0, 1),
    facing
  );

  addMesh(
    head,
    new THREE.BoxGeometry(0.22, 0.22, 0.20),
    0x9b7650,
    [0, 0, 0.02]
  );
  addMesh(
    head,
    new THREE.BoxGeometry(0.78, 0.78, 0.12),
    0x9b7650,
    [0, 0, 0.13]
  );
  const pistonFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.74, 0.74),
    new THREE.MeshBasicMaterial({
      color: sticky ? 0x55aa55 : 0x9b7650,
      side: THREE.DoubleSide
    })
  );
  pistonFace.position.z = 0.195;
  head.add(pistonFace);

  group.add(head);

  const arm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.09, 0.55, 8),
    new THREE.MeshStandardMaterial({
      color: 0xb8a67d,
      emissive: group.userData.isNew ? 0xb8a67d : 0x000000,
      emissiveIntensity: group.userData.isNew ? 0.08 : 0
    })
  );
  arm.position.set(
    facing.x * 0.20,
    0.5 + facing.y * 0.20,
    facing.z * 0.20
  );
  arm.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    facing
  );
  group.add(arm);
  addBlockOutline(group);
}

function makeCell(item, isNew) {
  const group = new THREE.Group();
  group.userData.isNew = isNew;
  const type = item.type;

  if (isPiston(type)) {
    makePiston(item, group);
    return group;
  }

  if (!isPart(type)) {
    const spec = BLOCKS[type] || { color: 0x85898b };

    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(0.98, 1, 0.98),
      new THREE.MeshBasicMaterial({ color: spec.color })
    );

    cube.position.y = 0.5;
    group.add(cube);
    addBlockOutline(group);
    if (type === "Command Block") addCommandBlockLabels(group);
    return group;
  }

  if (type === "Redstone Dust") {
    addMesh(
      group,
      new THREE.BoxGeometry(0.72, 0.035, 0.72),
      PARTS[type].color,
      [0, 0.035, 0]
    );
  } else if (type === "Pressure Plate") {
    addMesh(
      group,
      new THREE.BoxGeometry(0.88, 0.06, 0.88),
      PARTS[type].color,
      [0, 0.03, 0]
    );
    group.rotation.y = ((item.rotation || 0) % 4) * Math.PI / 2;
  } else if (type === "Button") {
    const { mount, rotated } = makeFaceMount(item, 0.46, 0.04);
    addMesh(
      rotated,
      new THREE.BoxGeometry(0.24, 0.12, 0.08),
      PARTS[type].color,
      [0, 0, 0]
    );
    group.add(mount);
  } else if (type === "Lever") {
    const { mount, rotated } = makeFaceMount(item, 0.47, 0.03);
    addMesh(
      rotated,
      new THREE.BoxGeometry(0.28, 0.28, 0.06),
      0x777a78,
      [0, 0, 0]
    );

    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.05, 0.30, 8),
      new THREE.MeshStandardMaterial({ color: 0x6b4d35 })
    );
    handle.position.set(0, 0.10, 0.17);
    handle.rotation.x = Math.PI / 4;
    rotated.add(handle);
    group.add(mount);
  } else if (type === "Repeater") {
    addMesh(
      group,
      new THREE.BoxGeometry(0.38, 0.07, 0.72),
      PARTS[type].color,
      [0, 0.06, 0]
    );

    // Repeater torches.
    addMesh(group, new THREE.BoxGeometry(0.09, 0.10, 0.09), 0xff3425, [0, 0.14, -0.22]);
    addMesh(group, new THREE.BoxGeometry(0.09, 0.10, 0.09), 0xff3425, [0, 0.14, 0.22]);

    // Delay markers sit beside the arrow, showing one to three ticks.
    const delay = THREE.MathUtils.clamp(item.delay || 1, 1, 3);
    for (let i = 0; i < delay; i++) {
      const position = [0.13, 0.20, 0.12 - i * 0.12];
      addMesh(
        group,
        new THREE.BoxGeometry(0.055, 0.035, 0.055),
        0xffb52e,
        position
      );

      const markerOutline = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(0.055, 0.035, 0.055)),
        new THREE.LineBasicMaterial({ color: 0x25251f })
      );
      markerOutline.position.set(...position);
      group.add(markerOutline);
    }

    // Forward arrow points along local -Z, matching an unrotated repeater facing north.
    const arrow = new THREE.Group();
    const arrowMaterial = new THREE.MeshStandardMaterial({
      color: 0x24211b,
      emissive: isNew ? 0x24211b : 0x000000,
      emissiveIntensity: isNew ? 0.08 : 0
    });

    const shaft = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.025, 0.20),
      arrowMaterial
    );
    shaft.position.set(0, 0.11, -0.015);
    arrow.add(shaft);

    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.16, 4),
      arrowMaterial
    );
    tip.rotation.x = -Math.PI / 2;
    tip.position.set(0, 0.11, -0.12);
    arrow.add(tip);

    group.add(arrow);

    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.42, 0.09, 0.76)),
      new THREE.LineBasicMaterial({ color: 0x25251f })
    );
    outline.position.y = 0.07;
    group.add(outline);
    addNewHighlightOutline(group, 0.44, 0.11, 0.78, [0, 0.07, 0]);
    applyFlatPartRotation(group, item);
  } else if (type === "Comparator") {
    const shape = new THREE.Shape();
    shape.moveTo(-0.36, -0.22);
    shape.lineTo(0.36, -0.22);
    shape.lineTo(0, 0.30);
    shape.closePath();

    const base = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshStandardMaterial({
        color: PARTS[type].color,
        emissive: isNew ? PARTS[type].color : 0x000000,
        emissiveIntensity: isNew ? 0.08 : 0
      })
    );
    base.rotation.x = -Math.PI / 2;
    base.position.y = 0.04;
    group.add(base);

    addMesh(group, new THREE.BoxGeometry(0.09, 0.07, 0.09), 0xff3425, [0, 0.12, 0.19]);
    addMesh(group, new THREE.BoxGeometry(0.09, 0.07, 0.09), 0xff3425, [-0.18, 0.12, -0.12]);
    addMesh(group, new THREE.BoxGeometry(0.09, 0.07, 0.09), 0xff3425, [0.18, 0.12, -0.12]);

    // Arrow identifies the comparator's facing direction (north at rotation zero).
    const arrowMaterial = new THREE.MeshStandardMaterial({
      color: 0x24211b,
      emissive: isNew ? 0x24211b : 0x000000,
      emissiveIntensity: isNew ? 0.08 : 0
    });

    const shaft = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.025, 0.20),
      arrowMaterial
    );
    shaft.position.set(0, 0.11, -0.015);
    group.add(shaft);

    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.16, 4),
      arrowMaterial
    );
    tip.rotation.x = -Math.PI / 2;
    tip.position.set(0, 0.11, -0.12);
    group.add(tip);

    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.76, 0.09, 0.42)),
      new THREE.LineBasicMaterial({ color: 0x25251f })
    );
    outline.position.y = 0.07;
    group.add(outline);
    addNewHighlightOutline(group, 0.78, 0.11, 0.44, [0, 0.07, 0]);
    applyFlatPartRotation(group, item);
  } else if (type === "Redstone Torch") {
    const facing = item.facing || { x: 0, y: 1, z: 0 };
    const torch = new THREE.Group();
    const wallMounted = facing.x !== 0 || facing.z !== 0;

    addMesh(torch, new THREE.BoxGeometry(0.10, 0.42, 0.10), 0x6b4d35, [0, 0.22, 0]);
    addMesh(torch, new THREE.BoxGeometry(0.18, 0.14, 0.18), PARTS[type].color, [0, 0.48, 0]);

    if (wallMounted) {
      torch.position.set(-facing.x * 0.45, 0.22, -facing.z * 0.45);
    }

    if (facing.x === 1) torch.rotation.z = -0.45;
    else if (facing.x === -1) torch.rotation.z = 0.45;
    else if (facing.z === 1) torch.rotation.x = 0.45;
    else if (facing.z === -1) torch.rotation.x = -0.45;

    group.add(torch);
  }

  if (
    isNew &&
    ["Redstone Dust", "Pressure Plate", "Button", "Lever", "Redstone Torch"].includes(type)
  ) {
    group.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(group);
    const size = bounds.getSize(new THREE.Vector3()).addScalar(0.025);
    const center = bounds.getCenter(new THREE.Vector3());
    addNewHighlightOutline(group, size.x, size.y, size.z, [
      center.x,
      center.y,
      center.z
    ]);
  }

  return group;
}

function updateMaterials() {
  const counts = {};
  const previousStep = mapFromSnapshot(getPreviousStepSnapshot());
  for (const [pos, item] of build) {
    const previousItem = previousStep.get(pos);
    if (previousItem && previousItem.type === item.type) continue;
    counts[item.type] = (counts[item.type] || 0) + 1;
  }

  renderMaterialList(
    document.querySelector("#materials"),
    counts,
    "No new blocks this step"
  );
  renderMaterialList(
    document.querySelector("#previewMaterialsList"),
    counts,
    "No new blocks this step"
  );
  updateOverallMaterials();
}

function renderMaterialList(container, counts, emptyMessage = "No blocks yet") {
  const entries = Object.entries(counts).sort((a, b) =>
    a[0].localeCompare(b[0])
  );
  container.textContent = "";

  if (!entries.length) {
    container.textContent = emptyMessage;
    return;
  }

  for (const [name, count] of entries) {
    const entry = document.createElement("div");
    entry.className = "material-item";

    const swatch = document.createElement("span");
    swatch.className = "material-swatch";
    swatch.style.backgroundColor = colorForType(name);
    swatch.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.textContent = `${name}: ${count}`;
    entry.append(swatch, label);
    container.appendChild(entry);
  }
}

function colorForType(name) {
  const spec = BLOCKS[name] || PARTS[name];
  return `#${(spec?.color ?? 0x888888).toString(16).padStart(6, "0")}`;
}

function updateOverallMaterials() {
  const finalStep = steps[steps.length - 1] || {};
  const source = !locked && stepIndex === steps.length - 1
    ? build
    : mapFromSnapshot(finalStep);
  const counts = {};

  for (const item of source.values()) {
    counts[item.type] = (counts[item.type] || 0) + 1;
  }
  renderMaterialList(document.querySelector("#overallMaterials"), counts);
}

function updateBlockKey() {
  const container = document.querySelector("#blockKey");
  if (!container) return;

  container.textContent = "";
  const names = new Set([...Object.keys(BLOCKS), ...Object.keys(PARTS)]);
  for (const snapshot of steps) {
    for (const item of Object.values(snapshot || {})) {
      const name = typeof item === "string" ? item : item?.type;
      if (name) names.add(name);
    }
  }
  for (const item of build.values()) names.add(item.type);

  for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
    const entry = document.createElement("div");
    entry.className = "block-key-item";

    const swatch = document.createElement("span");
    swatch.className = "material-swatch";
    swatch.style.backgroundColor = colorForType(name);
    swatch.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.textContent = name;
    entry.append(swatch, label);
    container.appendChild(entry);
  }
}

function disposeGroup(group) {
  group.traverse(obj => {
    if (!obj.isMesh && !obj.isLineSegments) return;

    obj.geometry?.dispose();

    if (Array.isArray(obj.material)) {
      obj.material.forEach(material => material.dispose());
    } else {
      obj.material?.dispose();
    }
  });
}

function updateSelectionVisuals() {
  for (const [pos, group] of rendered) {
    const outline = group.userData.selectionOutline;

    if (selectedCells.has(pos) && !outline) {
      const selectionOutline = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(1.04, 1.04, 1.04)),
        new THREE.LineBasicMaterial({
          color: 0xff3030,
          transparent: true,
          opacity: 0.95
        })
      );
      selectionOutline.position.y = 0.5;
      group.add(selectionOutline);
      group.userData.selectionOutline = selectionOutline;
    } else if (!selectedCells.has(pos) && outline) {
      group.remove(outline);
      disposeGroup(outline);
      delete group.userData.selectionOutline;
    }
  }
  updateMoveGizmo();
  updateRotationControls();
}

function updateMoveGizmo() {
  for (const child of [...moveGizmo.children]) {
    moveGizmo.remove(child);
    disposeGroup(child);
  }

  if (locked || !selectedCells.size) {
    moveGizmo.visible = false;
    return;
  }

  const coordinates = [...selectedCells].map(pos =>
    pos.split(",").map(Number)
  );
  const bounds = {
    min: [0, 1, 2].map(axis =>
      Math.min(...coordinates.map(position => position[axis]))
    ),
    max: [0, 1, 2].map(axis =>
      Math.max(...coordinates.map(position => position[axis]))
    )
  };
  moveGizmo.position.set(
    (bounds.min[0] + bounds.max[0] + 1) / 2,
    (bounds.min[1] + bounds.max[1] + 1) / 2,
    (bounds.min[2] + bounds.max[2] + 1) / 2
  );
  moveGizmo.visible = true;

  const up = new THREE.Vector3(0, 1, 0);
  for (const axis of MOVE_AXES) {
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 0.68, 8),
      new THREE.MeshBasicMaterial({
        color: axis.color,
        depthTest: false,
        depthWrite: false,
        toneMapped: false
      })
    );
    shaft.position.copy(axis.direction).multiplyScalar(0.48);
    shaft.quaternion.setFromUnitVectors(up, axis.direction);
    shaft.userData.moveAxis = axis.key;
    shaft.renderOrder = 10;
    moveGizmo.add(shaft);

    const handle = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.24, 8),
      new THREE.MeshBasicMaterial({
        color: axis.color,
        depthTest: false,
        depthWrite: false,
        toneMapped: false
      })
    );
    handle.position.copy(axis.direction).multiplyScalar(0.92);
    handle.quaternion.setFromUnitVectors(up, axis.direction);
    handle.userData.moveAxis = axis.key;
    handle.renderOrder = 10;
    moveGizmo.add(handle);
  }
}

function makeFaceMount(item, sideOffset, topOffset) {
  const facing = item.facing || { x: 0, y: 1, z: 0 };
  const mount = new THREE.Group();
  const sideMounted = facing.y === 0;
  const verticalOffset = facing.y < 0 ? 1 - topOffset : topOffset;

  mount.position.set(
    sideMounted ? -facing.x * sideOffset : 0,
    sideMounted ? 0.55 : verticalOffset,
    sideMounted ? -facing.z * sideOffset : 0
  );
  mount.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(facing.x, facing.y, facing.z)
  );

  const rotated = new THREE.Group();
  rotated.rotation.z = ((item.rotation || 0) % 4) * Math.PI / 2;
  mount.add(rotated);

  return { mount, rotated };
}

function applyFlatPartRotation(group, item) {
  const rotationPivot = new THREE.Group();
  rotationPivot.position.y = 0.5;

  for (const child of [...group.children]) {
    group.remove(child);
    child.position.y -= 0.5;
    rotationPivot.add(child);
  }

  const rotationY = item.rotationY === undefined
    ? item.rotation || 0
    : item.rotationY;
  rotationPivot.rotation.order = "YXZ";
  rotationPivot.rotation.set(
    ((item.rotationX || 0) % 4) * Math.PI / 2,
    (rotationY % 4) * Math.PI / 2,
    0
  );
  group.add(rotationPivot);
}

function redraw(target, previous = {}) {
  for (const group of rendered.values()) {
    scene.remove(group);
    disposeGroup(group);
  }
  rendered.clear();

  for (const child of [...dustTrails.children]) {
    dustTrails.remove(child);
    disposeGroup(child);
  }

  const targetMap = mapFromSnapshot(target);
  const previousMap = mapFromSnapshot(previous);

  for (const [pos, item] of targetMap) {
    const [x, y, z] = pos.split(",").map(Number);
    const oldItem = previousMap.get(pos);
    const isNew = !oldItem || oldItem.type !== item.type;
    const group = makeCell(item, isNew);

    group.position.set(x + 0.5, y, z + 0.5);
    group.traverse(obj => {
      if (obj.isMesh || obj.isLineSegments) {
        obj.userData.cellKey = pos;
      }
    });

    scene.add(group);
    rendered.set(pos, group);
  }

  const addDustSegment = (width, height, depth, x, y, z) => {
    const segment = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, depth),
      new THREE.MeshStandardMaterial({ color: PARTS["Redstone Dust"].color })
    );
    segment.position.set(x, y, z);
    dustTrails.add(segment);
  };

  // Draw each horizontal dust connection once, including one-block climbs.
  for (const [pos, item] of targetMap) {
    if (item.type !== "Redstone Dust") continue;

    const [x, y, z] = pos.split(",").map(Number);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (const dy of [-1, 0, 1]) {
        const neighbor = [x + dx, y + dy, z + dz];
        const neighborKey = key(...neighbor);
        const other = targetMap.get(neighborKey);
        if (!other || other.type !== "Redstone Dust" || neighborKey < pos) continue;

        const horizontalX = dx !== 0;
        if (dy === 0) {
          addDustSegment(
            horizontalX ? 1 : 0.12,
            0.04,
            horizontalX ? 0.12 : 1,
            x + 0.5 + dx / 2,
            y + 0.04,
            z + 0.5 + dz / 2
          );
          continue;
        }

        const lower = dy > 0 ? [x, y, z] : neighbor;
        const upper = dy > 0 ? neighbor : [x, y, z];
        const axisIndex = horizontalX ? 0 : 2;
        const direction = upper[axisIndex] - lower[axisIndex];
        const boundary = direction > 0
          ? lower[axisIndex] + 1
          : lower[axisIndex];
        const lowerY = lower[1] + 0.0525;
        const upperY = upper[1] + 0.0525;
        const lowerX = horizontalX ? boundary - direction * 0.25 : lower[0] + 0.5;
        const lowerZ = horizontalX ? lower[2] + 0.5 : boundary - direction * 0.25;
        const upperX = horizontalX ? boundary + direction * 0.25 : upper[0] + 0.5;
        const upperZ = horizontalX ? upper[2] + 0.5 : boundary + direction * 0.25;
        const wallX = horizontalX ? boundary - direction * 0.02 : upper[0] + 0.5;
        const wallZ = horizontalX ? upper[2] + 0.5 : boundary - direction * 0.02;

        addDustSegment(
          horizontalX ? 0.5 : 0.12,
          0.04,
          horizontalX ? 0.12 : 0.5,
          lowerX,
          lowerY,
          lowerZ
        );
        addDustSegment(
          horizontalX ? 0.04 : 0.12,
          1,
          horizontalX ? 0.12 : 0.04,
          wallX,
          lowerY + 0.5,
          wallZ
        );
        addDustSegment(
          horizontalX ? 0.5 : 0.12,
          0.04,
          horizontalX ? 0.12 : 0.5,
          upperX,
          upperY,
          upperZ
        );
      }
    }
  }

  build = targetMap;
  if (selectedCommandKey && build.get(selectedCommandKey)?.type !== "Command Block") {
    selectedCommandKey = "";
  }
  for (const pos of selectedCells) {
    if (!build.has(pos)) selectedCells.delete(pos);
  }
  editSelectionKey = [...selectedCells].pop() || "";
  updateSelectionVisuals();
  updateRepeaterTickControl();
  updateMaterials();
  updateBlockKey();
  updateCommandBubble();
  updateCommandEditor();
  updateStepNote();
}

function updateStepLabel() {
  const hasVisibleDraft = pendingStepDraft && !initialStepDraft;
  const displayedIndex = stepIndex + 1 + (hasVisibleDraft ? 1 : 0);
  const displayedTotal = steps.length + (hasVisibleDraft ? 1 : 0);
  document.querySelector("#stepLabel").textContent =
    `Step ${displayedIndex} of ${displayedTotal}`;
  document.querySelector("#saveStep").textContent =
    pendingStepDraft ? "Save current step" : "Create next step";
  updateStepNote();
}

function getPreviousStepSnapshot(index = stepIndex) {
  if (pendingStepDraft && index === stepIndex && (draftStepDirty || initialStepDraft)) {
    return steps[index] || {};
  }
  return index > 0 ? steps[index - 1] : {};
}

function stopPlayback() {
  if (playbackTimer !== null) {
    clearTimeout(playbackTimer);
    playbackTimer = null;
  }

  document.querySelector("#playSteps").textContent = "Play steps";
}

function schedulePlaybackStep() {
  playbackTimer = setTimeout(() => {
    playbackTimer = null;
    if (stepIndex >= steps.length - 1) {
      stopPlayback();
      return;
    }

    moveToStep(stepIndex + 1, false);
    schedulePlaybackStep();
  }, 900 / playbackSpeed);
}

function playSteps() {
  if (playbackTimer !== null) {
    stopPlayback();
    return;
  }

  if (steps.length < 2) return;

  if (stepIndex >= steps.length - 1) moveToStep(0);
  document.querySelector("#playSteps").textContent = "Pause";
  schedulePlaybackStep();
}

function playStepsAgain() {
  stopPlayback();
  moveToStep(0);
  if (steps.length < 2) return;

  document.querySelector("#playSteps").textContent = "Pause";
  schedulePlaybackStep();
}

function moveToStep(nextIndex, stopCurrentPlayback = true) {
  if (nextIndex < 0 || nextIndex >= steps.length) return;
  if (
    stopCurrentPlayback &&
    pendingStepDraft &&
    draftStepDirty &&
    !window.confirm("Discard unsaved changes to this step?")
  ) {
    return;
  }

  if (stopCurrentPlayback) stopPlayback();
  stepIndex = nextIndex;
  pendingStepDraft = false;
  draftStepDirty = false;
  draftStepNote = "";
  initialStepDraft = false;
  undoHistory = [];
  closeCommandBubble();
  selectedCommandKey = "";
  setSelectedCells([]);
  redraw(steps[stepIndex], getPreviousStepSnapshot());
  updateStepLabel();
}

function setPointer(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
}

function getMeshes() {
  const meshes = [];
  for (const group of rendered.values()) {
    group.traverse(obj => {
      if (obj.isMesh) meshes.push(obj);
    });
  }
  return meshes;
}

function startSelectionMove(event) {
  if (locked || event.button !== 0 || !selectedCells.size) return;

  setPointer(event);
  scene.updateMatrixWorld(true);
  const hit = raycaster.intersectObject(moveGizmo, true)
    .find(intersection => intersection.object.userData.moveAxis);
  if (!hit) return;

  const axis = MOVE_AXES.find(item =>
    item.key === hit.object.userData.moveAxis
  );
  const viewerRect = renderer.domElement.getBoundingClientRect();
  const start = moveGizmo.position.clone().project(camera);
  const end = moveGizmo.position.clone().add(axis.direction).project(camera);
  const screenAxis = {
    x: (end.x - start.x) * viewerRect.width / 2,
    y: -(end.y - start.y) * viewerRect.height / 2
  };
  const lengthSquared = screenAxis.x ** 2 + screenAxis.y ** 2;
  if (lengthSquared < 25) return;

  moveDrag = {
    axis,
    delta: 0,
    lengthSquared,
    originalGizmoPosition: moveGizmo.position.clone(),
    originalGroups: new Map(
      [...selectedCells].map(pos => [
        pos,
        rendered.get(pos).position.clone()
      ])
    ),
    positions: [...selectedCells],
    pointerId: event.pointerId,
    screenAxis,
    startX: event.clientX,
    startY: event.clientY
  };
  suppressCanvasClickUntil = Date.now() + 500;
  controls.enabled = false;
  renderer.domElement.setPointerCapture(event.pointerId);
  event.preventDefault();
}

function updateSelectionMove(event) {
  if (!moveDrag || event.pointerId !== moveDrag.pointerId) return;

  const deltaX = event.clientX - moveDrag.startX;
  const deltaY = event.clientY - moveDrag.startY;
  const projectedDistance =
    deltaX * moveDrag.screenAxis.x + deltaY * moveDrag.screenAxis.y;
  moveDrag.delta = Math.round(projectedDistance / moveDrag.lengthSquared);

  const axisIndex = moveDrag.axis.key === "x"
    ? 0
    : moveDrag.axis.key === "y" ? 1 : 2;
  for (const [pos, originalPosition] of moveDrag.originalGroups) {
    const group = rendered.get(pos);
    if (!group) continue;
    group.position.copy(originalPosition);
    group.position.setComponent(
      axisIndex,
      originalPosition.getComponent(axisIndex) + moveDrag.delta
    );
  }
  moveGizmo.position.copy(moveDrag.originalGizmoPosition);
  moveGizmo.position.setComponent(
    axisIndex,
    moveDrag.originalGizmoPosition.getComponent(axisIndex) + moveDrag.delta
  );
  event.preventDefault();
}

function finishSelectionMove(event, commit = true) {
  if (!moveDrag || (event && event.pointerId !== moveDrag.pointerId)) return;

  const drag = moveDrag;
  moveDrag = null;
  controls.enabled = true;
  suppressCanvasClickUntil = Date.now() + 500;
  if (renderer.domElement.hasPointerCapture(drag.pointerId)) {
    renderer.domElement.releasePointerCapture(drag.pointerId);
  }

  if (!commit || !drag.delta) {
    if (drag.delta) redraw(cloneBuild(), getPreviousStepSnapshot());
    return;
  }

  const axisIndex = drag.axis.key === "x" ? 0 : drag.axis.key === "y" ? 1 : 2;
  const destinations = drag.positions.map(pos => {
    const coordinates = pos.split(",").map(Number);
    coordinates[axisIndex] += drag.delta;
    return key(...coordinates);
  });
  const moving = new Set(drag.positions);
  if (destinations.some(pos => build.has(pos) && !moving.has(pos))) {
    redraw(cloneBuild(), getPreviousStepSnapshot());
    document.querySelector("#notice").textContent =
      "The selection cannot move into occupied block spaces.";
    return;
  }

  saveUndoState();
  const movedItems = drag.positions.map((pos, index) => [
    pos,
    destinations[index],
    { ...build.get(pos) }
  ]);
  for (const [from] of movedItems) build.delete(from);
  for (const [, to, item] of movedItems) build.set(to, item);
  commitCurrentStepEdits();

  if (selectedCommandKey) {
    const movedCommand = movedItems.find(([from]) => from === selectedCommandKey);
    if (movedCommand) selectedCommandKey = movedCommand[1];
  }
  if (commandBubbleKey) {
    const movedBubbleCommand = movedItems.find(([from]) => from === commandBubbleKey);
    if (movedBubbleCommand) commandBubbleKey = movedBubbleCommand[1];
  }
  selectedCells.clear();
  for (const pos of destinations) selectedCells.add(pos);
  redraw(cloneBuild(), getPreviousStepSnapshot());
  document.querySelector("#notice").textContent =
    `Moved ${destinations.length} selected block${destinations.length === 1 ? "" : "s"}.`;
}

renderer.domElement.addEventListener("pointerdown", startSelectionMove, true);
renderer.domElement.addEventListener("pointermove", updateSelectionMove);
renderer.domElement.addEventListener("pointerup", finishSelectionMove);
renderer.domElement.addEventListener("pointercancel", event =>
  finishSelectionMove(event, false)
);

function placeAt(x, y, z, extra = {}, recordUndo = true) {
  const pos = key(x, y, z);
  if (build.has(pos) || !selected) return false;

  if (isPart(selected)) {
    const facing = extra.facing;

    if (facing && facing.y === 0) {
      const support = build.get(key(x - facing.x, y, z - facing.z));
      if (!support || isPart(support.type)) return false;
    } else if (facing && facing.y < 0) {
      const support = build.get(key(x, y + 1, z));
      if (!support || isPart(support.type)) return false;
    } else if (y > 0) {
      const support = build.get(key(x, y - 1, z));
      if (!support || isPart(support.type)) return false;
    }
  }

  if (recordUndo) saveUndoState();

  const settings = currentSettings();
  build.set(pos, {
    type: selected,
    rotation: settings.rotation,
    ...(selected === "Repeater" ? { delay: 1 } : {}),
    ...(isPiston(selected) ? { pistonFacing: "north" } : {}),
    ...extra
  });
  commitCurrentStepEdits();
  if (selected === "Command Block") {
    closeCommandBubble();
    selectedCommandKey = pos;
  }
  setSelectedCells([pos]);

  redraw(cloneBuild(), getPreviousStepSnapshot());
  return true;
}

function getPlacementTarget(event) {
  setPointer(event);
  const hits = raycaster.intersectObjects(getMeshes());

  if (hits.length) {
    const hit = hits[0];
    const cell = hit.object.userData.cellKey;
    if (!cell || !hit.face) return null;
    const [x, y, z] = cell.split(",").map(Number);
    const normal = hit.face.normal
      .clone()
      .transformDirection(hit.object.matrixWorld);

    const nx = Math.round(normal.x);
    const ny = Math.round(normal.y);
    const nz = Math.round(normal.z);

    if (isFaceMountedPart(selected)) {
      if (ny > 0) {
        return { x, y: y + 1, z, extra: { facing: { x: 0, y: 1, z: 0 } } };
      }

      if (Math.abs(nx) + Math.abs(nz) === 1) {
        return {
          x: x + nx,
          y,
          z: z + nz,
          extra: { facing: { x: nx, y: 0, z: nz } }
        };
      }

      if (ny < 0) {
        return { x, y: y - 1, z, extra: { facing: { x: 0, y: -1, z: 0 } } };
      }

      return null;
    }

    if (isPart(selected)) {
      if (ny < 0.7 || isPart(build.get(cell)?.type)) return null;
      return { x, y: y + 1, z, extra: {} };
    }

    return { x: x + nx, y: y + ny, z: z + nz, extra: {} };
  }

  const floorHit = raycaster.intersectObject(ground)[0];
  if (floorHit) {
    return {
      x: Math.floor(floorHit.point.x),
      y: 0,
      z: Math.floor(floorHit.point.z),
      extra: isFaceMountedPart(selected)
        ? { facing: { x: 0, y: 1, z: 0 } }
        : {}
    };
  }
  return null;
}

const PLACE_DRAG_INTERVAL_MS = 80;

function paintAtPointer(event, force = false) {
  const now = performance.now();
  if (!force && now - placeDrag.lastPaintTime < PLACE_DRAG_INTERVAL_MS) return;

  const target = getPlacementTarget(event);
  if (!target) return;

  let nextCoordinates = [target.x, target.y, target.z];
  if (!placeDrag.anchorCoordinates) {
    placeDrag.anchorCoordinates = nextCoordinates;
  } else if (placeDrag.axis === null) {
    const [dx, dy, dz] = nextCoordinates.map(
      (value, axis) => value - placeDrag.anchorCoordinates[axis]
    );
    if (Math.max(Math.abs(dx), Math.abs(dz)) > 0) {
      placeDrag.axis = Math.abs(dx) >= Math.abs(dz) ? 0 : 2;
    } else if (Math.abs(dy) >= 2) {
      placeDrag.axis = 1;
    } else {
      placeDrag.lastPaintTime = now;
      return;
    }
  }

  if (placeDrag.axis !== null) {
    const constrainedCoordinates = [...placeDrag.anchorCoordinates];
    constrainedCoordinates[placeDrag.axis] = nextCoordinates[placeDrag.axis];
    nextCoordinates = constrainedCoordinates;
  }

  const previous = placeDrag.lastCoordinates;
  const distance = previous
    ? Math.max(...previous.map((value, index) =>
      Math.abs(nextCoordinates[index] - value)
    ))
    : 0;
  const count = Math.max(1, distance);

  for (let index = 0; index <= count; index++) {
    if (!previous && index > 0) break;
    if (previous && index === 0) continue;

    const ratio = previous ? index / count : 0;
    const coordinates = previous
      ? nextCoordinates.map((value, axis) =>
        Math.round(previous[axis] + (value - previous[axis]) * ratio)
      )
      : nextCoordinates;
    const pos = key(...coordinates);
    if (pos === placeDrag.lastPosition) continue;

    const didPlace = placeAt(
      coordinates[0],
      coordinates[1],
      coordinates[2],
      target.extra,
      placeDrag.undoSaved === false
    );
    if (didPlace) placeDrag.undoSaved = true;
    placeDrag.lastPosition = pos;
  }
  placeDrag.lastCoordinates = nextCoordinates;
  placeDrag.lastPaintTime = now;
}

function startPlaceDrag(event) {
  if (
    locked ||
    event.button !== 0 ||
    event.shiftKey ||
    !selected ||
    selectionMode ||
    moveDrag
  ) {
    return;
  }

  const target = getPlacementTarget(event);
  if (!target) return;

  placeDrag = {
    anchorCoordinates: null,
    axis: null,
    lastCoordinates: null,
    lastPosition: "",
    lastPaintTime: 0,
    pointerId: event.pointerId,
    undoSaved: false
  };
  controls.enabled = false;
  suppressCanvasClickUntil = Date.now() + 1000;
  renderer.domElement.setPointerCapture(event.pointerId);
  paintAtPointer(event, true);
  event.preventDefault();
  event.stopImmediatePropagation();
}

function updatePlaceDrag(event) {
  if (!placeDrag || event.pointerId !== placeDrag.pointerId || !(event.buttons & 1)) return;
  paintAtPointer(event);
  event.preventDefault();
  event.stopPropagation();
}

function finishPlaceDrag(event) {
  if (!placeDrag || event.pointerId !== placeDrag.pointerId) return;
  if (event.type === "pointerup") paintAtPointer(event, true);
  const pointerId = placeDrag.pointerId;
  placeDrag = null;
  controls.enabled = true;
  suppressCanvasClickUntil = Date.now() + 500;
  if (renderer.domElement.hasPointerCapture(pointerId)) {
    renderer.domElement.releasePointerCapture(pointerId);
  }
}

renderer.domElement.addEventListener("pointerdown", startPlaceDrag, true);
renderer.domElement.addEventListener("pointermove", updatePlaceDrag);
renderer.domElement.addEventListener("pointerup", finishPlaceDrag);
renderer.domElement.addEventListener("pointercancel", finishPlaceDrag);

renderer.domElement.addEventListener("click", event => {
  if (event.button !== 0 || Date.now() < suppressCanvasClickUntil) return;

  setPointer(event);
  const hits = raycaster.intersectObjects(getMeshes());
  const cell = hits[0]?.object.userData.cellKey;
  const item = build.get(cell);

  if (locked) {
    if (item?.type === "Command Block") selectCommandBlock(cell);
    return;
  }

  if (hits.length && event.shiftKey) {
    if (item?.type === "Command Block") {
      selectCommandBlock(cell, true);
    } else {
      const next = new Set(selectedCells);
      if (next.has(cell)) next.delete(cell);
      else next.add(cell);
      setSelectedCells([...next]);
    }
    document.querySelector("#notice").textContent =
      `${selectedCells.size} block${selectedCells.size === 1 ? "" : "s"} selected.`;
    return;
  }

  if (item?.type === "Command Block" && (!selected || selectionMode)) {
    selectCommandBlock(cell);
    selectionMode = false;
    return;
  }

  if (hits.length && (!selected || selectionMode)) {
    closeCommandBubble();
    selectedCommandKey = "";
    setSelectedCells([cell]);
    partRotation = item?.rotation || 0;
    selectionMode = false;
    document.querySelector("#notice").textContent =
      `Selected ${item?.type || "block"}. Drag a colored handle to move it.`;
    return;
  }

  if (!selected) return;
  const target = getPlacementTarget(event);
  if (target) placeAt(target.x, target.y, target.z, target.extra);
});

function deleteAtPointer(event, drag = null) {
  setPointer(event);
  const hit = raycaster.intersectObjects(getMeshes())[0];
  const pos = hit?.object.userData.cellKey;
  if (!pos || (drag && pos === drag.lastPosition)) return false;
  if (drag) drag.lastPosition = pos;
  if (!build.has(pos)) return false;

  if (!drag || !drag.undoSaved) {
    saveUndoState();
    if (drag) drag.undoSaved = true;
  }
  if (selectedCommandKey === pos) selectedCommandKey = "";
  if (commandBubbleKey === pos) closeCommandBubble();
  build.delete(pos);
  setSelectedCells([...selectedCells].filter(cell => cell !== pos));
  commitCurrentStepEdits();
  redraw(cloneBuild(), getPreviousStepSnapshot());
  return true;
}

function startDeleteDrag(event) {
  if (locked || event.button !== 2) return;

  setPointer(event);
  const firstHit = raycaster.intersectObjects(getMeshes())[0];
  if (!firstHit?.object.userData.cellKey) return;

  deleteDrag = {
    lastPosition: "",
    pointerId: event.pointerId,
    undoSaved: false
  };
  controls.enabled = false;
  suppressContextMenuUntil = Date.now() + 1500;
  renderer.domElement.setPointerCapture(event.pointerId);
  deleteAtPointer(event, deleteDrag);
  event.preventDefault();
  event.stopImmediatePropagation();
}

function updateDeleteDrag(event) {
  if (!deleteDrag || event.pointerId !== deleteDrag.pointerId || !(event.buttons & 2)) return;
  deleteAtPointer(event, deleteDrag);
  event.preventDefault();
  event.stopPropagation();
}

function finishDeleteDrag(event) {
  if (!deleteDrag || event.pointerId !== deleteDrag.pointerId) return;
  const pointerId = deleteDrag.pointerId;
  deleteDrag = null;
  controls.enabled = true;
  suppressContextMenuUntil = Date.now() + 500;
  if (renderer.domElement.hasPointerCapture(pointerId)) {
    renderer.domElement.releasePointerCapture(pointerId);
  }
}

renderer.domElement.addEventListener("pointerdown", startDeleteDrag, true);
renderer.domElement.addEventListener("pointermove", updateDeleteDrag);
renderer.domElement.addEventListener("pointerup", finishDeleteDrag);
renderer.domElement.addEventListener("pointercancel", finishDeleteDrag);

renderer.domElement.addEventListener("contextmenu", event => {
  event.preventDefault();
  if (locked || Date.now() < suppressContextMenuUntil) return;
  deleteAtPointer(event);
});

document.querySelector("#undo").onclick = () => {
  if (locked || !undoHistory.length) return;

  const previous = undoHistory.pop();
  for (const [index, snapshot] of previous.stepUpdates) {
    steps[index] = snapshot;
  }
  if (pendingStepDraft) updateDraftStepDirty();
  redraw(previous.build, getPreviousStepSnapshot());
  updateStepLabel();
  updateRepeaterTickControl(build.get(editSelectionKey));
};

document.querySelector("#fillFloor").onclick = () => {
  if (locked || !selected || isPart(selected)) return;

  const size = THREE.MathUtils.clamp(
    parseInt(document.querySelector("#floorSize").value, 10) || 1,
    1,
    40
  );
  const y = THREE.MathUtils.clamp(
    parseInt(document.querySelector("#floorY").value, 10) || 0,
    0,
    20
  );

  const start = -Math.floor(size / 2);
  const before = cloneBuild();
  let changed = false;

  for (let x = start; x < start + size; x++) {
    for (let z = start; z < start + size; z++) {
      const pos = key(x, y, z);
      if (!build.has(pos)) {
        build.set(pos, { type: selected });
        changed = true;
      }
    }
  }

  if (changed) {
    saveUndoState(before);
    commitCurrentStepEdits();
    redraw(cloneBuild(), getPreviousStepSnapshot());
  }
};

function saveCurrentStep() {
  if (locked) return;

  if (!pendingStepDraft) {
    pendingStepDraft = true;
    draftStepDirty = false;
    draftStepNote = "";
    updateStepLabel();
    document.querySelector("#notice").textContent =
      "Ready for a new step. Add blocks or a note, then save.";
    return;
  }

  updateDraftStepDirty();
  if (!initialStepDraft && !draftStepDirty) {
    document.querySelector("#notice").textContent =
      "There are no new changes to save as a step.";
    return;
  }

  if (initialStepDraft) {
    steps[0] = cloneBuild();
    stepNotes[0] = draftStepNote;
    initialStepDraft = false;
  } else {
    steps = steps.slice(0, stepIndex + 1);
    stepNotes = stepNotes.slice(0, stepIndex + 1);
    steps.push(cloneBuild());
    stepNotes.push(draftStepNote);
  }
  stepIndex = steps.length - 1;
  pendingStepDraft = false;
  draftStepDirty = false;
  draftStepNote = "";
  undoHistory = [];
  closeCommandBubble();
  selectedCommandKey = "";
  setSelectedCells([]);
  redraw(steps[stepIndex], getPreviousStepSnapshot());
  updateStepLabel();
  document.querySelector("#notice").textContent =
    `Saved step ${stepIndex + 1} of ${steps.length}.`;
}

document.querySelector("#saveStep").onclick = saveCurrentStep;

document.querySelector("#deleteStep").onclick = () => {
  if (locked) return;
  const discardingDraft = pendingStepDraft && !initialStepDraft;
  const confirmation = discardingDraft
    ? "Discard the unsaved next step?"
    : "Delete the current step and any unsaved changes?";
  if (!window.confirm(confirmation)) return;

  if (discardingDraft) {
    pendingStepDraft = false;
    draftStepDirty = false;
    draftStepNote = "";
    build = mapFromSnapshot(steps[stepIndex]);
    undoHistory = [];
    closeCommandBubble();
    selectedCommandKey = "";
    setSelectedCells([]);
    redraw(steps[stepIndex], getPreviousStepSnapshot());
    updateStepLabel();
    document.querySelector("#notice").textContent = "Discarded the unsaved step.";
    return;
  }

  if (steps.length === 1) {
    steps = [{}];
    stepNotes = [""];
    stepIndex = 0;
    build = new Map();
    initialStepDraft = true;
  } else {
    steps.splice(stepIndex, 1);
    stepNotes.splice(stepIndex, 1);
    stepIndex = Math.min(stepIndex, steps.length - 1);
    build = mapFromSnapshot(steps[stepIndex]);
    initialStepDraft = false;
    pendingStepDraft = false;
  }

  if (steps.length === 1 && initialStepDraft) pendingStepDraft = true;
  draftStepDirty = false;
  draftStepNote = "";
  undoHistory = [];
  closeCommandBubble();
  selectedCommandKey = "";
  setSelectedCells([]);
  redraw(steps[stepIndex], getPreviousStepSnapshot());
  updateStepLabel();
  document.querySelector("#notice").textContent =
    `Deleted a step. ${steps.length} step${steps.length === 1 ? "" : "s"} remain.`;
};

document.querySelector("#selectAllBlocks").onclick = () => {
  if (locked || !build.size) return;
  const alreadySelected = selectedCells.size === build.size;
  setSelectedCells(alreadySelected ? [] : [...build.keys()]);
  document.querySelector("#notice").textContent = alreadySelected
    ? "Selection cleared."
    : `Selected all ${build.size} blocks.`;
};

document.querySelector("#prev").onclick = () => moveToStep(stepIndex - 1);
document.querySelector("#next").onclick = () => moveToStep(stepIndex + 1);
document.querySelector("#playSteps").onclick = playSteps;
document.querySelector("#playAgain").onclick = playStepsAgain;
document.querySelector("#playSpeed").onchange = event => {
  playbackSpeed = Number(event.currentTarget.value);
  if (playbackTimer !== null) {
    clearTimeout(playbackTimer);
    schedulePlaybackStep();
  }
};
document.querySelector("#closeCommandBubble").onclick = closeCommandBubble;
document.querySelector("#controlsToggle").onclick = event => {
  const panel = document.querySelector("#controlsPanel");
  panel.hidden = !panel.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
};
document.querySelector("#stepNoteInput").addEventListener("input", event => {
  if (locked) return;
  if (pendingStepDraft) {
    draftStepNote = event.currentTarget.value;
    updateDraftStepDirty();
  } else {
    stepNotes[stepIndex] = event.currentTarget.value;
  }
  updateStepLabel();
  updateStepNote();
});

function updateViewerModeLayout() {
  if (locked) {
    viewStepControls.appendChild(buildStepsSection);
    viewModeControls.appendChild(viewsSection);
    viewModeControls.appendChild(viewerProjectTools);
    previewStepStatus.prepend(stepLabel);
  } else {
    floatingMenuHeader.insertBefore(stepLabel, floatingMenuTitlebar);
    floatingMenuContent.appendChild(viewsSection);
    floatingMenuContent.insertBefore(buildStepsSection, viewsSection);
    document.querySelector("aside").appendChild(viewerProjectTools);
  }
}

function updateViewerModeUI() {
  document.body.classList.toggle("preview-mode", locked);
  document.body.classList.toggle(
    "instruction-viewer",
    locked && (importMode === "view" || mobileViewerActive)
  );
  const previewMode = document.querySelector("#previewMode");
  previewMode.checked = locked;
  previewMode.disabled = mobileViewerActive;
  if (locked) setSelectedCells([]);
  updateCommandEditor();
  updateRepeaterTickControl();
  updateViewerModeLayout();

  document.querySelector("header .hint").textContent = locked
    ? "View-only guide · Use the step controls below · Drag to orbit · Scroll to zoom"
    : "Select a block, then left-drag to build; right-drag from a placed block to erase. Drag with no tool selected to pan; middle-drag to orbit.";
  document.querySelector("#notice").textContent = locked
    ? ""
    : "Select a block or redstone part, then left-click or drag to place.";
}

const mobileViewerQuery = window.matchMedia(
  "(max-width: 650px), (pointer: coarse) and (hover: none)"
);
const infoPanel = document.querySelector("#infoPanel");
const mobileInfoPanelToggle = document.querySelector("#mobileInfoPanelToggle");
const mobileInfoPanelState = document.querySelector("#mobileInfoPanelState");
const fullscreenToggle = document.querySelector("#fullscreenToggle");
const fullscreenStatus = document.querySelector("#fullscreenStatus");
let cssFullscreenFallback = false;

function setMobileInfoCollapsed(collapsed) {
  if (collapsed) {
    viewer.appendChild(mobileInfoPanelToggle);
    document.body.classList.add("mobile-info-collapsed");
  } else {
    document.body.classList.remove("mobile-info-collapsed");
    infoPanel.insertBefore(mobileInfoPanelToggle, infoPanel.firstChild);
  }

  mobileInfoPanelToggle.setAttribute("aria-expanded", String(!collapsed));
  mobileInfoPanelToggle.setAttribute(
    "aria-label",
    collapsed ? "Show guide information" : "Minimize guide information"
  );
  mobileInfoPanelState.textContent = collapsed ? "+" : "−";
  resize();
}

function updateMobileFullscreenUI() {
  const isFullscreen =
    document.fullscreenElement === document.documentElement || cssFullscreenFallback;
  document.body.classList.toggle("mobile-viewer-fullscreen", isFullscreen);
  document.documentElement.classList.toggle("mobile-viewer-fullscreen", isFullscreen);
  fullscreenToggle.textContent = isFullscreen ? "Exit full screen" : "Full screen";
  fullscreenToggle.setAttribute(
    "aria-label",
    isFullscreen ? "Exit fullscreen" : "Enter fullscreen"
  );
  resize();
}

fullscreenToggle.onclick = async () => {
  if (!mobileViewerActive) return;

  if (document.fullscreenElement === document.documentElement) {
    try {
      await document.exitFullscreen();
      fullscreenStatus.hidden = true;
      updateMobileFullscreenUI();
    } catch (error) {
      console.error("Could not exit fullscreen mode.", error);
    }
    return;
  }

  if (cssFullscreenFallback) {
    cssFullscreenFallback = false;
    fullscreenStatus.hidden = true;
    updateMobileFullscreenUI();
    return;
  }

  if (!document.documentElement.requestFullscreen) {
    cssFullscreenFallback = true;
    fullscreenStatus.textContent =
      "This browser cannot hide its address bar from a web page. Use an installed app or a browser that supports fullscreen.";
    fullscreenStatus.hidden = false;
    updateMobileFullscreenUI();
    return;
  }

  try {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    fullscreenStatus.hidden = true;
    updateMobileFullscreenUI();
  } catch (error) {
    console.error("Native fullscreen is unavailable; using the expanded viewer.", error);
    cssFullscreenFallback = true;
    fullscreenStatus.textContent =
      "This browser refused immersive fullscreen. Its address bar may remain visible.";
    fullscreenStatus.hidden = false;
    updateMobileFullscreenUI();
  }
};

document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement) cssFullscreenFallback = false;
  if (document.fullscreenElement) fullscreenStatus.hidden = true;
  updateMobileFullscreenUI();
});

function updateMobileViewerMode() {
  const shouldForceView = mobileViewerQuery.matches;
  if (shouldForceView === mobileViewerActive) return;

  if (shouldForceView) {
    lockedBeforeMobile = locked;
    mobileViewerActive = true;
    locked = true;
    stopPlayback();
  } else {
    if (document.body.classList.contains("mobile-viewer-fullscreen")) {
      cssFullscreenFallback = false;
      if (document.fullscreenElement === document.documentElement) {
        document.exitFullscreen().catch(error => {
          console.error("Could not exit fullscreen mode.", error);
        });
      }
      fullscreenStatus.hidden = true;
      updateMobileFullscreenUI();
    }
    if (document.body.classList.contains("mobile-info-collapsed")) {
      setMobileInfoCollapsed(false);
    }
    mobileViewerActive = false;
    locked = lockedBeforeMobile;
  }
  updateViewerModeUI();
}

if (mobileViewerQuery.addEventListener) {
  mobileViewerQuery.addEventListener("change", updateMobileViewerMode);
} else {
  mobileViewerQuery.addListener(updateMobileViewerMode);
}
window.addEventListener("resize", updateMobileViewerMode);

document.querySelector("#previewMode").onchange = event => {
  if (mobileViewerActive) return;
  locked = event.target.checked;
  updateViewerModeUI();
};

mobileInfoPanelToggle.onclick = () => {
  if (!mobileViewerActive) return;

  setMobileInfoCollapsed(
    !document.body.classList.contains("mobile-info-collapsed")
  );
};

function setCamera(mode) {
  if (mode === "top") camera.position.set(0, 24, 0.01);
  else if (mode === "side") camera.position.set(0, 3, 24);
  else camera.position.set(9, 8, 11);

  controls.target.set(0, 1, 0);
  camera.lookAt(controls.target);
  controls.update();
}

document.querySelector("#top").onclick = () => setCamera("top");
document.querySelector("#side").onclick = () => setCamera("side");

document.querySelector("#export").onclick = () => {
  const requestedName = window.prompt("Name this project file:", projectName);
  if (requestedName === null) return;

  const safeName = requestedName
    .trim()
    .replace(/\.json$/i, "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/[. ]+$/g, "")
    .slice(0, 100);
  if (!safeName) {
    window.alert("Enter a valid project name.");
    return;
  }
  projectName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(safeName)
    ? `project-${safeName}`
    : safeName;

  const customBlocks = Object.fromEntries(
    Object.entries(BLOCKS).filter(([name]) => !BUILT_IN_BLOCKS[name])
  );

  let exportedSteps = steps.map(snapshot => cloneStepSnapshot(snapshot));
  let exportedNotes = [...stepNotes];
  if (pendingStepDraft && draftStepDirty) {
    if (initialStepDraft) {
      exportedSteps[0] = cloneBuild();
      exportedNotes[0] = draftStepNote;
    } else {
      exportedSteps = exportedSteps.slice(0, stepIndex + 1);
      exportedNotes = exportedNotes.slice(0, stepIndex + 1);
      exportedSteps.push(cloneBuild());
      exportedNotes.push(draftStepNote);
    }
  }

  const data = {
    version: 6,
    name: projectName,
    blocks: cloneBuild(),
    steps: exportedSteps,
    stepNotes: exportedNotes,
    customBlocks
  };

  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json"
  });

  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${projectName}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
};

document.querySelector("#loadEditButton").onclick = () => {
  importMode = "edit";
  document.querySelector("#importFile").click();
};

document.querySelector("#loadViewButton").onclick = () => {
  importMode = "view";
  document.querySelector("#importFile").click();
};

document.querySelector("#loadNewProject").onclick = () => {
  importMode = "view";
  document.querySelector("#importFile").click();
};

document.querySelector("#importFile").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;

  stopPlayback();

  try {
    const data = JSON.parse(await file.text());
    projectName = typeof data.name === "string" && data.name.trim()
      ? data.name.trim()
      : file.name.replace(/\.json$/i, "") || "blockstep-project";

    for (const [name, spec] of Object.entries(data.customBlocks || {})) {
      if (!PARTS[name] && !BUILT_IN_BLOCKS[name]) {
        BLOCKS[name] = spec;
      }
    }

    addPalette();

    steps = Array.isArray(data.steps) && data.steps.length
      ? data.steps
      : [data.blocks || {}];
    initialStepDraft = false;

    if (
      steps.length === 1 &&
      data.blocks &&
      typeof data.blocks === "object" &&
      Object.keys(data.blocks).length
    ) {
      steps = [data.blocks];
    }

    stepNotes = Array.isArray(data.stepNotes)
      ? data.stepNotes
        .slice(0, steps.length)
        .map(note => typeof note === "string" ? note : "")
      : [];
    while (stepNotes.length < steps.length) stepNotes.push("");

    pendingStepDraft = false;
    draftStepDirty = false;
    draftStepNote = "";
    lockedBeforeMobile = importMode === "view";
    locked = importMode === "view" || mobileViewerActive;
    stepIndex = locked ? 0 : steps.length - 1;
    closeCommandBubble();
    selectedCommandKey = "";
    setSelectedCells([]);
    undoHistory = [];
    redraw(steps[stepIndex], getPreviousStepSnapshot());
    updateStepLabel();

    updateViewerModeUI();
    if (!locked) {
      document.querySelector("#notice").textContent = "Project loaded for editing.";
    }

    if (locked && steps.length > 1) {
      playSteps();
    }
  } catch (error) {
    alert("That project file couldn't be read.");
    console.error(error);
  }

  event.target.value = "";
};

function resize() {
  const width = viewer.clientWidth;
  const height = viewer.clientHeight;
  if (!width || !height) return;

  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}

window.addEventListener("resize", resize);

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  updateCommandBubblePosition();
  renderer.render(scene, camera);
}

addPalette();
updateMobileViewerMode();
resize();
updateStepLabel();
updateRepeaterTickControl();
updateRotationControls();
animate();
