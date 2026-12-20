/* What happens in each scene. `prep` runs before the first frame is recorded; `play` follows the voice with line(n). */
export default (S) => {
  const { P, FACTS, W, H, $, set, el, show, hide, tween, ease, mix, wait, until, at, line, sfx, View, noCursor, ring, unring, note, enter, leave, HOME, APP, PHONE, skipTour, snow } = S;
  const house = (c = '#2a4275') => `<svg width="100%" viewBox="0 0 100 92" preserveAspectRatio="none"><path d="M6 44 L50 6 L94 44 V88 H6 Z" fill="${c}" stroke="#9cb8e8" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
  const logo = (s) => `<svg width="${s}" height="${s}" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0f1a33" stroke="#4b659a" stroke-width="1.5"/><path d="M12 45 C 20 25, 44 25, 52 45" fill="none" stroke="#f08c2e" stroke-width="7" stroke-linecap="round"/><circle cx="32" cy="22" r="6" fill="#fff"/></svg>`;
  const quick = async (v, target) => { (await v.find(target)).click(); await wait(.9); };

  return {
    /* ---------- The problem ---------- */
    cold: {
      async play() {
        const place = el(`<div class="abs" style="left:0;width:1920px;top:330px;text-align:center;opacity:0"><div class="mono" style="font-size:30px;color:#a9c4f2">Jharkhand, India</div><div class="display" style="font-size:210px">RANCHI</div><div class="mono" style="font-size:34px;color:#ffc48a;margin-top:14px">A cold winter night</div></div>`);
        await at(.15); show(place, .9, 40);
        await line(1, -.35); await hide(place, .35);
        // Tonight's sample data: people in each shelter, and how many of them the plan can give a blanket.
        const shelters = [['Station Road', 40, 20, 10], ['Kokar', 25, 15, 8], ['Lalpur', 12, 10, 6]];
        const group = el('<div class="abs" style="inset:0"></div>'); const dots = [];
        let x = 190;
        shelters.forEach(([name, n, warm, per], i) => {
          const w = [600, 480, 370][i], rows = Math.ceil(n / per), gap = 42;
          const h = el(`<div class="abs" style="left:${x}px;top:300px;width:${w}px;height:430px;opacity:0">${house()}<div class="abs mono" style="left:0;width:100%;top:${w * .92 * 1 + 14 > 440 ? 440 : 440}px;text-align:center;font-size:24px;color:#cfe0fb">${name}</div></div>`, group);
          h.querySelector('svg').setAttribute('height', '420');
          for (let k = 0; k < n; k++) { const c = k % per, r = Math.floor(k / per); const d = el(`<div class="abs" style="left:${w / 2 - (per * gap) / 2 + c * gap + 8}px;top:${400 - rows * gap + r * gap}px;width:26px;height:26px;border-radius:50%;background:#dfe9fb;scale:0"></div>`, h); dots.push({ d, warm: k < warm }); }
          x += w + 45;
          at(P.lines[1].start - .1 + i * .18).then(() => { sfx('pop', .6); show(h, .5, 40, ease.back); });
        });
        const count = el(`<div class="abs display" style="left:0;width:1920px;top:108px;text-align:center;font-size:104px;opacity:0"></div>`);
        const p = P.lines[1], third = (p.end - p.start) / 3;
        await at(p.start + third * .95); count.textContent = '0 people'; show(count, .3);
        await tween(1.0, (k) => { const n = Math.round(k * 77); count.textContent = n + ' people'; dots.forEach((o, i) => { o.d.style.scale = i < n ? 1 : 0; }); }, ease.out);
        await at(p.start + third * 2.02); sfx('pop');
        const cold = el('<span style="color:#ffb066"></span>', count);
        await tween(.9, (k) => { const n = Math.round(k * 45); cold.textContent = ` · ${n} blankets`; let seen = 0; dots.forEach((o) => { if (o.warm && seen++ < n) { o.d.style.background = '#f08c2e'; o.d.style.boxShadow = '0 0 14px rgba(240,140,46,.8)'; } else if (!o.warm) { o.d.style.opacity = 1 - k * .5; o.d.style.background = '#8fb1ea'; } }); }, ease.out);
        await line(2, -.35); hide(count, .3); await hide(group, .35);
        // Two drivers, one pickup.
        const road = el(`<svg class="abs" style="inset:0;opacity:0" width="1920" height="1080"><path d="M120 470 H860" stroke="#5f7db5" stroke-width="6" stroke-dasharray="4 18" stroke-linecap="round"/><path d="M1800 470 H1060" stroke="#5f7db5" stroke-width="6" stroke-dasharray="4 18" stroke-linecap="round"/></svg>`);
        const bag = (bx, by, t, c) => el(`<div class="abs" style="left:${bx - 110}px;top:${by - 95}px;width:220px;text-align:center;opacity:0"><div style="font-size:120px;line-height:1">📦</div><div class="mono" style="font-size:24px;color:${c};margin-top:10px;white-space:nowrap">${t}</div></div>`);
        const a = bag(960, 470, 'pickup', '#cfe0fb'), b = bag(960, 780, 'nobody came', '#ff9d94');
        const rider = (flip) => el(`<div class="abs" style="left:0;top:405px;font-size:120px;line-height:1;opacity:0"><div style="${flip ? '' : 'transform:scaleX(-1)'}">🛵</div></div>`);
        const r1 = rider(false), r2 = rider(true);
        show(road, .3, 0); show(a, .4); await wait(.15); r1.style.opacity = r2.style.opacity = 1; sfx('whoosh', .6);
        await tween(1.9, (k) => { r1.style.left = mix(-160, 700, k) + 'px'; r2.style.left = mix(1940, 1080, k) + 'px'; }, ease.io);
        const clash = el('<div class="abs display" style="left:0;width:1920px;top:232px;text-align:center;font-size:74px;color:#ff9d94;opacity:0">Same bag. Twice.</div>'); show(clash, .35, 20, ease.back); sfx('low', .7);
        await at(P.lines[2].end - 1.5); show(b, .5);
        await line(3, -.3); for (const n of [road, a, b, r1, r2]) hide(n, .3); await hide(clash, .3);
        const bars = el('<div class="abs" style="left:300px;top:360px;width:1240px"></div>');
        shelters.forEach(([name], i) => { const r = el(`<div style="display:flex;align-items:center;gap:34px;margin-bottom:54px;opacity:0"><div style="width:300px;text-align:right;font-size:36px;font-weight:600">${name}</div><div style="flex:1;height:74px;border-radius:16px;background:rgba(160,190,240,.16);border:2px dashed #6f8dc6;display:grid;place-items:center" class="display"><span style="font-size:46px;color:#ffb066">?</span></div></div>`, bars); wait(i * .16).then(() => { sfx('pop', .4); show(r, .45); }); });
        const ask = el('<div class="abs display" style="left:0;width:1920px;top:180px;text-align:center;font-size:88px;opacity:0">Who needs help first?</div>'); show(ask, .5);
        await at(P.duration - .4); hide(ask, .38, 0); await hide(bars, .38, 0);
      },
    },

    /* ---------- The name, over the real 3D map ---------- */
    title: {
      async prep() {
        skipTour(); localStorage.setItem('warmroute.basemap', 'satellite');
        const v = this.v = new View('win', W, H); v.node.style.borderRadius = 0; v.node.style.boxShadow = 'none';
        await v.open('coordinator', APP + '.topbar,.panel,.legend,.map-toggle,.map-fly,.maplibregl-ctrl-top-right{display:none!important}.coordinator{grid-template-columns:1fr!important;height:100vh!important}');
        const m = this.m = await v.mapReady(); this.home = { center: m.getCenter(), zoom: m.getZoom() };
        const c = this.home.center; m.jumpTo({ center: [c.lng, c.lat], zoom: this.home.zoom - .62, pitch: 60, bearing: 34, padding: { left: 1180, bottom: 40 } }); await v.mapReady();
        m.jumpTo({ center: [c.lng, c.lat], zoom: this.home.zoom - 1.35, pitch: 24, bearing: -10 }); await v.mapReady();
      },
      async play() {
        const { v, m, home } = this, c = home.center; snow(.8);
        tween(.7, (k) => { v.node.style.opacity = k; }, ease.lin); sfx('whoosh');
        tween(P.duration - .1, (k) => m.jumpTo({ center: [c.lng, c.lat], zoom: home.zoom + mix(-1.35, -.62, k), pitch: mix(24, 60, k), bearing: mix(-10, 34, k), padding: { left: mix(960, 1180, k), bottom: 40 * k } }), (x) => 1 - (1 - x) ** 2.6);
        const shade = el('<div class="abs" style="inset:0;background:linear-gradient(90deg,rgba(8,14,32,.9) 0%,rgba(8,14,32,.62) 42%,rgba(8,14,32,0) 74%);opacity:0"></div>'); tween(.8, (k) => { shade.style.opacity = k; });
        const name = el(`<div class="abs" style="left:120px;top:300px;opacity:0"><div style="display:flex;align-items:center;gap:34px">${logo(150)}<div class="display" style="font-size:150px">WarmRoute</div></div></div>`);
        const tag = el('<div class="abs" style="left:126px;top:500px;font-size:46px;font-weight:600;color:#dbe8fa;opacity:0;line-height:1.3">Fair winter relief,<br>planned again in seconds.</div>');
        await line(0, -.25); sfx('chime', .7); show(name, .8, 40); await line(1, .2); show(tag, .7);
        await at(P.duration - .4); hide(name, .34); hide(tag, .34); tween(.36, (k) => { v.node.style.opacity = 1 - k; shade.style.opacity = 1 - k; });
      },
    },

    /* ---------- The plan ---------- */
    fair: {
      async prep() {
        skipTour(); localStorage.setItem('warmroute.basemap', 'map');
        const v = this.v = new View('win', 1440, 860); await v.open('coordinator', APP + '.night-plan{display:none!important}'); this.m = await v.mapReady();
        await v.find('.plan button.section-title'); v.q('.plan button.section-title').click(); v.css('.plan > button.section-title{display:none!important}'); await wait(.3);
      },
      async play() {
        const { v, m } = this; note('The live site, with sample data');
        await enter(v); const b0 = m.getBearing(), z0 = m.getZoom();
        tween(5.4, (k) => m.jumpTo({ bearing: b0 + 26 * k, zoom: z0 + .35 * k }), ease.io);
        await line(0, .2); await v.to({ s: 1.72, x: -70, y: -190 }, 2.2);
        await line(1, -.35); const card = v.q('.card.shelter'), p = v.peek(card, .12); v.scroll(card, 1.1, .12);
        await v.to(v.aim({ ...p, height: p.height * 2 }, 1.95, 1180, 480), 1.1);
        const legend = el('<div class="box" style="left:96px;top:270px;width:480px;padding:30px 34px;opacity:0"><div class="mono" style="font-size:20px;color:#43567a">Who goes first</div><ol style="margin:14px 0 0;padding-left:36px;font-size:31px;font-weight:600;line-height:1.62"><li>Lowest coverage</li><li>Children and elderly</li><li>Sleeping outdoors</li><li>Shortest drive</li></ol></div>');
        show(legend, .5); const off = ring(v, card, 4);
        await line(2, -.5); off(); hide(legend, .3); const why = v.q('summary :: Why each bundle'); await v.scroll(why, .5, .2); why.click(); sfx('tap'); await wait(.08);
        const first = await v.find('.plan-list li'); await wait(.1); const q = v.peek(first, .3); v.scroll(first, .75, .3); await v.to(v.aim({ ...q, height: q.height * 3 }, 1.95, 1180, 480), .75); ring(v, '.plan-list li', 4);
        await leave(v, set);
      },
    },

    /* ---------- Two taps, one bundle; then a hundred ---------- */
    race: {
      async prep() {
        skipTour();
        const mk = async (who) => { const v = new View('phone', 390, 800); await v.open('volunteer/vol-' + who, PHONE + '.tour{display:none!important}'); await v.find('.pickup button'); return v; };
        [this.a, this.b] = [await mk('riya'), await mk('aman')];
        this.r = new View('win', 1440, 860); await this.r.open('race', APP, 'race100'); await this.r.find('button :: Fire 100');
      },
      async play() {
        const { a, b, r } = this, s = .98, A = { x: 400, y: 92, s }, B = { x: 1110, y: 92, s };
        const name = (t, x) => el(`<div class="abs mono" style="left:${x}px;top:440px;width:240px;font-size:34px;font-weight:700;opacity:0;text-align:center">${t}</div>`);
        const n1 = name('Riya', 130), n2 = name('Aman', 1550);
        enter(a, A); wait(.12).then(() => enter(b, B)); show(n1, .6); show(n2, .6);
        const ba = a.q('.pickup button'), bb = b.q('.pickup button');
        const id = a.q('.pickup').textContent.match(/B\d+/)?.[0]; if (!id || id !== b.q('.pickup').textContent.match(/B\d+/)?.[0]) throw new Error('The two phones show different bundles');
        await at(P.lines[0].start + 2.2); const o1 = ring(a, '.pickup', 5), o2 = ring(b, '.pickup', 5);
        const bolt = el(`<div class="abs" style="left:810px;top:400px;width:300px;text-align:center;opacity:0"><div style="font-size:90px;line-height:1">⚡</div><div class="mono" style="font-size:25px;margin-top:12px">same bundle<br>same moment</div></div>`); show(bolt, .4, 20, ease.back);
        await at(P.lines[0].end - .35); for (const [v, t] of [[a, ba], [b, bb]]) { const [x, y] = v.point(t); S.ripple(x, y); } sfx('tap', 1.2); ba.click(); bb.click(); o1(); o2();
        const lost = await until(() => [a, b].find((v) => v.q('.notice.bad')), 'a loser'); const won = lost === a ? b : a;
        await until(() => won.q('.notice'), 'a winner'); sfx('chime', .6); hide(bolt, .3);
        a.to({ x: 340, y: 92, s: 1.35 }, .9); b.to({ x: 1014, y: 92, s: 1.35 }, .9); for (const [n, x] of [[n1, 90], [n2, 1590]]) tween(.9, (k) => { n.style.left = mix(parseFloat(n.style.left), x, k) + 'px'; });
        const badge = (v, t, c) => { const left = v === a; const n = el(`<div class="abs display" style="left:${left ? 75 : 1588}px;top:500px;width:260px;text-align:center;font-size:48px;color:${c};opacity:0">${t}</div>`); show(n, .45, 24, ease.back); return n; };
        const w = badge(won, 'Got it', '#7fe0ae'); ring(won, '.notice', 5);
        await at(P.lines[1].start + 1.5); const l = badge(lost, 'Next one', '#ffc48a'); ring(lost, '.notice', 5); sfx('pop');
        // The hundred: really fired in the app, and the squares show the app's own count.
        r.q('button :: Fire 100').click();
        note('Our own test, against the live API', 6);
        await line(2, -.45); unring(); for (const v of [a, b]) tween(.35, (k) => { v.node.style.opacity = 1 - k; }); for (const n of [n1, n2, w, l]) hide(n, .3); await wait(.4);
        const grid = el('<div class="abs" style="left:250px;top:170px;width:680px;display:grid;grid-template-columns:repeat(10,56px);gap:13px"></div>'); const cells = Array.from({ length: 100 }, () => el('<div style="width:56px;height:56px;border-radius:12px;background:#8fb1ea;scale:0"></div>', grid));
        sfx('whoosh', .7); await tween(.9, (k) => cells.forEach((c, i) => { c.style.scale = Math.max(0, Math.min(1, k * 2 - ((i % 10) + Math.floor(i / 10)) / 18)); }), ease.lin);
        const res = await until(() => { const n = [...r.doc.querySelectorAll('.stress-num')].map((x) => +x.textContent); return n.length === 2 && n; }, 'the 100 claims'); if (res[0] !== 1 || res[1] !== 99) throw new Error('100 claims gave ' + res);
        const big = (n, t, c, y) => el(`<div class="abs" style="left:1080px;top:${y}px;opacity:0"><span class="display" style="font-size:190px;color:${c}">${n}</span><span style="font-size:48px;font-weight:600;margin-left:26px">${t}</span></div>`);
        const g = big(1, 'success', '#7fe0ae', 220), q = big(99, 'rejections', '#ff9d94', 480);
        await line(3, -.05); sfx('chime'); show(g, .4, 24, ease.back); cells[43].style.background = '#2fb37a'; cells[43].style.boxShadow = '0 0 40px #2fb37a'; tween(.4, (k) => { cells[43].style.scale = 1 + .35 * k; }, ease.back);
        await at(P.lines[3].start + 1.15); sfx('low', .8); show(q, .4, 24, ease.back); tween(.45, (k) => cells.forEach((c, i) => { if (i !== 43) c.style.background = `color-mix(in srgb,#d8574c ${k * 100}%,#8fb1ea)`; }));
        await leave(set);
      },
    },

    /* ---------- A donation arrives ---------- */
    gift: {
      async prep() {
        skipTour(); const v = this.v = new View('win', 1440, 860); await v.open('coordinator', APP + '.night-plan{display:none!important}'); await v.mapReady();
        (await v.find('.card.shelter .shelter-name')).click(); await wait(.5); (await v.find('button :: Record donation')).click(); await v.find('.donation-form input'); await v.scroll('.donation-form', 0, .5);
      },
      async play() {
        const { v } = this; await enter(v, v.aim('.donation-form', 1.9, 1330, 520));
        await line(0, .2); await v.type('.donation-form input', '20', .7); await at(P.lines[0].end - .85); await v.tap('.donation-form button.btn', { move: .6 });
        const card = await until(() => { const n = v.q('.plan-change'); return n && /[1-9]\d* moved/.test(n.textContent) && n; }, 'a bundle to move'); sfx('whoosh', .5); noCursor();
        const p = v.peek(card, .3); v.scroll(card, .9, .3); await v.to(v.aim(p, 1.9, 1330, 450), .9); ring(v, '.plan-change', 5); sfx('chime', .6);
        await at(P.lines[1].start + 1.9); unring(); v.to({ ...HOME, s: 1.12, x: 154, y: 80 }, 1.2);
        await leave(v, set);
      },
    },

    /* ---------- Cold snap ---------- */
    snap: {
      async prep() {
        skipTour(); const v = this.v = new View('win', 1440, 860); await v.open('coordinator', APP + '.night-plan{display:none!important}'); this.m = await v.mapReady(); await v.find('button :: Cold snap');
      },
      async play() {
        const { v, m } = this; const from = v.q('.temp').textContent.trim(); await enter(v, HOME, .5);
        await v.to(v.aim('.card.tonight', 2.0, 1240, 400), .9); await v.tap('button :: Cold snap', { move: .5 });
        await until(() => /^3/.test(v.q('.temp').textContent), 'three degrees'); sfx('low');
        const big = el(`<div class="box" style="left:110px;top:250px;width:560px;padding:36px 44px;background:#0f1a33;color:#fff;border:2px solid #5f86cf;opacity:0"><div class="mono" style="font-size:22px;color:#a9c4f2">Tonight</div><div class="display" style="font-size:170px;margin-top:8px"></div></div>`); const num = big.lastElementChild; const f = parseFloat(from);
        show(big, .4); tween(1.1, (k) => { num.textContent = (k === 1 ? '3' : mix(f, 3, k).toFixed(1)) + '°C'; }, ease.io);
        await line(1, -.2); noCursor(); await v.scroll('.totals', .4, .25).catch(() => {}); v.to(v.aim('.totals', 2.0, 1240, 430), .8); ring(v, '.totals', 6);
        const two = el('<div class="box" style="left:110px;top:590px;width:560px;padding:20px 0;text-align:center;font-size:36px;font-weight:700;background:#f08c2e;color:#0f1a33;opacity:0">2 blankets + 2 jackets each</div>'); show(two, .45);
        await line(2, -.2); hide(big, .3); hide(two, .3); unring();
        const b0 = m.getBearing(); tween(3.4, (k) => m.jumpTo({ bearing: b0 + 18 * k })); v.scroll('.card.alerts', 1.2, .4); await v.to({ ...HOME, s: 1.12, x: 154, y: 80 }, 1.3);
        await at(P.lines[2].start + 2.1); sfx('chime', .7); ring(v, '.card.alerts', 5); v.to(v.aim('.card.alerts', 1.75, 1250, 430), 1.1);
        await leave(v, set);
      },
    },

    /* ---------- Hinglish check-in, then Hindi ---------- */
    checkin: {
      async prep() {
        skipTour(); const v = this.v = new View('win', 1440, 860); await v.open('coordinator', APP + '.night-plan{display:none!important}'); await v.mapReady();
        const c = (await until(() => [...v.doc.querySelectorAll('.card.shelter')].find((n) => n.textContent.includes('Lalpur')), 'Lalpur')); c.querySelector('.shelter-name').click(); await wait(.5);
        (await v.find('button :: Shelter check-in')).click(); await v.find('.checkin textarea'); v.set2 = v.q('.checkin textarea'); await v.type('.checkin textarea', '', .05); await v.scroll('.checkin', 0, .4);
      },
      async play() {
        const { v } = this; await enter(v, v.aim('.checkin', 1.9, 1330, 470));
        await line(0, -.1); await v.type('.checkin textarea', 'aaj raat 18 log hain, 5 bacche, 3 buzurg, sab bahar', 1.75);
        await line(1, -.35); await v.tap('.checkin button :: Read it', { move: .4 }); const p = await v.find('.proposal'); v.scroll(p, .35, .45); sfx('pop'); await wait(.4); const off = ring(v, '.proposal', 5);
        await at(P.lines[1].start + 1.75); await v.tap('.proposal button.good', { move: .4 }); off(); await until(() => !v.q('.proposal'), 'the new headcount'); sfx('chime', .7);
        v.to({ ...HOME }, 1.0); await v.scroll('.plan-change', .9, .2).catch(() => {});
        await line(2, -.1); await v.tap('.lang-toggle', { move: .55, fy: .6 }); await until(() => /समन्वयक/.test(v.text('.topbar')), 'Hindi'); sfx('whoosh', .5); wait(.3).then(noCursor); v.to(v.aim({ left: 990, top: 70, width: 450, height: 500 }, 1.75, 1380, 500), 1.6);
        await leave(v, set); localStorage.setItem('warmroute.lang', 'en');
      },
    },

    /* ---------- Chat helper and night plan ---------- */
    ask: {
      async prep() {
        const v = this.v = new View('win', 1440, 860); await v.open('nightplan', '.skip{display:none!important}'); (await v.find('.asker-open')).click(); await v.find('.asker textarea'); await wait(.4);
        await v.type('.asker textarea', 'Kokar mein kitne kambal chahiye?', .2); v.q('.asker form button').click(); await v.find('.asker-source'); v.q('.asker button :: Clear').click(); await wait(.4);
      },
      async play() {
        const { v } = this; await enter(v, v.aim('.asker', 1.42, 960, 500)); note('Claude preview, run on our own computer', 8.5);
        await line(0, -.35); await v.type('.asker textarea', 'Kokar mein kitne kambal chahiye?', .95); await v.tap('.asker form button', { move: .25 });
        await v.find('.asker-source'); sfx('pop'); ring(v, '.asker-log > div.asker-msg', 5); if (window.__PREVIEW && !/Claude/.test(v.text('.asker-source'))) throw new Error('Claude’s answer failed the app’s checks: record it again');
        await line(1, -.5); unring(); v.q('.asker .x').click(); await v.to(v.aim({ left: 310, top: 190, width: 820, height: 420 }, 1.38, 985, 515), .6);
        await v.tap('button :: Draft tonight', { move: .4 }); await v.find('.plan-headline'); sfx('whoosh', .5); 
        await until(() => /[ऀ-ॿ]/.test(v.text('.night-plan')), 'Hindi plan'); v.to(v.aim('.night-plan', Math.min(1.38, 720 / v.rect('.night-plan').height), 985, 535), .8);
        await at(P.lines[1].start + 3.1); await v.tap('.plan-actions button.good', { move: .7 }); await until(() => v.q('.night-plan.approved'), 'approval'); sfx('chime');
        await leave(v, set);
      },
    },

    /* ---------- Offline ---------- */
    offline: {
      async prep() { skipTour(); const v = this.v = new View('phone', 390, 800); await v.open('volunteer/vol-kabir', PHONE + '.tour{display:none!important}'); await v.find('.pickup button'); },
      async play() {
        const { v } = this; await enter(v, { x: 250, y: 92, s: 1.28 });
        const row = (i, icon, t, c) => el(`<div class="abs" style="left:880px;top:${230 + i * 175}px;display:flex;align-items:center;gap:34px;opacity:0"><div style="width:120px;height:120px;border-radius:30px;background:${c};display:grid;place-items:center;font-size:62px">${icon}</div><div class="display" style="font-size:60px">${t}</div></div>`);
        await line(0, -.1); await v.tap('.net-row input', { touch: true }); const r1 = row(0, '📵', 'No signal', '#5a2f3a'); sfx('low', .7); show(r1, .45);
        await line(0, 1.0); await v.tap('.pickup button', { touch: true }); await until(() => /Waiting to send \(1\)/i.test(v.text()), 'one saved tap');
        await wait(.45); await v.tap('.pickup button', { touch: true }); await until(() => /Waiting to send \(2\)/i.test(v.text()), 'two saved taps');
        const r2 = row(1, '💾', '2 taps saved', '#2c4377'); sfx('pop'); show(r2, .45);
        await line(1, 2.35); await v.tap('.net-row input', { touch: true }); await until(() => /Sent 2 saved/.test(v.text()), 'the taps to be sent', 12); sfx('chime');
        const r3 = row(2, '📶', 'Sent, in order', '#1d5a43'); show(r3, .45);
        await leave(v, set);
      },
    },

    /* ---------- Routes, then rewind ---------- */
    routes: {
      async prep() {
        skipTour(); const v = this.v = new View('win', 1440, 860); await v.open('routes', APP); const st = await v.find('.stat'); const n = [...v.doc.querySelectorAll('.stat b')].map((b) => Math.round(parseFloat(b.textContent)));
        if (String(n[0]) !== FACTS.km || String(n[1]) !== FACTS.alone) throw new Error(`The app shows ${n[0]} and ${n[1]} km; put these in script.mjs`);
        // A second copy of the demo with a short night behind it, all done through the app's own buttons.
        const r = this.r = new View('win', 1440, 860); await r.open('coordinator', APP, 'rewind'); if (!window.__LIVE) await until(() => /Evening forecast check/.test(r.text()), 'the 7 PM forecast check'); await wait(.5); await quick(r, 'button :: Cold snap');
        for (const who of ['sana', 'riya', 'aman', 'kabir']) { r.win.location.hash = '#/volunteer/vol-' + who; await wait(.6); await quick(r, '.pickup button'); await quick(r, "button :: I've picked it up"); if (who !== 'kabir') await quick(r, 'button.good :: Delivered'); }
        r.win.location.hash = '#/rewind'; await wait(1); this.m = await r.mapReady();
      },
      async play() {
        const { v, r } = this; await enter(v, v.aim({ left: 310, top: 180, width: 820, height: 480 }, 1.36, 985, 478));
        const path = [...v.doc.querySelectorAll('.tour-map path, .tour-map polyline, .tour-map line')].filter((p) => p.getTotalLength?.() > 20);
        path.forEach((p) => { p.dataset.d = p.getAttribute('stroke-dasharray') ?? ''; });
        const o1 = ring(v, v.doc.querySelectorAll('.stat')[0], 4);
        await line(0, 1.2); path.forEach((p, i) => { const L = p.getTotalLength(); p.style.strokeDasharray = `${L}`; tween(1.5, (k) => { p.style.strokeDashoffset = L * (1 - k); }).then(() => { p.style.strokeDasharray = p.dataset.d; p.style.strokeDashoffset = 0; }); });
        await at(P.lines[0].start + 3.4); ring(v, v.doc.querySelectorAll('.stat')[1], 4);
        await line(1, -.5); unring(); tween(.3, (k) => { v.node.style.opacity = 1 - k; });
        await enter(r, r.aim({ left: 310, top: 210, width: 820, height: 500 }, 1.36, 985, 500), .5);
        const bar = r.q('.timebar input'), max = +bar.max, min = +bar.min; const put = (k) => { const x = Math.round(mix(min, max, k)); if (+bar.value !== x) r.set(bar, String(x)); };
        const spot = (k) => r.point(bar, .012 + .976 * k); await S.point(...spot(1), .3); sfx('whoosh', .5);
        await tween(1.35, (k) => { put(1 - k); const [x, y] = spot(1 - k); S.$('#cursor').style.transform = `translate(${x - 4}px,${y - 2}px)`; }); await tween(.9, (k) => { put(k * .75); const [x, y] = spot(k * .75); S.$('#cursor').style.transform = `translate(${x - 4}px,${y - 2}px)`; });
        await leave(r, set);
      },
    },

    /* ---------- AWS ---------- */
    aws: {
      async play() {
        const C = { net: '#8c4fff', run: '#ed7100', data: '#c925d1', app: '#e7157b', ai: '#01a88d', mon: '#e7157b', sec: '#dd344c', sto: '#5b9a0d', loc: '#01a88d' };
        const I = {
          amplify: '<path d="M8 40 L22 12 L36 40 Z M30 40 L24 28" />', gw: '<path d="M14 10 L6 24 L14 38 M34 10 L42 24 L34 38 M27 8 L21 40"/>', lambda: '<path d="M10 40 L22 18 M16 8 H22 L36 40 H42"/>', db: '<ellipse cx="24" cy="11" rx="15" ry="5.5"/><path d="M9 11 V37 C9 44 39 44 39 37 V11 M9 24 C9 31 39 31 39 24"/>',
          stream: '<path d="M5 15 C14 5 24 25 43 13 M5 26 C14 16 24 36 43 24 M5 37 C14 27 24 47 43 35"/>', clock: '<circle cx="24" cy="24" r="17"/><path d="M24 13 V24 L32 29"/>', ai: '<path d="M24 5 L28 20 L43 24 L28 28 L24 43 L20 28 L5 24 L20 20 Z"/>', bell: '<path d="M11 35 H37 C33 30 35 14 24 11 C13 14 15 30 11 35 Z M20 40 H28"/>', pin: '<path d="M24 43 C12 28 10 23 10 18 A14 14 0 0 1 38 18 C38 23 36 28 24 43 Z"/><circle cx="24" cy="18" r="5"/>', chart: '<path d="M7 41 H42 M12 34 V24 M21 34 V12 M30 34 V19 M39 34 V8"/>', key: '<path d="M24 5 L40 11 V23 C40 34 32 40 24 44 C16 40 8 34 8 23 V11 Z M17 24 L22 29 L32 18"/>', lake: '<path d="M8 10 H40 L36 42 H12 Z M9 19 H39"/>', phone: '<rect x="13" y="4" width="22" height="40" rx="5"/><path d="M21 38 H27"/>' };
        const N = {};
        const node = (id, x, y, w, icon, c, t, sub) => { N[id] = { x, y, w, n: el(`<div class="node" style="left:${x}px;top:${y}px;width:${w}px;opacity:0"><div class="ic" style="background:${c}"><svg width="46" height="46" viewBox="0 0 48 48" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">${I[icon]}</svg></div><div><b>${t}</b><span>${sub}</span></div></div>`) }; };
        const svg = el('<svg class="abs" style="inset:0" width="1920" height="1080" fill="none"></svg>');
        node('phones', 70, 400, 270, 'phone', '#34507f', 'Phones', 'volunteers, shelters');
        node('amplify', 430, 250, 300, 'amplify', C.net, 'AWS Amplify', 'hosts the web app');
        node('gw', 430, 400, 300, 'gw', C.net, 'API Gateway', 'HTTP + WebSocket');
        node('cog', 430, 550, 300, 'key', C.sec, 'Cognito', 'sign-in, off in the demo');
        node('eb', 830, 170, 330, 'clock', C.app, 'EventBridge', '4, 7 and 10 PM forecast');
        node('fn', 830, 400, 330, 'lambda', C.run, 'Lambda', 'the planning engine');
        node('db', 1290, 400, 330, 'db', C.data, 'DynamoDB', 'one item per bundle');
        node('st', 1290, 170, 350, 'stream', C.data, 'DynamoDB Streams', 'every change');
        node('opt', 1540, 285, 300, 'lambda', C.run, 'Optimiser', 'min-cost flow');
        node('ai', 560, 720, 340, 'ai', C.ai, 'Amazon Bedrock', 'Claude · answers and drafts');
        node('sns', 950, 720, 290, 'bell', C.app, 'Amazon SNS', 'low-stock alerts');
        node('loc', 1290, 720, 330, 'pin', C.loc, 'Location Service', 'roads and ETAs');
        node('mon', 1290, 560, 365, 'chart', C.mon, 'CloudWatch + X-Ray', 'logs, alarms, traces');
        const line2 = (d, c = '#6f8dc6') => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); p.setAttribute('stroke', c); p.setAttribute('stroke-width', 4); p.setAttribute('stroke-linejoin', 'round'); const L = (svg.append(p), p.getTotalLength()); p.style.strokeDasharray = L; p.style.strokeDashoffset = L; return { p, L }; };
        const pulse = (w, n = 3, c = '#ffb066', back = false) => { for (let i = 0; i < n; i++) wait(i * .42).then(async () => { const o = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); o.setAttribute('r', 9); o.setAttribute('fill', c); o.style.filter = `drop-shadow(0 0 8px ${c})`; svg.append(o); await tween(.85, (k) => { const q = w.p.getPointAtLength(w.L * (back ? 1 - k : k)); o.setAttribute('cx', q.x); o.setAttribute('cy', q.y); }, ease.lin); o.remove(); }); };
        const draw = async (d, n = 3, c) => { const w = line2(d); await tween(.45, (k) => { w.p.style.strokeDashoffset = w.L * (1 - k); }); pulse(w, n, c); return w; };
        let lit = []; const pop = (...ids) => { for (const o of lit) o.style.outline = 'none'; lit = ids.map((i) => N[i].n); sfx('pop', .5); ids.forEach((i, k) => { const n = N[i].n; wait(k * .12).then(() => { if (n.style.opacity !== '1') show(n, .4, 24, ease.back); }); n.style.outline = '5px solid #f08c2e'; n.style.outlineOffset = '5px'; }); };
        const dim = () => { for (const o of lit) o.style.outline = 'none'; };
        note('Deployed in Mumbai, ap-south-1', 8);
        await line(0); pop('phones');
        await line(1, -.05); pop('amplify'); draw('M205 400 V296 H430');
        const api = P.lines[1]; await at(api.start + 1.75); pop('gw'); const w1 = await draw('M340 446 H430'); await at(api.start + 2.85); pop('fn'); const w2 = await draw('M730 446 H830', 4); show(N.cog.n, .4); const c = line2('M580 492 V550'); tween(.4, (k) => { c.p.style.strokeDashoffset = c.L * (1 - k); });
        await line(2, -.05); pop('db'); const w3 = await draw('M1160 446 H1290', 2);
        await at(P.lines[2].start + 2.5); sfx('tap'); pulse(w3, 1, '#7fe0ae');
        const tick = el('<div class="box" style="left:1010px;top:520px;width:250px;padding:16px 22px;font-size:26px;font-weight:700;opacity:0"><span style="color:#14734a">✓ 1 claim</span><br><span style="color:#b3261e">✕ the rest</span></div>'); show(tick, .4, 20, ease.back); pulse(w3, 3, '#ff8d83');
        await line(3, -.05); hide(tick, .3); pop('st'); await draw('M1455 400 V262', 2); await at(P.lines[3].start + 1.1); pop('opt'); await draw('M1640 216 H1700 V285', 2); draw('M1700 377 V446 H1620', 2); await at(P.lines[3].start + 2.1); pop('phones', 'gw'); const ws = await draw('M1290 200 H1225 V120 H140 V400', 4, '#8fd0ff');
        await line(4, -.05); pop('eb'); await draw('M995 262 V400', 3);
        await line(5, -.05); pop('ai'); await draw('M900 492 V672 H730 V720', 4, '#7fe9d6');
        await line(6, -.05); pop('sns'); await draw('M995 492 V660 H1095 V720', 3); await at(P.lines[6].start + 1.75); pop('loc'); await draw('M1090 492 V640 H1250 V766 H1290', 3);
        await line(7, -.05); pop('mon'); draw('M1160 470 H1225 V606 H1290', 3); const all = el(`<div class="box" style="left:70px;top:720px;width:430px;padding:18px 26px;background:#0f1a33;color:#fff;border:2px solid #5f86cf;opacity:0"><span class="display" style="font-size:56px;color:#ffb066">${FACTS.resources}</span><span style="font-size:26px;font-weight:600;margin-left:16px">AWS resources,<br>running now</span></div>`); all.style.display = 'flex'; all.style.alignItems = 'center'; show(all, .5); pulse(w1, 5); pulse(w2, 5); pulse(w3, 5); pulse(ws, 3, '#8fd0ff');
        await at(P.duration - .9); dim(); await leave(set);
      },
    },

    /* ---------- Real data from the account (video/awsdata.sh collects it) ---------- */
    live: {
      async prep() {
        const get = async (f) => (await fetch('/work/' + f)).json();
        const it = (await get('item.json'))[0], v = (x) => Object.values(x)[0], d = it.data.M;
        this.item = [['pk', v(it.pk)], ['sk', v(it.sk)], ['status', v(d.status)], ['volunteerId', v(d.volunteerId)], ['item', `${v(d.quantity)} ${v(d.item)}s`], ['shelterId', v(d.shelterId)], ['claimExpiresAt', v(d.claimExpiresAt)], ['rev', v(it.rev)]];
        this.rule = (await get('rules.json')).find(([n]) => /EveningForecast-/.test(n)); this.alarms = await get('alarms.json');
        if (this.item[2][1] !== 'claimed' || this.rule[1] !== 'cron(30 10,13,16 * 11,12,1,2 ? *)' || this.rule[2] !== 'ENABLED' || !this.alarms.some((a) => a[1] === 'ALARM')) throw new Error('The account does not match what the voice says');
        this.img = new Image(); this.img.src = '/work/calls.png'; await this.img.decode();
      },
      async play() {
        const card = (x, y, w, h, t) => el(`<div class="box" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;padding:26px 32px;opacity:0"><div class="mono" style="font-size:20px;color:#43567a;margin-bottom:14px">${t}</div></div>`);
        note('Read from the account with the AWS CLI', 9);
        const region = el('<div class="abs display" style="left:0;width:1920px;top:350px;text-align:center;font-size:120px;opacity:0">Mumbai<div class="mono" style="font-size:34px;color:#ffc48a;margin-top:26px">ap-south-1 · stack warmroute-demo</div></div>'); sfx('whoosh', .5); show(region, .5);
        await line(1, -.35); await hide(region, .28);
        const db = el(`<div class="code" style="left:90px;top:120px;width:850px;height:760px;font-size:29px;line-height:1.5;white-space:normal;opacity:0"><div class="mono" style="font-size:20px;color:#8ea6d4;margin-bottom:18px">DynamoDB · one claimed bundle</div>${this.item.map(([k, x]) => `<div class="r" data-k="${k}" style="padding:7px 14px;margin-bottom:5px;border-radius:10px"><span style="color:#8fd0ff">${k}</span><br><span style="color:#ffc48a;word-break:break-all">${x}</span></div>`).join('')}</div>`);
        db.querySelectorAll('.r').forEach((r) => { r.querySelector('br').replaceWith(' : '); }); sfx('pop'); show(db, .45);
        await line(1, .9); for (const k of ['status', 'volunteerId']) { const r = db.querySelector(`[data-k=${k}]`); r.style.background = 'rgba(240,140,46,.34)'; } sfx('tap');
        await line(2, -.1); const ev = card(980, 120, 850, 150, 'EventBridge · evening forecast'); el(`<div style="display:flex;justify-content:space-between;font:700 25px 'JB Mono'"><span>4, 7 and 10 PM, Nov to Feb</span><span style="color:#14734a">● ${this.rule[2]}</span></div>`, ev); sfx('pop', .6); show(ev, .4);
        await line(2, 3.6); const al = card(980, 290, 850, 150, 'CloudWatch · alarms'); el(`<div style="display:flex;align-items:center;gap:9px">${this.alarms.map((a) => a[1] === 'ALARM').sort((a, b) => b - a).map((on) => `<i style="width:40px;height:40px;border-radius:10px;background:${on ? '#d8574c' : '#2fb37a'};display:grid;place-items:center;color:#fff;font-style:normal;font-weight:800">${on ? '!' : '✓'}</i>`).join('')}<b style="font-size:27px;margin-left:14px;color:#b3261e">${this.alarms.filter((a) => a[1] === 'ALARM').length} went off</b></div>`, al); sfx('pop', .6); show(al, .4);
        await line(2, 1.6); const g = card(980, 460, 850, 420, 'CloudWatch · the claims function'); this.img.style.cssText = 'display:block;width:786px;height:340px;object-fit:contain'; g.append(this.img); sfx('chime', .6); show(g, .4);
        await leave(set);
      },
    },

    /* ---------- What is in it, and how real each part is. Keep in step with docs/FEATURES.md ---------- */
    features: {
      async play() {
        const panel = (x, y, w, h, c, t, items, cols = 1, size = 27) => { const n = el(`<div class="box" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;padding:22px 28px;border-top:10px solid ${c};opacity:0"><div class="display" style="font-size:34px;margin-bottom:14px">${t}</div><div style="display:grid;grid-template-columns:repeat(${cols},1fr);gap:${cols > 1 ? 25 : 7}px 22px">${items.map((i) => `<div class="f" style="font-size:${size}px;font-weight:600;line-height:1.22;display:flex;gap:13px;opacity:0"><i style="flex:none;width:16px;height:16px;border-radius:50%;background:${c};margin-top:${Math.round(size * .3)}px"></i><span>${i}</span></div>`).join('')}</div></div>`); return { n, f: [...n.querySelectorAll('.f')] }; };
        const fill = (p, s) => { show(p.n, .4); p.f.forEach((f, i) => wait(.15 + i * s / p.f.length).then(() => show(f, .3, 12))); };
        const G = panel(80, 96, 1010, 800, '#2fb37a', 'Live on AWS', ['Atomic claims, 100-way race', 'Safe retries: idempotency keys', 'Event journal, rewind any moment', 'CQRS: DynamoDB stream to phones', 'WebSocket live updates', 'Background planner: min-cost flow', 'Message queues + dead letters', 'Each city’s data locked by IAM', 'Private messages sealed with KMS', 'Feature flags in AppConfig', 'SLO burn-rate alarms', 'Tracing, and cost per request', 'Multi-stop delivery routes', 'Offline sync', 'Admin work kept apart from claims', 'Whole stack as code'], 2, 30);
        const B = panel(1120, 96, 720, 282, '#3b82f6', 'On our computer', ['Claim rule checked by a model checker', '400 random nights, property-tested', 'Faults injected on purpose', 'Load test · typed API client'], 1, 26);
        const O = panel(1120, 398, 720, 322, '#f08c2e', 'Built into the code', ['Claude on Bedrock', 'Parquet data lake', 'Canary deploys', 'Second region with failover', 'Sign-in and firewall'], 1, 26);
        const X = panel(1120, 740, 720, 156, '#8a94a8', 'Simulated', ['WhatsApp and phone lines · past nights’ data'], 1, 26);
        await line(0, .1); sfx('whoosh', .5); for (const p of [G, B, O, X]) { show(p.n, .5); await wait(.1); }
        await line(0, 1.3); G.f.forEach((f, i) => wait(i * .2).then(() => { if (i % 4 === 0) sfx('pop', .35); show(f, .3, 12); }));
        await line(1, 2.3); B.f.forEach((f, i) => wait(i * .25).then(() => { sfx('pop', .4); show(f, .3, 12); }));
        await line(2); O.f.forEach((f, i) => wait(i * .25).then(() => { sfx('pop', .4); show(f, .3, 12); }));
        await line(3); X.f.forEach((f) => { sfx('pop', .5); show(f, .3, 12); });
        await leave(set);
      },
    },

    /* ---------- The condition, and the proof ---------- */
    proof: {
      async prep() {
        const src = (await (await fetch('/code/table.ts')).text()).split('\n'); const i = src.findIndex((l) => l.includes("ConditionExpression: '#rev = :rev'")); if (i < 0) throw new Error('The claim condition is no longer in table.ts');
        this.rule = src[i].trim();
        const v = this.v = new View('win', 1440, 860); await v.open('status', APP + 'section.card:has(.proof) ol{max-height:none}'); v.win.location.hash = '#/ops'; await v.find('button :: Run the model check'); await v.scroll('button :: Run the model check', 0, .3);
      },
      async play() {
        const { v } = this;
        if (!/ConditionExpression: '#rev = :rev', ExpressionAttributeNames: \{ '#rev': 'rev' \}, ExpressionAttributeValues: \{ ':rev': w\.expect\.rev \}/.test(this.rule)) throw new Error('table.ts changed: update the code card');
        const k = (t) => `<span style="color:#8fd0ff">${t}</span>`, s = (t) => `<span style="color:#ffc48a">${t}</span>`;
        const code = el(`<div class="code" style="left:250px;top:240px;width:1420px;font-size:31px;opacity:0"><div class="mono" style="font-size:20px;color:#8ea6d4;margin-bottom:14px;letter-spacing:.04em;text-transform:none">backend/src/table.ts: the DynamoDB write behind every claim</div>${k('return')} { ...base,\n  <span class="hl">ConditionExpression: ${s("'#rev = :rev'")},</span>\n  ExpressionAttributeNames: { ${s("'#rev'")}: ${s("'rev'")} },\n  ExpressionAttributeValues: { ${s("':rev'")}: w.expect.rev } };</div>`); const hl = $('.hl', code);
        show(code, .5); await line(0, .1); sfx('pop'); tween(.4, (x) => { hl.style.background = `rgba(240,140,46,${.34 * x})`; hl.style.boxShadow = `0 0 0 ${3 * x}px #f08c2e`; });
        const run = async () => { (await v.find('button :: Run the model check')).click(); await v.find('.proof'); await wait(.2); await v.scroll('.proof', 0, .3); }; run();
        await line(1, -.4); await hide(code, .3); await enter(v, v.aim('section.card:has(.proof)', 1.55, 960, 490), .5); await v.find('.proof.ok'); ring(v, '.proof.ok', 5); sfx('chime', .6);
        await line(2, -.15); unring(); sfx('low'); v.to(v.aim('.proof.bad', 2.1, 960, 470), .8); await wait(.3); ring(v, '.proof.bad', 5);
        await leave(v, set);
      },
    },

    /* ---------- Impact and goodbye ---------- */
    close: {
      async prep() { const v = this.v = new View('win', 1440, 860); await v.open('impact', APP + '.impact-page .card:has(.before-after),.impact-page h2:has(+ .card .before-after){display:none!important}'); await until(() => /45 of 77/.test(v.text()), '45 of 77 on the impact page'); },
      async play() {
        const { v } = this; await enter(v, v.aim({ left: 220, top: 70, width: 1000, height: 330 }, 1.45, 960, 440)); v.to(v.aim({ left: 220, top: 60, width: 760, height: 250 }, 1.75, 960, 430), 3.2);
        await at(P.lines[0].start + 2.5); v.scroll('.impact-shelters', 1.2, .5); v.to(v.aim({ left: 220, top: 380, width: 1000, height: 330 }, 1.5, 960, 440), 1.3);
        await line(1, -.45); await tween(.4, (k) => { v.node.style.opacity = 1 - k; });
        const end = el(`<div class="abs" style="left:0;width:1920px;top:250px;text-align:center"><div class="k" style="display:flex;justify-content:center;align-items:center;gap:38px;opacity:0">${logo(170)}<div class="display" style="font-size:170px">WarmRoute</div></div><div class="k" style="font-size:54px;font-weight:600;margin-top:44px;color:#ffc48a;opacity:0">When relief is scarce, every blanket counts.</div><div class="k mono" style="font-size:26px;margin-top:70px;color:#a9c4f2;opacity:0">Built on AWS · Winter Hacks 2026</div></div>`); const [a, b, c] = end.querySelectorAll('.k');
        sfx('chime'); show(a, .7, 40); await line(1, 1.0); show(b, .7); await wait(.7); show(c, .7);
        await at(P.duration - .7); await tween(.65, (k) => { set.style.opacity = 1 - k; $('#sky').style.opacity = 1 - k; snow(1 - k); }, ease.lin);
      },
    },
  };
};
