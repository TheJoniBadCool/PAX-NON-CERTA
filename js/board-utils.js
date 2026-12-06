function coordsToNotation(r, c) {
    return `${String.fromCharCode(65 + c)}${gameState.boardSize - r}`;
}

function getBiome(r, c) {
    return gameState.biomes?.[r]?.[c] || 'plains';
}

function isPassableSquare(r, c) {
    return getBiome(r, c) !== 'mountain';
}

function getFogVisibility(viewer = null) {
    const size = gameState.boardSize;
    const visible = Array.from({ length: size }, () =>
        Array(size).fill(gameState.phase === 'GAME_OVER'));
    if (gameState.phase === 'GAME_OVER') return visible;
    const baseViewers = viewer !== null ? [viewer] : [gameState.turnIndex + 1];
    const viewers = PLAYERS.map(player => player.id).filter(player =>
        baseViewers.some(other => arePlayersFriendly(player, other)));
    const owners = getProvinceOwners(gameState.board);
    const visibleProvinces = owners.map((_, province) => owners.some((other, index) =>
        viewers.includes(other) &&
        Math.max(Math.abs(Math.floor(province / 4) - Math.floor(index / 4)),
            Math.abs(province % 4 - index % 4)) <= 1));
    if (gameState.fogSight === 'small') {
        owners.forEach((owner, index) => {
            if (!viewers.includes(owner)) return;
            const row = Math.floor(index / 4);
            const column = index % 4;
            const startRow = Math.max(0, Math.floor(row * size / 4) - 2);
            const endRow = Math.min(size, Math.floor((row + 1) * size / 4) + 2);
            const startColumn = Math.max(0, Math.floor(column * size / 4) - 2);
            const endColumn = Math.min(size, Math.floor((column + 1) * size / 4) + 2);
            for (let r = startRow; r < endRow; r++) {
                for (let c = startColumn; c < endColumn; c++) visible[r][c] = true;
            }
        });
    }
    gameState.board.forEach((row, r) => row.forEach((square, c) => {
        if (gameState.fogSight !== 'small' && visibleProvinces[getProvinceIndex(r, c, size)]) visible[r][c] = true;
        const scouts = getSquarePieces(square).filter(piece => viewers.includes(piece.player));
        if (!scouts.length) return;
        const radius = Math.max(...scouts.map(piece => (gameState.fogSight === 'large' ? 2 : 1) +
            (getCombatContents(piece).some(unit => getUnitType(unit) === 'b') ? 1 : 0)));
        for (let rr = Math.max(0, r - radius); rr <= Math.min(size - 1, r + radius); rr++) {
            for (let cc = Math.max(0, c - radius); cc <= Math.min(size - 1, c + radius); cc++) {
                visible[rr][cc] = true;
            }
        }
    }));
    gameState.watchtowers?.forEach(watchtower => {
        if (!viewers.includes(watchtower.player) || watchtower.untilRound < gameState.round) return;
        for (let r = Math.max(0, watchtower.row - 2); r <= Math.min(size - 1, watchtower.row + 2); r++) {
            for (let c = Math.max(0, watchtower.column - 2); c <= Math.min(size - 1, watchtower.column + 2); c++) {
                visible[r][c] = true;
            }
        }
    });
    return visible;
}

function hasNearbyBishop(r, c, player, maxDistance = 2) {
    for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            for (let distance = 1; distance <= maxDistance; distance++) {
                const row = r + dr * distance;
                const column = c + dc * distance;
                if (row < 0 || column < 0 || row >= gameState.boardSize || column >= gameState.boardSize) break;
                const pieces = getPiecesAt(row, column);
                if (pieces.some(piece => piece.player === player &&
                    getCombatContents(piece).some(unit => getUnitType(unit) === 'b'))) return true;
                if (pieces.length) break;
            }
        }
    }
    return false;
}

function isPieceInvisible(piece) {
    return getCombatContents(piece).some(unit => getUnitType(unit) === 'b' &&
        unit.invisibleUntilRound >= gameState.round);
}

