function initializeObjectives() {
    const castlesByPlayer = PLAYERS.map(() => []);
    gameState.board.forEach((row, r) => row.forEach((square, c) => {
        getSquarePieces(square).forEach(piece => {
            if (piece.player === REBEL_PLAYER_ID) return;
            const contents = getPieceContents(piece);
            piece.contents = contents;
            contents.filter(unit => getUnitType(unit) === 'r').forEach(castle => {
                const castles = castlesByPlayer[piece.player - 1];
                castle.castleId = castle.id;
                castle.castleSquare = [r, c];
                castle.castleLetter = String.fromCharCode(65 + castles.length);
                castle.castleLabel = `${PLAYERS[piece.player - 1].name} castle ${castle.castleLetter} (${coordsToNotation(r, c)})`;
                castles.push(castle);
            });
        });
    }));
    const choose = items => items[Math.floor(Math.random() * items.length)];
    const getRoyalUnits = playerId => {
        const royals = new Map();
        const add = unit => {
            const owner = isPrisoner(unit) ? unit.originalPlayer : unit.player;
            if (owner === playerId && ['k', 'q'].includes(getUnitType(unit))) {
                royals.set(unit.id, { id: unit.id, type: getUnitType(unit) });
            }
        };
        gameState.board.flat().flatMap(getSquarePieces).forEach(piece =>
            getPieceContents(piece).forEach(add));
        gameState.retreating.forEach((entries, index) => entries.forEach(entry =>
            getPieceContents({ player: entry.player || index + 1, contents: entry.contents }).forEach(add)));
        return [...royals.values()];
    };
    gameState.scores = [0, 0, 0, 0];
    let pacifistAssigned = false;
    gameState.objectives = PLAYERS.map((_, index) => {
        if (!gameState.activePlayers[index]) return [];
        const royalUnits = getRoyalUnits(index + 1);
        const opponents = PLAYERS.filter(player =>
            player.id !== index + 1 && gameState.activePlayers[player.id - 1]);
        const opponentRoyals = new Map(opponents.map(player => [player.id, getRoyalUnits(player.id)]));
        const plotterTargets = opponents.filter(player => {
            const types = new Set(opponentRoyals.get(player.id).map(unit => unit.type));
            return types.has('k') && types.has('q');
        });
        const homewreckerChoice = () => ({ kind: 'homewrecker', targetPlayer: choose(opponents).id });
        const pacifistChoice = () => ({ kind: 'pacifist', label: 'Pacifist: never attack another player' });
        const choices = [
            () => ({ kind: 'expansionist', label: 'Expansionist: hold more provinces than any other player' }),
            () => {
                const resource = choose(RESOURCE_TYPES);
                return { kind: 'monopolist', resourceType: resource.key, label: `Monopolist: control all ${resource.label} production sites` };
            },
            () => ({ kind: 'richest', label: 'Richest: have the largest gold stockpile' }),
            () => ({ kind: 'army', label: 'Powerful: have the most living combat units' }),
            () => ({ kind: 'builder', label: 'Builder: upgrade 3 castles and 3 resources' }),
            () => ({ kind: 'clean-dynasty', royalUnits, label: "Clean dynasty: don't let your King and Queen die" }),
            ...(opponents.length ? [homewreckerChoice] : []),
            ...(plotterTargets.length ? [() => {
                const target = choose(plotterTargets);
                return { kind: 'plotter', targetPlayer: target.id, royalUnits: opponentRoyals.get(target.id) };
            }] : []),
            () => ({ kind: 'defendor', label: 'Defendor: never lose an owned Castle to capture or rebellion' }),
            ...(!pacifistAssigned ? [pacifistChoice] : [])
        ];
        const objectives = [];
        while (objectives.length < 3) {
            const choice = choose(choices);
            const objective = choice();
            const points = 2 + Math.floor(Math.random() * 5);
            objectives.push({ ...objective, points: objective.kind === 'defendor' ? 4 :
                objective.kind === 'pacifist' ? 6 : points,
                completed: objective.kind === 'defendor' || objective.kind === 'pacifist' });
            if (objective.kind === 'defendor') choices.splice(choices.indexOf(choice), 1);
            if (objective.kind === 'pacifist') {
                pacifistAssigned = true;
                choices.splice(choices.indexOf(choice), 1);
                const homewrecker = choices.indexOf(homewreckerChoice);
                if (homewrecker >= 0) choices.splice(homewrecker, 1);
            }
            if (objective.kind === 'homewrecker') {
                const pacifist = choices.indexOf(pacifistChoice);
                if (pacifist >= 0) choices.splice(pacifist, 1);
            }
        }
        return objectives;
    });
    gameState.scores = gameState.objectives.map(objectives =>
        objectives.reduce((score, objective) => score + (objective.completed ? objective.points : 0), 0));
}

