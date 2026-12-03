// Run with: node tests/starting-position.js
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

function element() {
    const classes = new Set();
    return {
        children: [], handlers: {}, style: {}, attributes: {}, disabled: false,
        set innerHTML(value) { this.children = []; },
        classList: {
            add(...values) { values.forEach(value => classes.add(value)); },
            contains(value) { return classes.has(value); },
            toggle(value, enabled) { if (enabled) classes.add(value); else classes.delete(value); }
        },
        appendChild(child) { this.children.push(child); },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(name, handler) { this.handlers[name] = handler; }
    };
}
const elements = new Map();
const document = {
    getElementById(id) {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
    },
    createElement: element
};
let objectiveInitializations = 0;
const context = vm.createContext({
    console, document,
    randomLevel: (random, mode) => mode === 'random' ? 1 + Math.floor(random() * 3) : 0,
    clearTimeout() {},
    initializeObjectives() { objectiveInitializations++; },
    updatePlayerCards() {}, renderBoard() {},
    renderProvinceResource() {}
});
['constants', 'models', 'game-state', 'planning-timer', 'setup-utils', 'board-utils',
    'capital-rules', 'board-setup', 'province-food', 'starting-position']
    .forEach(name => vm.runInContext(fs.readFileSync(`js/${name}.js`, 'utf8'), context));
context.gameState = vm.runInContext('new GameState()', context);
const api = vm.runInContext(`({
    state: gameState, createStartingBoard, initBoard, getProvinceIndex, getTowerGate, getPieceContents,
    chooseStartingProvince, confirmStartingProvince, applyStartingProvinces,
    allStartingProvincesConfirmed, renderStartingPositionSelection, finishStartingPositionSelection,
    initializeCapitals, getProvinceOwners, getStartingProvinceChoices, pickBotStartingProvince
})`, context);
const copy = value => JSON.parse(JSON.stringify(value));
api.state.activePlayers = [true, true, true, true];
api.state.provinceResources = Array(16).fill(null);
api.state.provinceResources[2] = { type: 'food' };
api.state.provinceResources[11] = [{ type: 'gold' }, { type: 'food' }];
assert.equal(api.pickBotStartingProvince(0, () => 0), 2);
assert.equal(api.pickBotStartingProvince(0, () => 0.999), 11,
    'Bot capitals are randomly selected among food provinces, including multiple-site provinces');
api.state.startingProvinces[1] = 2;
api.state.startingProvinces[2] = 11;
assert.equal(api.pickBotStartingProvince(0, () => 0.999), 15,
    'When all food is claimed, bots pick a random unclaimed province');
api.state.startingProvinces = [0, 1, 4, 5];
api.state.startingProvinceExtras = [[], [2, 6], [8, 9], [10]];
assert.equal(api.pickBotStartingProvince(0, () => 0), 3,
    'When no adjacent province is free, bots choose among the nearest provinces');
api.state.startingProvinces = [0, null, null, null];
api.state.startingProvinceExtras = [[], [], [], []];
assert.equal(api.pickBotStartingProvince(0, () => 0.999), 5,
    'Diagonal provinces count as adjacent and ties are random');
api.state.reset();
const castleProvince = (board, player) => {
    for (let r = 0; r < board.length; r++) {
        for (let c = 0; c < board.length; c++) {
            if (board[r][c]?.player === player && board[r][c].type === 'r') {
                return api.getProvinceIndex(r, c, board.length);
            }
        }
    }
};

assert.equal(api.state.startingPosition, 'agreement');
assert.equal(api.state.startingArmy, 'default');
assert.equal(api.state.startingProvinceCount, 1);
const defaultPlayers = [true, true, true, true];
const defaultPreview = api.createStartingBoard(defaultPlayers, 12, 'default-setup',
    null, 'zero', '16', 'tiered', true, null, 'agreement', 'default');
api.initBoard(null, 12, 'default-setup');
assert.deepEqual(copy(api.state.board), copy(defaultPreview.board));
assert.deepEqual(copy(api.state.provinceResources), copy(defaultPreview.provinceResources));
assert(api.state.board.flat().filter(Boolean).every(piece => piece.player === 5),
    'The default preview and game start in province selection with only rebels');
