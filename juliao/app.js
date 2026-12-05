'use strict';
(() => {
  const TILES = 'https://tiles.mapgenie.io/games/';
  // cada pasta (ex.: /biel/ e /pai/) guarda o próprio progresso, mesmo no mesmo aparelho
  const P = 'gta6:' + location.pathname.replace(/[^/]*$/, '') + ':';
  const CHAVE_FEITOS = P + 'feitos';
  const CHAVE_OCULTAS = P + 'ocultas';
  const CHAVE_MODO = P + 'modo';
  const CHAVE_ESC_FEITOS = P + 'esconder-feitos';
  const OCULTAS_PADRAO = ['Bus Stop', 'Electric Charger', 'ATM', 'Random Event', 'Vehicle Spawn', 'Weapon Pickup'];
  const CHAVE_FECHADAS = P + 'secoes-fechadas';
  const CHAVE_SO = P + 'so'; // modo "só esta categoria": {c, antes: [ocultas de antes]}
  const CHAVE_VISTA = P + 'vista-progresso';
  const SPRITE = new Image();
  SPRITE.src = 'icones/mapa.png';

  const $ = (s) => document.querySelector(s);
  const ler = (k, padrao) => { try { const v = localStorage.getItem(k); return v === null ? padrao : JSON.parse(v); } catch { return padrao; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { aviso('Não deu para salvar neste aparelho.'); } };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  let D, mapa, camada, grupoPontos, selecao, atual = null;
  const porId = new Map(), catPorId = new Map(), grupoPorId = new Map(), secaoPorId = new Map();
  const locaisPorCat = new Map();
  let fechadas = new Set(ler(CHAVE_FECHADAS, []));
  const conta = (c) => secaoPorId.get(grupoPorId.get(c.g).s).conta; // categoria que vale progresso
  const marcavel = (l) => conta(catPorId.get(l.c)); // só Coleções e Atividades dão para marcar (como no MapGenie)
  // v18: ponto "irmão" (alt = id do principal) é outro lugar possível da mesma coisa: marca junto e não conta de novo
  const chave = (l) => l.alt || l.id;
  const irmaos = new Map(); // chave -> ids (principal e irmãos)
  const feito = (l) => (irmaos.get(chave(l)) || [l.id]).some((id) => feitos.has(id));
  const unico = (l) => !l.alt;
  let feitos = new Set(ler(CHAVE_FEITOS, []));
  let ocultas = null; // Set de ids de categoria
  let esconderFeitos = ler(CHAVE_ESC_FEITOS, false);
  let modo = ler(CHAVE_MODO, 'Day');
  let so = ler(CHAVE_SO, null);
  let vista = ler(CHAVE_VISTA, 'tipo');

  // v18: pontos no mesmo lugar abrem em leque (ox/oy = deslocamento em raios), senão um ícone esconde o outro
  function projetarComLeque() {
    L.CircleMarker.prototype._project.call(this);
    const o = this.options;
    if (o.ox || o.oy) {
      const r = raio(); // em raios do ícone, igual para o ícone e o anel de seleção
      this._point = this._point.add([o.ox * r, o.oy * r]);
      this._updateBounds();
    }
  }
  const Anel = L.CircleMarker.extend({ _project: projetarComLeque });

  // marcador: ícone do MapGenie desenhado no canvas; feito = apagado + selo verde com check
  const Ponto = L.CircleMarker.extend({
    _project: projetarComLeque,
    _updatePath() {
      if (!SPRITE.complete || !SPRITE.naturalWidth) return;
      const ctx = this._renderer._ctx, p = this._point, r = this._radius, o = this.options;
      const t = D.icones.mapa, n = D.icones.colunas;
      ctx.globalAlpha = o.feito ? .45 : 1;
      ctx.drawImage(SPRITE, (o.ic % n) * t, Math.floor(o.ic / n) * t, t, t, p.x - r, p.y - r, r * 2, r * 2);
      ctx.globalAlpha = 1;
      if (o.feito) {
        const br = Math.max(4, r * .48), bx = p.x + r * .62, by = p.y + r * .62;
        ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fillStyle = '#2BC48A'; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#0E1430'; ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(bx - br * .5, by); ctx.lineTo(bx - br * .12, by + br * .4); ctx.lineTo(bx + br * .52, by - br * .38);
        ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, br * .32); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }
  });

  const Camada = L.TileLayer.extend({
    getTileUrl(c) {
      return TILES + this.options.padrao.replace('{z}', c.z).replace('{x}', c.x).replace('{y}', c.y);
    }
  });

  function raio() {
    const z = mapa.getZoom();
    return z <= 8.5 ? 7 : z <= 9.5 ? 9 : z <= 10.5 ? 11 : z <= 11.5 ? 13 : 15;
  }

  function estilo(l) {
    return { radius: raio(), ic: catPorId.get(l.c).ic, feito: marcavel(l) && feito(l), weight: 0, bubblingMouseEvents: false };
  }

  // ícone da lista (folha icones/lista.png)
  function ico(c) {
    const n = D.icones.colunas;
    return `<span class="ico" aria-hidden="true" style="--ix:${c.ic % n};--iy:${Math.floor(c.ic / n)}"></span>`;
  }

  // ---------- dados ----------
  async function iniciar() {
    const r = await fetch('dados.json');
    D = await r.json();
    D.secoes.forEach((s) => secaoPorId.set(s.id, s));
    D.grupos.forEach((g) => grupoPorId.set(g.id, g));
    document.documentElement.style.setProperty('--ic-cols', D.icones.colunas);
    D.categorias.forEach((c) => { catPorId.set(c.id, c); locaisPorCat.set(c.id, []); });
    D.locais.forEach((l) => { porId.set(l.id, l); locaisPorCat.get(l.c).push(l); l._busca = norm(l.t + (l.tg ? ' ' + l.tg : '') + (l.cod ? ' codigo ' + l.cod : '')); });
    const salvas = ler(CHAVE_OCULTAS, null);
    ocultas = new Set(salvas || D.categorias.filter((c) => OCULTAS_PADRAO.includes(c.en)).map((c) => c.id));
    // id que não está nos dados (ponto tirado numa atualização) fica guardado: se ele voltar, volta marcado
    feitos = new Set([...feitos].filter(guardar));
    // irmãos: principal + outros lugares possíveis; qualquer um marcado = todos feitos (marcação antiga nunca se perde)
    D.locais.forEach((l) => {
      const k = chave(l);
      if (!irmaos.has(k)) irmaos.set(k, []);
      irmaos.get(k).push(l.id);
    });
    calcularVizinhos();

    montarMapa();
    if (so && !catPorId.has(so.c)) so = null;
    montarFiltros();
    pintarSo();
    atualizarProgresso();
    ligarEventos();
    if (rota) desenharRota().catch(() => {});
    if (!importarDeTexto(location.hash)) abrirDoHash();
    iniciarNuvem();
  }

  // ---------- nuvem (Firebase): mesmo progresso em todos os aparelhos logados na mesma conta Google ----------
  // a chave abaixo é pública por natureza (identifica o projeto); quem protege os dados são as regras do Firestore
  const FB = {
    apiKey: 'AIzaSyB8-Y6EUNe7f3-v5BF5RhhE3250X87ZyZ4',
    authDomain: 'mapa-leonida-32340.firebaseapp.com',
    projectId: 'mapa-leonida-32340',
    appId: '1:429313019859:web:4e04d0bf07b3159b63e926',
  };
  const FB_V = '10.12.2';
  const PASTA = (location.pathname.replace(/[^/]*$/, '').split('/').filter(Boolean).pop() || 'raiz').replace(/[^\w-]/g, '');
  const CHAVE_UID = P + 'nuvem-uid'; // conta que já juntou o progresso deste aparelho
  let fbAuth = null, docNuvem = null, pararNuvem = null, tNuvem;

  // toda marcação fica guardada (mesmo se o ponto mudar para uma categoria que não conta): nunca perder progresso.
  // A contagem só soma o que é marcável, então id extra não infla a porcentagem.
  function guardar(id) { return Number.isInteger(+id); }

  function salvarFeitos() {
    gravar(CHAVE_FEITOS, [...feitos]);
    if (!docNuvem) return;
    clearTimeout(tNuvem);
    tNuvem = setTimeout(() => {
      docNuvem.set({ feitos: [...feitos], em: Date.now() }).catch(() => {});
    }, 800);
  }

  function carregarScript(src) {
    return new Promise((ok, erro) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = erro;
      document.head.appendChild(s);
    });
  }

  function pintarConta(user, estado) {
    const b = $('#btn-nuvem'), t = $('#nuvem-status');
    if (!b) return;
    if (estado === 'off') {
      b.textContent = 'Entrar com Google';
      b.disabled = true;
      t.textContent = 'Sem internet agora. Seu progresso continua salvo neste aparelho.';
      return;
    }
    b.disabled = false;
    if (user) {
      b.textContent = 'Sair da conta';
      b.classList.add('btn-2');
      t.textContent = `Sincronizando com ${user.email || 'sua conta Google'}. O que marcar aqui aparece nos outros aparelhos.`;
    } else {
      b.textContent = 'Entrar com Google';
      b.classList.remove('btn-2');
      t.textContent = 'Entre com a mesma conta Google no celular e no PC para o progresso aparecer nos dois sozinho.';
    }
  }

  async function iniciarNuvem() {
    try {
      const base = `https://www.gstatic.com/firebasejs/${FB_V}/`;
      await carregarScript(base + 'firebase-app-compat.js');
      await Promise.all([carregarScript(base + 'firebase-auth-compat.js'), carregarScript(base + 'firebase-firestore-compat.js')]);
    } catch {
      pintarConta(null, 'off');
      return;
    }
    firebase.initializeApp(FB);
    fbAuth = firebase.auth();
    const db = firebase.firestore();
    try { await db.enablePersistence({ synchronizeTabs: true }); } catch { /* sem cache offline neste navegador */ }
    fbAuth.getRedirectResult().catch(() => {});
    fbAuth.onAuthStateChanged((user) => {
      if (pararNuvem) { pararNuvem(); pararNuvem = null; }
      docNuvem = null;
      pintarConta(user);
      if (user) ligarNuvem(db, user);
    });
  }

  async function ligarNuvem(db, user) {
    const ref = db.collection('users').doc(user.uid).collection('mapas').doc(PASTA);
    // 1ª vez desta conta neste aparelho: junta o que já estava marcado aqui com o que está na nuvem
    if (ler(CHAVE_UID, null) !== user.uid) {
      try {
        const snap = await ref.get();
        const daNuvem = (snap.exists && snap.data().feitos) || [];
        const antes = feitos.size;
        daNuvem.forEach((id) => { if (guardar(id)) feitos.add(id); });
        docNuvem = ref;
        gravar(CHAVE_UID, user.uid);
        await ref.set({ feitos: [...feitos], em: Date.now() });
        gravar(CHAVE_FEITOS, [...feitos]);
        aplicarTudo();
        const novos = feitos.size - antes;
        aviso(novos ? `Conta ligada: ${novos} marcaç${novos > 1 ? 'ões vieram' : 'ão veio'} da nuvem.` : 'Conta ligada. Seu progresso está salvo na nuvem.');
      } catch {
        aviso('Não deu para ligar a conta agora. Tente de novo com internet.');
        return;
      }
    }
    docNuvem = ref;
    // depois disso a nuvem manda: o que mudar em outro aparelho (marcar ou desmarcar) chega aqui
    pararNuvem = ref.onSnapshot((snap) => {
      if (!snap.exists || snap.metadata.hasPendingWrites) return;
      const lista = (snap.data().feitos || []).filter(guardar);
      const igual = lista.length === feitos.size && lista.every((id) => feitos.has(id));
      if (igual) return;
      feitos = new Set(lista);
      gravar(CHAVE_FEITOS, [...feitos]);
      aplicarTudo();
    }, () => {});
  }

  async function botaoNuvem() {
    if (!fbAuth) return;
    if (fbAuth.currentUser) {
      if (!confirm('Sair da conta? O progresso continua neste aparelho, mas para de sincronizar.')) return;
      await fbAuth.signOut();
      localStorage.removeItem(CHAVE_UID);
      aviso('Você saiu da conta.');
      return;
    }
    const prov = new firebase.auth.GoogleAuthProvider();
    prov.setCustomParameters({ prompt: 'select_account' });
    try {
      await fbAuth.signInWithPopup(prov);
    } catch (e) {
      const c = e && e.code;
      if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return;
      // app instalado no iPhone às vezes bloqueia a janelinha: entra pela página inteira
      try { await fbAuth.signInWithRedirect(prov); } catch { aviso('Não deu para entrar agora. Tente de novo.'); }
    }
  }

  function montarMapa() {
    const limites = L.latLngBounds([0, -1.40625], [1.40625, 0]);
    mapa = L.map('mapa', {
      zoomControl: false, minZoom: 8, maxZoom: 17, zoomSnap: .5, wheelPxPerZoomLevel: 90,
      maxBounds: limites.pad(.1), maxBoundsViscosity: .8,
      renderer: L.canvas({ tolerance: 10, padding: .3 }),
      attributionControl: true
    });
    mapa.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    trocarModo(modo, true);
    const pts = D.locais.map((l) => [l.lat, l.lng]);
    mapa.fitBounds(L.latLngBounds(pts), { padding: [20, 20] });

    grupoPontos = L.layerGroup().addTo(mapa);
    D.locais.forEach((l) => {
      l._m = new Ponto([l.lat, l.lng], estilo(l));
      l._m.on('click', () => abrir(l.id, false));
    });
    selecao = new Anel([0, 0], { radius: raio() + 6, color: '#FF3E8A', weight: 3, fill: false, interactive: false });
    desenharPontos();
    SPRITE.addEventListener('load', desenharPontos);
    mapa.on('zoomend', () => {
      const r = raio();
      D.locais.forEach((l) => l._m.setRadius(r));
      selecao.setRadius(r + 6);
    });
  }

  function trocarModo(m, primeira) {
    const ts = D.mapa.tile_sets.find((t) => t.name === m) || D.mapa.tile_sets[0];
    modo = ts.name;
    if (camada) mapa.removeLayer(camada);
    camada = new Camada('', {
      padrao: ts.pattern, minZoom: 8, maxZoom: 17, maxNativeZoom: ts.tiles_max_zoom,
      bounds: L.latLngBounds([0, -1.40625], [1.40625, 0]), referrerPolicy: 'no-referrer',
      attribution: 'Mapa © <a href="https://mapgenie.io/grand-theft-auto-6/maps/leonida">MapGenie</a>',
      keepBuffer: 3
    }).addTo(mapa);
    camada.bringToBack();
    $('#mapa').style.background = ts.bg || '#2f90b0';
    const noite = modo === 'Night';
    const b = $('#btn-dia');
    b.classList.toggle('noite', noite);
    b.setAttribute('aria-label', noite ? 'Trocar para mapa de dia' : 'Trocar para mapa noturno');
    b.innerHTML = noite
      ? '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/></svg>';
    if (!primeira) gravar(CHAVE_MODO, modo);
  }

  function visivel(l) {
    return !ocultas.has(l.c) && !(esconderFeitos && feito(l));
  }

  // v18: vizinhos = pontos a menos de ~6 metros do jogo (no zoom máximo um cobriria o outro)
  const PERTO_GRAUS = 0.00026;
  function calcularVizinhos() {
    const grade = new Map(), cel = (v) => Math.floor(v / PERTO_GRAUS);
    D.locais.forEach((l) => {
      l._viz = [];
      const k = cel(l.lat) + ':' + cel(l.lng);
      if (!grade.has(k)) grade.set(k, []);
      grade.get(k).push(l);
    });
    D.locais.forEach((l) => {
      const a = cel(l.lat), b = cel(l.lng);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        (grade.get((a + i) + ':' + (b + j)) || []).forEach((o) => {
          if (o !== l && Math.hypot(o.lat - l.lat, o.lng - l.lng) < PERTO_GRAUS) l._viz.push(o);
        });
      }
    });
  }

  // leque: cada grupo de pontos visíveis no mesmo lugar fica em círculo em volta do lugar
  function abrirLeque() {
    const vistos = new Set();
    D.locais.forEach((l) => { l._m.options.ox = 0; l._m.options.oy = 0; });
    D.locais.forEach((l) => {
      if (vistos.has(l) || !visivel(l) || !l._viz.length) return;
      const grupo = [], fila = [l];
      vistos.add(l);
      while (fila.length) {
        const x = fila.pop();
        grupo.push(x);
        x._viz.forEach((o) => { if (!vistos.has(o) && visivel(o)) { vistos.add(o); fila.push(o); } });
      }
      if (grupo.length < 2) return;
      grupo.sort((a, b) => a.id - b.id);
      const n = grupo.length, R = n === 2 ? 1.05 : 1.05 / Math.sin(Math.PI / n);
      grupo.forEach((x, i) => {
        const ang = (n === 2 ? 0 : -Math.PI / 2) + (2 * Math.PI * i) / n;
        x._m.options.ox = R * Math.cos(ang);
        x._m.options.oy = R * Math.sin(ang);
      });
    });
  }

  function desenharPontos() {
    grupoPontos.clearLayers();
    abrirLeque();
    D.locais.forEach((l) => { if (visivel(l)) grupoPontos.addLayer(l._m); });
    if (atual && mapa.hasLayer(selecao)) posicionarSelecao(atual);
  }

  function posicionarSelecao(l) {
    selecao.options.ox = l._m.options.ox || 0;
    selecao.options.oy = l._m.options.oy || 0;
    selecao.setLatLng([l.lat, l.lng]);
  }

  // ---------- filtros ----------
  function montarFiltros() {
    const caixa = $('#lista-grupos');
    let h = '';
    D.secoes.forEach((s) => {
      const aberta = !fechadas.has(s.id);
      h += `<section class="secao" data-s="${s.id}">
        <button class="secao-cab" aria-expanded="${aberta}" aria-controls="sec-${s.id}"><h3>${esc(s.nome)}</h3>
        <svg class="ic seta" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
        <div class="secao-corpo" id="sec-${s.id}"${aberta ? '' : ' hidden'}>`;
      D.grupos.filter((g) => g.s === s.id).forEach((g) => {
        const cats = D.categorias.filter((c) => c.g === g.id).sort((a, b) => a.ordem - b.ordem);
        if (!cats.length) return;
        h += `<div class="grupo"><div class="grupo-cab"><h4>${esc(g.nome)}</h4>
          <button class="grupo-alt" data-g="${g.id}"></button></div><div class="cats">`;
        cats.forEach((c) => {
          h += `<button class="cat" data-c="${c.id}" aria-pressed="false">${ico(c)}<span class="cat-nome">${esc(c.nome)}</span><small></small></button>`;
        });
        h += '</div></div>';
      });
      h += '</div></section>';
    });
    caixa.innerHTML = h;
    $('#esconder-feitos').checked = esconderFeitos;
    pintarFiltros();
  }

  function pintarFiltros() {
    document.querySelectorAll('.cat').forEach((b) => {
      const id = +b.dataset.c, on = !ocultas.has(id);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      const ls = locaisPorCat.get(id).filter(unico), c = catPorId.get(id);
      if (conta(c)) {
        const f = ls.filter(feito).length;
        b.querySelector('small').textContent = `${f}/${ls.length}`;
        b.classList.toggle('completa', f === ls.length);
      } else {
        b.querySelector('small').textContent = ls.length;
      }
    });
    document.querySelectorAll('.grupo-alt').forEach((b) => {
      const g = +b.dataset.g;
      const todas = D.categorias.filter((c) => c.g === g).every((c) => !ocultas.has(c.id));
      b.textContent = todas ? 'Esconder grupo' : 'Mostrar grupo';
    });
  }

  function mudouFiltro() {
    gravar(CHAVE_OCULTAS, [...ocultas]);
    pintarFiltros();
    desenharPontos();
  }

  // ---------- progresso ----------
  function atualizarProgresso() {
    // só Coleções e Atividades contam (Locais é referência, como no MapGenie)
    const valem = D.locais.filter((l) => unico(l) && conta(catPorId.get(l.c)));
    const total = valem.length, feitosN = valem.filter(feito).length;
    const pct = total ? Math.round((feitosN / total) * 1000) / 10 : 0;
    const pctTxt = pct.toString().replace('.', ',');
    $('#progresso-mini').innerHTML = `<b>${feitosN}</b>/${total}<span>${pctTxt}% feito</span>`;
    $('#prog-total').innerHTML = `<div class="prog-total"><div class="num">${feitosN}<span>/${total}</span></div>
      <p>${pctTxt}% das coleções e atividades</p><div class="barra"><i style="width:${pct}%"></i></div></div>`;
    document.querySelectorAll('.seg').forEach((b) => {
      const on = b.dataset.vista === vista;
      b.classList.toggle('ativa', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $('#prog-dica').textContent = vista === 'bairro'
      ? 'Toque num bairro para ir até ele no mapa.'
      : 'Toque numa linha para ver só ela no mapa.';
    $('#lista-progresso').innerHTML = vista === 'bairro' ? progressoBairros(valem) : progressoTipos();
  }

  function linhaProg(attr, icone, nome, f, t) {
    return `<button class="prog-c${f === t ? ' completo' : ''}${icone ? '' : ' sem-ico'}" ${attr}>${icone}<span>${esc(nome)}</span><b>${f}/${t}</b>
      <span class="barra"><i style="width:${t ? (f / t) * 100 : 0}%"></i></span></button>`;
  }

  // por bairro: agrupado pelos 5 condados, bairros em ordem alfabética
  function progressoBairros(valem) {
    const porCond = new Map();
    valem.forEach((l) => {
      if (!l.r) return;
      const cond = (D.condados && D.condados[l.r]) || l.r;
      if (!porCond.has(cond)) porCond.set(cond, new Map());
      const bs = porCond.get(cond);
      if (!bs.has(l.r)) bs.set(l.r, [0, 0]);
      const v = bs.get(l.r);
      v[1]++;
      if (feito(l)) v[0]++;
    });
    const nome = (id) => D.regioes[id] || '';
    let h = '';
    [...porCond.keys()].sort((a, b) => nome(a).localeCompare(nome(b), 'pt-BR')).forEach((cond) => {
      const bs = porCond.get(cond);
      let gt = 0, gf = 0, linhas = '';
      [...bs.keys()].sort((a, b) => nome(a).localeCompare(nome(b), 'pt-BR')).forEach((r) => {
        const [f, t] = bs.get(r);
        gt += t; gf += f;
        linhas += linhaProg(`data-bairro="${r}"`, '', nome(r), f, t);
      });
      h += `<section class="prog-g"><h3>${esc(nome(cond))}<span>${gf}/${gt}</span></h3>${linhas}</section>`;
    });
    return h;
  }

  function progressoTipos() {
    let h = '';
    D.secoes.filter((s) => s.conta).forEach((s) => {
      D.grupos.filter((g) => g.s === s.id).forEach((g) => {
        const cats = D.categorias.filter((c) => c.g === g.id).sort((a, b) => a.ordem - b.ordem);
        let gt = 0, gf = 0, linhas = '';
        cats.forEach((c) => {
          const ls = locaisPorCat.get(c.id).filter(unico), t = ls.length, f = ls.filter(feito).length;
          gt += t; gf += f;
          linhas += linhaProg(`data-so="${c.id}"`, ico(c), c.nome, f, t);
        });
        h += `<section class="prog-g"><h3>${esc(g.nome)}<span>${gf}/${gt}</span></h3>${linhas}</section>`;
      });
    });
    return h;
  }

  // ---------- só esta categoria ----------
  function soCategoria(id) {
    const antes = so ? so.antes : [...ocultas];
    so = { c: id, antes };
    ocultas = new Set(D.categorias.filter((c) => c.id !== id).map((c) => c.id));
    gravar(CHAVE_SO, so);
    mudouFiltro();
    pintarSo();
    const ls = locaisPorCat.get(id).filter(visivel);
    if (ls.length) mostrarArea(ls);
    else { fecharGaveta(); aviso(esconderFeitos ? 'Você já fez tudo desta categoria.' : 'Nada desta categoria no mapa.'); }
  }

  function sairDoSo() {
    if (!so) return;
    ocultas = new Set(so.antes);
    so = null;
    gravar(CHAVE_SO, null);
    mudouFiltro();
    pintarSo();
  }

  // mexeu no filtro na mão: o modo "só" acaba e fica o filtro novo
  function largarSo() {
    if (!so) return;
    so = null;
    gravar(CHAVE_SO, null);
    pintarSo();
  }

  function pintarSo() {
    $('#so-barra').hidden = !so;
    if (so) $('#so-nome').textContent = 'Só: ' + catPorId.get(so.c).nome;
    if (atual) pintarBotaoSo();
  }

  function pintarBotaoSo() {
    const c = catPorId.get(atual.c), ativo = so && so.c === c.id;
    $('#btn-so').textContent = ativo ? 'Mostrar o resto do mapa' : `Ver só ${c.nome} no mapa`;
  }

  // enquadra uma lista de locais no mapa
  function mostrarArea(ls) {
    fecharGaveta();
    if (atual) fecharCartao();
    mapa.stop();
    mapa.fitBounds(L.latLngBounds(ls.map((l) => [l.lat, l.lng])), { padding: [70, 40], maxZoom: 14, animate: true });
  }

  function irParaBairro(r) {
    const ls = D.locais.filter((l) => l.r === r && marcavel(l));
    if (!ls.length) return;
    const falta = ls.filter((l) => unico(l) && !feito(l)).length;
    mostrarArea(ls);
    aviso(falta ? `${D.regioes[r]}: falta${falta > 1 ? 'm' : ''} ${falta}.` : `${D.regioes[r]}: tudo feito.`);
  }

  // ---------- cartão ----------
  function inline(s) {
    let t = esc(s);
    t = t.replace(/\|\|(.+?)\|\|/g, '<button class="spoiler" type="button" aria-label="Spoiler: toque para ver">$1</button>');
    t = t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) => {
      const id = /locationIds=(\d+)/.exec(url);
      if (id && porId.has(+id[1])) return `<a href="#${id[1]}" data-ir="${id[1]}">${txt}</a>`;
      if (/^https:\/\//.test(url.replace(/&amp;/g, '&'))) return `<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`;
      return txt;
    });
    return t;
  }

  function descricao(d) {
    if (!d) return '';
    const out = [];
    let lista = null;
    d.split('\n').forEach((linha) => {
      const li = /^-\s+(.*)$/.exec(linha);
      if (li) { (lista = lista || []).push(`<li>${inline(li[1])}</li>`); return; }
      if (lista) { out.push(`<ul>${lista.join('')}</ul>`); lista = null; }
      if (!linha.trim()) return;
      out.push(/^\*\*[^*]+:\*\*/.test(linha) ? `<p class="campo">${inline(linha)}</p>` : `<p>${inline(linha)}</p>`);
    });
    if (lista) out.push(`<ul>${lista.join('')}</ul>`);
    return out.join('');
  }

  // v18: o que mais tem no mesmo lugar e os outros lugares possíveis da mesma coisa
  function linkPonto(o) {
    const co = catPorId.get(o.c);
    const ok = marcavel(o) && feito(o) ? ' <span class="res-feito">feito</span>' : '';
    return `<li><a href="#${o.id}" data-ir="${o.id}">${esc(o.t)}</a> <small>(${esc(co.nome)})</small>${ok}</li>`;
  }
  function extrasCartao(l) {
    let h = '';
    const outros = (irmaos.get(chave(l)) || []).filter((id) => id !== l.id).map((id) => porId.get(id)).filter(Boolean);
    if (outros.length) {
      h += `<p class="campo"><strong>Outro lugar possível da mesma coisa:</strong> marcar aqui marca lá também, e conta uma vez só.</p><ul>${outros.map(linkPonto).join('')}</ul>`;
    }
    const viz = (l._viz || []).filter((o) => !outros.includes(o));
    if (viz.length) {
      h += `<p class="campo"><strong>Neste mesmo lugar também tem (${viz.length}):</strong></p><ul>${viz.slice(0, 12).map(linkPonto).join('')}</ul>`;
    }
    return h;
  }

  function abrir(id, centralizar = true) {
    const l = porId.get(id);
    if (!l) return;
    atual = l;
    const c = catPorId.get(l.c), g = grupoPorId.get(c.g);
    const cartao = $('#cartao');
    $('#cartao-cor').outerHTML = ico(c).replace('class="ico"', 'class="ico" id="cartao-cor"');
    $('#cartao-cat').textContent = `${c.nome} · ${g.nome}`;
    $('#cartao-titulo').textContent = l.t;
    const reg = [l.r ? D.regioes[l.r] : '', l.tg ? 'Especialidade: ' + l.tg : ''].filter(Boolean).join(' · ');
    $('#cartao-regiao').textContent = reg;
    $('#cartao-regiao').hidden = !reg;
    $('#cartao-cod').hidden = !l.cod;
    $('#cartao-cod b').textContent = l.cod || '';
    $('#cartao-cod b').style.fontSize = l.cod && l.cod.length > 14 ? '16px' : '';
    pintarFotos(l);
    $('#cartao-desc').innerHTML = (descricao(l.d) || (c.info ? `<p>${esc(c.info)}</p>` : '')) + extrasCartao(l);
    $('#btn-feito').hidden = !marcavel(l);
    pintarBotaoSo();
    pintarBotaoFeito();
    pintarRotaNoCartao();
    fecharEscolhaRota();
    cartao.hidden = false;
    cartao.scrollTop = 0;
    fecharGaveta();
    posicionarSelecao(l);
    selecao.addTo(mapa);
    if (history.replaceState) history.replaceState(null, '', '#' + l.id);
    if (centralizar) irPara(l);
    else afastarDoCartao(l);
  }

  // fotos: fotos/<id>-<n>.webp na raiz do site, uma pasta só para os dois mapas
  const fotosDe = (l) => Array.from({ length: l.f || 0 }, (_, i) => `../fotos/${l.id}-${i + 1}.webp`);

  function pintarFotos(l) {
    const box = $('#cartao-fotos'), fs = fotosDe(l);
    box.hidden = !fs.length;
    box.scrollLeft = 0;
    box.innerHTML = fs.map((src, i) => `<button data-foto="${i}" aria-label="Ver foto ${i + 1} de ${fs.length}">
      <img src="${src}" alt="" loading="lazy" decoding="async" width="960" height="540"></button>`).join('');
  }

  function abrirVisor(i) {
    const fs = fotosDe(atual), v = $('#visor'), box = $('#visor-fotos');
    box.innerHTML = fs.map((src) => `<img src="${src}" alt="Foto de ${esc(atual.t)}">`).join('');
    v.hidden = false;
    const conta = () => { $('#visor-conta').textContent = fs.length > 1 ? `${Math.round(box.scrollLeft / box.clientWidth) + 1} de ${fs.length}` : ''; };
    box.scrollLeft = i * box.clientWidth;
    box.onscroll = conta;
    conta();
    $('#visor-fechar').focus();
  }

  function fecharVisor() {
    $('#visor').hidden = true;
    $('#visor-fotos').innerHTML = '';
  }

  function irPara(l) {
    mapa.stop();
    const z = Math.max(Math.round(mapa.getZoom()), 13);
    mapa.setView([l.lat, l.lng], z, { animate: false });
    afastarDoCartao(l);
  }

  // no celular, sobe o mapa para o ponto não ficar embaixo do cartão
  function afastarDoCartao(l) {
    if (window.innerWidth >= 900) return;
    const h = $('#cartao').offsetHeight;
    const p = mapa.latLngToContainerPoint([l.lat, l.lng]);
    const alvoY = (window.innerHeight - h) / 2;
    if (p.y > window.innerHeight - h - 30 || p.y < 80) mapa.panBy([0, p.y - alvoY], { animate: true });
  }

  function fecharCartao() {
    $('#cartao').hidden = true;
    atual = null;
    selecao.remove();
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
  }

  function pintarBotaoFeito() {
    const b = $('#btn-feito'), f = feito(atual);
    b.classList.toggle('feito', f);
    b.textContent = f ? 'Feito  ✓  (toque para desmarcar)' : 'Marcar como feito';
  }

  function alternarFeito(l) {
    if (!marcavel(l)) return;
    const ids = irmaos.get(chave(l)) || [l.id];
    if (feito(l)) ids.forEach((id) => feitos.delete(id)); else feitos.add(chave(l));
    salvarFeitos();
    ids.forEach((id) => { const x = porId.get(id); if (x) x._m.setStyle(estilo(x)); });
    if (esconderFeitos) desenharPontos();
    pintarFiltros();
    atualizarProgresso();
    if (rota) desenharRota();
  }

  // ---------- busca ----------
  function buscar(q) {
    const lista = $('#resultados');
    $('#limpar-busca').hidden = !q;
    if (!q.trim()) { lista.hidden = true; lista.innerHTML = ''; return; }
    const termos = norm(q).split(/\s+/).filter(Boolean);
    const achados = [];
    for (const l of D.locais) {
      const c = catPorId.get(l.c);
      const texto = l._busca + ' ' + norm(c.nome) + ' ' + norm(c.en) + ' ' + (l.r ? norm(D.regioes[l.r]) : '');
      if (termos.every((t) => texto.includes(t))) {
        achados.push({ l, peso: termos.every((t) => l._busca.includes(t)) ? 0 : 1 });
        if (achados.length > 400) break;
      }
    }
    achados.sort((a, b) => a.peso - b.peso || a.l.t.localeCompare(b.l.t, 'pt-BR'));
    if (!achados.length) {
      lista.innerHTML = '<li class="res-vazio">Nada encontrado. Tente o nome do lugar, a categoria ou o bairro.</li>';
    } else {
      lista.innerHTML = achados.slice(0, 40).map(({ l }) => {
        const c = catPorId.get(l.c);
        const reg = (l.tg ? ' · ' + esc(l.tg) : '') + (l.r ? ' · ' + esc(D.regioes[l.r]) : '');
        return `<li><button data-ir="${l.id}">${ico(c)}
          <span class="res-txt"><span class="res-t">${esc(l.t)}</span><span class="res-s">${esc(c.nome)}${reg}</span></span>
          ${marcavel(l) && feito(l) ? '<span class="res-feito">feito</span>' : ''}</button></li>`;
      }).join('') + (achados.length > 40 ? `<li class="res-vazio">Mostrando 40 de ${achados.length > 400 ? 'mais de 400' : achados.length}. Escreva mais para filtrar.</li>` : '');
    }
    lista.hidden = false;
  }

  // ---------- gaveta ----------
  function fecharGaveta() {
    $('#gaveta').classList.remove('aberta');
    $('#alca').setAttribute('aria-expanded', 'false');
  }

  function trocarAba(nome) {
    document.querySelectorAll('.aba').forEach((a) => {
      const on = a.dataset.aba === nome;
      a.classList.toggle('ativa', on);
      a.setAttribute('aria-selected', String(on));
    });
    document.querySelectorAll('.painel').forEach((p) => { p.hidden = p.dataset.painel !== nome; });
  }

  // ---------- backup ----------
  function baixarBackup() {
    const dados = { app: 'mapa-leonida', versao: 1, data: new Date().toISOString(), feitos: [...feitos] };
    const blob = new Blob([JSON.stringify(dados)], { type: 'application/json' });
    const a = document.createElement('a');
    const hoje = new Date().toISOString().slice(0, 10);
    a.href = URL.createObjectURL(blob);
    a.download = `leonida-progresso-${hoje}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    aviso('Backup baixado.');
  }

  async function restaurarBackup(arquivo) {
    try {
      const j = JSON.parse(await arquivo.text());
      const lista = Array.isArray(j) ? j : j.feitos;
      if (!Array.isArray(lista)) throw new Error();
      const novos = lista.map(Number).filter(guardar);
      if (!confirm(`Trocar o progresso deste aparelho (${feitos.size} feitos) pelo do backup (${novos.length} feitos)?`)) return;
      feitos = new Set(novos);
      salvarFeitos();
      aplicarTudo();
      aviso(`Backup restaurado: ${novos.length} locais feitos.`);
    } catch {
      aviso('Esse arquivo não é um backup do mapa.');
    }
  }

  // link do progresso: ids em ordem, guardando só a diferença para o anterior, em base 36
  function codificar(ids) {
    let ant = 0;
    return [...ids].sort((a, b) => a - b).map((id) => { const d = id - ant; ant = id; return d.toString(36); }).join('.');
  }
  function linkDoProgresso() {
    return location.origin + location.pathname + '#p=' + codificar(feitos);
  }
  // aceita o link inteiro ou só o pedaço "#p=..."; soma ao que já está marcado, não apaga nada
  function importarDeTexto(txt) {
    if (importarRota(txt)) return true;
    const m = /[#&]p=([0-9a-z.]+)/i.exec(txt || '');
    if (!m) return false;
    let ant = 0;
    const ids = m[1].split('.').filter(Boolean).map((s) => (ant += parseInt(s, 36)))
      .filter(guardar);
    if (location.hash.includes('p=')) history.replaceState(null, '', location.pathname);
    const antes = feitos.size;
    ids.forEach((id) => feitos.add(id));
    salvarFeitos();
    aplicarTudo();
    const novos = feitos.size - antes;
    aviso(novos ? `Progresso importado: ${novos} marcaç${novos > 1 ? 'ões novas' : 'ão nova'}.` : 'Esse progresso já estava todo marcado aqui.');
    return true;
  }
  async function enviarLink() {
    const url = linkDoProgresso();
    try {
      if (navigator.share) { await navigator.share({ title: 'Meu progresso no mapa', url }); return; }
      await navigator.clipboard.writeText(url);
      aviso('Link copiado. Abra ele no outro aparelho.');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      prompt('Copie este link e abra no outro aparelho:', url);
    }
  }
  function colarLink() {
    const txt = prompt('Cole aqui o link do progresso ou da rota:');
    if (txt === null) return;
    if (!importarDeTexto(txt)) aviso('Esse texto não é um link de progresso nem de rota do mapa.');
  }

  function aplicarTudo() {
    D.locais.forEach((l) => l._m.setStyle(estilo(l)));
    desenharPontos();
    pintarFiltros();
    atualizarProgresso();
    if (atual) pintarBotaoFeito();
    if (rota) desenharRota();
  }

  let tAviso;
  function aviso(msg) {
    const a = $('#aviso');
    a.textContent = msg;
    a.hidden = false;
    clearTimeout(tAviso);
    tAviso = setTimeout(() => { a.hidden = true; }, 3200);
  }

  function abrirDoHash() {
    const id = +location.hash.slice(1);
    if (id && porId.has(id)) abrir(id);
  }

  // ---------- rota (v20, v22): a ordem que dá menos estrada, seguindo as ruas do mapa ----------
  // rotas.json: ruas tiradas da imagem do próprio mapa. n = nós (x,y em pixels do zoom 14), e = trechos
  // [a, b, comprimento, curvas...], s = para cada local: [nó da rua mais perto, distância até ela, 1 se só dá
  // para chegar atravessando água (ilha sem ponte, ponto no mar)].
  // v22: "por terra" segue SEMPRE as ruas (nunca linha reta) e deixa de fora o que só se alcança por água;
  // "voando ou de barco" vai em linha reta. A rota fica guardada à parte (CHAVE_ROTA) e só LÊ o progresso.
  const CHAVE_ROTA = P + 'rota';
  const CHAVE_ROTA_CFG = P + 'rota-cfg';
  const MAX_MATRIZ = 600; // até aqui, a ordem usa a distância real pelas ruas entre todos os pontos
  const PE = 40; // ligação do local até a rua maior que isso (px do zoom 14) aparece pontilhada: é a pé
  let ruas = null, rota = ler(CHAVE_ROTA, null), camRota = null, calculando = false;
  const cfg = Object.assign({ modo: 'terra', tam: 20, ordem: 'curta', bairro: false }, ler(CHAVE_ROTA_CFG, {}));
  const trechos = new Map();
  const pausa = () => new Promise((ok) => setTimeout(ok, 0));
  const modoDe = (r) => (r && r.modo) || 'terra';

  async function carregarRuas() {
    if (ruas) return ruas;
    const d = await (await fetch('rotas.json')).json();
    const n = d.n.length / 2, X = new Float64Array(n), Y = new Float64Array(n);
    for (let i = 0; i < n; i++) { X[i] = d.n[2 * i]; Y[i] = d.n[2 * i + 1]; }
    const m = d.e.length, A = new Int32Array(m), B = new Int32Array(m), C = new Float64Array(m);
    const ini = new Int32Array(n + 1);
    d.e.forEach((e, i) => { A[i] = e[0]; B[i] = e[1]; C[i] = e[2]; ini[e[0] + 1]++; ini[e[1] + 1]++; });
    for (let i = 0; i < n; i++) ini[i + 1] += ini[i];
    const adj = new Int32Array(2 * m), pos = ini.slice(0, n);
    for (let i = 0; i < m; i++) { adj[pos[A[i]]++] = i; adj[pos[B[i]]++] = i; }
    ruas = { n, X, Y, A, B, C, ini, adj, curva: d.e.map((e) => e.slice(3)), s: d.s, o: d.o, z: d.z };
    return ruas;
  }
  // só dá para chegar atravessando água? (precisa das ruas carregadas)
  const soPorAgua = (l) => !!(ruas && ruas.s[l.id] && ruas.s[l.id][2]);

  // menor caminho a partir de um nó; para assim que chegar em todos os alvos
  function caminhos(org, alvos) {
    const { n, A, B, C, ini, adj } = ruas;
    const dist = new Float64Array(n).fill(Infinity), via = new Int32Array(n).fill(-1), ok = new Uint8Array(n);
    const hn = [], hd = [];
    let falta = alvos.size;
    const por = (v, dv) => {
      let i = hn.length; hn.push(v); hd.push(dv);
      while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= dv) break; hn[i] = hn[p]; hd[i] = hd[p]; i = p; }
      hn[i] = v; hd[i] = dv;
    };
    const tirar = () => {
      const v = hn[0], uv = hn.pop(), ud = hd.pop(), L = hn.length;
      if (L) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= L) break;
          if (c + 1 < L && hd[c + 1] < hd[c]) c++;
          if (hd[c] >= ud) break;
          hn[i] = hn[c]; hd[i] = hd[c]; i = c;
        }
        hn[i] = uv; hd[i] = ud;
      }
      return v;
    };
    dist[org] = 0; por(org, 0);
    while (hn.length) {
      const dv = hd[0], v = tirar();
      if (ok[v]) continue;
      ok[v] = 1;
      if (alvos.has(v) && --falta <= 0) break;
      for (let k = ini[v]; k < ini[v + 1]; k++) {
        const e = adj[k], w = A[e] === v ? B[e] : A[e], nd = dv + C[e];
        if (nd < dist[w]) { dist[w] = nd; via[w] = e; por(w, nd); }
      }
    }
    return { dist, via };
  }

  const pxDe = (l) => { const p = mapa.project([l.lat, l.lng], ruas.z); return [p.x - ruas.o, p.y - ruas.o]; };
  const llDe = (x, y) => mapa.unproject([x + ruas.o, y + ruas.o], ruas.z);
  const reta = (a, b) => { const p = pxDe(a), q = pxDe(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };

  // trecho entre dois locais: rua (pts), pedaços a pé até a rua (pe) e o custo (em pixels do zoom 14)
  function trecho(a, b, modo) {
    const k = modo + a.id + '>' + b.id;
    if (trechos.has(k)) return trechos.get(k);
    let t;
    if (modo === 'ar') {
      t = { ar: [[a.lat, a.lng], [b.lat, b.lng]], pts: null, pe: [], d: reta(a, b) };
    } else {
      const [na, sa] = ruas.s[a.id], [nb, sb] = ruas.s[b.id];
      let xy;
      if (na === nb) xy = [[ruas.X[na], ruas.Y[na]]];
      else {
        const { via } = caminhos(na, new Set([nb]));
        const { A, B, X, Y, curva } = ruas, seq = [];
        for (let v = nb; v !== na;) { const e = via[v], u = A[e] === v ? B[e] : A[e]; seq.push([e, u, v]); v = u; }
        seq.reverse();
        xy = [[X[na], Y[na]]];
        seq.forEach(([e, u, v]) => {
          const c = curva[e], meio = [];
          let x = X[A[e]], y = Y[A[e]];
          for (let i = 0; i < c.length; i += 2) { x += c[i]; y += c[i + 1]; meio.push([x, y]); }
          if (A[e] !== u) meio.reverse();
          xy.push(...meio, [X[v], Y[v]]);
        });
      }
      const rua = xy.map(([x, y]) => llDe(x, y)), pe = [];
      const la = [a.lat, a.lng], lb = [b.lat, b.lng];
      if (sa > PE) pe.push([la, rua[0]]); else rua.unshift(la);
      if (sb > PE) pe.push([rua[rua.length - 1], lb]); else rua.push(lb);
      t = { pts: rua, pe, d: 0 };
    }
    trechos.set(k, t);
    return t;
  }

  // custo pelas ruas de um ponto para vários (uma busca só)
  function custosDe(org, ls) {
    const no = ruas.s[org.id][0], so = ruas.s[org.id][1];
    const { dist } = caminhos(no, new Set(ls.map((x) => ruas.s[x.id][0])));
    return ls.map((x) => { const [nx, sx] = ruas.s[x.id]; return nx === no ? so + sx : so + dist[nx] + sx; });
  }

  // ---------- escolher a rota ----------
  const faltaDe = (ls) => ls.filter((x) => unico(x) && !(marcavel(x) && feito(x)));
  // aplica "só neste bairro" e "por terra" (tira o que só se alcança por água)
  function filtrar(ls, org) {
    let fora = 0;
    const r = ls.filter((x) => {
      if (cfg.bairro && org.r && x.r !== org.r) return false;
      if (cfg.modo === 'terra' && soPorAgua(x) && x !== org) { fora++; return false; }
      return true;
    });
    return { ls: r, fora };
  }

  function opcoesRota(l) {
    const c = catPorId.get(l.c), g = grupoPorId.get(c.g);
    const ops = [{ nome: c.nome, ls: faltaDe(locaisPorCat.get(c.id)) }];
    const doGrupo = D.categorias.filter((x) => x.g === g.id);
    if (doGrupo.length > 1) ops.push({ nome: 'Tudo de ' + g.nome, ls: faltaDe(doGrupo.flatMap((x) => locaisPorCat.get(x.id))) });
    ops.push({ nome: 'O que está aparecendo no mapa', ls: faltaDe(D.locais.filter(visivel)) });
    ops.push({ nome: 'Tudo que conta para 100%', ls: faltaDe(D.locais.filter((x) => catPorId.get(x.c).cem)) });
    const vistos = new Set();
    return ops.map((o) => ({ ...o, ...filtrar(o.ls, l) })).filter((o) => {
      const k = o.ls.map((x) => x.id).sort().join();
      if (!o.ls.length || vistos.has(k)) return false;
      vistos.add(k);
      return true;
    });
  }

  const quantas = (n) => (cfg.tam && n > cfg.tam ? `${cfg.tam} de ${n}` : String(n)) + (n === 1 ? ' parada' : ' paradas');
  const seg = (k, v, txt) => `<button class="seg${cfg[k] === v ? ' ativa' : ''}" data-cfg="${k}" data-v="${v}" aria-pressed="${cfg[k] === v}">${txt}</button>`;

  let opsAbertas = [], orgAberta = null, tiposMarcados = new Set(), vendoTipos = false;
  async function abrirEscolhaRota() {
    if (!atual) return;
    orgAberta = atual;
    tiposMarcados = new Set([atual.c]);
    vendoTipos = false;
    fecharCartao();
    $('#rota-org').textContent = orgAberta.t;
    $('#rota-escolha').hidden = false;
    $('#rota-opcoes').innerHTML = '<p class="texto">Carregando as ruas…</p>';
    try { await carregarRuas(); } catch { $('#rota-opcoes').innerHTML = '<p class="texto">Não deu para carregar as ruas. Confira a internet.</p>'; return; }
    pintarEscolha();
  }

  function pintarEscolha() {
    const org = orgAberta;
    if (!org) return;
    const bairro = org.r ? D.regioes[org.r] : '';
    $('#rota-ajustes').innerHTML =
      `<p class="rota-rot">Como você vai</p><div class="segmento">${seg('modo', 'terra', 'Por terra')}${seg('modo', 'ar', 'Voando ou de barco')}</div>
      <p class="rota-rot">Quantas paradas</p><div class="segmento">${seg('tam', 10, '10')}${seg('tam', 20, '20')}${seg('tam', 40, '40')}${seg('tam', 0, 'Todas')}</div>
      <p class="rota-rot">Ordem</p><div class="segmento">${seg('ordem', 'curta', 'Menos estrada')}${seg('ordem', 'perto', 'Sempre o mais perto')}</div>
      ${bairro ? `<label class="chip chip-check rota-bairro"><input type="checkbox" data-cfg="bairro"${cfg.bairro ? ' checked' : ''}> Só em ${esc(bairro)}</label>` : ''}`;
    $('#rota-desc').innerHTML = cfg.modo === 'terra'
      ? 'Vai sempre pelas ruas do mapa. Com "10", "20" ou "40", pega as mais perto daqui pela rua. O que você já marcou fica de fora.'
      : 'Vai em linha reta de um ponto ao outro (avião, helicóptero ou barco). O que você já marcou fica de fora.';
    const tipos = $('#rota-tipos');
    if (vendoTipos) {
      $('#rota-opcoes').hidden = true;
      tipos.hidden = false;
      pintarTipos();
      return;
    }
    tipos.hidden = true;
    $('#rota-opcoes').hidden = false;
    opsAbertas = opcoesRota(org);
    const algumFora = cfg.modo === 'terra' && opsAbertas.some((o) => o.fora);
    $('#rota-opcoes').innerHTML = (opsAbertas.map((o, i) => `<button class="btn btn-2 rota-op" data-op="${i}"><span>${esc(o.nome)}</span>
      <small>${quantas(o.ls.length)}${cfg.modo === 'terra' && o.fora ? `<br>${o.fora} só de barco` : ''}</small></button>`).join('') || '<p class="texto">Você já fez tudo por aqui.</p>') +
      `<button class="btn btn-2 rota-op" data-tipos="1"><span>Escolher os tipos…</span><small>misturar</small></button>` +
      (algumFora ? '<p class="texto mudo">"Só de barco": ilha sem ponte ou ponto na água. Por terra fica de fora; para ir nele, escolha "Voando ou de barco".</p>' : '');
  }

  // lista de tipos para misturar numa rota só
  function pintarTipos() {
    const org = orgAberta;
    let h = '', total = 0, fora = 0;
    D.secoes.forEach((s) => D.grupos.filter((g) => g.s === s.id).forEach((g) => {
      let linhas = '';
      D.categorias.filter((c) => c.g === g.id).sort((a, b) => a.ordem - b.ordem).forEach((c) => {
        const f = filtrar(faltaDe(locaisPorCat.get(c.id)), org), n = f.ls.length;
        if (!n) return;
        const on = tiposMarcados.has(c.id);
        if (on) { total += n; fora += f.fora; }
        linhas += `<label class="rota-tipo">${ico(c)}<span>${esc(c.nome)}</span><b>${n}</b><input type="checkbox" data-tipo="${c.id}"${on ? ' checked' : ''}></label>`;
      });
      if (linhas) h += `<section class="prog-g"><h3>${esc(g.nome)}</h3>${linhas}</section>`;
    }));
    $('#rota-tipos').innerHTML = `<button class="chip" data-voltar="1">‹ Voltar</button>` +
      `<div class="rota-tipos-lista">${h}</div>` +
      `<button class="btn rota-op" data-montar-tipos="1"${total ? '' : ' disabled'}>${total ? 'Montar rota · ' + quantas(total) : 'Marque pelo menos um tipo'}</button>`;
  }

  function fecharEscolhaRota() { $('#rota-escolha').hidden = true; }

  // mostra no mapa os tipos que estão na rota
  function mostrarTiposDaRota(ls) {
    const cats = new Set(ls.map((x) => x.c));
    if ([...cats].some((c) => ocultas.has(c))) {
      largarSo();
      cats.forEach((c) => ocultas.delete(c));
      mudouFiltro();
    }
  }

  // org = de onde sai; ls = candidatos; op = { modo, ordem, tam, manter (ids que ficam antes), pulados }
  async function montarRota(org, nome, ls, op) {
    if (calculando) return;
    calculando = true;
    document.querySelectorAll('.rota-op').forEach((b) => { b.disabled = true; });
    aviso(ls.length > 150 && !op.tam ? `Calculando a rota de ${ls.length} paradas… pode levar alguns segundos.` : 'Calculando a rota…');
    try {
      await carregarRuas();
      await pausa();
      const terra = op.modo !== 'ar';
      let cand = ls.filter((x) => x !== org);
      const naLista = ls.includes(org);
      // rota curta: as N mais perto daqui (pela rua, por terra)
      if (op.tam && cand.length > op.tam) {
        const cs = terra ? custosDe(org, cand) : cand.map((x) => reta(org, x));
        cand = cand.map((x, i) => [cs[i], x]).sort((a, b) => a[0] - b[0]).slice(0, op.tam).map((v) => v[1]);
      }
      const pts = [org, ...cand], n = pts.length;
      let custo;
      if (terra && n <= MAX_MATRIZ) {
        // distância real pelas ruas entre todos os pontos
        const M = new Float32Array(n * n), no = pts.map((x) => ruas.s[x.id][0]), sn = pts.map((x) => ruas.s[x.id][1]);
        const alvos = new Set(no);
        for (let i = 0; i < n; i++) {
          const { dist } = caminhos(no[i], alvos);
          for (let j = 0; j < n; j++) if (i !== j) M[i * n + j] = no[i] === no[j] ? sn[i] + sn[j] : sn[i] + dist[no[j]] + sn[j];
          if (i % 15 === 14) await pausa();
        }
        custo = (i, j) => M[i * n + j];
      } else {
        // voando, ou pontos demais: a ordem sai pela linha reta (o desenho por terra segue as ruas igual)
        const xy = pts.map(pxDe);
        custo = (i, j) => Math.hypot(xy[i][0] - xy[j][0], xy[i][1] - xy[j][1]);
      }
      // sempre o mais perto que falta
      const ord = [0], usado = new Uint8Array(n); usado[0] = 1;
      for (let k = 1; k < n; k++) {
        const u = ord[k - 1];
        let mel = -1, md = Infinity;
        for (let j = 0; j < n; j++) if (!usado[j] && custo(u, j) < md) { md = custo(u, j); mel = j; }
        ord.push(mel); usado[mel] = 1;
      }
      if (op.ordem !== 'perto') {
        const t0 = performance.now(), PRAZO = 5000;
        // 2-opt: desfaz cruzamentos
        const doisOpt = async () => {
          let mudou = false, melhorou = true;
          while (melhorou && performance.now() - t0 < PRAZO) {
            melhorou = false;
            for (let i = 1; i < n - 1; i++) {
              for (let k = i + 1; k < n; k++) {
                const a = ord[i - 1], b = ord[i], c = ord[k], d = k + 1 < n ? ord[k + 1] : -1;
                const delta = custo(a, c) - custo(a, b) + (d >= 0 ? custo(b, d) - custo(c, d) : 0);
                if (delta < -0.5) {
                  for (let x = i, y = k; x < y; x++, y--) { const t = ord[x]; ord[x] = ord[y]; ord[y] = t; }
                  melhorou = mudou = true;
                }
              }
              if (i % 40 === 0) await pausa();
            }
          }
          return mudou;
        };
        // or-opt: tira um pedaço de 1 a 3 paradas e encaixa onde ficar mais curto (de frente ou ao contrário)
        const orOpt = async () => {
          let mudou = false;
          for (let L = 1; L <= 3; L++) {
            for (let i = 1; i + L <= n; i++) {
              if (performance.now() - t0 > PRAZO) return mudou;
              const s0 = ord[i], s1 = ord[i + L - 1], p = ord[i - 1], q = i + L < n ? ord[i + L] : -1;
              const tira = custo(p, s0) + (q >= 0 ? custo(s1, q) - custo(p, q) : 0);
              let mel = -0.5, onde = -1, inv = false;
              for (let j = 0; j < n; j++) {
                if (j >= i - 1 && j < i + L) continue; // encaixe depois de ord[j], fora do próprio pedaço
                const a = ord[j], b = j + 1 < n ? ord[j + 1] : -1;
                const base = b >= 0 ? custo(a, b) : 0;
                const fr = custo(a, s0) + (b >= 0 ? custo(s1, b) : 0) - base - tira;
                const av = custo(a, s1) + (b >= 0 ? custo(s0, b) : 0) - base - tira;
                if (fr < mel) { mel = fr; onde = j; inv = false; }
                if (av < mel) { mel = av; onde = j; inv = true; }
              }
              if (onde >= 0) {
                const ped = ord.splice(i, L);
                if (inv) ped.reverse();
                const at = onde < i ? onde + 1 : onde + 1 - L;
                ord.splice(at, 0, ...ped);
                mudou = true;
              }
              if (i % 60 === 0) await pausa();
            }
          }
          return mudou;
        };
        await doisOpt();
        for (let v = 0; v < 6 && performance.now() - t0 < PRAZO; v++) {
          if (!(await orOpt())) break;
          await doisOpt();
        }
      }
      const manter = op.manter || [];
      const novos = ord.map((i) => pts[i].id).filter((id, i) => i > 0 || naLista);
      rota = { nome, origem: org.id, ids: [...manter, ...novos], pulados: op.pulados || [], modo: terra ? 'terra' : 'ar', base: manter.length };
      gravar(CHAVE_ROTA, rota);
      fecharEscolhaRota();
      mostrarTiposDaRota(pts);
      await desenharRota(true);
      aviso(op.manter ? `Rota refeita a partir daqui: ${novos.length} ${novos.length === 1 ? 'parada' : 'paradas'}.`
        : `Rota pronta: ${novos.length} ${novos.length === 1 ? 'parada' : 'paradas'}.`);
    } catch (e) {
      console.error(e);
      aviso('Não deu para montar a rota. Confira a internet e tente de novo.');
    } finally {
      calculando = false;
      document.querySelectorAll('.rota-op').forEach((b) => { b.disabled = false; });
    }
  }

  // paradas que faltam: sem o que já foi marcado e sem o que foi pulado
  function faltamNaRota() {
    if (!rota) return [];
    const pul = new Set(rota.pulados);
    return rota.ids.map((id) => porId.get(id)).filter((l) => l && !pul.has(l.id) && !(marcavel(l) && feito(l)));
  }

  // de onde sai a linha: a última parada antes da próxima que falta (ou o começo)
  function pontoAtual(prox) {
    if (!prox) return null;
    const i = rota.ids.indexOf(prox.id);
    return porId.get(i > (rota.base || 0) ? rota.ids[i - 1] : rota.origem) || null;
  }

  let desenhoN = 0;
  async function desenharRota(enquadrar) {
    const meu = ++desenhoN;
    if (!camRota) {
      mapa.createPane('rota').style.zIndex = 390; // embaixo dos ícones, que continuam clicáveis
      camRota = L.layerGroup().addTo(mapa);
    }
    camRota.clearLayers();
    document.body.classList.toggle('com-rota', !!rota);
    $('#rota-barra').hidden = !rota;
    if (atual) pintarRotaNoCartao();
    if (!rota) return;
    const falta = faltamNaRota();
    pintarBarraRota(falta);
    if (!falta.length) return;
    await carregarRuas();
    if (meu !== desenhoN) return;
    const modo = modoDe(rota);
    const r = L.svg({ pane: 'rota' });
    const ini = pontoAtual(falta[0]);
    const cadeia = ini && ini !== falta[0] ? [ini, ...falta] : falta;
    const linhas = [];
    for (let i = 0; i + 1 < cadeia.length; i++) {
      linhas.push(trecho(cadeia[i], cadeia[i + 1], modo));
      if (i % 60 === 59) { await pausa(); if (meu !== desenhoN) return; }
    }
    const resto = linhas.slice(cadeia === falta ? 0 : 1);
    const prim = cadeia === falta ? null : linhas[0];
    const op = { renderer: r, interactive: false, lineCap: 'round', lineJoin: 'round' };
    const naRua = resto.filter((t) => t.pts).map((t) => t.pts), reto = resto.filter((t) => t.ar).map((t) => t.ar);
    const aPe = resto.flatMap((t) => t.pe);
    if (naRua.length) {
      L.polyline(naRua, { ...op, color: '#0E1430', weight: 7, opacity: .7 }).addTo(camRota);
      L.polyline(naRua, { ...op, color: '#FF3E8A', weight: 4, opacity: .9 }).addTo(camRota);
    }
    if (reto.length) {
      L.polyline(reto, { ...op, color: '#0E1430', weight: 6, opacity: .6 }).addTo(camRota);
      L.polyline(reto, { ...op, color: '#4FC3F7', weight: 3, opacity: .95, dashArray: '8 8' }).addTo(camRota);
    }
    if (aPe.length) L.polyline(aPe, { ...op, color: '#FF3E8A', weight: 3, opacity: .9, dashArray: '2 8' }).addTo(camRota);
    if (prim) {
      const l1 = prim.pts || prim.ar;
      L.polyline(l1, { ...op, color: '#0E1430', weight: 9, opacity: .8 }).addTo(camRota);
      L.polyline(l1, { ...op, color: '#FFB547', weight: 5, dashArray: prim.ar ? '8 8' : null }).addTo(camRota);
      if (prim.pe.length) L.polyline(prim.pe, { ...op, color: '#FFB547', weight: 3, dashArray: '2 8' }).addTo(camRota);
    }
    // número de cada parada (as próximas 400, para não pesar)
    falta.slice(0, 400).forEach((l, i) => {
      const n = rota.ids.indexOf(l.id) + 1;
      L.marker([l.lat, l.lng], {
        interactive: false, keyboard: false, pane: 'markerPane', zIndexOffset: i === 0 ? 1000 : -i,
        icon: L.divIcon({ className: 'rota-ic', iconSize: [0, 0], html: `<span class="rota-num${i === 0 ? ' prox' : ''}">${n}</span>` })
      }).addTo(camRota);
    });
    if (enquadrar) mostrarArea(cadeia.slice(0, 1 + Math.min(cadeia.length - 1, 12)));
  }

  function pintarBarraRota(falta) {
    const tot = rota.ids.length, n = tot - falta.length;
    $('#rota-txt').innerHTML = falta.length
      ? `<b>${n}/${tot}</b> · próximo: <strong>${esc(falta[0].t)}</strong>`
      : `<b>${tot}/${tot}</b> · rota completa!`;
    $('#rota-prox').hidden = $('#rota-pular').hidden = !falta.length;
  }

  function pintarRotaNoCartao() {
    const falta = faltamNaRota();
    $('#btn-rota-prox').hidden = $('#btn-rota-refazer').hidden = $('#btn-rota-enviar').hidden = !rota || !falta.length;
    if (!rota || !falta.length) return;
    const prox = falta[0] === atual ? falta[1] : falta[0];
    $('#btn-rota-prox').hidden = !prox;
    if (prox) $('#btn-rota-prox').textContent = `Próxima parada (${rota.ids.indexOf(prox.id) + 1}): ${prox.t}`;
    // refazer só faz sentido se sobrar mais de uma parada além daqui
    $('#btn-rota-refazer').hidden = falta.filter((l) => l !== atual).length < 2;
  }

  function irProximaParada() {
    const falta = faltamNaRota();
    if (!falta.length) return;
    const prox = atual && falta[0] === atual ? falta[1] : falta[0];
    if (prox) abrir(prox.id);
  }

  function pularParada() {
    const falta = faltamNaRota();
    if (!falta.length) return;
    rota.pulados.push(falta[0].id);
    gravar(CHAVE_ROTA, rota);
    desenharRota();
    if (falta[1]) abrir(falta[1].id);
  }

  // refaz a ordem do que falta, saindo do local aberto; o que já foi feito ou pulado continua na conta
  function refazerDaqui() {
    if (!rota || !atual) return;
    const falta = faltamNaRota(), fs = new Set(falta.map((l) => l.id));
    const manter = rota.ids.filter((id) => !fs.has(id)), daqui = atual;
    fecharCartao();
    montarRota(daqui, rota.nome, falta, { modo: modoDe(rota), ordem: cfg.ordem, tam: 0, manter, pulados: rota.pulados });
  }

  function sairDaRota() {
    rota = null;
    gravar(CHAVE_ROTA, null);
    desenharRota();
    aviso('Rota apagada. O progresso continua igual.');
  }

  // ---------- mandar a rota: link com o modo, a origem e as paradas em ordem (base 36) ----------
  function linkDaRota() {
    const raizSite = location.pathname.replace(/[^/]+\/[^/]*$/, ''); // a página inicial, para o amigo escolher o mapa dele
    const ids = [rota.origem, ...rota.ids].map((id) => id.toString(36)).join('.');
    return location.origin + raizSite + '#r=' + (modoDe(rota) === 'ar' ? 'a' : 't') + '.' + ids + '~' + encodeURIComponent(rota.nome);
  }
  async function enviarRota() {
    if (!rota) return;
    const url = linkDaRota();
    try {
      if (navigator.share) { await navigator.share({ title: 'Rota no mapa de Leonida: ' + rota.nome, url }); return; }
      await navigator.clipboard.writeText(url);
      aviso('Link da rota copiado. Quem abrir escolhe o próprio mapa.');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      prompt('Copie este link e mande para o seu amigo:', url);
    }
  }
  // aceita o link inteiro ou só o pedaço "#r=..."; troca a rota deste mapa, sem mexer no progresso
  function importarRota(txt) {
    const m = /[#&]r=([ta])\.([0-9a-z.]+)(?:~([^&#]*))?/i.exec(txt || '');
    if (!m) return false;
    if (location.hash.includes('r=')) history.replaceState(null, '', location.pathname);
    const ids = m[2].split('.').filter(Boolean).map((s) => parseInt(s, 36)).filter((id) => porId.has(id));
    if (ids.length < 2) { aviso('Esse link de rota não tem paradas deste mapa.'); return true; }
    if (rota && !confirm(`Trocar a rota atual (${rota.nome}) pela rota recebida?`)) return true;
    let nome = 'Rota recebida';
    try { if (m[3]) nome = decodeURIComponent(m[3]); } catch { /* nome quebrado: fica o padrão */ }
    const [origem, ...resto] = ids;
    rota = { nome, origem, ids: resto, pulados: [], modo: m[1].toLowerCase() === 'a' ? 'ar' : 'terra', base: 0 };
    gravar(CHAVE_ROTA, rota);
    mostrarTiposDaRota(resto.map((id) => porId.get(id)));
    desenharRota(true).catch(() => {});
    const falta = faltamNaRota().length;
    aviso(`Rota recebida: ${resto.length} paradas` + (falta < resto.length ? ` (${resto.length - falta} você já fez).` : '.'));
    return true;
  }

  function ligarRota() {
    $('#btn-rota').addEventListener('click', abrirEscolhaRota);
    $('#btn-rota-prox').addEventListener('click', irProximaParada);
    $('#btn-rota-refazer').addEventListener('click', refazerDaqui);
    $('#btn-rota-enviar').addEventListener('click', enviarRota);
    $('#rota-fechar').addEventListener('click', fecharEscolhaRota);
    $('#rota-ajustes').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-cfg]');
      if (!b) return;
      const k = b.dataset.cfg;
      cfg[k] = k === 'tam' ? +b.dataset.v : b.dataset.v;
      gravar(CHAVE_ROTA_CFG, cfg);
      pintarEscolha();
    });
    $('#rota-ajustes').addEventListener('change', (e) => {
      if (e.target.dataset.cfg !== 'bairro') return;
      cfg.bairro = e.target.checked;
      gravar(CHAVE_ROTA_CFG, cfg);
      pintarEscolha();
    });
    $('#rota-opcoes').addEventListener('click', (e) => {
      if (!orgAberta) return;
      if (e.target.closest('[data-tipos]')) { vendoTipos = true; pintarEscolha(); return; }
      const b = e.target.closest('[data-op]');
      if (!b) return;
      const o = opsAbertas[+b.dataset.op];
      montarRota(orgAberta, o.nome, o.ls, { modo: cfg.modo, ordem: cfg.ordem, tam: cfg.tam });
    });
    $('#rota-tipos').addEventListener('change', (e) => {
      const id = +e.target.dataset.tipo;
      if (!id) return;
      if (e.target.checked) tiposMarcados.add(id); else tiposMarcados.delete(id);
      const lista = $('#rota-tipos .rota-tipos-lista'), y = lista ? lista.scrollTop : 0;
      pintarTipos();
      const nova = $('#rota-tipos .rota-tipos-lista');
      if (nova) nova.scrollTop = y;
    });
    $('#rota-tipos').addEventListener('click', (e) => {
      if (e.target.closest('[data-voltar]')) { vendoTipos = false; pintarEscolha(); return; }
      if (!e.target.closest('[data-montar-tipos]') || !orgAberta) return;
      const cats = [...tiposMarcados];
      const ls = filtrar(faltaDe(cats.flatMap((c) => locaisPorCat.get(c))), orgAberta).ls;
      const nome = cats.length === 1 ? catPorId.get(cats[0]).nome : cats.map((c) => catPorId.get(c).nome).slice(0, 3).join(', ') + (cats.length > 3 ? '…' : '');
      montarRota(orgAberta, nome, ls, { modo: cfg.modo, ordem: cfg.ordem, tam: cfg.tam });
    });
    $('#rota-prox').addEventListener('click', irProximaParada);
    $('#rota-pular').addEventListener('click', pularParada);
    $('#rota-sair').addEventListener('click', sairDaRota);
  }

  // ---------- eventos ----------
  function ligarEventos() {
    ligarRota();
    $('#cartao-fotos').addEventListener('click', (e) => { const b = e.target.closest('[data-foto]'); if (b) abrirVisor(+b.dataset.foto); });
    $('#visor-fechar').addEventListener('click', fecharVisor);
    $('#visor-fotos').addEventListener('click', (e) => { if (e.target === e.currentTarget) fecharVisor(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#visor').hidden) { e.stopImmediatePropagation(); fecharVisor(); } }, true);
    $('#btn-feito').addEventListener('click', () => { if (atual) { alternarFeito(atual); pintarBotaoFeito(); } });
    $('#btn-so').addEventListener('click', () => {
      if (!atual) return;
      if (so && so.c === atual.c) sairDoSo(); else soCategoria(atual.c);
    });
    $('#so-sair').addEventListener('click', sairDoSo);
    $('#lista-progresso').addEventListener('click', (e) => {
      const s = e.target.closest('[data-so]');
      if (s) { soCategoria(+s.dataset.so); return; }
      const b = e.target.closest('[data-bairro]');
      if (b) irParaBairro(+b.dataset.bairro);
    });
    document.querySelectorAll('.seg').forEach((b) => b.addEventListener('click', () => {
      vista = b.dataset.vista;
      gravar(CHAVE_VISTA, vista);
      atualizarProgresso();
    }));
    $('#fechar-cartao').addEventListener('click', fecharCartao);
    $('#cartao-desc').addEventListener('click', (e) => {
      const s = e.target.closest('.spoiler');
      if (s) { s.classList.add('visto'); s.removeAttribute('aria-label'); return; }
      const a = e.target.closest('[data-ir]');
      if (a) { e.preventDefault(); abrir(+a.dataset.ir); }
    });
    mapa.on('click', () => { fecharEscolhaRota(); if (atual) fecharCartao(); $('#resultados').hidden = true; });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('#resultados').hidden) { $('#resultados').hidden = true; return; }
      if (!$('#rota-escolha').hidden) { fecharEscolhaRota(); return; }
      if (atual) fecharCartao(); else fecharGaveta();
    });

    const busca = $('#busca');
    let tBusca;
    busca.addEventListener('input', () => { clearTimeout(tBusca); tBusca = setTimeout(() => buscar(busca.value), 120); });
    busca.addEventListener('focus', () => { if (busca.value) buscar(busca.value); fecharGaveta(); });
    $('#limpar-busca').addEventListener('click', () => { busca.value = ''; buscar(''); busca.focus(); });
    $('#resultados').addEventListener('click', (e) => {
      const b = e.target.closest('[data-ir]');
      if (!b) return;
      $('#resultados').hidden = true;
      busca.blur();
      abrir(+b.dataset.ir);
    });

    $('#btn-dia').addEventListener('click', () => trocarModo(modo === 'Day' ? 'Night' : 'Day'));

    $('#alca').addEventListener('click', () => {
      const g = $('#gaveta'), abre = !g.classList.contains('aberta');
      g.classList.toggle('aberta', abre);
      $('#alca').setAttribute('aria-expanded', String(abre));
      if (abre && atual) fecharCartao();
    });
    document.querySelectorAll('.aba').forEach((a) => a.addEventListener('click', () => {
      trocarAba(a.dataset.aba);
      $('#gaveta').classList.add('aberta');
      $('#alca').setAttribute('aria-expanded', 'true');
    }));
    $('#progresso-mini').addEventListener('click', () => {
      trocarAba('progresso');
      $('#gaveta').classList.add('aberta');
      if (atual) fecharCartao();
    });

    $('#lista-grupos').addEventListener('click', (e) => {
      const sc = e.target.closest('.secao-cab');
      if (sc) {
        const id = +sc.parentElement.dataset.s, abre = fechadas.has(id);
        abre ? fechadas.delete(id) : fechadas.add(id);
        sc.setAttribute('aria-expanded', String(abre));
        sc.nextElementSibling.hidden = !abre;
        gravar(CHAVE_FECHADAS, [...fechadas]);
        return;
      }
      const c = e.target.closest('.cat');
      if (c) { largarSo(); const id = +c.dataset.c; ocultas.has(id) ? ocultas.delete(id) : ocultas.add(id); mudouFiltro(); return; }
      const g = e.target.closest('.grupo-alt');
      if (g) {
        const cats = D.categorias.filter((x) => x.g === +g.dataset.g);
        const todas = cats.every((x) => !ocultas.has(x.id));
        largarSo();
        cats.forEach((x) => (todas ? ocultas.add(x.id) : ocultas.delete(x.id)));
        mudouFiltro();
      }
    });
    $('#mostrar-tudo').addEventListener('click', () => { largarSo(); ocultas.clear(); mudouFiltro(); });
    $('#esconder-tudo').addEventListener('click', () => { largarSo(); D.categorias.forEach((c) => ocultas.add(c.id)); mudouFiltro(); });
    $('#so-100').addEventListener('click', () => {
      largarSo();
      ocultas = new Set(D.categorias.filter((c) => !c.cem).map((c) => c.id));
      esconderFeitos = true; // no 100% o que já foi feito some do mapa
      gravar(CHAVE_ESC_FEITOS, true);
      $('#esconder-feitos').checked = true;
      mudouFiltro();
    });
    $('#esconder-feitos').addEventListener('change', (e) => {
      esconderFeitos = e.target.checked;
      gravar(CHAVE_ESC_FEITOS, esconderFeitos);
      desenharPontos();
    });

    $('#btn-nuvem').addEventListener('click', botaoNuvem);
    $('#baixar-backup').addEventListener('click', baixarBackup);
    $('#enviar-link').addEventListener('click', enviarLink);
    $('#colar-link').addEventListener('click', colarLink);
    $('#arquivo-backup').addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (f) restaurarBackup(f);
      e.target.value = '';
    });
    $('#zerar').addEventListener('click', () => {
      if (!feitos.size) { aviso('Ainda não tem nada marcado.'); return; }
      if (!confirm(`Apagar as ${feitos.size} marcações deste aparelho? Não dá para desfazer sem um backup.`)) return;
      feitos.clear();
      salvarFeitos();
      aplicarTudo();
      aviso('Progresso apagado.');
    });

    window.addEventListener('hashchange', abrirDoHash);
  }

  iniciar().catch((e) => {
    console.error(e);
    document.body.insertAdjacentHTML('beforeend', '<div class="aviso">Não deu para carregar os dados do mapa. Confira a internet e abra de novo.</div>');
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
