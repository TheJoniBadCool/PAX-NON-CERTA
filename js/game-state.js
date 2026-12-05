class GameState {
    constructor() {
        this.reset();
    }

    reset() {
        this.board = [];
        this.biomes = [];
        this.mapSeed = '';
        this.hillHeld = [];
        this.boardSize = 12;
        this.fogSight = 'small';
        this.eliminated = [false, false, false, false];
        this.capitalTowerIds = [null, null, null, null];
        this.horde = [false, false, false, false];
        this.turnIndex = 0;
        this.round = 1;
        this.phase = 'PLANNING';
        this.startingPosition = 'agreement';
        this.startingArmy = 'default';
        this.startingProvinceCount = 1;
        this.startingProvinces = [null, null, null, null];
        this.startingProvinceExtras = [[], [], [], []];
        this.startingConfirmed = [false, false, false, false];
        this.activePlayers = [true, true, true, true];
        this.plans = [[], [], [], []];
        this.movementPaths = [[], [], [], []];
        this.tracingPathId = null;
        this.pendingPathAction = null;
        this.selectedSquare = null;
        this.validMoves = [];
        this.lockedPieceIds = new Set();
        this.pendingMerge = null;
        this.selectedHeldPiece = null;
        this.pendingTransfer = null;
        this.retreating = [[], [], [], []];
        this.deadPieces = [[], [], [], []];
        this.sieges = [];
        this.progressionMode = 'zero';
        this.nextUnitSequence = [1, 1, 1, 1];
        this.customSetupBoard = null;
        this.customSetupPlayer = 0;
        this.customSetupType = 'p';
        this.multiplayer = false;
        this.committed = [false, false, false, false];
        this.planningTimeSeconds = 40;
        this.planningDeadline = null;
        this.autoBattles = false;
        this.diplomacy = createDiplomacyState();
        this.diplomacyReviewer = null;
        this.resourceTrades = [];
        this.nextResourceTradeId = 1;
        this.objectives = [[], [], [], []];
        this.builderProgress = [1, 2, 3, 4].map(() => ({ castles: [], resources: [] }));
        this.scores = [0, 0, 0, 0];
        this.victoryPoints = 24;
        this.defeatPoints = -24;
        this.missionBatches = [null, null, null, null];
        this.missionPoints = [0, 0, 0, 0];
        this.pendingCapture = null;
        this.pendingBattle = null;
        this.captureRecipient = null;
        this.pendingSpoils = null;
        this.resourceMode = '16';
        this.resourceBalance = 'tiered';
        this.resourceCapitals = true;
        this.showResourcesToOthers = true;
        this.resourceProductionInterval = 1;
        this.provinceResources = Array(16).fill(null);
        this.provinceRecruitmentUsed = Array(16).fill(false);
        this.provinceFood = Array(16).fill(null);
        this.provinceFoodOwners = Array(16).fill(null);
        this.lastProvinceFoodRound = null;
        this.resources = createResourceStockpiles();
        this.lastResourceProductionRound = null;
        this.luckyCards = [[], [], [], []];
        this.objectiveIntel = [[], [], [], []];
        this.planningIntel = [[], [], [], []];
        this.intelPlans = [];
        this.nextLuckyCardId = 1;
        this.immobilizedUntilRound = [0, 0, 0, 0];
        this.forceMarch = [[], [], [], []];
        this.mercenaryContracts = [];
        this.mercenaryAuction = null;
        this.nextMercenaryAuctionId = 1;
        this.mercenaryPlanRevisions = [0, 0, 0, 0];
    }
}

function readScoreThresholds(prefix = '') {
    const victory = document.getElementById(`${prefix}victory-points`);
    const defeat = document.getElementById(`${prefix}defeat-points`);
    if (!victory.reportValidity() || !defeat.reportValidity()) return null;
    return { victoryPoints: Number(victory.value), defeatPoints: Number(defeat.value) };
}

function isMercenaryActionBlocked(player) {
    return Boolean(gameState.multiplayer && (gameState.mercenaryAuction ||
        gameState.mercenaryContracts?.some(contract =>
            contract.player === player && contract.pendingPlacement)));
}

function isPlayerImmobilized(player) {
    return (gameState.immobilizedUntilRound?.[player - 1] || 0) >= gameState.round;
}

function createDiplomacyState() {
    return [0, 1, 2, 3].flatMap(a => [0, 1, 2, 3].filter(b => b > a).map(b => ({
        players: [a, b], status: 'war', requestedBy: null, changedRound: 0
    })));
}

function recordDeadPieces(gameState, units) {
    units.forEach(unit => {
        const player = unit.originalPlayer || unit.player;
        if (player >= 1 && player <= gameState.deadPieces.length) {
            gameState.deadPieces[player - 1].push({ ...unit });
        }
    });
}