const defaultChances = api.state.provinceResources.map(resource => resource.productionChance);
assert.equal(defaultChances.filter(chance => chance === 100).length, 3);
assert.equal(defaultChances.filter(chance => chance === 50).length, 5);
assert.equal(defaultChances.filter(chance => chance === 20).length, 8);
api.state.reset();
api.state.planningTimeSeconds = 0;
for (const [preset, expected] of [
    ['default', { r: 1, b: 1, p: 2, n: 1, q: 1, k: 1 }],
    ['full', { r: 1, b: 2, p: 4, n: 2, q: 1, k: 1 }]
]) {
    const generated = api.createStartingBoard([true, false, false, false], 12,
        `starting-army-${preset}`, null, 'zero', '8', 'off', false, null, 'corner', preset);
    const castle = generated.board.flat().find(piece => piece?.player === 1);
    const counts = Object.fromEntries(api.getPieceContents(castle).map(unit => unit.type)
        .reduce((entries, type) => entries.set(type, (entries.get(type) || 0) + 1), new Map()));
    assert.deepEqual(counts, expected, `The ${preset} starting army must match its selected roster`);
}
for (const size of [12, 16]) {
    const randomProvinces = new Set();
    for (let mask = 1; mask < 16; mask++) {
        const players = Array.from({ length: 4 }, (_, index) => Boolean(mask & (1 << index)));
        const generate = mode => api.createStartingBoard(players, size, `positions-${mask}`,
            null, 'zero', '8', 'off', false, null, mode);
        const corner = generate('corner');
        players.forEach((active, index) => {
            if (active) assert.equal(castleProvince(corner.board, index + 1), [0, 3, 15, 12][index]);
        });
        const random = generate('random');
        assert.deepEqual(copy(generate('random')), copy(random), 'Random starts must reproduce their preview');
        const claimed = players.flatMap((active, index) => active
            ? [castleProvince(random.board, index + 1)] : []);
        claimed.forEach(province => randomProvinces.add(province));
        assert.equal(new Set(claimed).size, claimed.length, 'Random provinces must be distinct');
        for (let province = 0; province < 16; province++) {
            const pieces = random.board.flatMap((row, r) => row.filter((piece, c) =>
                piece && api.getProvinceIndex(r, c, size) === province));
            const playerProvince = claimed.includes(province);
            assert.equal(pieces.length, playerProvince ? 1 : 2);
            if (playerProvince) assert.equal(pieces[0].contents.length, 7);
            else assert(pieces.every(piece => piece.player === 5));
        }
        random.board.forEach((row, r) => row.forEach((piece, c) => {
            if (piece) assert.notEqual(random.biomes[r][c], 'mountain');
            if (piece?.type === 'r') {
                const [dr, dc] = api.getTowerGate(piece);
                assert.notEqual(random.biomes[r + dr][c + dc], 'mountain');
            }
        }));
    }
    assert(randomProvinces.size > 4, 'Random mode must use more than the four corners');
    const emptyProvincePositions = new Set();
    for (const mode of ['8', '12', '16']) {
        for (const balance of ['off', 'allow-empty', 'require-all', 'all-100', 'tiered']) {
            for (const position of ['corner', 'random', 'agreement']) {
                const map = api.createStartingBoard([true, true, true, true], size, 'balanced-starts',
                    null, 'zero', mode, balance, false, null, position);
                map.board.forEach((row, r) => row.forEach((piece, c) => {
                    if (!piece?.id.startsWith('rebel_roamer_')) return;
                    const resource = map.provinceResources[api.getProvinceIndex(r, c, size)];
                    if (resource) {
                        assert.deepEqual([r, c], [resource.row, resource.column],
                            'Each roaming rebel starts on its province resource');
                    } else {
                        emptyProvincePositions.add(`${r % (size / 4)},${c % (size / 4)}`);
                    }
                    assert.notEqual(map.biomes[r][c], 'mountain');
                }));
            }
        }
    }
    assert(emptyProvincePositions.size > 1, 'Rebels without resources use random province squares');

    api.state.activePlayers = [true, false, true, true];
    api.state.startingPosition = 'agreement';
    api.initBoard(null, size, 'agreement');
    api.state.phase = 'STARTING_POSITION';
    api.state.startingProvinces = [null, null, null, null];
    api.state.startingConfirmed = [false, false, false, false];
    assert(api.state.board.flat().filter(Boolean).every(piece => piece.player === 5));
    const neutral = copy(api.state.board);
    const biomes = copy(api.state.biomes);
    const resources = copy(api.state.provinceResources);
    assert(api.chooseStartingProvince(1, 0), 'Inactive players cannot choose');
    for (const province of [-1, 16, 0.1, '1', undefined]) {
        assert(api.chooseStartingProvince(0, province), 'Invalid provinces must be rejected');
    }
    assert(api.confirmStartingProvince(0), 'Cannot confirm without a province');
    assert.equal(api.chooseStartingProvince(0, 5), '');
    assert(api.chooseStartingProvince(2, 5), 'A claimed province cannot be chosen');
    assert.equal(api.chooseStartingProvince(0, null), '');
    assert.equal(api.chooseStartingProvince(2, 5), '');
    assert.equal(api.chooseStartingProvince(0, 6), '');
    assert.equal(api.chooseStartingProvince(3, 10), '');
    assert.throws(() => api.applyStartingProvinces(), /confirm/);
    api.renderStartingPositionSelection();
    const board = document.getElementById('starting-position-board');
    assert.equal(board.children.length, size * size);
    assert.equal(document.getElementById('btn-confirm-starting-position').disabled, false);
    // Hotseat's selected player is P1; click their province to deselect it.
    const square = board.children.find(child =>
        child.attributes['aria-label'].includes('Province 7 ·'));
    assert(square);
    square.handlers.click();
    assert.equal(api.state.startingProvinces[0], null);
    assert(document.getElementById('btn-confirm-starting-position').disabled);
    api.chooseStartingProvince(0, 6);
    api.confirmStartingProvince(0);
    assert(api.chooseStartingProvince(0, null), 'Confirmed provinces are locked');
    assert(!api.allStartingProvincesConfirmed());
    const before = objectiveInitializations;
    document.getElementById('btn-confirm-starting-position').handlers.click();
    assert.equal(api.state.phase, 'PLANNING');
    assert.equal(objectiveInitializations, before + 1);
    assert(document.getElementById('starting-position-modal').classList.contains('hidden'));
    assert.deepEqual(copy(api.state.biomes), biomes, 'Choices must not change terrain');
    assert.deepEqual(copy(api.state.provinceResources), resources, 'Choices must not change resources');
    for (const [index, province] of [[0, 6], [2, 5], [3, 10]]) {
        assert.equal(castleProvince(api.state.board, index + 1), province);
    }
    api.state.board.forEach((row, r) => row.forEach((piece, c) => {
        if ([5, 6, 10].includes(api.getProvinceIndex(r, c, size))) {
            if (piece) {
                assert.equal(piece.contents.length, 7);
                assert.equal(piece.contents.filter(unit => unit.type === 'r').length, 1);
                assert.deepEqual(copy(api.getTowerGate(piece)), copy(api.getTowerGate(neutral[r][c])));
            }
        } else assert.deepEqual(copy(piece), neutral[r][c], 'Unchosen rebels stay unchanged');
    }));
    assert(api.chooseStartingProvince(0, 7), 'Selection messages are rejected after setup');
}
api.state.activePlayers = [true, false, false, false];
api.state.startingPosition = 'agreement';
api.state.startingArmy = 'full';
api.initBoard(null, 12, 'agreement-full-army');
api.state.phase = 'STARTING_POSITION';
api.state.startingProvinces = [null, null, null, null];
api.state.startingConfirmed = [false, false, false, false];
assert.equal(api.chooseStartingProvince(0, 0), '');
assert.equal(api.confirmStartingProvince(0), '');
api.applyStartingProvinces();
const fullAgreementCastle = api.state.board.flat().find(piece => piece?.player === 1);
assert.equal(fullAgreementCastle.contents.length, 11,
    "Gentleman's Agreement must apply the selected full roster");
