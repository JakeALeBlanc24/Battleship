"use strict";

/* ---------- Constants ---------- */
const SIZE = 10;
const ROWS = "ABCDEFGHIJ".split("");
const FLEET = [
  { name: "Carrier", size: 5 },
  { name: "Battleship", size: 4 },
  { name: "Cruiser", size: 3 },
  { name: "Submarine", size: 3 },
  { name: "Destroyer", size: 2 },
];

/* ---------- Helpers ---------- */
const inBounds = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;
const key = (r, c) => `${r},${c}`;
const cellName = (r, c) => `${ROWS[r]}${c + 1}`;

function makeEmptyGrid() {
  // grid[r][c] = null or shipId
  return Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
}

/* A ship occupies a list of {r,c}; tracks hits */
function makeShip(def) {
  return { name: def.name, size: def.size, cells: [], hits: 0, sunk: false };
}

/* Returns the list of cells a ship would occupy, or null if invalid */
function shipCells(r, c, size, horizontal) {
  const cells = [];
  for (let i = 0; i < size; i++) {
    const rr = horizontal ? r : r + i;
    const cc = horizontal ? c + i : c;
    if (!inBounds(rr, cc)) return null;
    cells.push({ r: rr, c: cc });
  }
  return cells;
}

function canPlace(grid, cells) {
  if (!cells) return false;
  return cells.every(({ r, c }) => grid[r][c] === null);
}

function placeShipOnGrid(grid, ships, def, cells) {
  const ship = makeShip(def);
  ship.cells = cells;
  const id = ships.length;
  cells.forEach(({ r, c }) => { grid[r][c] = id; });
  ships.push(ship);
  return ship;
}

/* Randomly place the full fleet onto a fresh grid.
   Retries the whole fleet if a ship ever fails to find a spot, so the
   returned fleet always contains all FLEET.length ships. */
function randomFleet() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const grid = makeEmptyGrid();
    const ships = [];
    let ok = true;
    for (const def of FLEET) {
      let placed = false;
      let guard = 0;
      while (!placed && guard++ < 1000) {
        const horizontal = Math.random() < 0.5;
        const r = Math.floor(Math.random() * SIZE);
        const c = Math.floor(Math.random() * SIZE);
        const cells = shipCells(r, c, def.size, horizontal);
        if (canPlace(grid, cells)) {
          placeShipOnGrid(grid, ships, def, cells);
          placed = true;
        }
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return { grid, ships };
  }
  throw new Error("Failed to place fleet");
}

/* ---------- Game State ---------- */
const state = {
  phase: "placement", // placement | playing | over
  playerGrid: null,
  playerShips: null,
  enemyGrid: null,
  enemyShips: null,
  // shot tracking: Set of "r,c"
  playerShots: null, // shots the player fired at enemy
  enemyShots: null,  // shots the AI fired at player
  // placement
  orientation: "h",
  placeIndex: 0,
  placeGrid: null,
  placeShips: null,
  // AI
  aiQueue: null, // prioritized target cells (recomputed from aiHits)
  aiHits: null,  // {r,c} hits on player ships not yet sunk
  inputLocked: false,
};

/* ---------- DOM ---------- */
const playerBoardEl = document.getElementById("player-board");
const enemyBoardEl = document.getElementById("enemy-board");
const turnEl = document.getElementById("turn-indicator");
const statusEl = document.getElementById("status-message");
const placementPanel = document.getElementById("placement-panel");
const placementListEl = document.getElementById("placement-list");
const rotateBtn = document.getElementById("rotate-btn");
const autoPlaceBtn = document.getElementById("auto-place-btn");
const randomizeBtn = document.getElementById("randomize-btn");
const startBtn = document.getElementById("start-btn");
const newGameBtn = document.getElementById("new-game-btn");
const overlay = document.getElementById("overlay");
const overlayText = document.getElementById("overlay-text");
const overlayNewGame = document.getElementById("overlay-new-game");