function isConcealedPiece(piece, r, c, viewer = null, visibility = getFogVisibility(viewer)) {
    const player = viewer ?? gameState.turnIndex + 1;
    if (!piece || arePlayersFriendly(piece.player, viewer ?? gameState.turnIndex + 1) ||
        gameState.phase === 'GAME_OVER') return false;
    return isPieceInvisible(piece) || !visibility[r][c] ||
        (piece.player !== REBEL_PLAYER_ID && getBiome(r, c) === 'forest' &&
            !hasNearbyBishop(r, c, player, 1));
}

function getVisiblePiece(r, c, viewer = null, visibility = getFogVisibility(viewer)) {
    const pieces = getVisiblePieces(r, c, viewer, visibility);
    const player = viewer ?? gameState.turnIndex + 1;
    return pieces.find(piece => piece.player === player) ||
        pieces.find(piece => !arePlayersFriendly(piece.player, player)) || pieces[0] || null;
}

function getVisiblePieces(r, c, viewer = null, visibility = getFogVisibility(viewer)) {
    return getPiecesAt(r, c).flatMap(piece => {
        if (!isConcealedPiece(piece, r, c, viewer, visibility)) return [piece];
        if (isPieceInvisible(piece)) return [];
        return isTowerPiece(piece) ? [{
            ...piece, type: 'r', contents: getPieceContents(piece).filter(unit => getUnitType(unit) === 'r')
        }] : [];
    });
}

function getVisibleMovements(moves, viewer = null) {
    const visibility = getFogVisibility(viewer);
    return moves.filter(move => {
        if (move.invalid || move.siegeStart || move.sallyOut || move.siegeCancel) return false;
        const piece = { player: move.player, type: move.pieceType, contents: move.contents };
        return [move.from, move.to].every(([r, c]) =>
            !isConcealedPiece(piece, r, c, viewer, visibility));
    });
}

// The shared log must be safe to read again during any player's planning turn.
function isPubliclyVisiblePiece(piece, squares) {
    return gameState.activePlayers.every((active, index) => !active || gameState.eliminated[index] ||
        squares.every(([r, c]) => !isConcealedPiece(piece, r, c, index + 1)));
}

function snapshotHillOccupants() {
    return gameState.board.map((row, r) => row.map((square, c) => {
        const held = getSquarePieces(square).map(piece => ({
            player: piece.player, ids: getCombatContents(piece).map(unit => unit.id)
        }));
        return getBiome(r, c) === 'hill' && held.length ? held : null;
    }));
}

function updateHillHeld(start, moves) {
    const moved = new Set(moves.filter(move => !move.invalid && !move.siegeStart &&
        !move.sallyOut && !move.siegeCancel).flatMap(move => move.contents.map(unit => unit.id)));
    gameState.hillHeld = gameState.board.map((row, r) => row.map((square, c) => {
        const held = getSquarePieces(square).flatMap(piece => {
            const previous = getSquarePieces(start[r][c]).find(entry => entry.player === piece.player);
            if (!previous) return [];
            const ids = getCombatContents(piece).map(unit => unit.id)
                .filter(id => previous.ids.includes(id) && !moved.has(id));
            return ids.length ? [{ player: piece.player, ids }] : [];
        });
        return held.length > 1 ? held : held[0] || null;
    }));
}

function getDefenderTerrainBonus(candidate, square) {
    if (!candidate.isStationary || !square) return 0;
    const [r, c] = square;
    if (getBiome(r, c) === 'forest') return 0.25;
    const held = getSquarePieces(gameState.hillHeld?.[r]?.[c])
        .find(entry => entry.player === candidate.player);
    return getBiome(r, c) === 'hill' && held && held.player === candidate.player &&
        getCombatContents(candidate).some(unit => held.ids.includes(unit.id)) ? 0.25 : 0;
}

function getSiegeAtSquare(square) {
    return gameState.sieges.find(siege =>
        siege.towerSquare[0] === square[0] && siege.towerSquare[1] === square[1]
    );
}

function getSiegeForAttacker(pieceId) {
    return gameState.sieges.find(siege =>
        siege.attackers.some(attacker => attacker.pieceId === pieceId)
    );
}

function getSiegeAttacker(pieceId) {
    const siege = getSiegeForAttacker(pieceId);
    return siege ? siege.attackers.find(attacker => attacker.pieceId === pieceId) : null;
}

