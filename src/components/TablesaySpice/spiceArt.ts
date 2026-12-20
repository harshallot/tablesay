// The approved 420 × 306 artwork, kept independent of the page and React.
export function createSpiceArt(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context)
        return null;
    const c = context;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const { sin, cos, PI } = Math, clamp = (x: number) => Math.min(1, Math.max(0, x)), mix = (a: number, b: number, t: number) => a + (b - a) * t, smooth = (x: number) => x * x * (3 - 2 * x);
    let level = -1, heat = 0, start = 0, from = 0, goal = 0, duration = 1, t = 0, last = 0, anim = 0;
    const peppers = Array.from({ length: 4 }, () => ({ x: 0, y: 0, s: 0, r: 0, a: 0, b: 0, k: 0, angle: 0, X: 0, Y: 0, R: 0, S: 0 }));
    function select(n: number, restart = false) {
        if (n === level && !restart)
            return;
        if (restart) {
            heat = 0;
            peppers.forEach(p => p.s = 0);
        }
        level = n;
        start = performance.now();
        from = heat;
        goal = [0, 0, .64, .82, 1][n] ?? 0;
        duration = goal > from ? 850 + 950 * (goal - from) : goal ? 570 : 240;
        peppers.forEach((p, i) => {
            let d = i - (n - 1) / 2, x = d * ([0, 0, 57, 56, 51][n] ?? 0), y = 10 * d * d - 4 * n;
            if (p.s < .01) {
                p.x = x;
                p.y = y + 13;
                p.r = -.18;
            }
            p.a = p.x;
            p.b = p.y;
            p.k = p.s;
            p.angle = p.r;
            p.X = i < n ? x : p.x;
            p.Y = i < n ? y : p.y + 8;
            p.R = .12 + d * .08;
            p.S = i < n ? ([0, 1.15, 1, .94, .86][n] ?? 0) : 0;
        });
        schedule();
    }
    function gradient(y: number, h: number, ...colors: string[]) {
        let g = c.createLinearGradient(0, y, 0, h);
        colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
        return g;
    }
    function path(d: string, color: string | CanvasGradient) {
        c.fillStyle = color;
        c.fill(new Path2D(d));
    }
    function oval(x: number, y: number, w: number, h: number, color: string | CanvasGradient) {
        c.fillStyle = color;
        c.beginPath();
        c.ellipse(x, y, w, h, 0, 0, PI * 2);
        c.fill();
    }
    function chilli() {
        path('M-23 -29C-25 -60 22 -61 25 -32C31 11 4 43 -38 51Q-51 53 -42 44C-17 20 -22 -3 -23 -29', gradient(-45, 48, '#dd2414', '#ba1411', '#891515'));
        path('M-22 -28C-25 -52 12 -57 15 -29C20 8 -5 37 -41 49C-47 50 -44 46 -39 41C-17 19 -21 -6 -22 -28', gradient(-40, 45, '#ff6e33', '#ff351a', '#ef1d11'));
        path('M-14 -24C-13 -31 -6 -31 -7 -24Q-7 -15 -10 -7Q-14 -3 -14 -9Z', '#ffd4a1');
        oval(-14, 0, 2, 3, '#ffb46e');
        path('M-24 -27C-25 -42 -16 -52 -3 -51C-3 -61 1 -69 9 -73Q17 -75 16 -66Q5 -61 5 -51C20 -50 25 -38 25 -26Q14 -29 9 -36Q7 -29 -1 -25Q-8 -28 -11 -36Q-15 -30 -24 -27', '#0b4933');
        path('M-23 -33Q-20 -51 -2 -51Q-1 -66 10 -72Q15 -72 13 -69Q0 -61 2 -48Q-5 -45 -3 -31Q-10 -35 -11 -42Z', '#33813c');
        path('M-15 -42Q-10 -49 -4 -47Q-11 -44 -15 -42', '#b0d765');
    }
    function backlight(light: number, wave: number) {
        if (light <= 0)
            return;
        c.save();
        let pulse = .94 + .04 * sin(wave) + .02 * sin(wave * 2 + .3);
        c.globalAlpha = light;
        c.lineJoin = 'round';
        let body = new Path2D('M-23 -29C-25 -60 22 -61 25 -32C31 11 4 43 -38 51Q-51 53 -42 44C-17 20 -22 -3 -23 -29');
        let crown = new Path2D('M-24 -27C-25 -42 -16 -52 -3 -51C-3 -61 1 -69 9 -73Q17 -75 16 -66Q5 -61 5 -51C20 -50 25 -38 25 -26Q14 -29 9 -36Q7 -29 -1 -25Q-8 -28 -11 -36Q-15 -30 -24 -27');
        let rim = gradient(-60, 49, '#ffffdc', '#fff88c', '#ffca42', '#ff7e24');
        c.strokeStyle = rim;
        c.lineWidth = 2.7 * pulse;
        c.shadowColor = 'rgba(255,207,60,.55)';
        c.shadowBlur = 8 * light * pulse;
        c.stroke(body);
        c.stroke(crown);
        c.shadowBlur = 0;
        c.fillStyle = gradient(-40, 52, '#ffb428', '#ff5211', '#ff3012', '#ffa324');
        c.fill(body);
        path('M-20 -28C-23 -56 19 -57 22 -28C26 9 -1 43 -39 48C-20 29 -17 8 -20 -28', gradient(-39, 46, '#6d061a', '#b70a16', '#df1e0d', '#fd4810'));
        path('M-19 -30C-19 -49 18 -53 20 -27C23 9 -4 40 -34 45C-9 27 -8 5 -12 -16Q-13 -26 -19 -30', gradient(-34, 47, '#30091c', '#660013', '#9a0010', '#da1a0a'));
        path('M-19 -30Q-15 -17 -16 0Q-11 -10 -13 -23Q-14 -29 -19 -30', '#fa3a11');
        path('M-21 -31Q-22 -7 -20 1Q-19 -19 -18 -31Z', '#ffca4c');
        path('M22 -26Q24 1 6 22Q26 3 24 -26Z', '#ffb02c');
        c.fillStyle = gradient(-73, -25, '#6a771d', '#164122', '#09231e', '#100e1b');
        c.fill(crown);
        path('M-24 -27Q-24 -48 -3 -51Q-2 -67 10 -72Q15 -73 16 -67Q9 -71 2 -50Q-17 -45 -24 -27', '#e9bb37');
        path('M5 -51Q23 -51 25 -26Q21 -46 5 -48Z', '#ffe360');
        path('M-15 -42Q-10 -49 -4 -47Q-11 -44 -15 -42', '#b0c32f');
        c.restore();
    }
    function plume(w: number, h: number, p: number, paint: string[]) {
        c.save();
        c.scale(w / 100, h / 200);
        let l = -69 + 12 * sin(p), r = 69 + 13 * sin(p + 2), m = 20 * sin(p - 1) + 9 * sin(2 * p);
        let L = -135 + 17 * cos(p), R = -139 + 20 * sin(p), M = -189 + 9 * sin(p + 1);
        c.beginPath();
        c.moveTo(0, 0);
        c.bezierCurveTo(-80, 0, -104, -30, -95, -84);
        c.bezierCurveTo(-91, -109, l + 12, L + 26, l, L);
        c.bezierCurveTo(l + 22, L + 12, -58, -94, -44, -91 + 9 * sin(p));
        c.bezierCurveTo(-51 + 14 * cos(p), -138, m + 26, M + 45, m, M);
        c.bezierCurveTo(m + 47, M + 26, 35 + 12 * sin(p), -132, 42, -104 + 10 * cos(p));
        c.bezierCurveTo(57, -111, r + 8, R + 16, r, R);
        c.bezierCurveTo(r + 19, R + 26, 97, -104, 98, -70);
        c.bezierCurveTo(101, -18, 65, 0, 0, 0);
        c.fillStyle = gradient(-195, 0, ...paint);
        c.fill();
        c.restore();
    }
    function fire(q: number) {
        let w = 125 * Math.pow(q, .8), h = 249 * q, p = t * 2 * PI;
        c.save();
        c.translate(210, 271);
        c.globalAlpha = clamp(4 * q);
        c.save();
        c.translate(0, -h * .45);
        c.scale(1.53 * w, h * .585);
        let glow = c.createRadialGradient(0, 0, 0, 0, 0, 1);
        glow.addColorStop(0, '#ffab19bd');
        glow.addColorStop(.52, '#ff982333');
        glow.addColorStop(1, '#ff971e00');
        oval(0, 0, 1, 1, glow);
        c.restore();
        plume(w, h, p, ['#ff4123', '#ff771d', '#ffbd28']);
        plume(w * .83, h * (.78 + .04 * sin(2 * p)), p + .48, ['#ff9b13', '#ffd332', '#ffe985']);
        plume(w * .65, h * .56, p - .5, ['#ffe869', '#fff7c8']);
        const dramatic = smooth(clamp((q - .82) / .18));
        if (dramatic > 0) {
            c.save();
            c.globalAlpha = dramatic * (.59 + .06 * sin(p));
            const core = c.createRadialGradient(0, -84, 0, 0, -84, 94);
            core.addColorStop(0, '#fffef1');
            core.addColorStop(.53, '#fffca1');
            core.addColorStop(1, '#fff37c00');
            oval(0, -84, 94, 94, core);
            c.restore();
        }
        let v = t % 1, z = q * sin(v * PI);
        c.save();
        c.translate(w * (-.11 + .14 * v), -h * (.91 + .155 * v));
        c.rotate(.24 * sin(p));
        c.scale(z, z);
        path('M0 -14C-13 3 -4 10 0 12Q11 4 0 -14', '#ff6023');
        c.restore();
        for (let i = 0; i < 15; i++) {
            let a = (t * (i % 2 ? 1 : 2) + i * .618) % 1, z = sin(PI * a), sign = i % 2 ? 1 : -1;
            let x = sign * w * (.52 + .54 * (i % 5) / 4 + .22 * a) + sin(p + i) * 6, y = -h * (.22 + .72 * a + .08 * cos(i));
            c.save();
            c.translate(x, y);
            c.scale(z * q, z * q);
            c.rotate(.35 * sin(p + i));
            if (i % 4 === 0)
                path('M0 -11Q1 -1 8 0Q1 1 0 11Q-1 1 -8 0Q-1 -1 0 -11', '#ffa00d');
            else if (i % 3 === 0)
                path('M0 -13C-13 1 -3 8 0 10Q9 3 0 -13', '#ff7220');
            else
                oval(0, 0, 3, 4, i % 2 ? '#ff9c16' : '#ff5f21');
            c.restore();
        }
        c.restore();
    }
    let visible = true;
    function schedule() {
        cancelAnimationFrame(anim);
        if (visible && level >= 0)
            anim = requestAnimationFrame(draw);
    }
    function draw(now: number) {
        let dt = Math.min(.05, (now - last) / 1000);
        last = now;
        let still = reduce.matches, age = still ? 5000 : Math.max(0, now - start), u = clamp(age / duration);
        heat = mix(from, goal, smooth(u)) + (goal > from ? .04 * sin(PI * u) ** 2 * smooth(u) : 0);
        if (!still)
            t += dt * (.44 + .57 * heat);
        c.setTransform(3, 0, 0, 3, 0, 0);
        c.clearRect(0, 0, 420, 306);
        oval(210, 281, 46 + level * 11, 6, '#78472419');
        if (heat > .001)
            fire(heat);
        if (!level) {
            let f = clamp(age / 470), s = 1 - Math.pow(1 - f, 3) * cos(f * 5);
            c.save();
            c.translate(210, 194);
            c.scale(s, s);
            path('M-46 42Q-85 -42 54 -61Q74 52 -46 42', '#378544');
            path('M-46 42L54 -61Q74 52 -46 42', '#19623e');
            c.strokeStyle = '#afd672';
            c.lineCap = 'round';
            c.lineWidth = 5;
            c.stroke(new Path2D('M-57 53L32 -37M-25 20L-27 -11M-25 20L7 17M2 -7L3 -28M2 -7L29 -10'));
            c.restore();
        }
        peppers.forEach((v, i) => {
            let f = clamp((age - (v.k === 0 ? i * 65 : 0)) / (v.S ? 520 : 205)), k = 1 - (1 - f) ** 3 * cos(f * 5);
            v.s = mix(v.k, v.S, k);
            v.x = mix(v.a, v.X, k);
            v.y = mix(v.b, v.Y, k);
            v.r = mix(v.angle, v.R, k);
            if (v.s < .002)
                return;
            let wave = 2 * PI * t + i * 1.6;
            c.save();
            c.translate(219 + v.x, 216 + v.y + heat * 3 * sin(wave));
            c.rotate(v.r + .04 * heat * sin(wave + .8));
            c.scale(.92 * v.s, v.s);
            chilli();
            backlight(smooth(clamp((heat - .82) / .18)), wave);
            c.restore();
        });
        if (!still && (goal > 0 || age < 850))
            anim = requestAnimationFrame(draw);
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
        if (!entry)
            return;
        visible = entry.isIntersecting;
        schedule();
    });
    observer?.observe(canvas);
    reduce.addEventListener('change', schedule);
    return { select, dispose() {
            observer?.disconnect();
            reduce.removeEventListener('change', schedule);
            cancelAnimationFrame(anim);
        } };
}
