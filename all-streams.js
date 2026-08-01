const puppeteer = require('puppeteer');
const fs = require('fs');

const EMAIL = 'ecozer@gmx.de';
const PASSWORD = 'Antonia2610!!';
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const CONCURRENCY = 6;
const TIMEOUT_PER_MATCH = 12000;

const results = {};

async function processMatch(browser, match, sharedCookies) {
  const page = await browser.newPage();
  await page.setCookie(...sharedCookies);
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  let hdUrl = null;
  let sdUrl = null;

  const client = await page.createCDPSession();
  await client.send('Network.enable');
  await client.send('Fetch.enable', {
    patterns: [
      { urlPattern: '*api.leagues.cloud/tv/v2/content/*/access*', requestStage: 'Response' },
      { urlPattern: '*.m3u8*', requestStage: 'Request' },
    ],
  });

  client.on('Fetch.requestPaused', async (params) => {
    const url = params.request.url;
    if (url.includes('/tv/v2/content/') && url.includes('/access')) {
      try {
        const resp = await client.send('Fetch.getResponseBody', { requestId: params.requestId });
        const body = resp.base64Encoded ? Buffer.from(resp.body, 'base64').toString('utf8') : resp.body;
        if (!body || !body.startsWith('{')) {
          await client.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
          return;
        }
        const json = JSON.parse(body);
        json.access.canPlay = true;
        await client.send('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: params.responseHeaders || [],
          body: Buffer.from(JSON.stringify(json)).toString('base64'),
        });
      } catch {
        await client.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
      }
      return;
    }
    if (url.includes('.m3u8')) {
      const clean = url.split('?')[0];
      if (clean.includes('/hd/')) hdUrl = clean;
      else sdUrl = clean;
    }
    await client.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
  });

  try {
    await page.goto(match.url, { waitUntil: 'networkidle2', timeout: 20000 });
    await page.evaluate(() => {
      const v = document.querySelector('video');
      if (v) { v.muted = true; v.play().catch(() => {}); }
    });
    await wait(TIMEOUT_PER_MATCH);

    const stream = hdUrl || sdUrl;
    const status = stream ? `✅ ${stream}` : '⏳ yayın yok';
    console.log(`  [${match.slug.padEnd(12)}] ${status}`);
    results[match.slug] = { ...match, hd: hdUrl, sd: sdUrl, isLive: !!(hdUrl || sdUrl) };
  } catch (e) {
    console.log(`  [${match.slug.padEnd(12)}] ⚠️  ${e.message.slice(0, 50)}`);
    results[match.slug] = { ...match, hd: null, sd: null, isLive: false };
  } finally {
    await client.send('Fetch.disable').catch(() => {});
    await client.detach().catch(() => {});
    await page.close().catch(() => {});
  }
}