function isTowerPiece(piece) {
    return Boolean(piece && getPieceContents(piece).some(unit => getUnitType(unit) === 'r'));
}

function getProvinceIndex(r, c, boardSize) {
    // Invert the floor-based province boundaries used by castle placement.
    const row = Math.ceil((r + 1) * 4 / boardSize) - 1;
    const column = Math.ceil((c + 1) * 4 / boardSize) - 1;
    return row * 4 + column;
}

function getProvinceOwners(board) {
    const owners = Array.from({ length: 16 }, () => new Set());
    board.forEach((row, r) => row.forEach((square, c) => {
        getSquarePieces(square).forEach(piece => {
            if (isTowerPiece(piece)) owners[getProvinceIndex(r, c, board.length)].add(piece.player);
        });
    }));
    return owners.map(players => {
        const [owner] = players;
        return players.size === 1 && owner !== REBEL_PLAYER_ID ? owner : null;
    });
}

function getProvinceResourceTooltip(resource) {
    const type = RESOURCE_TYPES.find(type => type.key === resource.type);
    return `${type.label} · Production chance: ${resource.productionChance}% per production check`;
}

function getProvinceResources(resources, province) {
    // Generated maps store one resource; sandbox maps store lists of positioned sites.
    const value = resources?.[province];
    return Array.isArray(value) ? value : value ? [value] : [];
}

function getResourcePosition(resource, province, size, biomes) {
    if (Number.isInteger(resource.row) && Number.isInteger(resource.column)) {
        return [resource.row, resource.column];
    }
    const minRow = Math.floor(Math.floor(province / 4) * size / 4);
    const minColumn = Math.floor((province % 4) * size / 4);
    const maxRow = Math.floor((Math.floor(province / 4) + 1) * size / 4);
    const maxColumn = Math.floor((province % 4 + 1) * size / 4);
    for (let row = minRow; row < maxRow; row++) {
        for (let column = minColumn; column < maxColumn; column++) {
            if (biomes[row][column] !== 'mountain') return [row, column];
        }
    }
    throw new Error(`No non-mountain square for resource in province ${province + 1}`);
}

let closeBoardResourcePopup = null;

