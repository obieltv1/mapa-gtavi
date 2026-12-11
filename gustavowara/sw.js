// Guarda o app para abrir sem internet; os pedaÃ§os do mapa vÃ£o ficando guardados conforme vocÃª navega.
// o nome do cache leva a pasta, para o mapa do Biel e o do pai nÃ£o apagarem o cache um do outro
const BASE = new URL('./', self.location).pathname;
const VERSAO = 'leonida-v39' + BASE;
const APP = ['./', 'index.html', 'estilo.css', 'app.js', 'guia.js', 'novidades.js', 'trajes.js', 'animais.js', 'animais.json', 'trava.js', 'guia.json', 'dados.json', 'rotas.json', 'manifest.webmanifest',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'icones/icone-192.png', 'icones/icone-512.png', 'icones/icone-180.png', 'icones/lista.png', 'icones/mapa.png'];
// Ã­cones do jogo usados no guia
const ICONES_GUIA = ['arma', 'buckme', 'cabide', 'calor-aparencia', 'calor-arma', 'calor-camera', 'calor-nuvem', 'calor-parceiro', 'calor-roupa', 'calor-veiculo', 'camera', 'carro', 'carro-avancado', 'carro-fuga', 'carteira', 'coracao-1', 'coracao-2', 'coracao-3', 'coracao-4', 'coracao-desce', 'coracao-sobe', 'detalhes', 'estrela-1', 'estrela-2', 'estrela-3', 'estrela-4', 'estrela-5', 'key-cloner', 'motor', 'olho', 'pendente', 'perfil-calejado', 'perfil-irrecuperavel', 'perfil-profissional', 'perfil-psicopata', 'perfil-ruptura', 'perfil-violento', 'pino-randy', 'pino-waink', 'protecao', 'rastreador-avancado', 'rastreador-padrao', 'waink'];
APP.push(...ICONES_GUIA.map((n) => 'icones-guia/' + n + '.png'));
const TILES = 'leonida-tiles';
const FOTOS = 'leonida-fotos'; // fotos vistas ficam guardadas (servem aos dois mapas)
const LIMITE_TILES = 4000;

self.addEventListener('install', (e) => {
  // cache: 'reload' para nÃ£o guardar uma cÃ³pia velha que o navegador ainda tinha
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(APP.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO && k !== TILES && k !== FOTOS && (k.endsWith(BASE) || !k.includes('/'))).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function guardarTile(req, resp) {
  const c = await caches.open(TILES);
  await c.put(req, resp);
  const ks = await c.keys();
  if (ks.length > LIMITE_TILES) for (const k of ks.slice(0, ks.length - LIMITE_TILES)) await c.delete(k);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'tiles.mapgenie.io') {
    e.respondWith(caches.match(req).then((achou) => achou || fetch(req).then((resp) => {
      if (resp.ok || resp.type === 'opaque') e.waitUntil(guardarTile(req, resp.clone()));
      return resp;
    })));
    return;
  }

  if (url.origin === location.origin && url.pathname.includes('/fotos/')) {
    e.respondWith(caches.open(FOTOS).then((c) => c.match(req).then((achou) => achou || fetch(req).then((resp) => {
      if (resp.ok) c.put(req, resp.clone());
      return resp;
    }))));
    return;
  }

  if (url.origin === location.origin) {
    // rede primeiro (pega atualizaÃ§Ã£o), cache se estiver sem internet
    // no-cache: sempre confere com o site se o arquivo mudou (o GitHub deixa o navegador reaproveitar por 10 min)
    // (abrir a pÃ¡gina Ã© um pedido de navegaÃ§Ã£o, que nÃ£o aceita opÃ§Ãµes: vai pelo endereÃ§o)
    const fresco = req.mode === 'navigate' ? new Request(url.href, { cache: 'no-cache' }) : new Request(req, { cache: 'no-cache' });
    e.respondWith(fetch(fresco).then((resp) => {
      if (resp.ok) { const cp = resp.clone(); caches.open(VERSAO).then((c) => c.put(req, cp)); }
      return resp;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
    return;
  }

  if (url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com')) {
    e.respondWith(caches.match(req).then((r) => r || fetch(req).then((resp) => {
      const cp = resp.clone(); caches.open(VERSAO).then((c) => c.put(req, cp)); return resp;
    })));
  }
});