function recordPacifistAttack(attacker, defender) {
    if (attacker < 1 || attacker > PLAYERS.length || defender < 1 || defender > PLAYERS.length ||
        arePlayersFriendly(attacker, defender)) return;
    gameState.objectives[attacker - 1].forEach(objective => {
        if (objective.kind === 'pacifist') objective.attackedPlayer = true;
    });
}

function recordPacifistBattle(group) {
    if (group.type !== 'TARGET') return;
    group.candidates.filter(candidate => !candidate.isStationary && getCombatContents(candidate).length)
        .forEach(attacker => group.candidates.filter(defender => defender.isStationary &&
            attacker.visibleTargetIds?.includes(defender.pieceId))
            .forEach(defender => recordPacifistAttack(attacker.player, defender.player)));
}

function recordDefendorCastleLoss(player) {
    if (player < 1 || player > PLAYERS.length) return;
    gameState.objectives[player - 1].forEach(objective => {
        if (objective.kind === 'defendor') objective.castleLost = true;
    });
}

function getBuilderProgress(playerId) {
    const progress = gameState.builderProgress?.[playerId - 1] || { castles: [], resources: [] };
    return {
        castles: Math.min(3, new Set(progress.castles || []).size),
        resources: Math.min(3, new Set(progress.resources || []).size)
    };
}

function getObjectiveLabel(objective, playerId = null) {
    if ((objective.kind === 'defendor' && objective.castleLost) ||
        (objective.kind === 'pacifist' && objective.attackedPlayer)) {
        return `${objective.label} (failed permanently)`;
    }
    if (objective.kind === 'plotter') {
        return `Plotter: ${PLAYERS[objective.targetPlayer - 1].name}'s King and Queen are dead or your prisoners`;
    }
    if (objective.kind === 'builder') {
        const progress = getBuilderProgress(playerId || gameState.turnIndex + 1);
        return `Builder: upgrade Castles ${progress.castles}/3 and resources ${progress.resources}/3`;
    }
    if (objective.kind === 'homewrecker') return `Homewrecker: ${PLAYERS[objective.targetPlayer - 1].name} is a Horde`;
    if (objective.kind === 'defeat') return `${PLAYERS[objective.targetPlayer - 1].name} is defeated`;
    if (objective.kind === 'protector') return `Protector: ${PLAYERS[objective.targetPlayer - 1].name} is defeated`;
    if (objective.kind === 'death' && !objective.self) {
        const subject = objective.unitType === 'queen' ? `queen ${objective.unitName}` : 'king';
        return `${PLAYERS[objective.targetPlayer - 1].name} ${subject} is dead`;
    }
    if (objective.kind === 'conquer' || objective.kind === 'lose') {
        const castle = `${PLAYERS[objective.castlePlayer - 1].name} castle ${objective.castleLetter} (${coordsToNotation(...objective.castleSquare)})`;
        return objective.kind === 'conquer' ? `Control ${castle}` : `You lost ${castle}`;
    }
    return objective.label;
}

