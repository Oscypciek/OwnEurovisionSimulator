(() => {
    const ESC = window.ESC = window.ESC || {};

    const reducedMotionQuery = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    const prefersReducedMotion = () => Boolean(reducedMotionQuery && reducedMotionQuery.matches);

    // Subtle top fairy-light garland (tiny soft dots, slow breathing opacity)
    const garland = document.createElement('div');
    garland.className = 'festive-garland';
    garland.setAttribute('aria-hidden', 'true');
    const lightClasses = ['festive-light--gold', 'festive-light--ice', 'festive-light--warm'];
    for (let i = 0; i < 18; i++) {
        const dot = document.createElement('span');
        dot.className = `festive-light ${lightClasses[i % lightClasses.length]}`;
        garland.appendChild(dot);
    }
    document.body.prepend(garland);

    // Subtle canvas snowfall
    const canvas = document.createElement('canvas');
    canvas.id = 'snowCanvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);
    const ctx = canvas.getContext('2d');

    let flakes = [];
    let rafId = null;
    let width = 0;
    let height = 0;

    function createFlake(randomY = false) {
        const radius = 1.1 + Math.random() * 2.1;
        return {
            x: Math.random() * (width || window.innerWidth),
            y: randomY ? Math.random() * (height || window.innerHeight) : -10,
            radius,
            speedY: 0.35 + radius * 0.28 + Math.random() * 0.25,
            swayAmp: 0.25 + Math.random() * 0.45,
            swayFreq: 0.006 + Math.random() * 0.008,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.22 + (radius / 3.2) * 0.34
        };
    }

    function resizeCanvas() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        const targetCount = Math.min(48, Math.max(24, Math.floor((width * height) / 36000)));
        while (flakes.length < targetCount) flakes.push(createFlake(true));
        if (flakes.length > targetCount) flakes.length = targetCount;
    }

    function tick() {
        if (!ctx || !document.body.classList.contains('festive-theme') || document.hidden || prefersReducedMotion()) {
            rafId = null;
            return;
        }
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < flakes.length; i++) {
            const f = flakes[i];
            f.phase += f.swayFreq;
            f.y += f.speedY;
            f.x += Math.sin(f.phase) * f.swayAmp;

            if (f.y > height + 8) {
                flakes[i] = createFlake(false);
                continue;
            }
            if (f.x > width + 8) f.x = -8;
            else if (f.x < -8) f.x = width + 8;

            ctx.beginPath();
            ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(240, 248, 255, ${f.alpha.toFixed(2)})`;
            ctx.fill();
        }
        rafId = requestAnimationFrame(tick);
    }

    function startSnow() {
        if (prefersReducedMotion() || !document.body.classList.contains('festive-theme')) return;
        resizeCanvas();
        if (!rafId) rafId = requestAnimationFrame(tick);
    }

    function stopSnow() {
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
        if (ctx) ctx.clearRect(0, 0, width, height);
    }

    const toggleBtn = document.getElementById('toggleFestiveMode');

    function updateFestiveButton() {
        if (!toggleBtn) return;
        const active = document.body.classList.contains('festive-theme');
        toggleBtn.className = active
            ? 'btn btn-info btn-sm text-white'
            : 'btn btn-outline-info btn-sm';
        toggleBtn.innerHTML = active
            ? '<i class="bi bi-snow2"></i>Winter ON'
            : '<i class="bi bi-snow2"></i>Winter OFF';
    }

    function setFestiveEnabled(enabled, persist = true) {
        document.body.classList.toggle('festive-theme', enabled);
        if (persist) {
            localStorage.setItem('festiveMode', enabled ? 'enabled' : 'disabled');
        }
        updateFestiveButton();
        if (enabled) startSnow();
        else stopSnow();
    }

    // Default ON automatically in December/January unless the user explicitly turned it off
    const saved = localStorage.getItem('festiveMode');
    const month = new Date().getMonth();
    const isHolidaySeason = month === 11 || month === 0;
    const initialEnabled = saved ? saved === 'enabled' : isHolidaySeason;

    setFestiveEnabled(initialEnabled, false);

    toggleBtn?.addEventListener('click', () => {
        const next = !document.body.classList.contains('festive-theme');
        setFestiveEnabled(next, true);
    });

    window.addEventListener('resize', () => {
        if (document.body.classList.contains('festive-theme')) resizeCanvas();
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopSnow();
        else if (document.body.classList.contains('festive-theme')) startSnow();
    });

    ESC.festive = { setFestiveEnabled };
})();