/* Build a board's DOM: 11x11 with labels. Returns map of "r,c" -> cell el */
function buildBoard(boardEl) {
  boardEl.innerHTML = "";
  const cellMap = {};
  for (let r = -1; r < SIZE; r++) {
    for (let c = -1; c < SIZE; c++) {
      if (r === -1 && c === -1) {
        const corner = document.createElement("div");
        corner.className = "label";
        boardEl.appendChild(corner);
      } else if (r === -1) {
        const lbl = document.createElement("div");
        lbl.className = "label";
        lbl.textContent = String(c + 1);
        boardEl.appendChild(lbl);
      } else if (c === -1) {
        const lbl = document.createElement("div");
        lbl.className = "label";
        lbl.textContent = ROWS[r];
        boardEl.appendChild(lbl);
      } else {
        const cell = document.createElement("div");
        cell.className = "cell";
        cell.dataset.r = r;
        cell.dataset.c = c;
        boardEl.appendChild(cell);
        cellMap[key(r, c)] = cell;
      }
    }
  }
  return cellMap;
}

let playerCells = {};
let enemyCells = {};

/* ---------- Status / turn helpers ---------- */
function setStatus(msg) { statusEl.textContent = msg; }

function setTurn(text, cls) {
  turnEl.textContent = text;
  turnEl.className = "turn-indicator" + (cls ? " " + cls : "");
}

/* ---------- Placement Phase ---------- */
function startPlacement() {
  state.phase = "placement";
  state.orientation = "h";
  state.placeIndex = 0;
  state.placeGrid = makeEmptyGrid();
  state.placeShips = [];
  placementPanel.classList.remove("hidden");
  enemyBoardEl.classList.remove("active");
  setTurn("Place your ships", "");
  setStatus("Place your fleet to begin.");
  startBtn.disabled = true;
  rotateBtn.textContent = "Rotate: Horizontal";
  clearBoardCells(enemyCells);
  renderPlacementList();
  renderPlacementBoard();
  overlay.classList.add("hidden");
}

function renderPlacementList() {
  placementListEl.innerHTML = "";
  FLEET.forEach((def, i) => {
    const item = document.createElement("div");
    item.className = "placement-item";
    if (i < state.placeIndex) item.classList.add("placed");
    if (i === state.placeIndex) item.classList.add("current");
    item.textContent = `${def.name} (${def.size})`;
    placementListEl.appendChild(item);
  });
}

function renderPlacementBoard() {
  // reset player cells, then color placed ships
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const cell = playerCells[key(r, c)];
      cell.className = "cell";
      cell.textContent = "";
      if (state.placeGrid[r][c] !== null) cell.classList.add("ship");
    }
  }
}

function clearBoardCells(cellMap) {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const cell = cellMap[key(r, c)];
      cell.className = "cell";
      cell.textContent = "";
    }
  }
}

function clearPreview() {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      playerCells[key(r, c)].classList.remove("preview-ok", "preview-bad");
    }
  }
}

function previewAt(r, c) {
  clearPreview();
  if (state.placeIndex >= FLEET.length) return;
  const def = FLEET[state.placeIndex];
  const horizontal = state.orientation === "h";
  const cells = shipCells(r, c, def.size, horizontal);
  if (!cells) {
    // partial: still show bad on the anchor
    playerCells[key(r, c)].classList.add("preview-bad");
    return;
  }
  const ok = canPlace(state.placeGrid, cells);
  cells.forEach(({ r, c }) => {
    playerCells[key(r, c)].classList.add(ok ? "preview-ok" : "preview-bad");
  });
}

function handlePlacementClick(r, c) {
  if (state.phase !== "placement" || state.placeIndex >= FLEET.length) return;
  const def = FLEET[state.placeIndex];
  const horizontal = state.orientation === "h";
  const cells = shipCells(r, c, def.size, horizontal);
  if (!canPlace(state.placeGrid, cells)) {
    setStatus(`Can't place ${def.name} there — out of bounds or overlapping.`);
    return;
  }
  placeShipOnGrid(state.placeGrid, state.placeShips, def, cells);
  state.placeIndex++;
  clearPreview();
  renderPlacementBoard();
  renderPlacementList();
  if (state.placeIndex >= FLEET.length) {
    startBtn.disabled = false;
    setStatus("Fleet ready. Click Start Game.");
  } else {
    setStatus(`Place your ${FLEET[state.placeIndex].name} (${FLEET[state.placeIndex].size}).`);
  }
}

function autoPlacePlayer() {
  const { grid, ships } = randomFleet();
  state.placeGrid = grid;
  state.placeShips = ships;
  state.placeIndex = FLEET.length;
  clearPreview();
  renderPlacementBoard();
  renderPlacementList();
  startBtn.disabled = false;
  setStatus("Fleet auto-placed. Click Start Game or Randomize.");
}