function updateObjectiveScores() {
    const livingUnitIds = new Set();
    const livingUnits = new Map();
    const castleOwners = new Map();
    const armies = [0, 0, 0, 0];
    const royalPrisoners = [[], [], [], []];
    const visit = (piece, onBoard) => {
        getPieceContents(piece).forEach(unit => {
            livingUnitIds.add(unit.id);
            livingUnits.set(unit.id, unit);
            if (onBoard && unit.castleId) castleOwners.set(unit.castleId, piece.player);
            if (piece.player < 1 || piece.player > 4) return;
            if (isPrisoner(unit)) {
                if (unit.prisonerOf === piece.player && unit.originalPlayer >= 1 &&
                    unit.originalPlayer <= PLAYERS.length && unit.originalPlayer !== piece.player &&
                    ['k', 'q'].includes(getUnitType(unit))) royalPrisoners[piece.player - 1].push(unit);
            } else if (getUnitType(unit) !== 'r') {
                armies[piece.player - 1]++;
            }
        });
    };
    gameState.board.flat().flatMap(getSquarePieces).forEach(piece => visit(piece, true));
    gameState.retreating.forEach((entries, index) => entries.forEach(entry =>
        visit({ player: entry.player || index + 1, contents: entry.contents }, false)));
    const provinceOwners = getProvinceOwners(gameState.board);
    const provinces = PLAYERS.map(player => provinceOwners.filter(owner => owner === player.id).length);
    const gold = PLAYERS.map((_, index) => gameState.resources[index]?.gold || 0);
    const leads = (values, index) => values[index] > 0 && gameState.activePlayers.every((active, other) =>
        !active || gameState.eliminated[other] || other === index || values[index] > values[other]);
    gameState.scores = gameState.objectives.map((objectives, index) =>
        objectives.reduce((score, objective) => {
            switch (objective.kind) {
                case 'defeat':
                case 'protector':
                    objective.completed = gameState.eliminated[objective.targetPlayer - 1];
                    break;
                case 'death':
                    objective.completed = !livingUnitIds.has(objective.unitId);
                    break;
                case 'clean-dynasty': {
                    const royals = objective.royalUnits || [];
                    objective.completed = royals.some(unit => unit.type === 'k') &&
                        royals.some(unit => unit.type === 'q') &&
                        royals.every(unit => livingUnitIds.has(unit.id));
                    break;
                }
                case 'plotter': {
                    const royals = objective.royalUnits || [];
                    objective.completed = royals.some(unit => unit.type === 'k') &&
                        royals.some(unit => unit.type === 'q') &&
                        royals.every(unit => {
                            const living = livingUnits.get(unit.id);
                            return !living || (isPrisoner(living) && living.prisonerOf === index + 1);
                        });
                    break;
                }
                case 'conquer':
                    objective.completed = castleOwners.get(objective.castleId) === index + 1;
                    break;
                case 'lose':
                    objective.completed = castleOwners.get(objective.castleId) !== index + 1;
                    break;
                case 'expansionist':
                    objective.completed = leads(provinces, index);
                    break;
                case 'richest':
                    objective.completed = leads(gold, index);
                    break;
                case 'army':
                    objective.completed = leads(armies, index);
                    break;
                case 'builder':
                    const progress = getBuilderProgress(index + 1);
                    objective.completed = progress.castles >= 3 && progress.resources >= 3;
                    break;
                case 'defendor':
                    objective.completed = !objective.castleLost;
                    break;
                case 'pacifist':
                    objective.completed = !objective.attackedPlayer;
                    break;
                case 'homewrecker':
                    objective.completed = gameState.horde[objective.targetPlayer - 1];
                    break;
                case 'monopolist': {
                    const sites = gameState.provinceResources.flatMap((_, province) =>
                        getProvinceResources(gameState.provinceResources, province)
                            .filter(resource => resource.type === objective.resourceType)
                            .map(() => provinceOwners[province]));
                    objective.completed = sites.length > 0 && sites.every(owner => owner === index + 1);
                    break;
                }
                case 'bounty':
                    objective.completed ||= royalPrisoners[index].some(unit =>
                        Number.isInteger(unit.prisonerSinceRound) &&
                        gameState.round - 1 - unit.prisonerSinceRound >= 8);
                    break;
            }
            return score + (objective.completed ? objective.points : 0);
        }, gameState.missionPoints?.[index] || 0));
}

function resolveObjectiveRound() {
    let defeated;
    do {
        updateObjectiveScores();
        defeated = [];
        gameState.scores.forEach((score, index) => {
            if (gameState.activePlayers[index] && !gameState.eliminated[index] && score <= -20) {
                defeated.push(index);
            }
        });
        defeated.forEach(index => {
            gameState.eliminated[index] = true;
            logAction(`<b>PLAYER DEFEATED!</b> ${PLAYERS[index].name} reached ${gameState.scores[index]} points.`);
        });
    } while (defeated.length);
    const winners = gameState.scores.map((score, index) =>
        gameState.activePlayers[index] && !gameState.eliminated[index] && score >= 20 ? index : null
    ).filter(index => index !== null);
    const draw = gameState.activePlayers.every((active, index) => !active || gameState.eliminated[index]);
    return { winners, draw };
}
