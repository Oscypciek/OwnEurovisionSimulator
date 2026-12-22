const reducedMotionQuery = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
const prefersReducedMotion = () => Boolean(reducedMotionQuery && reducedMotionQuery.matches);

const BULB_PALETTE = ['gold', 'amber', 'ice', 'crimson', 'emerald'];
const GARLAND_SWAGS = 4;
const BULBS_PER_SWAG = 6; // 24 bulbs total across the viewport

let canvas = null;
let ctx = null;
let garlandEl = null;
let flakes = [];
let rafId = null;
let lastFrameTime = 0;
let windClock = 0;
let width = 0;
let height = 0;
let toggleBtn = null;
let festiveInitialized = false;

function buildGarland() {
    const container = document.createElement('div');
    container.className = 'festive-garland';
    container.id = 'festiveGarland';
    container.setAttribute('aria-hidden', 'true');

    // Delicate curved catenary wire across the top of the viewport (4 graceful swags)
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'festive-garland-wire');
    svg.setAttribute('viewBox', '0 0 1440 44');
    svg.setAttribute('preserveAspectRatio', 'none');

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute(
        'd',
        'M0,4 Q180,34 360,8 Q540,34 720,8 Q900,34 1080,8 Q1260,34 1440,4'
    );
    path.setAttribute('fill', 'none');
    svg.appendChild(path);
    container.appendChild(svg);

    // Place bulbs accurately along each quadratic Bézier swag arc
    let bulbIdx = 0;
    for (let s = 0; s < GARLAND_SWAGS; s++) {
        const y0 = s === 0 ? 4 : 8;
        const yc = 34;
        const y1 = s === GARLAND_SWAGS - 1 ? 4 : 8;
        const xStart = (s / GARLAND_SWAGS) * 100;
        const segWidth = 100 / GARLAND_SWAGS;

        for (let b = 0; b < BULBS_PER_SWAG; b++) {
            // Evenly inset along the curve so bulbs sit nicely on the swag
            const t = (b + 0.5) / BULBS_PER_SWAG;
            const oneMinusT = 1 - t;
            const xPct = xStart + t * segWidth;
            const yPx = oneMinusT * oneMinusT * y0 + 2 * oneMinusT * t * yc + t * t * y1;

            const color = BULB_PALETTE[bulbIdx % BULB_PALETTE.length];
            const bulb = document.createElement('span');
            bulb.className = `festive-bulb festive-bulb--${color}`;
            bulb.style.left = `${xPct.toFixed(3)}%`;
            bulb.style.top = `${yPx.toFixed(1)}px`;
            // Smooth staggered breathing duration & phase (3.6s–5.4s, never harsh blinking)
            const duration = 3.6 + ((bulbIdx * 7) % 5) * 0.45;
            const delay = -((bulbIdx * 0.63) % duration);
            bulb.style.animationDuration = `${duration.toFixed(2)}s`;
            bulb.style.animationDelay = `${delay.toFixed(2)}s`;
            container.appendChild(bulb);
            bulbIdx++;
        }
    }

    return container;
}

function createFlake(layer, randomY = false) {
    const w = width || window.innerWidth;
    const h = height || window.innerHeight;
    const x = Math.random() * w;
    const y = randomY ? Math.random() * h : -(12 + Math.random() * 24);

    if (layer === 2) {
        // Foreground softly blurred bokeh flakes
        const radius = 4.6 + Math.random() * 4.2;
        return {
            layer: 2,
            x,
            y,
            radius,
            speedY: 0.95 + Math.random() * 0.7,
            driftX: 0.12 + Math.random() * 0.16,
            swayAmp: 0.42 + Math.random() * 0.48,
            swayFreq: 0.008 + Math.random() * 0.007,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.18 + Math.random() * 0.18,
            tint: Math.random() < 0.35 ? 'warm' : (Math.random() < 0.6 ? 'ice' : 'white')
        };
    }

    if (layer === 1) {
        // Mid-depth drifting flakes
        const radius = 1.9 + Math.random() * 1.4;
        return {
            layer: 1,
            x,
            y,
            radius,
            speedY: 0.62 + Math.random() * 0.55,
            driftX: 0.08 + Math.random() * 0.12,
            swayAmp: 0.3 + Math.random() * 0.38,
            swayFreq: 0.01 + Math.random() * 0.009,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.42 + Math.random() * 0.32,
            tint: Math.random() < 0.22 ? 'warm' : (Math.random() < 0.55 ? 'ice' : 'white')
        };
    }

    // Layer 0: Crisp tiny distant flakes
    const radius = 0.85 + Math.random() * 0.85;
    return {
        layer: 0,
        x,
        y,
        radius,
        speedY: 0.28 + Math.random() * 0.32,
        driftX: 0.03 + Math.random() * 0.06,
        swayAmp: 0.12 + Math.random() * 0.18,
        swayFreq: 0.007 + Math.random() * 0.007,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.26 + Math.random() * 0.28,
        tint: Math.random() < 0.4 ? 'ice' : 'white'
    };
}

