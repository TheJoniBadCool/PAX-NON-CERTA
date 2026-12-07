const territoryMapCache = new Map();

function createSeededRandom(seed) {
    let state = 2166136261;
    for (const character of String(seed)) {
        state = Math.imul(state ^ character.charCodeAt(0), 16777619);
    }
    return () => {
        state += 0x6D2B79F5;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

function createTerritoryMap(size, seed) {
    if (!Number.isInteger(size) || size < 4 || size > 32) {
        throw new Error(`Unsupported territory map size: ${size}`);
    }
    const random = createSeededRandom(`${seed}:voronoi-v1`);
    const sites = Array.from({ length: size * size }, (_, id) => ({
        x: id % size + 0.2 + random() * 0.6,
        y: Math.floor(id / size) + 0.2 + random() * 0.6
    }));
    const cells = sites.map((site, id) => {
        let polygon = [[0, 0], [size, 0], [size, size], [0, size]];
        // Clip against each perpendicular bisector's nearest-site half-plane.
        sites.forEach((other, otherId) => {
            if (id === otherId) return;
            const dx = other.x - site.x, dy = other.y - site.y;
            const limit = (other.x * other.x + other.y * other.y -
                site.x * site.x - site.y * site.y) / 2;
            const clipped = [];
            for (let i = 0; i < polygon.length; i++) {
                const a = polygon[i], b = polygon[(i + 1) % polygon.length];
                const da = a[0] * dx + a[1] * dy - limit;
                const db = b[0] * dx + b[1] * dy - limit;
                if (da <= 0) clipped.push(a);
                if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
                    const t = da / (da - db);
                    clipped.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
                }
            }
            polygon = clipped;
        });
        const left = Math.min(...polygon.map(p => p[0]));
        const top = Math.min(...polygon.map(p => p[1]));
        const width = Math.max(...polygon.map(p => p[0])) - left;
        const height = Math.max(...polygon.map(p => p[1])) - top;
        let area = 0, centerX = 0, centerY = 0;
        polygon.forEach((a, i) => {
            const b = polygon[(i + 1) % polygon.length];
            const cross = a[0] * b[1] - b[0] * a[1];
            area += cross;
            centerX += (a[0] + b[0]) * cross;
            centerY += (a[1] + b[1]) * cross;
        });
        const center = { x: centerX / (3 * area), y: centerY / (3 * area) };
        const clearance = Math.min(...polygon.map((a, i) => {
            const b = polygon[(i + 1) % polygon.length];
            return ((b[0] - a[0]) * (center.y - a[1]) - (b[1] - a[1]) * (center.x - a[0])) /
                Math.hypot(b[0] - a[0], b[1] - a[1]);
        }));
        // Fit an axis-aligned icon square at the polygon centroid, not the jittered seed.
        const unitSize = Math.min(0.98, ...polygon.map((a, i) => {
            const b = polygon[(i + 1) % polygon.length];
            const dx = b[0] - a[0], dy = b[1] - a[1];
            return 1.84 * (dx * (center.y - a[1]) - dy * (center.x - a[0])) /
                (Math.abs(dx) + Math.abs(dy));
        }));
        return { id, site, center, polygon, left, top, width, height, clearance, unitSize, neighbors: [] };
    });
    const delaunayEdges = [];
    const borders = [];
    // Positive-length shared Voronoi edges define the clipped Delaunay dual.
    cells.forEach(cell => {
        cell.polygon.forEach((a, index) => {
            const b = cell.polygon[(index + 1) % cell.polygon.length];
            if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-8) return;
            const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
            const distance = (x - cell.site.x) ** 2 + (y - cell.site.y) ** 2;
            const neighbor = sites.findIndex((site, id) => id !== cell.id &&
                Math.abs((x - site.x) ** 2 + (y - site.y) ** 2 - distance) < 1e-7);
            if (neighbor >= 0) {
                if (cell.id > neighbor) return;
                cell.neighbors.push(neighbor);
                cells[neighbor].neighbors.push(cell.id);
                delaunayEdges.push([cell.id, neighbor]);
            }
            borders.push({ from: a, to: b, cells: [cell.id, neighbor] });
        });
    });
    const provinceOf = id => {
        const r = Math.floor(id / size), c = id % size;
        return (Math.ceil((r + 1) * 4 / size) - 1) * 4 + Math.ceil((c + 1) * 4 / size) - 1;
    };
    const provinceNeighbors = Array.from({ length: 16 }, () => new Set());
    delaunayEdges.forEach(([a, b]) => {
        const first = provinceOf(a), second = provinceOf(b);
        if (first !== second) {
            provinceNeighbors[first].add(second);
            provinceNeighbors[second].add(first);
        }
    });
    const pieceSize = Math.min(...cells.map(cell => cell.unitSize));
    return { size, seed: String(seed), cells, pieceSize, delaunayEdges, borders,
        provinceNeighbors: provinceNeighbors.map(neighbors => [...neighbors].sort((a, b) => a - b)) };
}