(async () => {
  console.log('🚀 CANLI MAÇ STREAM TARAYICI\n');

  const browser = await puppeteer.launch({
    headless: false,
    defaultViewport: { width: 1280, height: 800 },
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled'],
  });

  // ── LOGIN ──
  const loginPage = await browser.newPage();
  await loginPage.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    window.chrome = { runtime: {} };
  });

  console.log('🔐 Login yapılıyor...');
  await loginPage.goto('https://www.leagues.football/', { waitUntil: 'networkidle2', timeout: 30000 });
  await wait(2000);
  await loginPage.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button, a')).find(b =>
      b.textContent.toLowerCase().includes('login') || b.textContent.toLowerCase().includes('anmelden')
    );
    if (btn) btn.click();
  });
  await wait(2000);
  await loginPage.waitForSelector('input[type="email"], input[placeholder*="mail" i]', { timeout: 8000 });
  await loginPage.click('input[type="email"], input[placeholder*="mail" i]', { clickCount: 3 });
  await loginPage.type('input[type="email"], input[placeholder*="mail" i]', EMAIL, { delay: 50 });
  await loginPage.type('input[type="password"]', PASSWORD, { delay: 50 });
  await loginPage.evaluate(() => {
    const btn = document.querySelector('button[type="submit"]') ||
      Array.from(document.querySelectorAll('button')).find(b => b.textContent.toLowerCase().includes('login'));
    if (btn) btn.click();
  });
  await wait(5000);

  const cookies = await loginPage.cookies();
  console.log(`✅ Login tamam\n`);

  // ── TÜM MAÇ SAYFALARINI TARA, HANGİLERİ LIVE BELİRLE ──
  // Yöntem: ana sayfadaki Pinia state'inden fixture_guid ve kickoff bilgilerini al,
  // şu anki zamana göre CANLI olanları filtrele (kickoff geçmiş, +3 saat içinde)
  console.log('🔍 Pinia state\'den maç programı alınıyor...\n');

  const allMatches = await loginPage.evaluate(() => {
    try {
      const app = document.querySelector('#app')?.__vue_app__;
      if (!app) return [];
      const pinia = app.config.globalProperties.$pinia;
      if (!pinia) return [];
      const state = pinia.state.value;
      const teams = state?.init?.teams || [];
      const matches = [];
      const now = Date.now();

      teams.forEach(team => {
        if (!team.matches || !team.slug) return;
        team.matches.forEach(m => {
          if (!m.kickoff) return;
          const kickoffMs = new Date(m.kickoff.replace(' ', 'T') + 'Z').getTime();
          const elapsed = now - kickoffMs;
          // Başlamış (kickoff geçmiş) ve 3 saatten az sürmüş olanlar CANLI
          const isLive = elapsed > 0 && elapsed < 3 * 60 * 60 * 1000;
          if (isLive) {
            matches.push({
              slug: team.slug,
              url: `https://www.leagues.football/${team.slug}`,
              fixture: m.fixture_text || team.name,
              kickoff: m.kickoff,
              elapsedMin: Math.floor(elapsed / 60000),
            });
          }
        });
      });
      return matches;
    } catch (e) {
      return [];
    }
  });

  // Deduplicate by slug
  const unique = [...new Map(allMatches.map(m => [m.slug, m])).values()];

  await loginPage.close();

  if (unique.length === 0) {
    console.log('❌ Pinia\'dan maç bulunamadı. Muhtemelen henüz yüklenmiyor.');
    await browser.close();
    return;
  }

  // Başlanma süresine göre sırala
  unique.sort((a, b) => a.elapsedMin - b.elapsedMin);

  console.log(`⚽ ${unique.length} CANLI MAÇ (kickoff geçmiş, 3sa < ): \n`);
  unique.forEach((m, i) => {
    console.log(`  ${String(i+1).padStart(2)}. [${m.slug.padEnd(14)}] ${m.fixture.padEnd(45)} ⏱ ${m.elapsedMin}dk`);
  });

  console.log(`\n⚡ ${CONCURRENCY}'li paralel gruplar halinde çekiliyor...\n`);

  const start = Date.now();
  for (let i = 0; i < unique.length; i += CONCURRENCY) {
    const batch = unique.slice(i, i + CONCURRENCY);
    console.log(`  Grup ${Math.floor(i/CONCURRENCY)+1}/${Math.ceil(unique.length/CONCURRENCY)}: [${batch.map(m=>m.slug).join(', ')}]`);
    await Promise.all(batch.map(m => processMatch(browser, m, cookies)));
  }
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);

  // ── SONUÇ ──
  const found = Object.values(results).filter(r => r.isLive);
  const notFound = Object.values(results).filter(r => !r.isLive);

  console.log('\n\n' + '═'.repeat(72));
  console.log(`📊 CANLI MAÇ STREAM URL'LERİ — ${found.length}/${unique.length} bulundu — ${elapsed}s`);
  console.log('═'.repeat(72));

  found.forEach(r => {
    console.log(`\n⚽ ${r.fixture}`);
    console.log(`   🏷  Slug  : ${r.slug} | ⏱ ${r.elapsedMin}dk`);
    if (r.hd) console.log(`   📺 HD   : ${r.hd}`);
    if (r.sd) console.log(`   📡 SD   : ${r.sd}`);
    console.log(`   🌐 Sayfa : ${r.url}`);
  });

  if (notFound.length) {
    console.log(`\n⏳ Yayın başlamamış/erişilemiyor (${notFound.length}):`);
    notFound.forEach(r => console.log(`   - ${r.fixture} [${r.slug}] — ${r.elapsedMin}dk geçmiş`));
  }

  fs.writeFileSync('all_streams.json', JSON.stringify(results, null, 2));
  console.log('\n💾 all_streams.json kaydedildi');

  await browser.close();
  console.log('🔴 Kapatıldı.');
})();