function populateFlakes() {
    const area = (width || window.innerWidth) * (height || window.innerHeight);
    const total = Math.min(92, Math.max(46, Math.floor(area / 18500)));
    const bokehCount = Math.max(7, Math.min(13, Math.round(total * 0.14)));
    const midCount = Math.round(total * 0.36);
    const farCount = Math.max(18, total - bokehCount - midCount);

    const next = [];
    for (let i = 0; i < farCount; i++) next.push(createFlake(0, true));
    for (let i = 0; i < midCount; i++) next.push(createFlake(1, true));
    for (let i = 0; i < bokehCount; i++) next.push(createFlake(2, true));
    flakes = next;
}

function resizeCanvas() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    if (flakes.length === 0) {
        populateFlakes();
    } else {
        // Keep existing particles inside updated viewport bounds
        for (let i = 0; i < flakes.length; i++) {
            if (flakes[i].x > width) flakes[i].x = Math.random() * width;
            if (flakes[i].y > height) flakes[i].y = Math.random() * height;
        }
    }
}

function getFlakeRgb(tint, isDark) {
    if (isDark) {
        if (tint === 'warm') return '255, 245, 224';
        if (tint === 'ice') return '186, 230, 253';
        return '241, 248, 255';
    }
    // Crisp glacier-blue palette visible against light frosted backgrounds
    if (tint === 'warm') return '116, 168, 214';
    if (tint === 'ice') return '56, 134, 206';
    return '84, 152, 216';
}

function tick(now) {
    if (!ctx || !canvas || !document.body.classList.contains('festive-theme') || document.hidden || prefersReducedMotion()) {
        rafId = null;
        lastFrameTime = 0;
        return;
    }

    const dtMs = lastFrameTime ? Math.min(32, Math.max(8, now - lastFrameTime)) : 16.67;
    lastFrameTime = now;
    const dt = dtMs / 16.67;
    windClock += dtMs * 0.00045;

    const globalBreeze = Math.sin(windClock) * 0.28 + Math.sin(windClock * 0.43) * 0.14;
    const isDark = document.body.classList.contains('dark-mode');

    ctx.clearRect(0, 0, width, height);

    for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.phase += f.swayFreq * dt;
        f.y += f.speedY * dt;
        f.x += (Math.sin(f.phase) * f.swayAmp + globalBreeze * (0.4 + f.layer * 0.45) + f.driftX) * dt;

        const pad = f.radius + 10;
        if (f.y > height + pad) {
            flakes[i] = createFlake(f.layer, false);
            continue;
        }
        if (f.x > width + pad) f.x = -pad;
        else if (f.x < -pad) f.x = width + pad;

        const rgb = getFlakeRgb(f.tint, isDark);
        const alpha = isDark ? f.alpha : Math.min(0.68, f.alpha * 1.05);

        if (f.layer === 2) {
            // Soft bokeh orb using radial gradient (smooth 60fps without shadowBlur stalls)
            const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius);
            grad.addColorStop(0, `rgba(${rgb}, ${(alpha * 1.15).toFixed(3)})`);
            grad.addColorStop(0.48, `rgba(${rgb}, ${(alpha * 0.55).toFixed(3)})`);
            grad.addColorStop(1, `rgba(${rgb}, 0)`);
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
            ctx.fillStyle = grad;
            ctx.fill();
        } else if (f.layer === 1) {
            // Mid flake with delicate soft edge
            const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius * 1.35);
            grad.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
            grad.addColorStop(0.65, `rgba(${rgb}, ${(alpha * 0.5).toFixed(3)})`);
            grad.addColorStop(1, `rgba(${rgb}, 0)`);
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.radius * 1.35, 0, Math.PI * 2);
            ctx.fillStyle = grad;
            ctx.fill();
        } else {
            // Crisp distant star-like snowflake
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
            ctx.fill();
        }
    }

    rafId = requestAnimationFrame(tick);
}