function getTerritoryMap(size = gameState.boardSize, seed = gameState.mapSeed) {
    const key = `${size}:${seed}`;
    if (!territoryMapCache.has(key)) {
        if (territoryMapCache.size >= 8) territoryMapCache.delete(territoryMapCache.keys().next().value);
        territoryMapCache.set(key, createTerritoryMap(size, seed));
    }
    return territoryMapCache.get(key);
}

function getTerritoryNeighbors(r, c, map = getTerritoryMap()) {
    return map.cells[r * map.size + c].neighbors.map(id => [Math.floor(id / map.size), id % map.size]);
}

function getTerritoriesInRange(from, radius, map = getTerritoryMap(), canTraverse = () => true) {
    const start = from[0] * map.size + from[1];
    const queue = [{ id: start, distance: 0 }];
    const seen = new Set([start]);
    for (let i = 0; i < queue.length; i++) {
        const entry = queue[i];
        if (entry.distance >= radius || entry.distance && !canTraverse(
            [Math.floor(entry.id / map.size), entry.id % map.size])) continue;
        for (const id of map.cells[entry.id].neighbors) {
            if (seen.has(id)) continue;
            seen.add(id);
            queue.push({ id, distance: entry.distance + 1 });
        }
    }
    return queue.map(({ id, distance }) => ({
        square: [Math.floor(id / map.size), id % map.size], distance
    }));
}

function getTerritoryDistance(from, to, map = getTerritoryMap()) {
    const target = to[0] * map.size + to[1];
    const start = from[0] * map.size + from[1];
    const queue = [{ id: start, distance: 0 }];
    const seen = new Set([start]);
    for (let i = 0; i < queue.length; i++) {
        const { id, distance } = queue[i];
        if (id === target) return distance;
        for (const next of map.cells[id].neighbors) {
            if (seen.has(next)) continue;
            seen.add(next);
            queue.push({ id: next, distance: distance + 1 });
        }
    }
    return Infinity;
}

function getTerritoryCenter(square, map = getTerritoryMap()) {
    return map.cells[square[0] * map.size + square[1]].center;
}

function getProvinceDistance(from, to, map = getTerritoryMap()) {
    const queue = [{ province: from, distance: 0 }];
    const seen = new Set([from]);
    for (let i = 0; i < queue.length; i++) {
        const { province, distance } = queue[i];
        if (province === to) return distance;
        for (const next of map.provinceNeighbors[province]) {
            if (seen.has(next)) continue;
            seen.add(next);
            queue.push({ province: next, distance: distance + 1 });
        }
    }
    return Infinity;
}

function prepareTerritoryBoard(container, map = getTerritoryMap()) {
    container.classList.add('territory-board');
    const lines = map.borders.map(border => {
        const province = id => (Math.ceil((Math.floor(id / map.size) + 1) * 4 / map.size) - 1) * 4 +
            Math.ceil((id % map.size + 1) * 4 / map.size) - 1;
        const boundary = border.cells[1] < 0 ||
            province(border.cells[0]) !== province(border.cells[1]);
        return `<path d="M${border.from.join(',')}L${border.to.join(',')}" stroke="${boundary ? '#161e16' : '#38432c'}" stroke-width="${boundary ? 0.055 : 0.018}"/>`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${map.size} ${map.size}" fill="none">${lines}</svg>`;
    container.style.setProperty('--territory-borders', `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
}

function positionTerritorySquare(square, r, c, map = getTerritoryMap()) {
    const cell = map.cells[r * map.size + c];
    square.style.left = `${cell.left / map.size * 100}%`;
    square.style.top = `${cell.top / map.size * 100}%`;
    square.style.width = `${cell.width / map.size * 100}%`;
    square.style.height = `${cell.height / map.size * 100}%`;
    square.style.clipPath = `polygon(${cell.polygon.map(([x, y]) =>
        `${(x - cell.left) / cell.width * 100}% ${(y - cell.top) / cell.height * 100}%`).join(',')})`;
    square.style.setProperty('--site-x', `${(cell.center.x - cell.left) / cell.width * 100}%`);
    square.style.setProperty('--site-y', `${(cell.center.y - cell.top) / cell.height * 100}%`);
    square.style.setProperty('--unit-width', `${cell.unitSize / cell.width * 100}%`);
    square.style.setProperty('--unit-height', `${cell.unitSize / cell.height * 100}%`);
    square.style.setProperty('--unit-font', `${cell.unitSize / cell.width * 100}cqw`);
    square.style.setProperty('--piece-width', `${map.pieceSize / cell.width * 100}%`);
    square.style.setProperty('--piece-height', `${map.pieceSize / cell.height * 100}%`);
}