assert.equal(fullAgreementCastle.contents.filter(unit => unit.type === 'r').length, 1);
const extraTypes = new Set();
const randomCapitals = new Set();
for (const size of [12, 16]) {
    for (const count of [1, 2, 3, 4]) {
        for (const mode of ['corner', 'random', 'agreement']) {
            for (const players of [[true, true, true, true], [false, true, false, true]]) {
                api.state.reset();
                api.state.activePlayers = players;
                api.state.startingProvinceCount = count;
                api.state.startingPosition = mode;
                api.state.startingArmy = count % 2 ? 'full' : 'default';
                api.state.progressionMode = 'random';
                const seed = `multi-province-${size}-${count}-${mode}-${players}`;
                const generate = () => api.createStartingBoard(players, size, seed, null,
                    'random', '16', 'tiered', true, null, mode, api.state.startingArmy, count);
                const preview = generate();
                assert.deepEqual(copy(generate()), copy(preview));
                api.initBoard(null, size, seed);
                assert.deepEqual(copy(api.state.board), copy(preview.board));
                const before = copy(api.state.board);
                const biomes = copy(api.state.biomes);
                const resources = copy(api.state.provinceResources);
                if (mode === 'agreement') {
                    api.state.phase = 'STARTING_POSITION';
                    players.forEach((active, index) => {
                        if (!active) return;
                        assert(api.confirmStartingProvince(index));
                        for (let choice = 0; choice < count; choice++) {
                            assert.equal(api.chooseStartingProvince(index, index * 4 + choice), '');
                            if (choice + 1 < count) assert(api.confirmStartingProvince(index));
                        }
                        if (count > 1) {
                            assert(api.chooseStartingProvince(index, (index * 4 + count) % 16));
                            assert.equal(api.chooseStartingProvince(index, index * 4), '');
                            assert.equal(api.state.startingProvinces[index], index * 4 + 1,
                                'Removing the capital promotes the next selected province');
                            assert.equal(api.chooseStartingProvince(index, index * 4), '');
                        }
                        assert.equal(api.confirmStartingProvince(index), '');
                    });
                    assert(api.allStartingProvincesConfirmed());
                    api.applyStartingProvinces();
                    assert.deepEqual(copy(api.state.biomes), biomes);
                    assert.deepEqual(copy(api.state.provinceResources), resources);
                } else api.initializeCapitals(() => 0.99);
                const owners = api.getProvinceOwners(api.state.board);
                const ids = api.state.board.flat().filter(Boolean)
                    .flatMap(piece => [piece.id, ...piece.contents.map(unit => unit.id)]);
                assert.equal(new Set(ids).size, ids.length, 'Starting pieces have distinct IDs');
                players.forEach((active, index) => {
                    const owned = owners.flatMap((owner, province) => owner === index + 1 ? [province] : []);
                    assert.equal(owned.length, active ? count : 0);
                    if (!active) return;
                    const castles = api.state.board.flatMap((row, r) => row.flatMap((piece, c) =>
                        piece?.player === index + 1
                            ? [{ piece, r, c, province: api.getProvinceIndex(r, c, size) }] : []));
                    assert.equal(castles.length, count, 'No outside rebels remain in owned provinces');
                    const capital = castles.find(({ piece }) =>
                        piece.contents.some(unit => unit.id === api.state.capitalTowerIds[index]));
                    assert(capital);
                    assert.equal(capital.piece.id, `p${index + 1}_castle`);
                    assert.equal(capital.piece.contents.length, api.state.startingArmy === 'full' ? 11 : 7);
                    if (mode === 'corner') {
                        const corner = [0, 3, 15, 12][index];
                        assert.equal(capital.province, corner);
                        owned.forEach(province => {
                            assert(Math.abs(Math.floor(province / 4) - Math.floor(corner / 4)) <= 1);
                            assert(Math.abs(province % 4 - corner % 4) <= 1);
                        });
                    } else if (mode === 'agreement') {
                        assert.equal(capital.province, api.state.startingProvinces[index]);
                    } else randomCapitals.add(capital.province);
                    castles.forEach(({ piece, r, c }) => {
                        assert.notEqual(api.state.biomes[r][c], 'mountain');
                        const gate = api.getTowerGate(piece);
                        assert(gate);
                        assert.notEqual(api.state.biomes[r + gate[0]][c + gate[1]], 'mountain');
                        if (mode === 'agreement') {
                            assert.deepEqual(copy(gate), copy(api.getTowerGate(before[r][c])));
                        }
                        assert(piece.contents.every(unit =>
                            unit.experience >= 1 && unit.experience <= 3 && unit.armour >= 1 && unit.armour <= 3));
                        if (piece === capital.piece) return;
                        assert.equal(piece.contents.length, 2);
                        assert.equal(piece.contents[0].type, 'r');
                        assert(['n', 'p'].includes(piece.contents[1].type));
                        extraTypes.add(piece.contents[1].type);
                    });
                });
            }
        }
    }
}
assert.equal(extraTypes.size, 2, 'Extra provinces can receive both Horses and Pawns');
assert(randomCapitals.size > 4, 'Random capitals are not restricted to corners');
api.state.reset();
api.state.startingProvinceCount = 2;
api.state.phase = 'STARTING_POSITION';
assert.equal(api.chooseStartingProvince(0, 0), '');
assert.equal(api.chooseStartingProvince(0, 1), '');
assert(api.chooseStartingProvince(1, 1), 'Extra province claims cannot overlap');
api.state.startingProvinces[1] = 2;
api.state.startingProvinceExtras[1] = [1];
api.state.startingProvinces[2] = 3;
api.state.startingProvinceExtras[2] = [4];
api.state.startingProvinces[3] = 5;
api.state.startingProvinceExtras[3] = [6];
api.state.startingConfirmed.fill(true);
assert.throws(() => api.applyStartingProvinces(), /distinct/);
for (const count of [0, 5, 1.5, '2']) {
    assert.throws(() => api.createStartingBoard([true, true, true, true], 12, 'invalid',
        null, 'zero', '16', 'off', true, null, 'corner', 'default', count), /Starting provinces/);
}
api.state.reset();
api.state.activePlayers = [true, true, false, false];
api.state.startingProvinceCount = 2;
api.state.startingPosition = 'agreement';
api.initBoard(null, 12, 'bot-round-ui');
api.state.multiplayer = true;
api.state.phase = 'STARTING_POSITION';
api.state.startingProvinces = [0, 1, null, null];
api.state.startingProvinceExtras = [[], [2], [], []];
let selectionRound = { number: 2, complete: false };
context.Multiplayer = {
    getMyIndex: () => 0,
    getStartingSelectionRound: () => selectionRound,
    requestStartingProvince() {}, requestStartingConfirmation() {}
};
api.renderStartingPositionSelection();
let selectionBoard = document.getElementById('starting-position-board');
const provinceSquare = province => selectionBoard.children.find(child =>
    child.attributes['aria-label'].includes(`Province ${province + 1}`));
assert.equal(provinceSquare(0).attributes['aria-disabled'], 'true', 'Earlier choices are shown as locked');
assert.equal(provinceSquare(3).attributes['aria-disabled'], 'false', 'Unclaimed provinces remain selectable');
assert(document.getElementById('starting-position-status').innerText.includes('Round 2 of 2'));
api.state.startingProvinceExtras[0] = [3];
api.renderStartingPositionSelection();
selectionBoard = document.getElementById('starting-position-board');
assert.equal(provinceSquare(3).attributes['aria-disabled'], 'false', 'Current choice can be revised while waiting');
assert.equal(provinceSquare(4).attributes['aria-disabled'], 'true', 'Only one choice is allowed per round');
assert(document.getElementById('btn-confirm-starting-position').disabled);
selectionRound = { number: 2, complete: true };
api.renderStartingPositionSelection();
selectionBoard = document.getElementById('starting-position-board');
assert.equal(provinceSquare(3).attributes['aria-disabled'], 'true', 'Final choices lock when the round completes');
assert.equal(document.getElementById('btn-confirm-starting-position').disabled, false);
console.log('Starting position generation, selection and hotseat checks passed.');