function startSnowLoop() {
    if (!canvas || !ctx || prefersReducedMotion() || document.hidden || !document.body.classList.contains('festive-theme')) {
        return;
    }
    resizeCanvas();
    if (!rafId) {
        lastFrameTime = 0;
        rafId = requestAnimationFrame(tick);
    }
}

function stopSnowLoop() {
    if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
    }
    lastFrameTime = 0;
    if (ctx && canvas) {
        ctx.clearRect(0, 0, width, height);
    }
}

function mountFestiveOverlays() {
    if (!garlandEl || !garlandEl.isConnected) {
        document.getElementById('festiveGarland')?.remove();
        garlandEl = buildGarland();
        document.body.prepend(garlandEl);
    }

    if (!prefersReducedMotion() && (!canvas || !canvas.isConnected)) {
        document.getElementById('snowCanvas')?.remove();
        canvas = document.createElement('canvas');
        canvas.id = 'snowCanvas';
        canvas.setAttribute('aria-hidden', 'true');
        document.body.prepend(canvas);
        ctx = canvas.getContext('2d');
        flakes = [];
    }

    startSnowLoop();
}

function teardownFestiveOverlays() {
    stopSnowLoop();
    if (canvas) {
        canvas.remove();
        canvas = null;
    }
    ctx = null;
    flakes = [];
    if (garlandEl) {
        garlandEl.remove();
        garlandEl = null;
    }
}

function updateFestiveButton() {
    if (!toggleBtn) return;
    const active = document.body.classList.contains('festive-theme');
    toggleBtn.className = active
        ? 'btn btn-outline-primary btn-sm festive-toggle-active'
        : 'btn btn-outline-secondary btn-sm';
    toggleBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    toggleBtn.innerHTML = active
        ? '<i class="bi bi-snow2" aria-hidden="true"></i>Winter ON'
        : '<i class="bi bi-snow2" aria-hidden="true"></i>Winter OFF';
}

export function setFestiveEnabled(enabled, persist = true) {
    document.body.classList.toggle('festive-theme', enabled);
    if (persist) {
        localStorage.setItem('festiveMode', enabled ? 'enabled' : 'disabled');
    }
    updateFestiveButton();
    if (enabled) {
        mountFestiveOverlays();
    } else {
        teardownFestiveOverlays();
    }
}

export function initFestive() {
    if (festiveInitialized) return;
    festiveInitialized = true;

    toggleBtn = document.getElementById('toggleFestiveMode');

    // Keep snow/winter/festive visual effects OFF by default unless user explicitly turns them on
    const saved = localStorage.getItem('festiveMode');
    const initialEnabled = saved === 'enabled';

    setFestiveEnabled(initialEnabled, false);

    toggleBtn?.addEventListener('click', () => {
        const next = !document.body.classList.contains('festive-theme');
        setFestiveEnabled(next, true);
    });

    window.addEventListener('resize', () => {
        if (document.body.classList.contains('festive-theme') && canvas) {
            resizeCanvas();
        }
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            stopSnowLoop();
        } else if (document.body.classList.contains('festive-theme')) {
            startSnowLoop();
        }
    });

    reducedMotionQuery?.addEventListener?.('change', () => {
        if (!document.body.classList.contains('festive-theme')) return;
        if (prefersReducedMotion()) {
            stopSnowLoop();
            if (canvas) {
                canvas.remove();
                canvas = null;
                ctx = null;
                flakes = [];
            }
        } else {
            mountFestiveOverlays();
        }
    });

    window.ESC = Object.assign(window.ESC || {}, {
        festive: { setFestiveEnabled }
    });
}