function showResourcePopup(sites, anchor, interactive = false) {
    if (closeBoardResourcePopup) closeBoardResourcePopup();
    const popup = document.createElement(interactive ? 'div' : 'dialog');
    popup.className = interactive ? 'piece-tooltip resource-info-popup board-resource-popup' : 'resource-info-popup';
    popup.setAttribute('aria-label', 'Resource production');
    const list = document.createElement('div');
    list.className = 'resource-info-list';
    sites.forEach(({ resource, province, index }) => {
        const item = document.createElement('div');
        item.className = 'resource-info-site';
        const type = RESOURCE_TYPES.find(entry => entry.key === resource.type);
        const probability = document.createElement('span');
        probability.innerText = `${type.icon} ${resource.productionChance}%`;
        item.appendChild(probability);
        if (interactive) {
            const control = document.createElement('div');
            control.className = 'resource-upgrade-control';
            const level = resource.productionUpgraded ? 2 : 1;
            const icon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10 12 3l9 7M5 9v12h14V9M12 18v-7m-3 3 3-3 3 3"/></svg>';
            control.innerHTML = `${renderPurchaseControl(gameState.turnIndex + 1, 'resource',
                `${province}:${index}`, `Upgrade ${type.label} production`, 'resource-upgrade-button', icon)}<span class="resource-upgrade-level">${level}/2</span>`;
            if (typeof canEditPlans === 'function' && !canEditPlans()) {
                control.querySelector('button').disabled = true;
            }
            item.appendChild(control);
        }
        list.appendChild(item);
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = interactive ? 'piece-tooltip-close' : 'btn btn-secondary';
    close.innerText = interactive ? '×' : 'Close';
    close.setAttribute('aria-label', 'Close resource details');
    popup.appendChild(list);
    popup.appendChild(close);
    if (interactive) {
        pieceTooltip.classList.add('hidden');
        siegePopup.classList.add('hidden');
        hideRequirements();
        const dismiss = () => {
            window.removeEventListener('click', outsideClick, true);
            window.removeEventListener('keydown', escape);
            hideRequirements();
            popup.remove();
            closeBoardResourcePopup = null;
        };
        const outsideClick = event => {
            if (!popup.contains(event.target) && event.target !== anchor) dismiss();
        };
        const escape = event => {
            if (event.key === 'Escape') dismiss();
        };
        closeBoardResourcePopup = dismiss;
        close.addEventListener('click', dismiss);
        popup.addEventListener('click', event => {
            if (!event.target.closest('[data-purchase]')) return;
            handlePurchaseClick(event);
            if (closeBoardResourcePopup) closeBoardResourcePopup();
        });
        boardEl.parentElement.appendChild(popup);
        window.addEventListener('click', outsideClick, true);
        window.addEventListener('keydown', escape);
        const square = anchor.parentElement;
        popup.style.left = `${Math.max(8, Math.min(square.offsetLeft + square.offsetWidth, boardEl.clientWidth - popup.offsetWidth - 8))}px`;
        const above = square.offsetTop - popup.offsetHeight - 4;
        popup.style.top = `${above >= 8 ? above : Math.min(square.offsetTop + square.offsetHeight + 4, boardEl.clientHeight - popup.offsetHeight - 8)}px`;
        return;
    }
    close.addEventListener('click', () => popup.close());
    popup.addEventListener('close', () => popup.remove());
    popup.addEventListener('click', event => {
        if (event.target !== popup) return;
        const bounds = popup.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) popup.close();
    });
    document.body.appendChild(popup);
    popup.showModal();
    const bounds = anchor.getBoundingClientRect();
    const viewport = document.documentElement;
    const left = Math.max(8, Math.min(bounds.right,
        viewport.clientWidth - popup.offsetWidth - 8));
    const above = bounds.top - popup.offsetHeight - 4;
    const top = above >= 8 ? above : Math.max(8, Math.min(bounds.bottom + 4,
        viewport.clientHeight - popup.offsetHeight - 8));
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
}

function renderProvinceResource(square, r, c, resources, size, biomes = gameState.biomes, interactive = false) {
    const province = getProvinceIndex(r, c, size);
    let marker;
    const sites = [];
    for (const [index, resource] of getProvinceResources(resources, province).entries()) {
        const title = getProvinceResourceTooltip(resource);
        square.title += ` · ${title}`;
        const [row, column] = getResourcePosition(resource, province, size, biomes);
        if (r !== row || c !== column) continue;
        if (!marker) {
            marker = document.createElement('button');
            marker.type = 'button';
            marker.className = 'province-resource';
            if (!interactive) {
                marker.addEventListener('pointerdown', event => event.stopPropagation());
                marker.addEventListener('contextmenu', event => {
                    event.preventDefault();
                    event.stopPropagation();
                });
            }
            marker.showResourcePopup = () => showResourcePopup(sites, marker, interactive);
            marker.onclick = event => {
                if (document.getElementById('board')?.classList.contains('selecting-lucky-target')) return;
                event.stopPropagation();
                if (!interactive || event.detail === 0) marker.showResourcePopup();
            };
            square.appendChild(marker);
        } else marker.classList.add('province-resource-multiple');
        sites.push({ resource, province, index });
        marker.innerText += RESOURCE_TYPES.find(type => type.key === resource.type).icon;
        marker.title += `${marker.title ? '; ' : ''}${title}`;
        marker.setAttribute('aria-label', marker.title);
    }
}

function getResourceBearingUnits(player = null) {
    const units = [];
    gameState.board.forEach((row, r) => row.forEach((square, c) => {
        getSquarePieces(square).forEach(piece => {
            if (player !== null && piece.player !== player) return;
            getPieceContents(piece).forEach(unit => {
                if (!isPrisoner(unit) && unit.player === piece.player &&
                    ['r', 'k', 'q'].includes(getUnitType(unit))) {
                    units.push({ unit, piece, row: r, column: c });
                }
            });
        });
    }));
    gameState.retreating?.forEach((entries, index) => entries.forEach(entry => {
        const owner = entry.player || index + 1;
        if (player !== null && owner !== player) return;
        (entry.contents || []).forEach(unit => {
            if (!isPrisoner(unit) && unit.player === owner &&
                ['r', 'k', 'q'].includes(getUnitType(unit))) {
                units.push({ unit, piece: { player: owner }, row: Infinity, column: Infinity });
            }
        });
    }));
    return units;
}

function getUnitResourceStore(unit, create = false) {
    if (create) {
        if (!unit.resourceStockpile || typeof unit.resourceStockpile !== 'object') {
            unit.resourceStockpile = {};
        }
        RESOURCE_TYPES.forEach(resource => {
            if (!Number.isFinite(Number(unit.resourceStockpile[resource.key]))) {
                unit.resourceStockpile[resource.key] = 0;
            }
        });
    }
    return unit.resourceStockpile || null;
}

function refreshResourceTotals() {
    const totals = createResourceStockpiles();
    getResourceBearingUnits().forEach(({ unit, piece }) => {
        if (piece.player < 1 || piece.player > PLAYERS.length) return;
        const stockpile = getUnitResourceStore(unit);
        if (!stockpile) return;
        RESOURCE_TYPES.forEach(resource => {
            totals[piece.player - 1][resource.key] += Number(stockpile[resource.key]) || 0;
        });
    });
    gameState.resources = totals;
    return totals;
}

function getResourceHolderForPlayer(player, additionalUnits = []) {
    if (player < 1 || player > PLAYERS.length) return null;
    const units = [...getResourceBearingUnits(player), ...additionalUnits.filter(entry =>
        entry.piece?.player === player && !isPrisoner(entry.unit) &&
        ['r', 'k', 'q'].includes(getUnitType(entry.unit)))];
    units.sort((a, b) => a.row - b.row || a.column - b.column);
    const capitalId = gameState.capitalTowerIds?.[player - 1];
    if (capitalId) {
        const capital = units.find(entry =>
            entry.unit.id === capitalId && getUnitType(entry.unit) === 'r');
        if (capital) return capital.unit;
    }
    return units.find(entry => getUnitType(entry.unit) === 'k')?.unit ||
        units.find(entry => getUnitType(entry.unit) === 'q')?.unit || null;
}

function transferStoredUnitResources(recipientPlayers, unit, additionalUnits = []) {
    const source = getUnitResourceStore(unit);
    if (!source || !RESOURCE_TYPES.some(resource => (Number(source[resource.key]) || 0) > 0)) return false;
    const players = [...new Set(recipientPlayers)]
        .filter(player => player >= 1 && player <= PLAYERS.length)
        .sort((a, b) => a - b);
    if (!players.length) return false;
    const holders = players.map(player => {
        const holder = getResourceHolderForPlayer(player, additionalUnits);
        if (!holder) {
            throw new Error(`P${player} has no capital Tower, King, or Queen to receive captured resources.`);
        }
        return { player, unit: holder };
    });
    const armySizes = new Map(players.map(player => [player,
        additionalUnits.filter(entry => entry.piece?.player === player &&
            !isPrisoner(entry.unit)).length]));
    const remainderOrder = [...holders].sort((a, b) =>
        armySizes.get(b.player) - armySizes.get(a.player) || a.player - b.player);
    RESOURCE_TYPES.forEach(resource => {
        const amount = Math.max(0, Math.floor(Number(source[resource.key]) || 0));
        if (!amount) return;
        const share = Math.floor(amount / holders.length);
        const remainder = amount % holders.length;
        holders.forEach((holder, index) => {
            const store = getUnitResourceStore(holder.unit, true);
            const remainderIndex = remainderOrder.findIndex(entry => entry.player === holder.player);
            store[resource.key] = (Number(store[resource.key]) || 0) + share +
                (remainderIndex < remainder ? 1 : 0);
        });
        source[resource.key] = 0;
    });
    refreshResourceTotals();
    return true;
}

function transferCapturedUnitResources(capturer, unit) {
    return ['k', 'q'].includes(getUnitType(unit)) &&
        transferStoredUnitResources([capturer], unit);
}

function stripResourceStore(unit) {
    const copy = { ...unit };
    delete copy.resourceStockpile;
    return copy;
}

function stripResourceStoresFromPlan(plan) {
    return {
        ...plan,
        ...(Array.isArray(plan.contents) ? { contents: plan.contents.map(stripResourceStore) } : {})
    };
}

function cloneBoardWithoutResourceStores(board = gameState.board) {
    return board.map(row => row.map(square => {
        const clonePiece = piece => piece ? ({
            ...piece,
            contents: (getPieceContents(piece) || []).map(stripResourceStore)
        }) : piece;
        return Array.isArray(square) ? square.map(clonePiece) : square ? clonePiece(square) : null;
    }));
}

function getProvinceTowers(board, province, owner) {
    const towers = [];
    board.forEach((row, r) => row.forEach((square, c) => {
        if (getProvinceIndex(r, c, board.length) !== province) return;
        getSquarePieces(square).forEach(piece => {
            if (piece.player !== owner) return;
            getPieceContents(piece).forEach(unit => {
                if (getUnitType(unit) === 'r' && !isPrisoner(unit)) {
                    towers.push({ unit, row: r, column: c });
                }
            });
        });
    }));
    return towers;
}

let resourceProductionAnimations = [];

function clearResourceProductionAnimations() {
    resourceProductionAnimations = [];
}

function playResourceProductionAnimations() {
    const remaining = [];
    resourceProductionAnimations.forEach(production => {
        const resources = document.getElementById(`resources-p${production.player}`);
        const target = resources.querySelector(`[data-resource-icon="${production.type}"]`);
        const square = boardEl.children[production.row * gameState.boardSize + production.column];
        const source = square?.querySelector('.province-resource');
        if (!target || !source || resources.classList.contains('hidden')) {
            remaining.push(production);
            return;
        }

        const sourceBounds = source.getBoundingClientRect();
        const targetBounds = target.getBoundingClientRect();
        const startX = sourceBounds.left + sourceBounds.width / 2;
        const startY = sourceBounds.top + sourceBounds.height / 2;
        const endX = targetBounds.left + targetBounds.width / 2;
        const endY = targetBounds.top + targetBounds.height / 2;
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const stock = target.closest?.('.resource-stock');
        if (!stock) {
            remaining.push(production);
            return;
        }

        source.classList.add('resource-site-produced');
        stock.classList.add('resource-stock-gathered');
        setTimeout(() => {
            source.classList.remove('resource-site-produced');
            stock.classList.remove('resource-stock-gathered');
        }, 2000);

        if (reducedMotion) return;
        for (let index = 0; index < production.amount; index++) {
            const icon = document.createElement('span');
            icon.className = 'resource-flight-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = production.icon;
            icon.style.left = `${startX}px`;
            icon.style.top = `${startY}px`;
            document.body.appendChild(icon);
            if (typeof icon.animate !== 'function') {
                icon.remove();
                continue;
            }
            const animation = icon.animate([
                { left: `${startX}px`, top: `${startY}px`, opacity: 1, transform: 'translate(-50%, -50%) scale(1)' },
                { left: `${endX}px`, top: `${endY}px`, opacity: 0.2, transform: 'translate(-50%, -50%) scale(.65)' }
            ], {
                duration: 1500,
                delay: index * 900,
                easing: 'cubic-bezier(.2,.7,.25,1)',
                fill: 'forwards'
            });
            animation.onfinish = () => icon.remove();
        }
    });
    resourceProductionAnimations = remaining;
}

function resolveResourceProduction(completedRound, random = Math.random) {
    const interval = getResourceProductionInterval();
    if (completedRound < 1 || completedRound % interval !== 0 ||
        gameState.lastResourceProductionRound >= completedRound) return false;
    const owners = getProvinceOwners(gameState.board);
    gameState.provinceResources.forEach((_, province) => {
        const owner = owners[province];
        for (const resource of getProvinceResources(gameState.provinceResources, province)) {
            const position = getResourcePosition(resource, province, gameState.boardSize, gameState.biomes);
            const raiders = getPiecesAt(...position).filter(piece =>
                gameState.activePlayers[piece.player - 1] && !gameState.eliminated[piece.player - 1] &&
                !arePlayersFriendly(piece.player, owner) &&
                getCombatContents(piece).some(unit => ['p', 'n'].includes(getUnitType(unit))))
                .map(piece => piece.player);
            if (typeof recordMissionRaid === 'function') {
                recordMissionRaid(province, resource, position, owner, raiders, completedRound);
            }
            const recipients = raiders.length ? raiders :
                owner && gameState.activePlayers[owner - 1] && !gameState.eliminated[owner - 1] ? [owner] : [];
            if (recipients.length && random() * 100 < resource.productionChance) {
                let recipient;
                if (raiders.length) {
                    recipient = recipients.length === 1 ? recipients[0] :
                        recipients[Math.floor(random() * recipients.length)];
                    const holder = getResourceHolderForPlayer(recipient);
                    if (!holder) {
                        throw new Error(`P${recipient} has no capital Tower, King, or Queen to receive raid resources.`);
                    }
                    getUnitResourceStore(holder, true)[resource.type] += resource.productionUpgraded ? 2 : 1;
                } else {
                    const towers = getProvinceTowers(gameState.board, province, owner);
                    let nearest = null;
                    let nearestDistance = Infinity;
                    towers.forEach(tower => {
                        const rowDistance = tower.row - position[0];
                        const columnDistance = tower.column - position[1];
                        const distance = rowDistance * rowDistance + columnDistance * columnDistance;
                        if (distance < nearestDistance) {
                            nearest = tower;
                            nearestDistance = distance;
                        }
                    });
                    if (nearest) {
                        recipient = owner;
                        getUnitResourceStore(nearest.unit, true)[resource.type] += resource.productionUpgraded ? 2 : 1;
                    }
                }
                if (recipient) {
                    resourceProductionAnimations.push({
                        player: recipient,
                        type: resource.type,
                        icon: RESOURCE_TYPES.find(type => type.key === resource.type).icon,
                        amount: resource.productionUpgraded ? 2 : 1,
                        row: position[0],
                        column: position[1]
                    });
                }
            }
        }
    });
    gameState.lastResourceProductionRound = completedRound;
    refreshResourceTotals();
    return true;
}

function towersAreSpaced(board) {
    const towers = [];
    for (let r = 0; r < board.length; r++) {
        for (let c = 0; c < board[r].length; c++) {
            const piece = board[r][c];
            if (!piece || piece.player === REBEL_PLAYER_ID ||
                !getPieceContents(piece).some(unit => getUnitType(unit) === 'r')) continue;
            if (towers.some(([tr, tc]) =>
                Math.max(Math.abs(tr - r), Math.abs(tc - c)) < 3)) return false;
            towers.push([r, c]);
        }
    }
    return true;
}

function getTowerGate(piece) {
    const tower = piece && getPieceContents(piece).find(unit => getUnitType(unit) === 'r');
    return tower ? tower.gate : null;
}

function isTowerGateMove(from, to) {
    const source = getPiecesAt(...from).find(isTowerPiece);
    const target = getPiecesAt(...to).find(isTowerPiece);
    const matchesGate = (tower, towerSquare, otherSquare) => {
        const gate = getTowerGate(tower);
        return Array.isArray(gate) &&
            towerSquare[0] + gate[0] === otherSquare[0] &&
            towerSquare[1] + gate[1] === otherSquare[1];
    };
    return (!isTowerPiece(source) || matchesGate(source, from, to)) &&
        (!isTowerPiece(target) || matchesGate(target, to, from));
}

function isAdjacentSquare(first, second) {
    return Math.max(Math.abs(first[0] - second[0]), Math.abs(first[1] - second[1])) === 1;
}

function isEliminatedPiece(piece) {
    return Boolean(piece && (piece.player === REBEL_PLAYER_ID || gameState.eliminated[piece.player - 1]));
}

function getPieceClass(piece) {
    const unit = getPieceContents(piece).find(entry => entry.type === piece.type && !isPrisoner(entry)) ||
        getPieceContents(piece).find(entry => entry.type === piece.type);
    if (unit && isPrisoner(unit)) return getUnitDisplayClass(unit, piece.player);
    const player = getPlayerInfo(piece.player);
    return `${player ? player.class : ''}${isEliminatedPiece(piece) ? ' piece-eliminated' : ''}`;
}