/* ---------- Start the actual game ---------- */
function startGame() {
  if (state.placeIndex < FLEET.length) return;
  state.phase = "playing";
  state.playerGrid = state.placeGrid;
  state.playerShips = state.placeShips;

  const enemy = randomFleet();
  state.enemyGrid = enemy.grid;
  state.enemyShips = enemy.ships;

  state.playerShots = new Set();
  state.enemyShots = new Set();
  state.aiQueue = [];
  state.aiHits = [];
  state.inputLocked = false;

  placementPanel.classList.add("hidden");
  enemyBoardEl.classList.add("active");

  // reset enemy board visuals + mark targetable
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const cell = enemyCells[key(r, c)];
      cell.className = "cell targetable";
    }
  }
  // player board already shows ships from placement render
  renderPlacementBoard();

  setTurn("Your Turn", "your-turn");
  setStatus("Fire at the enemy board!");
}

/* ---------- Sunk / win detection ---------- */
function markSunk(cells, cellMap) {
  cells.forEach(({ r, c }) => {
    cellMap[key(r, c)].classList.remove("hit");
    cellMap[key(r, c)].classList.add("sunk");
  });
}

function allSunk(ships) {
  return ships.every((s) => s.sunk);
}

/* ---------- Player fires at enemy ---------- */
function playerFire(r, c) {
  if (state.phase !== "playing" || state.inputLocked) return;
  if (state.playerShots.has(key(r, c))) return;

  state.playerShots.add(key(r, c));
  const cell = enemyCells[key(r, c)];
  cell.classList.remove("targetable");

  const shipId = state.enemyGrid[r][c];
  if (shipId === null) {
    cell.classList.add("miss");
    cell.textContent = "•";
    setStatus(`You fired at ${cellName(r, c)}: Miss.`);
    enemyTurn();
    return;
  }

  // hit
  cell.classList.add("hit");
  cell.textContent = "✕";
  const ship = state.enemyShips[shipId];
  ship.hits++;
  if (ship.hits >= ship.size) {
    ship.sunk = true;
    markSunk(ship.cells, enemyCells);
    setStatus(`You sunk the enemy's ${ship.name}!`);
  } else {
    setStatus(`You fired at ${cellName(r, c)}: Hit!`);
  }

  if (allSunk(state.enemyShips)) {
    endGame(true);
    return;
  }
  enemyTurn();
}

/* ---------- AI turn ---------- */
function enemyTurn() {
  if (state.phase !== "playing") return;
  state.inputLocked = true;
  setTurn("Enemy's Turn", "enemy-turn");
  enemyBoardEl.classList.remove("active");
  setTimeout(aiFire, 650);
}

function pickAiTarget() {
  // Use queued adjacent targets first (already filtered for validity)
  while (state.aiQueue.length > 0) {
    const t = state.aiQueue.shift();
    if (!state.enemyShots.has(key(t.r, t.c))) return t;
  }
  // Random hunt among un-fired cells
  const candidates = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (!state.enemyShots.has(key(r, c))) candidates.push({ r, c });
    }
  }
  if (candidates.length === 0) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

/* Recompute the AI's target queue from all outstanding hits (cells hit on
   player ships that are not yet sunk). When two or more hits line up, the
   open ends of that line are prioritized; otherwise the four neighbors of
   each hit are queued. Cells already fired at are never included. */
function computeAiQueue() {
  const queue = [];
  const add = (r, c) => {
    if (!inBounds(r, c)) return;
    if (state.enemyShots.has(key(r, c))) return;
    if (queue.some((q) => q.r === r && q.c === c)) return;
    queue.push({ r, c });
  };
  const hits = state.aiHits;

  // First pass: extend the ends of any detected line (higher priority).
  for (const h of hits) {
    const sameRow = hits.filter((o) => o.r === h.r);
    const sameCol = hits.filter((o) => o.c === h.c);
    if (sameRow.length >= 2) {
      const cols = sameRow.map((o) => o.c);
      add(h.r, Math.min(...cols) - 1);
      add(h.r, Math.max(...cols) + 1);
    }
    if (sameCol.length >= 2) {
      const rows = sameCol.map((o) => o.r);
      add(Math.min(...rows) - 1, h.c);
      add(Math.max(...rows) + 1, h.c);
    }
  }
  // Second pass: four neighbors of every outstanding hit (fallback).
  for (const h of hits) {
    add(h.r - 1, h.c);
    add(h.r + 1, h.c);
    add(h.r, h.c - 1);
    add(h.r, h.c + 1);
  }
  return queue;
}

function aiFire() {
  if (state.phase !== "playing") return;
  const target = pickAiTarget();
  if (!target) return;
  const { r, c } = target;
  state.enemyShots.add(key(r, c));

  const cell = playerCells[key(r, c)];
  const shipId = state.playerGrid[r][c];

  if (shipId === null) {
    cell.classList.remove("ship");
    cell.classList.add("miss");
    cell.textContent = "•";
    setStatus(`Enemy fired at ${cellName(r, c)}: Miss.`);
    backToPlayer();
    return;
  }

  // hit
  cell.classList.add("hit");
  cell.textContent = "✕";
  const ship = state.playerShips[shipId];
  ship.hits++;
  state.aiHits.push({ r, c });

  if (ship.hits >= ship.size) {
    ship.sunk = true;
    markSunk(ship.cells, playerCells);
    setStatus(`The enemy sunk your ${ship.name}!`);
    // Drop this ship's cells from outstanding hits, but keep hunting any
    // other still-floating ship we've already damaged.
    const sunkKeys = new Set(ship.cells.map(({ r, c }) => key(r, c)));
    state.aiHits = state.aiHits.filter((h) => !sunkKeys.has(key(h.r, h.c)));
  } else {
    setStatus(`Enemy fired at ${cellName(r, c)}: Hit!`);
  }
  state.aiQueue = computeAiQueue();

  if (allSunk(state.playerShips)) {
    endGame(false);
    return;
  }
  backToPlayer();
}

function backToPlayer() {
  if (state.phase !== "playing") return;
  state.inputLocked = false;
  enemyBoardEl.classList.add("active");
  setTurn("Your Turn", "your-turn");
}

/* ---------- End game ---------- */
function endGame(playerWon) {
  state.phase = "over";
  state.inputLocked = true;
  enemyBoardEl.classList.remove("active");
  setTurn("Game Over", "game-over");
  // reveal any remaining enemy ships
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const id = state.enemyGrid[r][c];
      const cell = enemyCells[key(r, c)];
      cell.classList.remove("targetable");
      if (id !== null && !cell.classList.contains("hit") && !cell.classList.contains("sunk")) {
        cell.classList.add("ship");
      }
    }
  }
  overlayText.textContent = playerWon ? "You Win!" : "You Lose!";
  overlayText.className = "overlay-text " + (playerWon ? "win" : "lose");
  setStatus(playerWon ? "You destroyed the enemy fleet! 🎉" : "Your fleet was destroyed.");
  overlay.classList.remove("hidden");
}

/* ---------- Event wiring ---------- */
function onPlayerBoardClick(e) {
  const cell = e.target.closest(".cell");
  if (!cell) return;
  if (state.phase !== "placement") return;
  handlePlacementClick(+cell.dataset.r, +cell.dataset.c);
}

function onPlayerBoardHover(e) {
  if (state.phase !== "placement") return;
  const cell = e.target.closest(".cell");
  if (!cell) return;
  previewAt(+cell.dataset.r, +cell.dataset.c);
}

function onEnemyBoardClick(e) {
  const cell = e.target.closest(".cell");
  if (!cell) return;
  playerFire(+cell.dataset.r, +cell.dataset.c);
}

function init() {
  playerCells = buildBoard(playerBoardEl);
  enemyCells = buildBoard(enemyBoardEl);

  playerBoardEl.addEventListener("click", onPlayerBoardClick);
  playerBoardEl.addEventListener("mousemove", onPlayerBoardHover);
  playerBoardEl.addEventListener("mouseleave", () => {
    if (state.phase === "placement") clearPreview();
  });
  enemyBoardEl.addEventListener("click", onEnemyBoardClick);

  rotateBtn.addEventListener("click", () => {
    state.orientation = state.orientation === "h" ? "v" : "h";
    rotateBtn.textContent = "Rotate: " + (state.orientation === "h" ? "Horizontal" : "Vertical");
  });
  autoPlaceBtn.addEventListener("click", autoPlacePlayer);
  randomizeBtn.addEventListener("click", autoPlacePlayer);
  startBtn.addEventListener("click", startGame);
  newGameBtn.addEventListener("click", startPlacement);
  overlayNewGame.addEventListener("click", startPlacement);

  startPlacement();
}

init();
